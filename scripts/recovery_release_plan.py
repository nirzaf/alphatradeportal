#!/usr/bin/env python3
"""Pure recovery plan/evidence validation. Never authorizes or executes activation.

The caller supplies independently collected JSON and runner output bytes. Digests
bind observations to artifacts; they do not authenticate the runner or operator.
A trusted execution layer must establish provenance before using this result.
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any, cast

PRE_CHANGE_SHA = "fad70ddcd053b29f3bebcd4e4485e69707088bdb"
PRE_SCHEMA = "058_explicit_fulfillment"
TARGET_SCHEMA = "060_sales_reporting_targets"
POST_SCHEMA_FALLBACK = "7748c2a2cb2333406a9d5c1a7a099024b0e9e6eb"
# A prospective source for review; hosted Gate and fallback qualification remain open.
POST_SCHEMA_074_REVIEW_SOURCE = "a52da3484f8b981711f2b26009f67c8c7d42cf32"
PRE_CHANGE_076_SHA = "b88792924f767f7dc2c75943393f4e24ff72a251"
# Reviewed 077 *source fixture*, not a statement about the current host.
PRE_CHANGE_077_SHA = "22c69f44f0cf54a7e1503d929410282e7c3442ad"

# Version 3 is tied to an exact post-schema fallback ancestor. Every changed
# source path between that fallback and its candidate must be reviewed here.
COMPATIBLE_069_SOURCE_DIFF_ALLOWLIST = (
    "AGENTS.md",
    "README.md",
    "admin-frontend/src/test/App.test.tsx",
    "admin-frontend/src/test/BusinessContentSection.test.tsx",
    "admin-frontend/src/test/ProductFormFields.test.tsx",
    "admin-frontend/src/test/admin-claims-api.test.ts",
    "admin-frontend/src/test/internal-inventory-ui.test.tsx",
    "admin-frontend/src/test/low-stock-alerts.test.tsx",
    "backend/tests/integration/conftest.py",
    "backend/tests/integration/test_internal_inventory_ledger.py",
    "backend/tests/integration/test_internal_task_authorization.py",
    "backend/tests/integration/test_sales_security_review.py",
    "backend/tests/test_architecture.py",
    "backend/tests/test_group1_security_review.py",
    "backend/tests/test_internal_capabilities.py",
    "backend/tests/test_low_stock_alerts.py",
    "backend/tests/test_migration_safety.py",
    "backend/tests/test_notification_realtime.py",
    "backend/tests/test_product_routes.py",
    "backend/tests/test_recovery_controlled_release.py",
    "backend/tests/test_recovery_release_plan.py",
    "backend/tests/test_record_recovery_point.py",
    "backend/tests/test_release_checkpoint.py",
    "buyers-frontend/src/components/dashboard/buyer/BuyerOrders.tsx",
    "buyers-frontend/src/test/BuyerRemediation.test.tsx",
    "docs/ACCESS_CONTROL.md",
    "docs/API.md",
    "docs/BUSINESS_LIFECYCLES.md",
    "docs/DEPLOYMENT.md",
    "docs/IMPLEMENTATION-CHECKLIST.md",
    "docs/PERFORMANCE.md",
    "docs/PRODUCTION_DEPLOYMENT.md",
    "docs/PROJECT_FEATURES.md",
    "docs/README.md",
    "docs/RELIABILITY.md",
    "docs/architecture/ARCHITECTURE_UNDERSTANDING.md",
    "docs/architecture/LIVING_ARCHITECTURE_CHECKS.md",
    "docs/architecture/SYSTEM_MODEL_EVIDENCE.md",
    "docs/openapi.json",
    "infra/github-runners/deploy-commit",
    "packages/shared/test/notification-destinations.test.ts",
    "packages/shared/test/notification-realtime.test.ts",
    "packages/shared/test/notification-stream.test.ts",
    "packages/shared/test/useNotifications.test.tsx",
    "scripts/export_openapi.py",
    "scripts/recovery-controlled-release.sh",
    "scripts/recovery-forward-probe-058-to-068.py",
    "scripts/recovery-forward-probe-058-to-069.py",
    "scripts/recovery-forward-runtime-058-to-068.py",
    "scripts/recovery-forward-runtime-058-to-069.py",
    "scripts/recovery_release_plan.py",
    "scripts/create-release-recovery-point.sh",
    "scripts/record-recovery-point.py",
)

# Ordered, inclusive Alembic chain for the existing recovery profiles. This is
# independent of the incompatible-revision list: every revision must be checked.
MIGRATION_CHAIN_058_TO_069 = (
    "058_explicit_fulfillment",
    "059_staff_access_policy",
    "060_sales_reporting_targets",
    "061_internal_capabilities",
    "062_order_activity",
    "063_inventory_ledger",
    "064_inventory_workflows",
    "065_physical_returns",
    "066_customer_pricing",
    "067_catalog_change_plans",
    "068_internal_tasks",
    "069_staff_low_stock_alerts",
)
MIGRATION_CHAIN_058_TO_074 = MIGRATION_CHAIN_058_TO_069 + (
    "070_task_comments_and_reminders",
    "071_order_update_prefs",
    "072_promotion_approvals",
    "073_order_webhook_outbox",
    "074_promotion_attribution",
)
MIGRATION_CHAIN_076_TO_077 = (
    "076_coordinated_pwa_updates",
    "077_facebook_publication_history",
)
MIGRATION_CHAIN_077_TO_079 = (
    "077_facebook_publication_history",
    "078_whatsapp_commerce",
    "079_whatsapp_completion",
)

# Run inside the plan-bound image, without a database connection. Alembic itself
# resolves the image's configuration and revision graph; multiple heads, merges,
# missing ancestors, dependencies and duplicate-revision warnings fail closed.
MIGRATION_GRAPH_PROBE = """\
import json
import sys
import warnings
from alembic.config import Config
from alembic.script import ScriptDirectory

warnings.simplefilter("error", UserWarning)
scripts = ScriptDirectory.from_config(Config(sys.argv[1]))
heads = scripts.get_heads()
if len(heads) != 1:
    raise ValueError("expected exactly one Alembic head")
revision = scripts.get_revision(heads[0])
chain = []
while revision is not None:
    if revision.revision in chain or revision.dependencies is not None:
        raise ValueError("unsupported cyclic or dependent migration chain")
    chain.append(revision.revision)
    if revision.revision == sys.argv[2]:
        break
    if not isinstance(revision.down_revision, str):
        raise ValueError("migration chain does not have one parent")
    revision = scripts.get_revision(revision.down_revision)
if not chain or chain[-1] != sys.argv[2]:
    raise ValueError("pre-change revision is not an ancestor")
print(json.dumps({"head": heads[0], "chain": list(reversed(chain))}))
"""

# Version 1 is the original, narrowly scoped 058 -> 060 plan. Version 2 is a
# separate qualification profile for the current 058 -> 068 candidate. Its
# post-schema fallback is the already Release-Gate-passed application source;
# the new candidate is permitted to differ from it only in release tooling,
# tests, and documentation. The operator validates that source boundary again
# before building or activation.
PLAN_PROFILES = {
    1: {
        "name": "schema-058-to-060",
        "runner": "recovery-rehearsal-v1",
        "pre_schema": "058_explicit_fulfillment",
        "target_schema": "060_sales_reporting_targets",
        "migration_chain": MIGRATION_CHAIN_058_TO_069[:3],
        "post_schema_fallback_sha": "7748c2a2cb2333406a9d5c1a7a099024b0e9e6eb",
        "incompatible_revisions": (
            "059_staff_access_policy",
            "060_sales_reporting_targets",
        ),
        "registry_version": 2,
        "rollback_policy": "compatible_060_fallback_preserve_data_keep_fenced",
        "review_action": "RECOVERY_CONTROLLED_RELEASE_058_TO_060",
        "image_sets": {
            "candidate": ("app", "auth-service", "nginx"),
            "pre_change": ("app", "auth-service", "nginx"),
            "post_schema_fallback": ("app", "auth-service", "nginx"),
        },
        "writer_services": (
            "app",
            "auth-service",
            "worker",
            "worker-media",
            "worker-maintenance",
            "health-monitor",
            "seed",
            "seed-auth",
        ),
        "compatible_source_diff_allowlist": (),
    },
    2: {
        "name": "schema-058-to-068",
        "runner": "recovery-rehearsal-v2",
        "pre_schema": "058_explicit_fulfillment",
        "target_schema": "068_internal_tasks",
        "migration_chain": MIGRATION_CHAIN_058_TO_069[:-1],
        "post_schema_fallback_sha": "bbd7da177e605a4d611f1903f8282c170a082149",
        "incompatible_revisions": (
            "059_staff_access_policy",
            "060_sales_reporting_targets",
            "061_internal_capabilities",
            "063_inventory_ledger",
        ),
        "registry_version": 3,
        "rollback_policy": "compatible_068_fallback_preserve_data_keep_fenced",
        "review_action": "RECOVERY_CONTROLLED_RELEASE_058_TO_068",
        # Every built image that the operator can start or use for a migration
        # is pinned by the plan, including inherited workers and one-shot jobs.
        "image_sets": {
            "candidate": (
                "app",
                "auth-service",
                "nginx",
                "migrate",
                "auth-migrate",
                "worker",
                "worker-media",
                "worker-maintenance",
                "rustfs-init",
            ),
            "pre_change": ("app", "auth-service", "nginx"),
            "post_schema_fallback": (
                "app",
                "auth-service",
                "nginx",
                "migrate",
                "auth-migrate",
                "worker",
                "worker-media",
                "worker-maintenance",
                "rustfs-init",
            ),
        },
        "writer_services": (
            "app",
            "auth-service",
            "worker",
            "worker-media",
            "worker-maintenance",
            "health-monitor",
            "seed",
            "seed-auth",
            "rustfs",
        ),
        "compatible_source_diff_allowlist": (
            "backend/tests/test_recovery_controlled_release.py",
            "backend/tests/test_recovery_release_plan.py",
            "docs/DEPLOYMENT.md",
            "docs/IMPLEMENTATION-CHECKLIST.md",
            "docs/PROJECT_FEATURES.md",
            "scripts/recovery-controlled-release.sh",
            "scripts/recovery-forward-probe-058-to-068.py",
            "scripts/recovery-forward-runtime-058-to-068.py",
            "scripts/recovery_release_plan.py",
        ),
    },
    3: {
        "name": "schema-058-to-069",
        "runner": "recovery-rehearsal-v3",
        "pre_schema": "058_explicit_fulfillment",
        "target_schema": "069_staff_low_stock_alerts",
        "migration_chain": MIGRATION_CHAIN_058_TO_069,
        "post_schema_fallback_sha": "77ad2fc4c3a4927ef4d3f8219cb8c866bdf61fd0",
        "incompatible_revisions": (
            "059_staff_access_policy",
            "060_sales_reporting_targets",
            "061_internal_capabilities",
            "063_inventory_ledger",
            "069_staff_low_stock_alerts",
        ),
        "registry_version": 4,
        "rollback_policy": "compatible_069_fallback_preserve_data_keep_fenced",
        "review_action": "RECOVERY_CONTROLLED_RELEASE_058_TO_069",
        "image_sets": {
            "candidate": (
                "app",
                "auth-service",
                "nginx",
                "migrate",
                "auth-migrate",
                "worker",
                "worker-media",
                "worker-maintenance",
                "rustfs-init",
            ),
            "pre_change": ("app", "auth-service", "nginx"),
            "post_schema_fallback": (
                "app",
                "auth-service",
                "nginx",
                "migrate",
                "auth-migrate",
                "worker",
                "worker-media",
                "worker-maintenance",
                "rustfs-init",
            ),
        },
        "writer_services": (
            "app",
            "auth-service",
            "worker",
            "worker-media",
            "worker-maintenance",
            "health-monitor",
            "seed",
            "seed-auth",
            "rustfs",
        ),
        "compatible_source_diff_allowlist": COMPATIBLE_069_SOURCE_DIFF_ALLOWLIST,
    },
}
# The complete 074 isolated evidence is validated below. Live activation still
# requires the protected root continuation, fresh recovery point and host fence.
PLAN_PROFILES[4] = {
    **PLAN_PROFILES[3],
    "name": "schema-058-to-074",
    "runner": "recovery-rehearsal-v4",
    "target_schema": "074_promotion_attribution",
    "migration_chain": MIGRATION_CHAIN_058_TO_074,
    "post_schema_fallback_sha": POST_SCHEMA_074_REVIEW_SOURCE,
    "incompatible_revisions": PLAN_PROFILES[3]["incompatible_revisions"]
    + ("072_promotion_approvals", "074_promotion_attribution"),
    "rollback_policy": "compatible_074_fallback_preserve_data_keep_fenced",
    "review_action": "RECOVERY_CONTROLLED_RELEASE_058_TO_074",
    # This is a future live-activation gate, not a synthetic runner receipt.
    "required_live_activation_gates": ("same_fence_product_id_count_digest_unchanged",),
    "compatible_source_diff_allowlist": (
        "backend/tests/test_recovery_074_draft_policy.py",
        "backend/tests/test_recovery_074_forward_rehearsal.py",
        "backend/tests/test_compose_otp_mailbox.py",
        "backend/tests/test_migration_safety.py",
        "backend/tests/test_recovery_074_origin_records.py",
        "backend/tests/test_recovery_074_preservation_review.py",
        "backend/tests/test_recovery_074_resume_binding.py",
        "backend/tests/test_recovery_074_release_boundaries.py",
        "backend/tests/test_recovery_074_legacy_consent_review.py",
        "backend/tests/test_recovery_control_plane.py",
        "backend/tests/test_recovery_controlled_release.py",
        "backend/tests/test_recovery_preservation_073.py",
        "backend/tests/test_recovery_product_identity.py",
        "backend/tests/test_recovery_release_plan.py",
        "backend/tests/test_recovery_resume_unit_backups.py",
        "admin-frontend/src/test/PasswordRecovery.test.tsx",
        "docs/DEPLOYMENT.md",
        "docs/IMPLEMENTATION-CHECKLIST.md",
        "docs/PROJECT_FEATURES.md",
        "docs/RELIABILITY.md",
        "docs/TEST_AUTOMATION_STATUS.md",
        "docker-compose.test.yml",
        "scripts/check-compose-topology.py",
        "scripts/alphatrade_recovery_controller.py",
        "scripts/recovery-controlled-release.sh",
        "scripts/recovery-forward-probe-058-to-074.py",
        "scripts/recovery-forward-runtime-058-to-074.py",
        "scripts/recovery_release_plan.py",
        "scripts/recovery_writer_fence.py",
    ),
}
PLAN_PROFILES[5] = {
    "name": "schema-076-to-077",
    "runner": "recovery-rehearsal-v5",
    "pre_change_sha": PRE_CHANGE_076_SHA,
    "pre_schema": "076_coordinated_pwa_updates",
    "target_schema": "077_facebook_publication_history",
    "migration_chain": MIGRATION_CHAIN_076_TO_077,
    # Profile 5 deliberately has no older post-schema application fallback.
    # The exact candidate is the only source permitted after 077; any failure
    # keeps ingress in 503 maintenance and all writers stopped.
    "post_schema_fallback_sha": None,
    "incompatible_revisions": ("077_facebook_publication_history",),
    "registry_version": 4,
    "rollback_policy": "forward_only_candidate_or_keep_fenced_preserve_data",
    "review_action": "RECOVERY_CONTROLLED_RELEASE_076_TO_077",
    "image_sets": {
        "candidate": (
            "app",
            "auth-service",
            "nginx",
            "migrate",
            "auth-migrate",
            "worker",
            "worker-media",
            "worker-maintenance",
            "rustfs-init",
        ),
        "pre_change": ("app", "auth-service", "nginx"),
        "post_schema_fallback": (
            "app",
            "auth-service",
            "nginx",
            "migrate",
            "auth-migrate",
            "worker",
            "worker-media",
            "worker-maintenance",
            "rustfs-init",
        ),
    },
    "writer_services": PLAN_PROFILES[3]["writer_services"],
    "compatible_source_diff_allowlist": (),
    "required_live_activation_gates": (
        "candidate_image_identity_matches_077_plan",
        "candidate_ready_before_ingress",
        "failed_candidate_keeps_all_writers_fenced",
    ),
}
# Draft local profile. No authorizing runner, compatible prior writer or root
# operator phase is registered. Adding a version to this table is not enough
# to make its observations acceptable as activation evidence.
PLAN_PROFILES[6] = {
    "name": "schema-077-to-079",
    "runner": "local-wc027-worktree-review-v1",
    "pre_change_sha": PRE_CHANGE_077_SHA,
    "pre_schema": MIGRATION_CHAIN_077_TO_079[0],
    "target_schema": MIGRATION_CHAIN_077_TO_079[-1],
    "migration_chain": MIGRATION_CHAIN_077_TO_079,
    "post_schema_fallback_sha": None,
    "incompatible_revisions": MIGRATION_CHAIN_077_TO_079[1:],
    "registry_version": 4,
    "rollback_policy": "forward_only_candidate_or_keep_fenced_preserve_data",
    "review_action": "LOCAL_REHEARSAL_ONLY_077_TO_079",
    "image_sets": PLAN_PROFILES[5]["image_sets"],
    "writer_services": PLAN_PROFILES[5]["writer_services"],
    "compatible_source_diff_allowlist": (),
}
# The local worktree rehearsal (6) can never supply an activation receipt.
PLAN_PROFILES[7] = {
    **PLAN_PROFILES[6],
    "name": "schema-077-to-079-candidate-only",
    "runner": "recovery-rehearsal-v7",
    "review_action": "RECOVERY_CONTROLLED_RELEASE_077_TO_079",
    "required_live_activation_gates": (
        "candidate_image_identity_matches_079_plan",
        "whatsapp_disabled_and_pilot_empty",
        "candidate_ready_before_ingress",
        "failed_candidate_keeps_all_writers_fenced",
    ),
}
# Candidate-only recovery. Revision 079 cannot read every nullable profile.
PLAN_PROFILES[8] = {
    **PLAN_PROFILES[7],
    "name": "schema-079-to-080-candidate-only",
    "runner": "recovery-rehearsal-v8",
    "review_action": "RECOVERY_CONTROLLED_RELEASE_079_TO_080",
    "pre_change_sha": "957a8dcfc5e11f8ff1080a7e0df2258453d9aca1",
    "pre_schema": "079_whatsapp_completion",
    "target_schema": "080_buyer_optional_names",
    "migration_chain": ("079_whatsapp_completion", "080_buyer_optional_names"),
    "incompatible_revisions": ("080_buyer_optional_names",),
    "required_live_activation_gates": (
        "candidate_image_identity_matches_080_plan",
        *PLAN_PROFILES[7]["required_live_activation_gates"][1:],
    ),
}
INCOMPATIBLE_REVISIONS = PLAN_PROFILES[1]["incompatible_revisions"]
PROJECT = "ckc"
OPTIONAL_WRITERS = frozenset({"migrate", "auth-migrate", "rustfs-init"})
NON_WRITERS = frozenset({"vector", "grafana", "loki"})
WRITERS = frozenset(
    {
        "app",
        "auth-service",
        "worker",
        "worker-media",
        "worker-maintenance",
        "health-monitor",
        "seed",
        "seed-auth",
    }
)
CHECKS = frozenset(
    {
        "writer_fence",
        "maintenance",
        "migration",
        "application_fallback",
        "security",
    }
)
DATA_PRESERVATION_CHECK = "data_preservation"


def checks_for_version(version: Any) -> frozenset[str]:
    """Keep legacy receipts stable while requiring row proofs for schema 069."""
    profile = plan_profile(version)
    if version in (7, 8):
        return frozenset(
            {
                "migration",
                DATA_PRESERVATION_CHECK,
                "maintenance",
                "resume",
                "service_restoration",
            }
        )
    if version == 6:
        return CHECKS | {
            DATA_PRESERVATION_CHECK,
            "service_startup",
            "resume",
            "service_restoration",
        }
    if version == 4:
        return CHECKS | {
            DATA_PRESERVATION_CHECK,
            "post_069_preservation",
            "promotion_fallback",
            "service_startup",
        }
    if version == 5:
        # Only the database rehearsal is an isolated receipt. Writer fencing,
        # 503 maintenance, candidate-only recovery and readiness are enforced
        # against live observations by the root activation procedure itself.
        return frozenset({"migration", DATA_PRESERVATION_CHECK})
    if profile["target_schema"] == "069_staff_low_stock_alerts":
        return CHECKS | {DATA_PRESERVATION_CHECK}
    return CHECKS


MAX_BYTES = 256 * 1024
MAX_AGE = timedelta(hours=24)


class PlanError(ValueError):
    """Evidence is malformed, incomplete, stale or incompatible."""


def plan_profile(version: Any) -> dict[str, Any]:
    """Return a copy of the immutable allowlisted policy for a plan version."""
    require(
        type(version) is int and version in PLAN_PROFILES, "unsupported plan version"
    )
    return dict(PLAN_PROFILES[version])


def require(condition: bool, message: str) -> None:
    if not condition:
        raise PlanError(message)


def fields(value: Any, names: set[str] | frozenset[str], label: str) -> dict[str, Any]:
    require(
        type(value) is dict and set(value) == names,
        f"{label}: unexpected/missing fields",
    )
    return cast(dict[str, Any], value)


def digest(value: Any) -> str:
    try:
        encoded = json.dumps(
            value, sort_keys=True, separators=(",", ":"), allow_nan=False
        ).encode()
    except (TypeError, ValueError, RecursionError) as exc:
        raise PlanError("invalid JSON value") from exc
    require(len(encoded) <= MAX_BYTES, "JSON exceeds size limit")
    return hashlib.sha256(encoded).hexdigest()


def token(value: Any, pattern: str, label: str) -> None:
    require(
        type(value) is str and re.fullmatch(pattern, value) is not None,
        f"invalid {label}",
    )


def migration_image_probe_command(
    plan: Any, image_id: Any, *, service: str = "migrate"
) -> list[str]:
    """Build a no-network probe for an image bound to an existing plan profile."""
    require(type(plan) is dict, "migration probe requires a plan")
    profile = plan_profile(plan.get("version"))
    require(
        plan.get("pre_schema") == profile["pre_schema"]
        and plan.get("target_schema") == profile["target_schema"],
        "migration probe schema boundary mismatch",
    )
    require(service in {"app", "migrate"}, "unsupported migration probe image")
    sources = plan.get("source_images")
    candidate = sources.get("candidate") if type(sources) is dict else None
    require(type(candidate) is dict, "missing candidate image bindings")
    candidate_images = cast(dict[str, Any], candidate)
    # Legacy v1 binds only the app image. Its migration image must be identical
    # to that bound image; a distinct, unbound migration image is not trusted.
    image_key = "app" if service == "migrate" and plan["version"] == 1 else service
    token(image_id, r"sha256:[0-9a-f]{64}", "migration probe image")
    require(
        candidate_images.get(image_key) == image_id, "migration image is not plan-bound"
    )
    return [
        "docker",
        "run",
        "--rm",
        "--pull=never",
        "--network",
        "none",
        "--read-only",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--entrypoint",
        "python",
        image_id,
        "-B",
        "-c",
        MIGRATION_GRAPH_PROBE,
        "/code/alembic.ini",
        profile["pre_schema"],
    ]


def validate_migration_image_config(config: Any) -> None:
    """Ensure the probe and migration command use the same image context."""
    require(
        type(config) is dict
        and config.get("WorkingDir") == "/code"
        and config.get("Entrypoint") in (None, []),
        "migration image working directory or entrypoint differs from the probe",
    )


def validate_migration_image_graph(plan: Any, output: str | bytes) -> None:
    """Compare measured image graph to the complete profile, not a claim of success."""
    require(type(plan) is dict, "migration graph requires a plan")
    profile = plan_profile(plan.get("version"))
    require(
        plan.get("pre_schema") == profile["pre_schema"]
        and plan.get("target_schema") == profile["target_schema"],
        "migration graph schema boundary mismatch",
    )
    require(
        type(output) in (str, bytes) and len(output) <= MAX_BYTES,
        "invalid migration graph output",
    )
    try:
        observed = json.loads(output, object_pairs_hook=_unique_object)
    except (ValueError, UnicodeError, RecursionError) as exc:
        raise PlanError("malformed migration graph output") from exc
    require(
        observed
        == {
            "head": profile["target_schema"],
            "chain": list(profile["migration_chain"]),
        },
        "candidate migration image head or revision chain mismatch",
    )


def fresh(value: Any, now: datetime) -> datetime:
    require(type(value) is str, "timestamp must be a string")
    try:
        result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (ValueError, OverflowError) as exc:
        raise PlanError("invalid/stale timestamp") from exc
    # PlanError is itself a ValueError, so the freshness assertions stay outside
    # the parse handler to report staleness instead of malformed input.
    require(result.utcoffset() is not None, "timestamp requires timezone")
    require(timedelta(0) <= now - result <= MAX_AGE, "stale/future evidence")
    return result


def validate_plan(plan: Any, *, now: datetime | None = None) -> dict[str, Any]:
    """Return a bounded, deterministic plan summary; no operational actions."""
    now = now or datetime.now(timezone.utc)
    require(now.utcoffset() is not None, "now requires timezone")
    plan_hash = digest(plan)
    plan_fields = {
        "version",
        "recovery_mode",
        "forward_only_authorization",
        "created_at",
        "approved_candidate_sha",
        "pre_change_sha",
        "pre_schema",
        "target_schema",
        "post_schema_fallback_sha",
        "source_images",
        "recovery_point",
        "validation_job",
        "expected_fenced_inventory",
        "rollback",
    }
    if type(plan) is dict and type(plan.get("version")) is int and plan["version"] == 4:
        plan_fields.add("resume_from")
    if (
        type(plan) is dict
        and type(plan.get("version")) is int
        and plan["version"] in (5, 7, 8)
        and "resume_post_schema" in plan
    ):
        plan_fields.add("resume_post_schema")
    p = fields(plan, plan_fields, "plan")
    profile = plan_profile(p["version"])
    resume_post_schema = p.get("resume_post_schema", False)
    require(
        type(resume_post_schema) is bool
        and (not resume_post_schema or p["version"] in (5, 7, 8)),
        "post-schema continuation is valid only as an explicit candidate-only resume",
    )
    require(
        p["recovery_mode"] == "forward_only_no_database_restore",
        "unsupported recovery mode",
    )
    forward_only_authorizations = (
        {"LOCAL REHEARSAL ONLY"}
        if p["version"] == 6
        else {
            "APPROVE AND RELEASE"
            if p["version"] in (5, 7, 8)
            else "no need to restore from backups, just fix the issues occurs during release and release it"
        }
    )
    require(
        p["forward_only_authorization"] in forward_only_authorizations,
        "missing exact forward-only user authorization",
    )
    fresh(p["created_at"], now)
    for name in ("approved_candidate_sha", "pre_change_sha"):
        token(p[name], r"[0-9a-f]{40}", name)
    if p["version"] in (5, 6, 7, 8):
        token(
            p["post_schema_fallback_sha"],
            r"[0-9a-f]{40}",
            "post-schema recovery source",
        )
        require(
            p["post_schema_fallback_sha"] == p["approved_candidate_sha"],
            "recovery must use the exact candidate or keep maintenance; an older source is forbidden",
        )
    else:
        token(p["post_schema_fallback_sha"], r"[0-9a-f]{40}", "post_schema fallback")
    require(
        p["pre_schema"] == profile["pre_schema"]
        and p["target_schema"] == profile["target_schema"],
        "schema boundary mismatch",
    )
    require(
        p["version"] in (5, 6, 7, 8)
        or p["post_schema_fallback_sha"] == profile["post_schema_fallback_sha"],
        "unapproved post-schema fallback",
    )
    if p["version"] == 4:
        require(
            p["approved_candidate_sha"] != p["post_schema_fallback_sha"],
            "074 candidate must differ from the prospective fallback",
        )
        original = fields(
            p["resume_from"],
            {
                "marker_sha256",
                "plan_sha256",
                "candidate_sha",
                "prepared_sha256",
                "runtime_state_sha256",
            },
            "original 069 activation",
        )
        token(original["candidate_sha"], r"[0-9a-f]{40}", "original candidate")
        require(
            original["candidate_sha"] != p["approved_candidate_sha"],
            "074 candidate must replace the original 069 candidate",
        )
        for key in (
            "marker_sha256",
            "plan_sha256",
            "prepared_sha256",
            "runtime_state_sha256",
        ):
            token(original[key], r"[0-9a-f]{64}", key)
    require(
        p["pre_change_sha"] == profile.get("pre_change_sha", PRE_CHANGE_SHA),
        "unapproved pre-change release",
    )
    images = fields(
        p["source_images"],
        {"candidate", "pre_change", "post_schema_fallback"},
        "source images",
    )
    for role, image_set in images.items():
        expected_services = set(profile["image_sets"][role])
        fields(image_set, expected_services, role + " image set")
        for value in image_set.values():
            token(value, r"sha256:[0-9a-f]{64}", "immutable image digest")
    if p["version"] in (5, 6, 7, 8):
        require(
            images["candidate"] == images["post_schema_fallback"],
            "recovery images must bind only the exact candidate source",
        )
    recovery_point_fields = {
        "id",
        "status",
        "created_at",
        "application_release_sha",
        "migration_head",
        "database_checksum",
        "media_manifest_checksum",
        "archive_available",
    }
    if p["version"] in (5, 6, 7, 8):
        recovery_point_fields |= {
            "evidence_scope",
            "schema_version",
            "metadata_sha256",
            "media_append_preserving",
            "verification_status",
            "verification_mode",
            "verification_manifest_sha256",
            "media_references_status",
            "media_references_manifest_sha256",
            "database_completed_at",
            "media_completed_at",
        }
    rp = fields(p["recovery_point"], recovery_point_fields, "recovery point")
    token(rp["id"], r"RP-[0-9]{8}-[0-9]{6}", "recovery point ID")
    require(
        rp["status"] == "verified" and rp["archive_available"] is True,
        "unverified/unavailable recovery archive",
    )
    fresh(rp["created_at"], now)
    expected_recovery_schema = (
        profile["target_schema"] if resume_post_schema else profile["pre_schema"]
    )
    require(
        rp["application_release_sha"] == p["pre_change_sha"]
        and rp["migration_head"] == expected_recovery_schema,
        "recovery point deployed identity or resume schema mismatch",
    )
    for name in ("database_checksum", "media_manifest_checksum"):
        token(rp[name], r"[0-9a-f]{64}", name)
    if p["version"] in (5, 6, 7, 8):
        require(
            rp["evidence_scope"] == "release_checkpoint"
            and rp["schema_version"] == 2
            and rp["media_append_preserving"] is True
            and rp["verification_status"] == "success"
            and rp["verification_mode"] == "size"
            and rp["media_references_status"] == "success",
            "requires a fresh release-specific database/media checkpoint with passing integrity reports",
        )
        for name in (
            "metadata_sha256",
            "verification_manifest_sha256",
            "media_references_manifest_sha256",
        ):
            token(rp[name], r"[0-9a-f]{64}", name)
        require(
            rp["verification_manifest_sha256"]
            == rp["media_references_manifest_sha256"],
            "release Recovery Point integrity manifests disagree",
        )
        for name in ("database_completed_at", "media_completed_at"):
            completed_at = fresh(rp[name], now)
            require(
                completed_at <= fresh(rp["created_at"], now),
                "release Recovery Point component predates an invalid checkpoint",
            )
    if p["version"] in (7, 8):
        require(
            fresh(p["created_at"], now) >= fresh(rp["created_at"], now),
            "079 plan predates checkpoint",
        )
    if p["version"] in (6, 7, 8):
        require(
            p["approved_candidate_sha"] != p["pre_change_sha"]
            and rp["media_manifest_checksum"] == rp["verification_manifest_sha256"],
            "079 candidate or media verification lineage mismatch",
        )
        for name, minutes in (
            ("created_at", 90),
            ("database_completed_at", 90),
            ("media_completed_at", 30),
        ):
            require(
                now - fresh(rp[name], now) <= timedelta(minutes=minutes),
                "stale 079 checkpoint component",
            )
    job = fields(
        p["validation_job"],
        {
            "id",
            "recovery_point_id",
            "status",
            "mode",
            "limitation_acknowledgment",
            "completed_at",
        },
        "validation job",
    )
    token(job["id"], r"[A-Za-z0-9][A-Za-z0-9_.-]{0,95}", "job ID")
    require(
        job["recovery_point_id"] == rp["id"] and job["status"] == "validated",
        "validation job mismatch",
    )
    require(
        job["mode"] == "metadata_only"
        and job["limitation_acknowledgment"] == "V1_METADATA_ONLY_IS_NOT_A_RESTORE",
        "metadata-only limitation unacknowledged",
    )
    require(
        fresh(job["completed_at"], now) >= fresh(rp["created_at"], now),
        "job predates recovery point",
    )
    inventory = p["expected_fenced_inventory"]
    require(
        type(inventory) is list and 1 <= len(inventory) <= 128,
        "invalid runtime inventory",
    )
    names = set()
    for writer_value in inventory:
        writer = fields(
            writer_value, {"service", "project", "state", "instances"}, "writer"
        )
        token(writer["service"], r"[a-z][a-z0-9-]{0,63}", "writer service")
        require(
            writer["project"] == PROJECT and writer["service"] not in names,
            "foreign/duplicate writer",
        )
        require(
            type(writer["instances"]) is int and 0 <= writer["instances"] <= 128,
            "invalid instance count",
        )
        require(
            (writer["state"] == "stopped" and writer["instances"] == 0)
            or (
                writer["service"] in NON_WRITERS
                and writer["state"] == "running"
                and writer["instances"] > 0
            ),
            "running writer or unclassified peer",
        )
        names.add(writer["service"])
    require(set(profile["writer_services"]) <= names, "incomplete writer coverage")
    rollback = fields(
        p["rollback"],
        {
            "decision_boundary",
            "pre_schema_fallback_sha",
            "after_schema_policy",
            "session_invoice_policy",
            "queue_policy",
            "storage_fence",
            "external_project",
        },
        "rollback",
    )
    require(
        rollback
        == {
            "decision_boundary": "before_schema_change",
            "pre_schema_fallback_sha": p["pre_change_sha"],
            "after_schema_policy": profile["rollback_policy"],
            "session_invoice_policy": "preserve_current_epochs",
            "queue_policy": "preserve_current_queues",
            "storage_fence": "postgres_and_rustfs",
            "external_project": "l4l_excluded",
        },
        "unsafe rollback boundary/policy",
    )
    return {
        "status": "plan_only",
        "plan_sha256": plan_hash,
        "activation_authorized": False,
        "inventory_semantics": "planned_inventory_not_observed",
        "recovery_mode": "forward_only_no_database_restore",
        "restore_status": "untested_not_required_for_forward_only",
    }


def inspect_074_resume_origin(
    plan: Any,
    *,
    marker: bytes,
    prepared: bytes,
    runtime_state: bytes,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Check supplied original records only; this never authorizes a resume.

    The trusted operator must later read these bytes from protected paths under
    its locks and independently verify Git ancestry, current runtime and fences.
    """
    require(
        type(plan) is dict
        and type(plan.get("version")) is int
        and plan["version"] == 4,
        "original 069 inspection requires the review-only 074 plan",
    )
    reviewed_plan = cast(dict[str, Any], plan)
    result = validate_plan(reviewed_plan, now=now)
    original = cast(dict[str, Any], reviewed_plan["resume_from"])

    def read_record(raw: bytes, expected: str, label: str) -> dict[str, Any]:
        require(
            type(raw) is bytes and 0 < len(raw) <= MAX_BYTES, f"invalid {label} bytes"
        )
        require(hashlib.sha256(raw).hexdigest() == expected, f"{label} digest mismatch")
        try:
            value = json.loads(raw, object_pairs_hook=_unique_object)
        except (ValueError, UnicodeError, RecursionError) as exc:
            raise PlanError(f"malformed {label}") from exc
        require(type(value) is dict, f"invalid {label}")
        digest(value)  # Reject non-finite or oversized JSON values.
        return cast(dict[str, Any], value)

    old_marker = read_record(marker, original["marker_sha256"], "original marker")
    old_prepared = read_record(
        prepared, original["prepared_sha256"], "original prepared record"
    )
    snapshot = read_record(
        runtime_state, original["runtime_state_sha256"], "original runtime state"
    )
    old_profile = plan_profile(3)
    require(
        old_marker.get("status") == "activation_in_progress"
        and old_marker.get("target_schema") == old_profile["target_schema"]
        and old_marker.get("pre_change_sha") == reviewed_plan["pre_change_sha"]
        and old_marker.get("plan_sha256") == original["plan_sha256"]
        and old_marker.get("candidate_sha") == original["candidate_sha"]
        and type(old_marker.get("started_at")) is str
        and bool(old_marker["started_at"]),
        "original marker identity mismatch",
    )
    require(
        type(old_prepared.get("plan_version")) is int
        and old_prepared["plan_version"] == 3
        and old_prepared.get("plan_sha256") == original["plan_sha256"]
        and old_prepared.get("target_schema") == old_profile["target_schema"],
        "original prepared plan identity mismatch",
    )
    sources = fields(
        old_prepared.get("sources"),
        {"candidate", "pre_change", "post_schema_fallback"},
        "original prepared sources",
    )
    expected_shas = {
        "candidate": original["candidate_sha"],
        "pre_change": reviewed_plan["pre_change_sha"],
        "post_schema_fallback": old_profile["post_schema_fallback_sha"],
    }
    for role, value in sources.items():
        source = fields(
            value, {"sha", "archive_sha256", "images"}, f"original {role} source"
        )
        require(
            source["sha"] == expected_shas[role], f"original {role} source mismatch"
        )
        token(source["archive_sha256"], r"[0-9a-f]{64}", f"original {role} archive")
        images = fields(
            source["images"],
            set(old_profile["image_sets"][role]),
            f"original {role} images",
        )
        for image in images.values():
            token(image, r"sha256:[0-9a-f]{64}", f"original {role} image")

    db = snapshot.get("db")
    token(db, r"[0-9a-f]{64}", "original database container")
    listener = cast(dict[str, Any], snapshot.get("listener"))
    require(
        type(listener) is dict
        and {"effective", "source", "sourcefile", "auto_override", "published_ports"}
        <= set(listener)
        and all(
            type(listener[key]) is str for key in ("effective", "source", "sourcefile")
        )
        and listener["source"] != "command line"
        and (
            type(listener["auto_override"]) is str
            if listener["sourcefile"].endswith("/postgresql.auto.conf")
            else listener["auto_override"] is None
        )
        and type(listener["published_ports"]) is dict,
        "original listener snapshot is incomplete",
    )
    containers = cast(list[Any], snapshot.get("containers"))
    require(
        type(containers) is list and 1 <= len(containers) <= 128,
        "invalid original containers",
    )
    identities = set()
    databases = []
    for value in containers:
        require(type(value) is dict, "invalid original container")
        container = cast(dict[str, Any], value)
        token(container.get("id"), r"[0-9a-f]{64}", "original container ID")
        token(
            container.get("service"),
            r"[a-z][a-z0-9-]{0,63}",
            "original container service",
        )
        require(
            container["id"] not in identities
            and type(container.get("running")) is bool
            and type(container.get("restart_policy")) is dict,
            "original container snapshot is incomplete or duplicated",
        )
        identities.add(container["id"])
        if container["service"] == "db":
            databases.append(container)
    require(
        len(databases) == 1
        and databases[0]["id"] == db
        and databases[0]["running"] is True,
        "original database snapshot mismatch",
    )
    return {
        "status": "review_only_supplied_original_records_match",
        "plan_sha256": result["plan_sha256"],
        "activation_authorized": False,
        "record_provenance_verified": False,
        "source_ancestry_verified": False,
        "live_runtime_verified": False,
        "writer_fence_verified": False,
        "fallback_qualified": False,
        "real_product_preservation_verified": False,
    }


def validate_evidence(
    plan: Any, receipt: Any, artifacts: dict[str, bytes], *, now: datetime | None = None
) -> dict[str, Any]:
    """Validate isolated-runner outputs, not generic operator attestations.

    Artifact keys are opaque names, never filesystem paths to open or execute.
    Every output is JSON with shared binding fields and check-specific observations.
    """
    now = now or datetime.now(timezone.utc)
    result = validate_plan(plan, now=now)
    require(
        plan["version"] != 6,
        "local 079 observations are not qualified release evidence",
    )
    profile = plan_profile(plan["version"])
    digest(receipt)
    r = fields(
        receipt,
        {
            "version",
            "runner",
            "isolation",
            "rehearsal_project",
            "completed_at",
            "plan_sha256",
            "source_images_sha256",
            "outputs",
        },
        "receipt",
    )
    require(
        type(r["version"]) is int and r["version"] == 1, "unsupported receipt version"
    )
    require(
        r["runner"] == profile["runner"]
        and r["isolation"]
        == ("disposable_docker" if plan["version"] in (7, 8) else "disposable_compose"),
        "not an isolated runner",
    )
    token(
        r["rehearsal_project"],
        r"recovery-rehearsal-[a-z0-9][a-z0-9-]{0,47}",
        "isolated rehearsal project",
    )
    completed = fresh(r["completed_at"], now)
    require(completed >= fresh(plan["created_at"], now), "receipt predates plan")
    require(
        r["plan_sha256"] == result["plan_sha256"]
        and r["source_images_sha256"] == digest(plan["source_images"]),
        "receipt plan/image mismatch",
    )
    required_checks = checks_for_version(plan["version"])
    outputs = fields(r["outputs"], required_checks, "runner outputs")
    require(
        type(artifacts) is dict and set(artifacts) == required_checks,
        "missing/extra runner artifacts",
    )
    require(
        all(type(v) is bytes and len(v) <= MAX_BYTES for v in artifacts.values()),
        "invalid/oversize artifact",
    )
    require(
        sum(map(len, artifacts.values())) <= MAX_BYTES * 2,
        "artifact total exceeds limit",
    )
    observations: dict[str, Any] = {}
    for check in sorted(required_checks):
        token(outputs[check], r"[0-9a-f]{64}", "output checksum")
        raw = artifacts[check]
        require(
            hashlib.sha256(raw).hexdigest() == outputs[check],
            "output checksum mismatch",
        )
        try:
            output = json.loads(raw, object_pairs_hook=_unique_object)
        except (ValueError, UnicodeError, RecursionError) as exc:
            raise PlanError("malformed runner output") from exc
        fields(
            output,
            {
                "check",
                "plan_sha256",
                "source_images_sha256",
                "exit_code",
                "observations",
            },
            "runner output",
        )
        require(
            output["check"] == check
            and output["plan_sha256"] == r["plan_sha256"]
            and output["source_images_sha256"] == r["source_images_sha256"],
            "output binding mismatch",
        )
        require(
            type(output["exit_code"]) is int and output["exit_code"] == 0,
            "runner check failed",
        )
        observations[check] = output["observations"]
    if "writer_fence" in required_checks:
        fence = observations.get("writer_fence")
        require(type(fence) is dict, "writer_fence: missing captured facts")
        fence = dict(cast(dict[str, Any], fence))
        facts = fence.pop("captured_container_facts", None)
        captured_at = fence.pop("captured_at", None)
        require(
            fresh(plan["created_at"], now) <= fresh(captured_at, now) <= completed,
            "capture outside rehearsal window",
        )
        _validate_container_facts(
            facts,
            r["rehearsal_project"],
            {row["service"] for row in plan["expected_fenced_inventory"]},
        )
        observations["writer_fence"] = fence
    expected = {
        "writer_fence": {
            "expected_inventory_sha256": digest(plan["expected_fenced_inventory"]),
            "active_database_writers": 0,
            "active_storage_writers": 0,
            "active_network_writer_peers": 0,
            "stop_scope": "rehearsal_project_network_peers",
            "docker_operation_scope": "project_only",
            "external_project": "l4l_excluded",
        },
        "maintenance": {
            "public_http_status": 503,
            "auth_http_status": 503,
            "api_http_status": 503,
        },
        "migration": {
            "from": profile["pre_schema"],
            "to": profile["target_schema"],
            "registry_version": profile["registry_version"],
        },
        "application_fallback": {
            "release_sha": (
                plan["approved_candidate_sha"]
                if plan["version"] == 5
                else profile["post_schema_fallback_sha"]
            ),
            "schema": profile["target_schema"],
            "registry_version": profile["registry_version"],
            "restricted_request_status": 403,
        },
        "security": {
            "revoked_session_status": 401,
            "revoked_invoice_status": 401,
            "restricted_request_status": 403,
        },
    }
    if plan["version"] >= 3:
        expected["security"]["low_stock_ungranted_status"] = 403
    if plan["version"] in (7, 8):
        expected = {
            "migration": {
                "chain": list(profile["migration_chain"]),
                "single_transaction_head": profile["target_schema"],
            },
            "maintenance": {
                "before": [503] * 3,
                "outage": [503] * 3,
                "restored_private": [503] * 3,
            },
            "resume": {
                "unavailable_auth": 503,
                "active_peers": ["api", "db", "ingress"],
                "schema": profile["target_schema"],
                "candidate_sha": plan["approved_candidate_sha"],
            },
            "service_restoration": {
                "ready": 200,
                "anonymous_catalogue": 401,
                "public_content": 200,
                "advancing_workers": ["maintenance", "media", "notification"],
                "schema": profile["target_schema"],
            },
        }
    if plan["version"] == 5:
        expected = {"migration": expected["migration"]}
    # Canonical JSON comparison distinguishes true from 1 and false from 0.
    for check, expected_output in expected.items():
        require(
            digest(observations[check]) == digest(expected_output),
            f"{check}: observations failed",
        )
    if DATA_PRESERVATION_CHECK in required_checks:
        if plan["version"] == 8:
            _validate_080_data_preservation(observations[DATA_PRESERVATION_CHECK])
        elif plan["version"] == 7:
            _validate_079_data_preservation(observations[DATA_PRESERVATION_CHECK])
        elif plan["version"] == 5:
            _validate_077_data_preservation(observations[DATA_PRESERVATION_CHECK])
        else:
            _validate_data_preservation(observations[DATA_PRESERVATION_CHECK])
    if plan["version"] == 4:
        preservation = {
            "check": "074_unchanged_rows_synthetic_review",
            "plan_sha256": result["plan_sha256"],
            "source_images_sha256": digest(plan["source_images"]),
            "observations": observations["post_069_preservation"],
        }
        inspect_074_preservation_measurements(
            plan, json.dumps(preservation).encode(), now=now
        )
        promotion = fields(
            observations["promotion_fallback"],
            {"legacy_072", "consent_fallback"},
            "promotion fallback",
        )
        inspect_074_legacy_072_review(
            plan, json.dumps(promotion["legacy_072"]).encode(), now=now
        )
        inspect_074_consent_fallback_review(
            plan, json.dumps(promotion["consent_fallback"]).encode(), now=now
        )
        inspect_074_service_startup(
            plan, observations["service_startup"], now=completed
        )
    return {
        **result,
        "evidence_status": "validated_isolated_outputs",
        "receipt_sha256": digest(receipt),
        "provenance": "caller_must_authenticate_runner",
    }


def _validate_080_data_preservation(value: Any) -> None:
    proof = fields(
        value,
        {
            "original",
            "restored",
            "at_080",
            "after_outage",
            "after_restart",
            "media_sha256",
            "restored_media_sha256",
        },
        "080 proof",
    )
    token(proof["media_sha256"], r"[0-9a-f]{64}", "fixture media digest")
    require(
        proof["media_sha256"] == proof["restored_media_sha256"], "080 media mismatch"
    )
    tables = {
        "audit_events",
        "meta_facebook_publication_attempts",
        "orders",
        "media_assets",
        "legacy_buyer",
    }
    tables.update(
        "whatsapp_" + suffix
        for suffix in (
            "conversations",
            "buyer_links",
            "link_challenges",
            "consents",
            "actions",
            "inbound_events",
            "checkout_intents",
            "order_attributions",
            "messages",
            "outbox",
            "campaigns",
            "campaign_recipients",
        )
    )
    original = fields(proof["original"], tables, "079 baseline")
    require(digest(proof["restored"]) == digest(original), "079 restore drift")
    current = fields(
        proof["at_080"], tables | {"incomplete_buyer", "staff_guard"}, "080 rows"
    )
    require(current["staff_guard"] is True, "080 staff protection")
    for name in tables | {"incomplete_buyer"}:
        row = fields(current[name], {"count", "sha256"}, "080 row")
        require(
            type(row["count"]) is int
            and row["count"] == (2 if name == "whatsapp_outbox" else 1),
            "080 row count",
        )
        token(row["sha256"], r"[0-9a-f]{64}", "080 row digest")
        if name in tables:
            require(digest(original[name]) == digest(row), "080 migration drift")
    for key in ("after_outage", "after_restart"):
        require(digest(proof[key]) == digest(current), "080 recovery drift")


def _validate_079_data_preservation(value: Any) -> None:
    legacy = {
        "audit_events",
        "meta_facebook_publication_attempts",
        "orders",
        "media_assets",
    }
    tables = legacy | {
        "whatsapp_" + table
        for table in (
            "conversations",
            "buyer_links",
            "link_challenges",
            "consents",
            "actions",
            "inbound_events",
            "checkout_intents",
            "order_attributions",
            "messages",
            "outbox",
            "campaigns",
            "campaign_recipients",
        )
    }
    proof = fields(
        value,
        {
            "original",
            "restored",
            "at_078",
            "at_079",
            "after_outage",
            "after_restart",
            "media_sha256",
            "restored_media_sha256",
        },
        "079 proof",
    )
    token(proof["media_sha256"], r"[0-9a-f]{64}", "fixture media digest")
    require(
        proof["media_sha256"] == proof["restored_media_sha256"], "079 media mismatch"
    )
    reference = fields(proof["at_078"], tables, "078 rows")
    for table, row in reference.items():
        fields(row, {"count", "sha256"}, "079 row")
        require(
            type(row["count"]) is int
            and row["count"] == (2 if table == "whatsapp_outbox" else 1),
            "079 unexpected row count",
        )
        token(row["sha256"], r"[0-9a-f]{64}", "079 row digest")
    for key in ("original", "restored"):
        require(
            digest(proof[key]) == digest({table: reference[table] for table in legacy}),
            "077 restore or migration drift",
        )
    for key in ("at_079", "after_outage", "after_restart"):
        require(
            digest(proof[key]) == digest(reference), "079 receipt or recovery drift"
        )


def _validate_077_data_preservation(value: Any) -> None:
    """Require measured backfill, append-only retention and safe re-upgrade."""
    observed = fields(
        value,
        {
            "legacy_publication_count",
            "initial_attempt_count",
            "initial_backfill_exact",
            "attempt_count_after_reupgrade",
            "retry_attempt_count_after_reupgrade",
            "legacy_ids_sha256",
            "migrated_legacy_ids_sha256",
            "legacy_rows_before_sha256",
            "legacy_rows_after_sha256",
            "attempts_after_upgrade_sha256",
            "attempts_after_downgrade_sha256",
            "attempts_after_reupgrade_sha256",
            "source_rows_preserved",
            "retry_attempt_preserved",
            "foreign_keys_valid",
            "constraints_valid",
            "indexes_valid",
            "reupgrade_idempotent",
        },
        "077 data preservation",
    )
    for name in (
        "legacy_publication_count",
        "initial_attempt_count",
        "attempt_count_after_reupgrade",
        "retry_attempt_count_after_reupgrade",
    ):
        require(type(observed[name]) is int and observed[name] >= 0, "invalid " + name)
    require(
        observed["legacy_publication_count"] >= 3
        and observed["initial_attempt_count"] == observed["legacy_publication_count"]
        and observed["attempt_count_after_reupgrade"]
        == observed["initial_attempt_count"] + 1
        and observed["retry_attempt_count_after_reupgrade"] == 1,
        "077 rehearsal did not preserve legacy rows and a post-migration retry",
    )
    for name in (
        "legacy_ids_sha256",
        "migrated_legacy_ids_sha256",
        "legacy_rows_before_sha256",
        "legacy_rows_after_sha256",
        "attempts_after_upgrade_sha256",
        "attempts_after_downgrade_sha256",
        "attempts_after_reupgrade_sha256",
    ):
        token(observed[name], r"[0-9a-f]{64}", name)
    require(
        observed["legacy_ids_sha256"] == observed["migrated_legacy_ids_sha256"]
        and observed["legacy_rows_before_sha256"]
        == observed["legacy_rows_after_sha256"]
        and observed["attempts_after_upgrade_sha256"]
        == observed["attempts_after_downgrade_sha256"]
        == observed["attempts_after_reupgrade_sha256"],
        "077 changed pre-existing publication or attempt audit data",
    )
    for name in (
        "initial_backfill_exact",
        "source_rows_preserved",
        "retry_attempt_preserved",
        "foreign_keys_valid",
        "constraints_valid",
        "indexes_valid",
        "reupgrade_idempotent",
    ):
        require(observed[name] is True, "077 preservation check failed: " + name)


def _validate_data_preservation(value: Any) -> None:
    """Require measured per-migration row retention and fallback equality."""
    observed = fields(
        value,
        {
            "preexisting_rows",
            "credential_account",
            "low_stock_rows",
            "candidate_fallback",
        },
        "data_preservation",
    )
    preexisting = fields(
        observed["preexisting_rows"],
        {
            "pre_058_sha256",
            "post_059_sha256",
            "unchanged_at_059",
            "058_table_manifest_sha256",
            "059_table_manifest_sha256",
            "058_sequence_manifest_sha256",
            "059_sequence_manifest_sha256",
            "058_sequence_count",
            "059_sequence_count",
            "059_sequences_nonregressing",
            "observed_later_revisions",
            "later_revision_sha256",
            "later_revision_evidence",
            "legacy_table_count",
            "legacy_row_count",
            "pending_sms",
            "invoice_version",
            "access_version",
            "auth_account_sha256_after_alembic",
        },
        "preexisting_rows",
    )
    migration_revisions = [
        "060_sales_reporting_targets",
        "061_internal_capabilities",
        "062_order_activity",
        "063_inventory_ledger",
        "064_inventory_workflows",
        "065_physical_returns",
        "066_customer_pricing",
        "067_catalog_change_plans",
        "068_internal_tasks",
        "069_staff_low_stock_alerts",
    ]
    token(preexisting["pre_058_sha256"], r"[0-9a-f]{64}", "pre-058 row digest")
    token(preexisting["post_059_sha256"], r"[0-9a-f]{64}", "post-059 row digest")
    token(
        preexisting["auth_account_sha256_after_alembic"],
        r"[0-9a-f]{64}",
        "Better Auth account digest after Alembic",
    )
    require(
        preexisting["unchanged_at_059"] is True
        and preexisting["pre_058_sha256"] == preexisting["post_059_sha256"],
        "058 rows changed during the first migration",
    )
    for key in (
        "058_table_manifest_sha256",
        "059_table_manifest_sha256",
        "058_sequence_manifest_sha256",
        "059_sequence_manifest_sha256",
    ):
        token(preexisting[key], r"[0-9a-f]{64}", key)
    require(
        preexisting["058_table_manifest_sha256"]
        == preexisting["059_table_manifest_sha256"],
        "058 table/column/row manifest changed during 059",
    )
    require(
        preexisting["059_sequences_nonregressing"] is True
        and type(preexisting["058_sequence_count"]) is int
        and preexisting["058_sequence_count"] >= 0
        and type(preexisting["059_sequence_count"]) is int
        and preexisting["059_sequence_count"] >= preexisting["058_sequence_count"],
        "058 sequence state regressed during 059",
    )
    require(
        preexisting["observed_later_revisions"] == migration_revisions,
        "row preservation was not checked at every later migration",
    )
    revision_hashes = fields(
        preexisting["later_revision_sha256"],
        set(migration_revisions),
        "later revision row digests",
    )
    for revision, checksum in revision_hashes.items():
        token(checksum, r"[0-9a-f]{64}", revision + " row digest")
    revision_evidence = fields(
        preexisting["later_revision_evidence"],
        set(migration_revisions),
        "per-revision preservation evidence",
    )
    for revision, value in revision_evidence.items():
        evidence = fields(
            value,
            {
                "before_rows_sha256",
                "after_rows_sha256",
                "before_table_manifest_sha256",
                "after_table_manifest_sha256",
                "preexisting_table_count",
                "preexisting_row_count",
                "sequences_before_sha256",
                "preexisting_sequences_after_sha256",
                "preexisting_sequence_count",
                "sequence_count_after",
                "sequences_nonregressing",
                "preexisting_rows_preserved",
            },
            revision + " preservation evidence",
        )
        for key in (
            "before_rows_sha256",
            "after_rows_sha256",
            "before_table_manifest_sha256",
            "after_table_manifest_sha256",
            "sequences_before_sha256",
            "preexisting_sequences_after_sha256",
        ):
            token(evidence[key], r"[0-9a-f]{64}", revision + " " + key)
        require(
            evidence["preexisting_rows_preserved"] is True
            and evidence["before_rows_sha256"] == evidence["after_rows_sha256"]
            and evidence["before_table_manifest_sha256"]
            == evidence["after_table_manifest_sha256"]
            and revision_hashes[revision] == evidence["after_rows_sha256"],
            revision + " changed pre-existing rows or their manifest",
        )
        require(
            evidence["sequences_nonregressing"] is True
            and type(evidence["preexisting_table_count"]) is int
            and evidence["preexisting_table_count"] > 0
            and type(evidence["preexisting_row_count"]) is int
            and evidence["preexisting_row_count"] >= 0
            and type(evidence["preexisting_sequence_count"]) is int
            and evidence["preexisting_sequence_count"] >= 0
            and type(evidence["sequence_count_after"]) is int
            and evidence["sequence_count_after"]
            >= evidence["preexisting_sequence_count"],
            revision + " sequence or table coverage was not preserved",
        )
    require(
        type(preexisting["legacy_table_count"]) is int
        and preexisting["legacy_table_count"] > 0
        and type(preexisting["legacy_row_count"]) is int
        and preexisting["legacy_row_count"] >= 0
        and digest(
            {
                "pending_sms": preexisting["pending_sms"],
                "invoice_version": preexisting["invoice_version"],
                "access_version": preexisting["access_version"],
            }
        )
        == digest({"pending_sms": 1, "invoice_version": 7, "access_version": 9}),
        "synthetic pre-existing row fixtures were missing or changed",
    )
    credential_account = fields(
        observed["credential_account"],
        {
            "seeded_before_alembic_sha256",
            "after_alembic_sha256",
            "after_auth_migrate_sha256",
            "after_fallback_sha256",
            "preserved",
        },
        "Better Auth credential account preservation",
    )
    account_hashes = (
        credential_account["seeded_before_alembic_sha256"],
        credential_account["after_alembic_sha256"],
        credential_account["after_auth_migrate_sha256"],
        credential_account["after_fallback_sha256"],
    )
    for checksum in account_hashes:
        token(checksum, r"[0-9a-f]{64}", "Better Auth account digest")
    require(
        credential_account["preserved"] is True and len(set(account_hashes)) == 1,
        "Better Auth credential account changed across Alembic, auth:migrate or fallback",
    )
    low_stock = fields(
        observed["low_stock_rows"],
        {"config", "recipients", "inventory_commands", "episodes", "deliveries"},
        "low-stock preserved rows",
    )
    require(
        digest(low_stock)
        == digest(
            {
                "config": 1,
                "recipients": 1,
                "inventory_commands": 1,
                "episodes": 1,
                "deliveries": 1,
            }
        ),
        "synthetic low-stock state was incomplete before fallback",
    )
    candidate_fallback = fields(
        observed["candidate_fallback"],
        {
            "candidate_after_http_sha256",
            "fallback_before_http_sha256",
            "unchanged_after_http",
        },
        "candidate/fallback row comparison",
    )
    token(
        candidate_fallback["candidate_after_http_sha256"],
        r"[0-9a-f]{64}",
        "candidate post-HTTP row digest",
    )
    token(
        candidate_fallback["fallback_before_http_sha256"],
        r"[0-9a-f]{64}",
        "fallback pre-HTTP row digest",
    )
    require(
        candidate_fallback["unchanged_after_http"] is True
        and candidate_fallback["candidate_after_http_sha256"]
        == candidate_fallback["fallback_before_http_sha256"],
        "compatible fallback changed persisted rows",
    )


def _unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        require(key not in result, "duplicate JSON key")
        result[key] = value
    return result


def inspect_074_service_startup(
    plan: Any, observed: Any, *, now: datetime | None = None
) -> dict[str, Any]:
    """Validate measured release-set startup; live activation remains separate."""
    now = now or datetime.now(timezone.utc)
    result = validate_plan(plan, now=now)
    require(plan["version"] == 4, "074 startup inspection requires profile 4")
    roles = fields(observed, {"candidate", "post_schema_fallback"}, "startup roles")
    services = {
        "app",
        "auth-service",
        "nginx",
        "auth-migrate",
        "rustfs-init",
        "worker",
        "worker-media",
        "worker-maintenance",
    }
    groups = {
        "worker": "notification",
        "worker-media": "media",
        "worker-maintenance": "maintenance",
    }
    for role, value in roles.items():
        record = fields(
            value,
            {
                "images",
                "source_sha",
                "observations",
                "auth_container_started",
                "auth_migration_exit_code",
                "storage_init_exit_code",
                "workers",
            },
            "startup role",
        )
        sha = (
            plan["approved_candidate_sha"]
            if role == "candidate"
            else plan["post_schema_fallback_sha"]
        )
        require(record["source_sha"] == sha, "startup source mismatch")
        images = fields(record["images"], services, "startup images")
        require(
            images == {name: plan["source_images"][role][name] for name in services},
            "startup image mismatch",
        )
        require(
            record["auth_container_started"] is True, "auth runtime was not started"
        )
        for name in ("auth_migration_exit_code", "storage_init_exit_code"):
            require(
                type(record[name]) is int and record[name] == 0,
                "startup one-off failed",
            )
        workers = fields(record["workers"], set(groups), "startup workers")
        for service, group in groups.items():
            worker = fields(
                workers[service],
                {
                    "group",
                    "first_heartbeat",
                    "second_heartbeat",
                    "image",
                    "restart_count",
                },
                "startup worker",
            )
            require(
                worker["group"] == group and worker["image"] == images[service],
                "worker identity mismatch",
            )
            require(
                type(worker["restart_count"]) is int and worker["restart_count"] == 0,
                "worker restarted",
            )
            first = fresh(worker["first_heartbeat"], now)
            second = fresh(worker["second_heartbeat"], now)
            require(
                fresh(plan["created_at"], now) <= first < second <= now,
                "worker heartbeat did not advance in this run",
            )
        http = fields(record["observations"], {"requests", "scope"}, "startup HTTP")
        require(
            http["scope"]
            == "startup_readiness_static_assets_and_unauthenticated_edge_only",
            "startup HTTP scope mismatch",
        )
        requests = http["requests"]
        require(
            type(requests) is list and len(requests) == 14,
            "startup HTTP coverage incomplete",
        )
        by_probe = {}
        for item in requests:
            require(
                type(item) is dict and type(item.get("probe")) is str,
                "invalid startup request",
            )
            item = cast(dict[str, Any], item)
            require(item["probe"] not in by_probe, "duplicate startup request")
            by_probe[item["probe"]] = item
        for probe in ("auth_ready", "backend_ready"):
            row = fields(
                by_probe.get(probe), {"probe", "status", "release"}, "readiness request"
            )
            require(
                type(row["status"]) is int
                and row["status"] == 200
                and row["release"] == sha,
                "startup release/readiness failed",
            )
        for probe, status in (
            ("/api/auth/jwks", 200),
            ("/api/v1/health/ready", 200),
            ("/api/v1/admin/orders", 401),
        ):
            row = fields(by_probe.get(probe), {"probe", "status"}, "edge request")
            require(
                type(row["status"]) is int and row["status"] == status,
                "edge auth/routing failed",
            )
        assets = set(by_probe) - {
            "auth_ready",
            "backend_ready",
            "/api/auth/jwks",
            "/api/v1/health/ready",
            "/api/v1/admin/orders",
        }
        roots = {name[:-1] for name in assets if name.endswith("/")}
        require(len(roots) == 3, "three portal roots required")
        base = min(roots, key=len)
        token(base, r"[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?", "portal domain")
        require(
            roots == {base, "admin." + base, "superadmin." + base},
            "portal domain set mismatch",
        )
        require(
            assets
            == {
                host + path
                for host in roots
                for path in ("/", "/manifest.webmanifest", "/sw.js")
            },
            "portal asset coverage incomplete",
        )
        for probe in assets:
            row = fields(
                by_probe[probe], {"probe", "status", "sha256"}, "portal request"
            )
            require(
                type(row["status"]) is int and row["status"] == 200,
                "portal asset failed",
            )
            token(row["sha256"], r"[0-9a-f]{64}", "portal asset checksum")
    return {
        "plan_sha256": result["plan_sha256"],
        "status": "validated_isolated_service_startup",
        "activation_authorized": False,
        "scope": "startup_and_worker_liveness_only",
    }


def inspect_074_preservation_measurements(
    plan: Any, artifact: bytes, *, now: datetime | None = None
) -> dict[str, Any]:
    """Check a plan-bound synthetic supplement; never qualify a 074 receipt.

    The 072 migration intentionally changes two legacy promotion tables. Their
    content and consent/fallback behavior need separate evidence; this narrow
    check covers the other pre-existing rows and synthetic catalog references.
    """
    result = validate_plan(plan, now=now)
    require(plan["version"] == 4, "074 preservation inspection requires profile 4")
    require(
        type(artifact) is bytes and len(artifact) <= MAX_BYTES,
        "invalid preservation artifact",
    )
    try:
        payload = json.loads(artifact, object_pairs_hook=_unique_object)
    except (ValueError, UnicodeError, RecursionError) as exc:
        raise PlanError("malformed preservation artifact") from exc
    envelope = fields(
        payload,
        {"check", "plan_sha256", "source_images_sha256", "observations"},
        "074 preservation artifact",
    )
    require(
        envelope["check"] == "074_unchanged_rows_synthetic_review"
        and envelope["plan_sha256"] == result["plan_sha256"]
        and envelope["source_images_sha256"] == digest(plan["source_images"]),
        "074 preservation plan/image binding mismatch",
    )
    observed = fields(
        envelope["observations"],
        {"revision_order", "revisions"},
        "074 preservation observations",
    )
    revisions = list(MIGRATION_CHAIN_058_TO_074[-5:])
    require(
        observed["revision_order"] == revisions,
        "074 preservation revision order mismatch",
    )
    records = fields(
        observed["revisions"], set(revisions), "074 preservation revisions"
    )
    record_fields = {
        "excluded_tables",
        "preexisting_table_count",
        "compared_table_count",
        "preexisting_row_count",
        "compared_row_count",
        "preexisting_sequence_count",
        "sequence_count_after",
        "sequences_nonregressing",
        "before_rows_sha256",
        "after_rows_sha256",
        "before_manifest_sha256",
        "after_manifest_sha256",
        "before_sequence_sha256",
        "after_sequence_sha256",
        "sequence_values_before",
        "sequence_values_after",
        "product_count_before",
        "product_count_after",
        "product_ids_before_sha256",
        "product_ids_after_sha256",
        "order_refs_count_before",
        "order_refs_count_after",
        "order_refs_before_sha256",
        "order_refs_after_sha256",
    }
    for revision in revisions:
        measurement = fields(
            records[revision], record_fields, revision + " measurements"
        )
        excluded = ["rehearsal_074_guard"]
        if revision == "072_promotion_approvals":
            excluded = ["campaign_jobs", "rehearsal_074_guard", "system_settings"]
        require(
            measurement["excluded_tables"] == excluded,
            revision + " excluded table coverage mismatch",
        )
        for key in (
            "preexisting_table_count",
            "compared_table_count",
            "preexisting_row_count",
            "compared_row_count",
            "preexisting_sequence_count",
            "sequence_count_after",
            "product_count_before",
            "product_count_after",
            "order_refs_count_before",
            "order_refs_count_after",
        ):
            require(
                type(measurement[key]) is int and measurement[key] >= 0,
                revision + " invalid count",
            )
        require(
            measurement["compared_table_count"] > 0
            and measurement["preexisting_table_count"]
            == measurement["compared_table_count"] + len(excluded)
            and measurement["preexisting_row_count"]
            >= measurement["compared_row_count"]
            and measurement["preexisting_sequence_count"] > 0
            and measurement["sequence_count_after"]
            >= measurement["preexisting_sequence_count"]
            and measurement["sequences_nonregressing"] is True,
            revision + " incomplete table or sequence coverage",
        )
        for key in (
            "before_rows_sha256",
            "after_rows_sha256",
            "before_manifest_sha256",
            "after_manifest_sha256",
            "before_sequence_sha256",
            "after_sequence_sha256",
            "product_ids_before_sha256",
            "product_ids_after_sha256",
            "order_refs_before_sha256",
            "order_refs_after_sha256",
        ):
            token(measurement[key], r"[0-9a-f]{64}", revision + " " + key)
        before_sequences = measurement["sequence_values_before"]
        after_sequences = measurement["sequence_values_after"]
        require(
            type(before_sequences) is dict
            and type(after_sequences) is dict
            and set(before_sequences) == set(after_sequences)
            and len(before_sequences) == measurement["preexisting_sequence_count"],
            revision + " sequence values do not match coverage",
        )
        for name, previous in before_sequences.items():
            token(name, r"public\.[A-Za-z_][A-Za-z0-9_]{0,62}", "sequence name")
            current = after_sequences[name]
            require(
                (previous is None or type(previous) is int)
                and (current is None or type(current) is int),
                revision + " invalid sequence value",
            )
            if previous is not None:
                require(
                    current is not None and cast(int, current) >= cast(int, previous),
                    revision + " sequence regressed",
                )
        require(
            digest(before_sequences) == measurement["before_sequence_sha256"]
            and digest(after_sequences) == measurement["after_sequence_sha256"],
            revision + " sequence digest mismatch",
        )
        require(
            measurement["before_rows_sha256"] == measurement["after_rows_sha256"]
            and measurement["before_manifest_sha256"]
            == measurement["after_manifest_sha256"]
            and measurement["product_count_before"] > 0
            and measurement["product_count_before"]
            == measurement["product_count_after"]
            and measurement["product_ids_before_sha256"]
            == measurement["product_ids_after_sha256"]
            and measurement["order_refs_count_before"] > 0
            and measurement["order_refs_count_before"]
            == measurement["order_refs_count_after"]
            and measurement["order_refs_before_sha256"]
            == measurement["order_refs_after_sha256"],
            revision + " unchanged rows or synthetic product references differ",
        )
    return {
        "status": "review_only_synthetic_preservation_measurements",
        "activation_authorized": False,
        "receipt_qualified": False,
        "plan_sha256": result["plan_sha256"],
        "source_images_sha256": digest(plan["source_images"]),
        "artifact_sha256": hashlib.sha256(artifact).hexdigest(),
        "scope": "unchanged_rows_and_synthetic_product_references_only",
        "provenance": "caller_must_authenticate_runner",
    }


def _read_074_synthetic_review(
    plan: Any, artifact: bytes, check: str, now: datetime | None
) -> tuple[dict[str, Any], dict[str, Any]]:
    result = validate_plan(plan, now=now)
    require(plan["version"] == 4, "synthetic review requires profile 4")
    require(
        type(artifact) is bytes and len(artifact) <= MAX_BYTES,
        "invalid review artifact",
    )
    try:
        payload = json.loads(artifact, object_pairs_hook=_unique_object)
    except (ValueError, UnicodeError, RecursionError) as exc:
        raise PlanError("malformed review artifact") from exc
    envelope = fields(
        payload,
        {
            "check",
            "plan_sha256",
            "source_images_sha256",
            "candidate_sha",
            "fallback_sha",
            "candidate_image",
            "fallback_image",
            "migration_image",
            "observations",
        },
        "synthetic review artifact",
    )
    require(
        envelope["check"] == check
        and envelope["plan_sha256"] == result["plan_sha256"]
        and envelope["source_images_sha256"] == digest(plan["source_images"])
        and envelope["candidate_sha"] == plan["approved_candidate_sha"]
        and envelope["fallback_sha"] == plan["post_schema_fallback_sha"]
        and envelope["candidate_image"] == plan["source_images"]["candidate"]["app"]
        and envelope["fallback_image"]
        == plan["source_images"]["post_schema_fallback"]["app"]
        and envelope["migration_image"]
        == plan["source_images"]["candidate"]["migrate"],
        "synthetic review plan/source/image binding mismatch",
    )
    return result, envelope


def _synthetic_review_result(
    result: dict[str, Any], artifact: bytes, scope: str
) -> dict[str, Any]:
    return {
        "status": "review_only_synthetic_measurements",
        "activation_authorized": False,
        "receipt_qualified": False,
        "plan_sha256": result["plan_sha256"],
        "artifact_sha256": hashlib.sha256(artifact).hexdigest(),
        "scope": scope,
        "provenance": "caller_must_authenticate_runner",
    }


def inspect_074_legacy_072_review(
    plan: Any, artifact: bytes, *, now: datetime | None = None
) -> dict[str, Any]:
    """Validate normalized synthetic 072 changes; this never qualifies a receipt."""
    result, envelope = _read_074_synthetic_review(
        plan, artifact, "074_legacy_072_synthetic_review", now
    )
    observed = fields(
        envelope["observations"],
        {"banner", "settings", "snapshot_ids", "jobs", "workflow"},
        "072 observations",
    )
    banner = fields(
        observed["banner"],
        {
            "active_before",
            "active_after",
            "expected_snapshot_sha256",
            "actual_snapshot_sha256",
        },
        "072 banner",
    )
    for key in ("expected_snapshot_sha256", "actual_snapshot_sha256"):
        token(banner[key], r"[0-9a-f]{64}", "072 banner digest")
    require(
        banner["active_before"] is True
        and banner["active_after"] is False
        and banner["expected_snapshot_sha256"] == banner["actual_snapshot_sha256"],
        "072 banner snapshot or disposition mismatch",
    )
    settings = fields(
        observed["settings"],
        {
            "count_before",
            "count_after",
            "unchanged_before_sha256",
            "unchanged_after_sha256",
        },
        "072 settings",
    )
    require(
        type(settings["count_before"]) is int
        and settings["count_before"] >= 4
        and type(settings["count_after"]) is int
        and settings["count_before"] == settings["count_after"],
        "072 settings coverage mismatch",
    )
    for key in ("unchanged_before_sha256", "unchanged_after_sha256"):
        token(settings[key], r"[0-9a-f]{64}", "072 settings digest")
    require(
        settings["unchanged_before_sha256"] == settings["unchanged_after_sha256"],
        "072 unrelated settings changed",
    )
    require(
        observed["snapshot_ids"] == ["synthetic-processing", "synthetic-queued"],
        "072 snapshot coverage mismatch",
    )
    jobs = fields(
        observed["jobs"],
        {"synthetic-queued", "synthetic-processing", "synthetic-completed"},
        "072 jobs",
    )
    for key, original_status in (
        ("synthetic-queued", "queued"),
        ("synthetic-processing", "processing"),
        ("synthetic-completed", "completed"),
    ):
        job = fields(
            jobs[key],
            {
                "status_before",
                "status_after",
                "before_full_sha256",
                "after_full_sha256",
                "snapshot_sha256",
                "before_unchanged_sha256",
                "after_unchanged_sha256",
                "locked_until_after_is_null",
                "lock_token_after_is_null",
                "expected_error_after",
                "completed_at_after",
                "revision_id_after_is_null",
            },
            "072 job",
        )
        for name in (
            "before_full_sha256",
            "after_full_sha256",
            "before_unchanged_sha256",
            "after_unchanged_sha256",
        ):
            token(job[name], r"[0-9a-f]{64}", "072 job digest")
        require(
            all(
                type(job[name]) is bool
                for name in (
                    "locked_until_after_is_null",
                    "lock_token_after_is_null",
                    "expected_error_after",
                    "revision_id_after_is_null",
                )
            ),
            "072 normalized job fields must be boolean",
        )
        require(
            job["status_before"] == original_status
            and job["revision_id_after_is_null"] is True
            and job["before_unchanged_sha256"] == job["after_unchanged_sha256"],
            "072 job coverage or unrelated fields changed",
        )
        if original_status == "completed":
            require(
                job["status_after"] == "completed"
                and job["snapshot_sha256"] is None
                and job["before_full_sha256"] == job["after_full_sha256"],
                "072 terminal job changed",
            )
        else:
            token(job["snapshot_sha256"], r"[0-9a-f]{64}", "072 job snapshot")
            require(
                job["snapshot_sha256"] == job["before_full_sha256"]
                and job["status_after"] == "failed"
                and job["locked_until_after_is_null"] is True
                and job["lock_token_after_is_null"] is True
                and job["expected_error_after"] is True,
                "072 job snapshot or disposition mismatch",
            )
            require(
                type(job["completed_at_after"]) is str,
                "072 completion timestamp missing",
            )
            try:
                completed = datetime.fromisoformat(
                    job["completed_at_after"].replace("Z", "+00:00")
                )
            except ValueError as exc:
                raise PlanError("invalid 072 completion timestamp") from exc
            require(
                completed.utcoffset() is not None,
                "072 completion timestamp lacks timezone",
            )
    require(
        digest(observed["workflow"])
        == digest([{"id": 1, "enforced": True, "schedule_version": 0}]),
        "072 workflow not enforced",
    )
    return _synthetic_review_result(
        result, artifact, "072_synthetic_legacy_changes_only"
    )


def inspect_074_consent_fallback_review(
    plan: Any, artifact: bytes, *, now: datetime | None = None
) -> dict[str, Any]:
    """Validate measured synthetic consent transitions, not image provenance."""
    result, envelope = _read_074_synthetic_review(
        plan, artifact, "074_consent_fallback_synthetic_review", now
    )
    observed = fields(
        envelope["observations"],
        {
            "candidate_a",
            "candidate_b",
            "retry_times",
            "cross_a",
            "cross_b",
            "discard_a",
            "discard_b",
            "late_a",
            "late_b",
            "withdrawn_a",
            "withdrawn_b",
            "late_post_recorded",
        },
        "consent observations",
    )
    state_fields = {
        "consent_count",
        "epoch_sha256",
        "observations",
        "observed_at_sha256",
        "conversions",
        "discards",
        "withdrawal_marker_count",
    }

    def state(name: str) -> dict[str, Any]:
        row = fields(observed[name], state_fields, name)
        for key in ("consent_count", "withdrawal_marker_count"):
            require(
                type(row[key]) is int and 0 <= row[key] <= 1, name + " invalid count"
            )
        if row["consent_count"]:
            token(row["epoch_sha256"], r"[0-9a-f]{64}", name + " epoch digest")
        else:
            require(row["epoch_sha256"] is None, name + " retained consent epoch")
        for key in ("observations", "conversions", "discards"):
            counts = fields(row[key], {"first", "second", "other"}, name + " " + key)
            require(
                all(type(value) is int and value >= 0 for value in counts.values()),
                name + " invalid fact count",
            )
        times = fields(
            row["observed_at_sha256"], {"first", "second"}, name + " observation times"
        )
        for key in ("first", "second"):
            if row["observations"][key] == 1:
                token(times[key], r"[0-9a-f]{64}", name + " encounter digest")
            else:
                require(times[key] is None, name + " unexpected encounter time")
        return row

    values = {
        name: state(name)
        for name in (
            "candidate_a",
            "candidate_b",
            "cross_a",
            "cross_b",
            "discard_a",
            "discard_b",
            "late_a",
            "late_b",
            "withdrawn_a",
            "withdrawn_b",
        )
    }
    zero = {"first": 0, "second": 0, "other": 0}
    both = {"first": 1, "second": 1, "other": 0}
    first = {"first": 1, "second": 0, "other": 0}
    second = {"first": 0, "second": 1, "other": 0}
    empty = {
        "consent_count": 0,
        "epoch_sha256": None,
        "observations": zero,
        "observed_at_sha256": {"first": None, "second": None},
        "conversions": zero,
        "discards": zero,
        "withdrawal_marker_count": 0,
    }
    a = values["candidate_a"]
    b = values["cross_b"]
    require(
        a["consent_count"] == 1
        and a["withdrawal_marker_count"] == 0
        and digest(a["observations"]) == digest(both)
        and digest(a["conversions"]) == digest(both)
        and digest(a["discards"]) == digest(zero),
        "candidate consent fixture incomplete",
    )
    require(
        digest(values["candidate_b"]) == digest(empty)
        and digest(values["cross_a"]) == digest(a),
        "cross-subject discard changed other history",
    )
    require(
        b["consent_count"] == 1
        and b["withdrawal_marker_count"] == 0
        and digest(b["observations"]) == digest(zero)
        and digest(b["conversions"]) == digest(zero)
        and digest(b["discards"]) == digest(first),
        "other subject consent or discard fence mismatch",
    )
    after_a = {
        **a,
        "observations": second,
        "observed_at_sha256": {
            "first": None,
            "second": a["observed_at_sha256"]["second"],
        },
        "conversions": second,
        "discards": first,
    }
    require(
        digest(values["discard_a"]) == digest(after_a)
        and digest(values["discard_b"]) == digest(b),
        "discard changed unrelated consent or history",
    )
    require(
        observed["late_post_recorded"] is False
        and digest(values["late_a"]) == digest(after_a)
        and digest(values["late_b"]) == digest(b),
        "late post recreated discarded attribution",
    )
    require(
        digest(values["withdrawn_a"]) == digest({**empty, "withdrawal_marker_count": 1})
        and digest(values["withdrawn_b"]) == digest(b),
        "withdrawal did not preserve other subject",
    )
    retries = observed["retry_times"]
    require(
        type(retries) is list and len(retries) == 2,
        "retry measurement coverage mismatch",
    )
    for key, value in zip(("first", "second"), retries):
        pair = fields(value, {"before_sha256", "after_sha256"}, "retry times")
        token(pair["before_sha256"], r"[0-9a-f]{64}", "retry encounter digest")
        require(
            pair["before_sha256"]
            == pair["after_sha256"]
            == a["observed_at_sha256"][key],
            "retry changed encounter time",
        )
    return _synthetic_review_result(
        result, artifact, "consent_fallback_synthetic_state_only"
    )


def prepare_validation(plan: Any, *, now: datetime | None = None) -> dict[str, Any]:
    """Preflight only; current measured rehearsal and root review remain required."""
    profile = plan_profile(plan.get("version") if type(plan) is dict else None)
    result = {
        **validate_plan(plan, now=now),
        "plan_version": plan["version"],
        "required_checks": sorted(checks_for_version(plan["version"])),
        "release_profile": profile["name"],
        "runner": profile["runner"],
        "target_schema": profile["target_schema"],
        "migration_chain": list(profile["migration_chain"]),
        "post_schema_fallback_sha": plan.get(
            "post_schema_fallback_sha", profile["post_schema_fallback_sha"]
        ),
        "registry_version": profile["registry_version"],
        "rollback_policy": profile["rollback_policy"],
        "review_action": profile["review_action"],
        "image_sets": {
            role: list(services) for role, services in profile["image_sets"].items()
        },
        "writer_services": list(profile["writer_services"]),
        "compatible_source_diff_allowlist": list(
            profile["compatible_source_diff_allowlist"]
        ),
        "incompatible_revisions": list(profile["incompatible_revisions"]),
        "restore_gate": "not_applicable_forward_only_restore_untested",
    }
    if plan["version"] == 4:
        result.update(
            profile_status="isolated_receipt_and_root_continuation_required",
            original_marker_verified=False,
            fallback_qualified=False,
            required_live_activation_gates=list(
                profile["required_live_activation_gates"]
            ),
            live_activation_gates_verified=False,
            future_restore_policy=(
                "clear_promotion_consent_attribution_rotate_proofs_and_reconcile_sessions_before_reopening"
            ),
            future_restore_procedure="unqualified",
        )
    if plan["version"] in (5, 7, 8):
        start = profile["pre_schema"].split("_")[0]
        target = profile["target_schema"].split("_")[0]
        resume_post_schema = plan.get("resume_post_schema", False)
        result.update(
            profile_status=(
                f"isolated_{target}_receipt_and_activation_only_resume_review_required"
                if resume_post_schema
                else f"isolated_{target}_receipt_and_root_review_required"
            ),
            fallback_qualified=False,
            post_schema_recovery=(
                "exact_candidate_only; if candidate health fails, retain maintenance and all writer fences"
            ),
            resume_mode=(
                f"verify_existing_{target}_without_rerunning_main_migration"
                if resume_post_schema
                else f"forward_migration_from_{start}"
            ),
            review_action=(
                f"RECOVERY_CONTROLLED_RELEASE_{target}_POST_SCHEMA_RESUME"
                if resume_post_schema
                else profile["review_action"]
            ),
            required_live_activation_gates=list(
                profile["required_live_activation_gates"]
            ),
            live_activation_gates_verified=False,
            database_restore="not_authorized_or_performed",
        )
    if plan["version"] == 6:
        result.update(
            profile_status="local_rehearsal_only_no_activation_or_resume",
            fallback_qualified=False,
            live_activation_gates_verified=False,
            database_restore="not_authorized",
        )
    return result


def _validate_container_facts(
    facts: Any, project: str, expected_services: set[str]
) -> None:
    """Check captured isolated Docker facts separately from desired inventory.

    A trusted collector must enumerate project/network peers, including absent
    profile services. This pure validator cannot discover omitted processes.
    """
    require(
        type(facts) is list and 1 <= len(facts) <= 128,
        "invalid captured container facts",
    )
    identities = set()
    services = set()
    for fact_value in facts:
        fact = fields(
            fact_value,
            {"service", "project", "container_id", "state"},
            "captured container",
        )
        token(fact["service"], r"[a-z][a-z0-9-]{0,63}", "captured service")
        require(fact["project"] == project, "captured project mismatch")
        require(type(fact["state"]) is str, "invalid captured state")
        if fact["state"] == "absent":
            require(fact["container_id"] is None, "absent container has identity")
        else:
            token(fact["container_id"], r"[0-9a-f]{64}", "captured container ID")
            require(
                fact["state"] in {"exited", "dead"}
                or (fact["service"] in NON_WRITERS and fact["state"] == "running"),
                "captured running writer",
            )
        identity = (fact["service"], fact["container_id"])
        require(identity not in identities, "duplicate captured container")
        identities.add(identity)
        services.add(fact["service"])
    require(expected_services <= services, "captured writer coverage incomplete")
