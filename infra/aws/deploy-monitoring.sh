#!/usr/bin/env bash
set -Eeuo pipefail

# Provision the optional AlphaTrade AWS monitoring layer. This script is
# intentionally separate from the application release workflow.

aws_region="${AWS_REGION:-us-east-1}"
base_domain="${BASE_DOMAIN:-alphatradecentre.com}"
topic_name="${SNS_TOPIC_NAME:-alphatrade-production-alerts}"
topic_arn="${SNS_TOPIC_ARN:-}"
lambda_name="${LAMBDA_FUNCTION_NAME:-alphatrade-external-health-check}"
lambda_role_name="${LAMBDA_ROLE_NAME:-alphatrade-external-health-check}"
scheduler_role_name="${SCHEDULER_ROLE_NAME:-alphatrade-health-scheduler}"
schedule_name="${SCHEDULE_NAME:-alphatrade-health-check}"
log_group_name="/aws/lambda/${lambda_name}"
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
lambda_source="${project_root}/infra/aws/health-check/handler.py"
trust_dir="${project_root}/infra/aws/iam"
tmp_dir="$(mktemp -d -t alphatrade-aws-monitoring.XXXXXX)"
trap 'rm -rf "$tmp_dir"' EXIT

case "$base_domain" in
  *[!A-Za-z0-9.-]*|.*|*..*|"" )
    echo "BASE_DOMAIN must be a hostname" >&2
    exit 1
    ;;
esac

tag_args=(
  Key=Application,Value=AlphaTrade
  Key=Environment,Value=production
  Key=ManagedBy,Value=Codex
  Key=FreeTierGuardrail,Value=true
)

account_id="$(aws sts get-caller-identity --query Account --output text)"
if [[ -z "$topic_arn" ]]; then
  [[ "$topic_name" =~ ^[A-Za-z0-9_-]{1,256}$ ]] || {
    echo "SNS_TOPIC_NAME is invalid" >&2
    exit 1
  }
  topic_arn="$(aws sns create-topic \
    --name "$topic_name" \
    --tags "${tag_args[@]}" \
    --region "$aws_region" \
    --query TopicArn \
    --output text)"
fi
[[ "$topic_arn" == "arn:aws:sns:${aws_region}:${account_id}:"* ]] || {
  echo "SNS_TOPIC_ARN must belong to the authenticated account and selected region" >&2
  exit 1
}
lambda_role_arn="arn:aws:iam::${account_id}:role/${lambda_role_name}"
scheduler_role_arn="arn:aws:iam::${account_id}:role/${scheduler_role_name}"
lambda_log_group_arn="arn:aws:logs:${aws_region}:${account_id}:log-group:${log_group_name}:*"

ensure_role() {
  local role_name="$1"
  local trust_policy="$2"
  if ! aws iam get-role --role-name "$role_name" --output json >/dev/null 2>&1; then
    aws iam create-role \
      --role-name "$role_name" \
      --assume-role-policy-document "file://${trust_policy}" \
      --description "AlphaTrade monitoring role" \
      --tags "${tag_args[@]}" \
      --output json >/dev/null
  else
    aws iam update-assume-role-policy \
      --role-name "$role_name" \
      --policy-document "file://${trust_policy}"
  fi
}

ensure_role "$lambda_role_name" "${trust_dir}/lambda-trust-policy.json"
ensure_role "$scheduler_role_name" "${trust_dir}/scheduler-trust-policy.json"

lambda_policy_document="$(python3 - "$aws_region" "$account_id" "$log_group_name" <<'PY'
import json
import sys

region, account_id, log_group = sys.argv[1:]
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
    ],
}))
PY
)"
aws iam put-role-policy \
  --role-name "$lambda_role_name" \
  --policy-name AlphaTradeLambdaLogging \
  --policy-document "$lambda_policy_document"

sleep 5

cp "$lambda_source" "$tmp_dir/handler.py"
(cd "$tmp_dir" && zip -q health-check.zip handler.py)

lambda_environment="Variables={BASE_DOMAIN=${base_domain},HEALTH_CHECK_TIMEOUT_SECONDS=5,HEALTH_CHECK_MAX_ATTEMPTS=2}"
if aws lambda get-function --function-name "$lambda_name" --region "$aws_region" >/dev/null 2>&1; then
  aws lambda update-function-code \
    --function-name "$lambda_name" \
    --zip-file "fileb://${tmp_dir}/health-check.zip" \
    --publish \
    --region "$aws_region" \
    --output json >/dev/null
  aws lambda wait function-updated --function-name "$lambda_name" --region "$aws_region"
  aws lambda update-function-configuration \
    --function-name "$lambda_name" \
    --role "$lambda_role_arn" \
    --handler handler.lambda_handler \
    --runtime python3.13 \
    --timeout 30 \
    --memory-size 128 \
    --environment "$lambda_environment" \
    --region "$aws_region" \
    --output json >/dev/null
else
  aws lambda create-function \
    --function-name "$lambda_name" \
    --runtime python3.13 \
    --handler handler.lambda_handler \
    --role "$lambda_role_arn" \
    --zip-file "fileb://${tmp_dir}/health-check.zip" \
    --timeout 30 \
    --memory-size 128 \
    --architectures arm64 \
    --environment "$lambda_environment" \
    --description "Outside-in AlphaTrade public health checks" \
    --region "$aws_region" \
    --publish \
    --output json >/dev/null
fi

aws lambda wait function-active --function-name "$lambda_name" --region "$aws_region"
lambda_arn="$(aws lambda get-function --function-name "$lambda_name" --region "$aws_region" --query 'Configuration.FunctionArn' --output text)"
aws lambda tag-resource \
  --resource "$lambda_arn" \
  --tags Application=AlphaTrade,Environment=production,ManagedBy=Codex,FreeTierGuardrail=true \
  --region "$aws_region"

scheduler_policy_document="$(python3 - "$lambda_arn" <<'PY'
import json
import sys

function_arn = sys.argv[1]
print(json.dumps({
    "Version": "2012-10-17",
    "Statement": [{
        "Effect": "Allow",
        "Action": "lambda:InvokeFunction",
        "Resource": function_arn,
    }],
}))
PY
)"
aws iam put-role-policy \
  --role-name "$scheduler_role_name" \
  --policy-name AlphaTradeScheduledHealthInvoke \
  --policy-document "$scheduler_policy_document"

aws logs create-log-group --log-group-name "$log_group_name" --region "$aws_region" 2>/dev/null || true
aws logs put-retention-policy --log-group-name "$log_group_name" --retention-in-days 14 --region "$aws_region"
aws logs tag-log-group \
  --log-group-name "$log_group_name" \
  --tags Application=AlphaTrade,Environment=production,ManagedBy=Codex,FreeTierGuardrail=true \
  --region "$aws_region"

aws cloudwatch put-metric-alarm \
  --alarm-name AlphaTrade-External-Health-Errors \
  --alarm-description "Two consecutive scheduled AlphaTrade external health checks failed." \
  --namespace AWS/Lambda \
  --metric-name Errors \
  --dimensions "Name=FunctionName,Value=${lambda_name}" \
  --statistic Sum \
  --period 300 \
  --evaluation-periods 2 \
  --datapoints-to-alarm 2 \
  --threshold 1 \
  --comparison-operator GreaterThanOrEqualToThreshold \
  --treat-missing-data notBreaching \
  --alarm-actions "$topic_arn" \
  --ok-actions "$topic_arn" \
  --tags "${tag_args[@]}" \
  --region "$aws_region"

target_json="$(python3 - "$lambda_arn" "$scheduler_role_arn" <<'PY'
import json
import sys

function_arn, role_arn = sys.argv[1:]
print(json.dumps({
    "Arn": function_arn,
    "RoleArn": role_arn,
    "Input": json.dumps({"source": "eventbridge-scheduler"}),
    "RetryPolicy": {"MaximumEventAgeInSeconds": 3600, "MaximumRetryAttempts": 2},
}))
PY
)"

schedule_args=(
  --name "$schedule_name"
  --group-name default
  --schedule-expression 'rate(5 minutes)'
  --flexible-time-window Mode=OFF
  --target "$target_json"
  --state ENABLED
  --description "AlphaTrade outside-in public health monitoring"
  --region "$aws_region"
)
if aws scheduler get-schedule --name "$schedule_name" --group-name default --region "$aws_region" >/dev/null 2>&1; then
  aws scheduler update-schedule "${schedule_args[@]}" --output json >/dev/null
else
  aws scheduler create-schedule "${schedule_args[@]}" --output json >/dev/null
fi

printf '%s\n' "Provisioned Lambda ${lambda_name}, schedule ${schedule_name}, and alarm AlphaTrade-External-Health-Errors in ${aws_region}."
if [[ "${ENABLE_INCIDENT_BRIDGE:-false}" == "true" ]]; then
  AWS_REGION="$aws_region" \
  BASE_DOMAIN="$base_domain" \
  SNS_TOPIC_ARN="$topic_arn" \
    "${project_root}/infra/aws/deploy-incident-bridge.sh"
else
  printf '%s\n' "Incident bridge remains disabled. Set ENABLE_INCIDENT_BRIDGE=true with the documented GitHub App configuration to provision it."
fi
printf '%s\n' "CloudWatch Vector shipping remains opt-in: set AWS_CLOUDWATCH_ENABLED=true and install credentials only during an authorized production release."
