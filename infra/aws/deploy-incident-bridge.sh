#!/usr/bin/env bash
set -Eeuo pipefail

# Provision the optional SNS -> GitHub incident bridge. This script is invoked
# by deploy-monitoring.sh only after ENABLE_INCIDENT_BRIDGE=true is explicit.

aws_region="${AWS_REGION:-us-east-1}"
base_domain="${BASE_DOMAIN:-alphatradecentre.com}"
topic_arn="${SNS_TOPIC_ARN:-}"
function_name="${INCIDENT_BRIDGE_FUNCTION_NAME:-alphatrade-incident-bridge}"
role_name="${INCIDENT_BRIDGE_ROLE_NAME:-alphatrade-incident-bridge}"
self_alarm_name="${INCIDENT_BRIDGE_ERROR_ALARM_NAME:-AlphaTrade-Incident-Bridge-Errors}"
allowed_alarm_names="${INCIDENT_BRIDGE_ALLOWED_ALARMS:-AlphaTrade-External-Health-Errors}"
private_key_parameter="${INCIDENT_BRIDGE_PRIVATE_KEY_PARAMETER:-/alphatrade/production/incident-bridge/github-app-private-key}"
github_app_id="${INCIDENT_BRIDGE_GITHUB_APP_ID:-}"
github_installation_id="${INCIDENT_BRIDGE_GITHUB_INSTALLATION_ID:-}"
github_owner="${INCIDENT_BRIDGE_GITHUB_OWNER:-}"
github_repository="${INCIDENT_BRIDGE_GITHUB_REPOSITORY:-}"
github_bot_login="${INCIDENT_BRIDGE_GITHUB_BOT_LOGIN:-}"
github_bot_id="${INCIDENT_BRIDGE_GITHUB_BOT_ID:-}"
run_smoke_test="${INCIDENT_BRIDGE_SMOKE_TEST:-false}"
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source_file="${project_root}/infra/aws/incident-bridge/handler.mjs"
trust_policy="${project_root}/infra/aws/iam/lambda-trust-policy.json"
temporary_dir="$(mktemp -d -t alphatrade-incident-bridge.XXXXXX)"
trap 'rm -rf "$temporary_dir"' EXIT

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[[ "$topic_arn" == arn:aws:sns:* ]] || fail "SNS_TOPIC_ARN must be an SNS topic ARN"
[[ "$base_domain" =~ ^[A-Za-z0-9.-]+$ ]] || fail "BASE_DOMAIN must be a hostname"
[[ "$github_app_id" =~ ^[1-9][0-9]{0,19}$ ]] || fail "INCIDENT_BRIDGE_GITHUB_APP_ID must be numeric"
[[ "$github_installation_id" =~ ^[1-9][0-9]{0,19}$ ]] || fail "INCIDENT_BRIDGE_GITHUB_INSTALLATION_ID must be numeric"
[[ "$github_bot_id" =~ ^[1-9][0-9]{0,19}$ ]] || fail "INCIDENT_BRIDGE_GITHUB_BOT_ID must be numeric"
[[ "$github_owner" =~ ^[A-Za-z0-9][A-Za-z0-9-]{0,38}$ ]] || fail "INCIDENT_BRIDGE_GITHUB_OWNER is invalid"
[[ "$github_repository" =~ ^[A-Za-z0-9._-]{1,100}$ ]] || fail "INCIDENT_BRIDGE_GITHUB_REPOSITORY is invalid"
[[ "$github_bot_login" =~ ^[A-Za-z0-9-]+\[bot\]$ ]] || fail "INCIDENT_BRIDGE_GITHUB_BOT_LOGIN must be the exact GitHub App bot login"
[[ "$private_key_parameter" == /alphatrade/* ]] || fail "The private-key parameter must use the /alphatrade/ namespace"
[[ "$run_smoke_test" == "true" || "$run_smoke_test" == "false" ]] || fail "INCIDENT_BRIDGE_SMOKE_TEST must be true or false"

parameter_type="$(aws ssm get-parameter \
  --name "$private_key_parameter" \
  --with-decryption \
  --region "$aws_region" \
  --query 'Parameter.Type' \
  --output text 2>/dev/null || true)"
[[ "$parameter_type" == "SecureString" ]] || fail "The GitHub App private key SecureString is missing or inaccessible"

account_id="$(aws sts get-caller-identity --query Account --output text)"
role_arn="arn:aws:iam::${account_id}:role/${role_name}"
function_arn="arn:aws:lambda:${aws_region}:${account_id}:function:${function_name}"
log_group_name="/aws/lambda/${function_name}"
parameter_resource="arn:aws:ssm:${aws_region}:${account_id}:parameter${private_key_parameter}"

tag_args=(
  Key=Application,Value=AlphaTrade
  Key=Environment,Value=production
  Key=ManagedBy,Value=Codex
  Key=FreeTierGuardrail,Value=true
)

if ! aws iam get-role --role-name "$role_name" --output json >/dev/null 2>&1; then
  aws iam create-role \
    --role-name "$role_name" \
    --assume-role-policy-document "file://${trust_policy}" \
    --description "AlphaTrade SNS to GitHub incident bridge" \
    --tags "${tag_args[@]}" \
    --output json >/dev/null
  sleep 5
else
  aws iam update-assume-role-policy \
    --role-name "$role_name" \
    --policy-document "file://${trust_policy}"
fi

python3 - "$aws_region" "$account_id" "$log_group_name" "$parameter_resource" >"${temporary_dir}/role-policy.json" <<'PY'
import json
import sys

region, account_id, log_group, parameter = sys.argv[1:]
print(json.dumps({
    "Version": "2012-10-17",
    "Statement": [
        {
            "Effect": "Allow",
            "Action": ["logs:CreateLogGroup"],
            "Resource": f"arn:aws:logs:{region}:{account_id}:*",
        },
        {
            "Effect": "Allow",
            "Action": ["logs:CreateLogStream", "logs:PutLogEvents"],
            "Resource": f"arn:aws:logs:{region}:{account_id}:log-group:{log_group}:*",
        },
        {
            "Effect": "Allow",
            "Action": ["ssm:GetParameter"],
            "Resource": parameter,
        },
    ],
}))
PY
aws iam put-role-policy \
  --role-name "$role_name" \
  --policy-name AlphaTradeIncidentBridgeRuntime \
  --policy-document "file://${temporary_dir}/role-policy.json"

cp "$source_file" "${temporary_dir}/handler.mjs"
(cd "$temporary_dir" && zip -q incident-bridge.zip handler.mjs)

python3 - \
  "$topic_arn" "$allowed_alarm_names" "$self_alarm_name" "$base_domain" \
  "$github_app_id" "$github_installation_id" "$github_owner" "$github_repository" \
  "$github_bot_login" "$github_bot_id" "$private_key_parameter" >"${temporary_dir}/environment.json" <<'PY'
import json
import sys

(
    topic_arn, allowed_alarms, self_alarm, base_domain, app_id, installation_id,
    owner, repository, bot_login, bot_id, private_key_parameter,
) = sys.argv[1:]
print(json.dumps({"Variables": {
    "TRUSTED_TOPIC_ARN": topic_arn,
    "ALLOWED_ALARM_NAMES": allowed_alarms,
    "SELF_ALARM_NAME": self_alarm,
    "BASE_DOMAIN": base_domain,
    "INCIDENT_ENVIRONMENT": "production",
    "GITHUB_APP_ID": app_id,
    "GITHUB_INSTALLATION_ID": installation_id,
    "GITHUB_OWNER": owner,
    "GITHUB_REPOSITORY": repository,
    "GITHUB_BOT_LOGIN": bot_login,
    "GITHUB_BOT_ID": bot_id,
    "GITHUB_APP_PRIVATE_KEY_PARAMETER": private_key_parameter,
    "INCIDENT_COOLDOWN_SECONDS": "900",
    "PROBE_TIMEOUT_MS": "5000",
}}))
PY

if aws lambda get-function --function-name "$function_name" --region "$aws_region" >/dev/null 2>&1; then
  aws lambda update-function-code \
    --function-name "$function_name" \
    --zip-file "fileb://${temporary_dir}/incident-bridge.zip" \
    --publish \
    --region "$aws_region" \
    --output json >/dev/null
  aws lambda wait function-updated --function-name "$function_name" --region "$aws_region"
  aws lambda update-function-configuration \
    --function-name "$function_name" \
    --role "$role_arn" \
    --runtime nodejs22.x \
    --handler handler.lambdaHandler \
    --timeout 30 \
    --memory-size 128 \
    --environment "file://${temporary_dir}/environment.json" \
    --region "$aws_region" \
    --output json >/dev/null
else
  aws lambda create-function \
    --function-name "$function_name" \
    --runtime nodejs22.x \
    --handler handler.lambdaHandler \
    --role "$role_arn" \
    --zip-file "fileb://${temporary_dir}/incident-bridge.zip" \
    --timeout 30 \
    --memory-size 128 \
    --architectures arm64 \
    --environment "file://${temporary_dir}/environment.json" \
    --description "Sanitized AlphaTrade production incident bridge" \
    --tags Application=AlphaTrade,Environment=production,ManagedBy=Codex,FreeTierGuardrail=true \
    --region "$aws_region" \
    --publish \
    --output json >/dev/null
fi

aws lambda wait function-updated --function-name "$function_name" --region "$aws_region"
aws lambda wait function-active --function-name "$function_name" --region "$aws_region"
aws lambda put-function-concurrency \
  --function-name "$function_name" \
  --reserved-concurrent-executions 1 \
  --region "$aws_region" \
  --output json >/dev/null

aws logs create-log-group --log-group-name "$log_group_name" --region "$aws_region" 2>/dev/null || true
aws logs put-retention-policy --log-group-name "$log_group_name" --retention-in-days 14 --region "$aws_region"
aws logs tag-log-group \
  --log-group-name "$log_group_name" \
  --tags Application=AlphaTrade,Environment=production,ManagedBy=Codex,FreeTierGuardrail=true \
  --region "$aws_region"

aws lambda remove-permission \
  --function-name "$function_name" \
  --statement-id AllowAlphaTradeAlertsTopic \
  --region "$aws_region" >/dev/null 2>&1 || true
aws lambda add-permission \
  --function-name "$function_name" \
  --statement-id AllowAlphaTradeAlertsTopic \
  --action lambda:InvokeFunction \
  --principal sns.amazonaws.com \
  --source-arn "$topic_arn" \
  --source-account "$account_id" \
  --region "$aws_region" \
  --output json >/dev/null

subscriptions_json="$(aws sns list-subscriptions-by-topic --topic-arn "$topic_arn" --region "$aws_region" --output json)"
subscription_arn="$(python3 - "$function_arn" "$subscriptions_json" <<'PY'
import json
import sys

function_arn, raw = sys.argv[1:]
subscriptions = json.loads(raw).get("Subscriptions", [])
matching = [
    item.get("SubscriptionArn") for item in subscriptions
    if item.get("Protocol") == "lambda" and item.get("Endpoint") == function_arn
]
print(matching[0] if matching else "")
PY
)"
if [[ -z "$subscription_arn" ]]; then
  aws sns subscribe \
    --topic-arn "$topic_arn" \
    --protocol lambda \
    --notification-endpoint "$function_arn" \
    --region "$aws_region" \
    --return-subscription-arn \
    --output json >/dev/null
fi

aws cloudwatch put-metric-alarm \
  --alarm-name "$self_alarm_name" \
  --alarm-description "AlphaTrade incident bridge invocation failed." \
  --namespace AWS/Lambda \
  --metric-name Errors \
  --dimensions "Name=FunctionName,Value=${function_name}" \
  --statistic Sum \
  --period 300 \
  --evaluation-periods 1 \
  --datapoints-to-alarm 1 \
  --threshold 1 \
  --comparison-operator GreaterThanOrEqualToThreshold \
  --treat-missing-data notBreaching \
  --alarm-actions "$topic_arn" \
  --ok-actions "$topic_arn" \
  --tags "${tag_args[@]}" \
  --region "$aws_region"

invoke_and_validate() {
  local mode="$1"
  local output_file="${temporary_dir}/${mode}-result.json"
  local metadata_file="${temporary_dir}/${mode}-metadata.json"
  aws lambda invoke \
    --function-name "$function_name" \
    --invocation-type RequestResponse \
    --cli-binary-format raw-in-base64-out \
    --payload "{\"mode\":\"${mode}\"}" \
    --region "$aws_region" \
    "$output_file" >"$metadata_file"
  python3 - "$mode" "$metadata_file" "$output_file" <<'PY'
import json
import sys

mode, metadata_path, output_path = sys.argv[1:]
with open(metadata_path, encoding="utf-8") as handle:
    metadata = json.load(handle)
if metadata.get("FunctionError"):
    raise SystemExit(f"Incident bridge {mode} invocation returned FunctionError")
with open(output_path, encoding="utf-8") as handle:
    result = json.load(handle)
if result.get("outcome") != "success":
    raise SystemExit(f"Incident bridge {mode} result was not successful")
PY
}

invoke_and_validate validate
if [[ "$run_smoke_test" == "true" ]]; then
  invoke_and_validate smoke
fi

printf '%s\n' "Provisioned ${function_name}, its SNS subscription, and ${self_alarm_name} in ${aws_region}."
printf '%s\n' "Validated the GitHub App integration without printing or storing its private key outside SSM."
