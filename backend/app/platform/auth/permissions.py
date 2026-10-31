"""Finite business capabilities; no identity, elevation or recovery grants."""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass

REGISTRY_VERSION = 4
STAFF_PERSONAS = frozenset({"admin", "catalog_staff"})


@dataclass(frozen=True)
class Permission:
    key: str
    description: str
    personas: frozenset[str] = STAFF_PERSONAS
    prerequisites: tuple[str, ...] = ()
    new_capability: bool = False


_CATALOG = (
    Permission("inventory.read", "Read stock information returned with the staff catalog"),
    Permission("catalog.read", "Read the staff catalog", prerequisites=("inventory.read",)),
    Permission(
        "catalog.write", "Create or change product metadata", prerequisites=("catalog.read",)
    ),
    Permission(
        "catalog.prices.write",
        "Change product prices, offers and selling units",
        prerequisites=("catalog.read",),
    ),
    Permission(
        "inventory.adjust",
        "Change existing stock and stock disclosure fields",
        prerequisites=("inventory.read",),
    ),
    Permission(
        "categories.write", "Maintain the category hierarchy", prerequisites=("catalog.read",)
    ),
    Permission("media.read", "Read the media library"),
    Permission(
        "media.write", "Upload, edit and process permitted media", prerequisites=("media.read",)
    ),
    Permission("banners.write", "Maintain promotional banners"),
    Permission("buyers.read", "Read the Admin buyer directory", frozenset({"admin"})),
    Permission(
        "buyers.manage",
        "Review and change Buyer account status",
        frozenset({"admin"}),
        ("buyers.read",),
    ),
    Permission(
        "orders.read", "Read Admin orders, claims and authorized documents", frozenset({"admin"})
    ),
    Permission(
        "orders.manage",
        "Review and fulfil orders and claims",
        frozenset({"admin"}),
        ("orders.read",),
    ),
    Permission(
        "reports.read",
        "Read organization-wide business and staff sales reporting",
        frozenset({"admin"}),
    ),
    Permission(
        "reports.export",
        "Generate bounded organization-wide sales CSV exports",
        frozenset({"admin"}),
        ("reports.read",),
        True,
    ),
    Permission(
        "sales.targets.manage",
        "Configure staff sales targets",
        frozenset({"admin"}),
        ("reports.read",),
        True,
    ),
    Permission(
        "sales.attribution.manage",
        "Assign future buyer sales ownership and correct pre-delivery credit",
        frozenset({"admin"}),
        ("reports.read", "orders.read", "buyers.read"),
        True,
    ),
    Permission(
        "sales.adjustments.manage",
        "Record and reverse report-only delivered-sales reductions",
        frozenset({"admin"}),
        ("reports.read", "orders.read"),
        True,
    ),
    Permission(
        "business.settings.manage",
        "Manage ordinary business settings and broadcasts",
        frozenset({"admin"}),
    ),
    Permission("staff.read", "Read the Catalog Staff directory", frozenset({"admin"})),
    Permission(
        "staff.manage",
        "Manage Catalog Staff within the delegation ceiling",
        frozenset({"admin"}),
        ("staff.read",),
    ),
    Permission(
        "staff.sessions.read",
        "Read Catalog Staff session inventory",
        frozenset({"admin"}),
        ("staff.read",),
        True,
    ),
    Permission(
        "staff.sessions.revoke",
        "Revoke Catalog Staff sessions",
        frozenset({"admin"}),
        ("staff.sessions.read",),
        True,
    ),
    Permission(
        "staff.audit.read",
        "Read scoped Catalog Staff security events",
        frozenset({"admin"}),
        ("staff.read",),
        True,
    ),
    Permission("feedback.submit", "Submit operational feedback"),
    Permission(
        "inventory.locations.manage",
        "Maintain physical inventory locations",
        prerequisites=("inventory.read",),
        new_capability=True,
    ),
    Permission(
        "inventory.count",
        "Create and submit inventory counts",
        prerequisites=("inventory.read",),
        new_capability=True,
    ),
    Permission(
        "inventory.approve",
        "Review another operator's inventory correction or count",
        frozenset({"admin"}),
        ("inventory.read",),
        True,
    ),
    Permission(
        "inventory.alerts.manage",
        "Configure product low-stock thresholds and staff alert recipients",
        frozenset({"admin"}),
        ("catalog.read",),
        True,
    ),
    Permission(
        "customer.categories.manage",
        "Maintain commercial customer categories and assignments",
        frozenset({"admin"}),
        ("buyers.read",),
        True,
    ),
    Permission(
        "pricing.rules.manage",
        "Maintain buyer and customer-category price rules",
        frozenset({"admin"}),
        ("catalog.prices.write", "buyers.read"),
        True,
    ),
    Permission("tasks.read", "Read authorized internal tasks", new_capability=True),
    Permission(
        "tasks.update",
        "Update allowed assigned task states",
        prerequisites=("tasks.read",),
        new_capability=True,
    ),
    Permission(
        "tasks.manage",
        "Create, assign and manage internal tasks",
        frozenset({"admin"}),
        ("tasks.read", "tasks.update"),
        True,
    ),
)
PERMISSIONS = {item.key: item for item in _CATALOG}
PERSONA_CEILINGS = {
    role: frozenset(p.key for p in _CATALOG if role in p.personas) for role in STAFF_PERSONAS
}
# Explicit finite seeds; a future registry addition never broadens existing roles.
DEFAULT_CATALOG_PERMISSIONS = frozenset(
    {
        "inventory.read",
        "catalog.read",
        "catalog.write",
        "catalog.prices.write",
        "inventory.adjust",
        "categories.write",
        "media.read",
        "media.write",
        "banners.write",
        "feedback.submit",
    }
)
DEFAULT_ADMIN_PERMISSIONS = DEFAULT_CATALOG_PERMISSIONS | frozenset(
    {
        "buyers.read",
        "buyers.manage",
        "orders.read",
        "orders.manage",
        "reports.read",
        "business.settings.manage",
        "staff.read",
        "staff.manage",
    }
)
DEFAULT_PERMISSIONS = {
    "admin": DEFAULT_ADMIN_PERMISSIONS,
    "catalog_staff": DEFAULT_CATALOG_PERMISSIONS,
}


def validate_permissions(permissions: Iterable[str], persona: str) -> frozenset[str]:
    keys = list(permissions)
    selected = frozenset(keys)
    if (
        len(keys) != len(selected)
        or persona not in PERSONA_CEILINGS
        or not selected <= PERSONA_CEILINGS[persona]
    ):
        raise ValueError("INVALID_PERMISSION_SET")
    if any(not set(PERMISSIONS[key].prerequisites) <= selected for key in selected):
        raise ValueError("INVALID_PERMISSION_SET")
    return selected


@dataclass(frozen=True)
class EffectiveAccess:
    valid: bool
    permissions: frozenset[str] = frozenset()
    fault: str | None = None


def evaluate_permissions(
    *,
    persona: str,
    role_persona: str | None,
    grants: Iterable[str],
    overrides: Iterable[Mapping[str, str]] = (),
    archived: bool = False,
) -> EffectiveAccess:
    """Invalid policy grants nothing; an explicit deny always wins."""
    if persona not in STAFF_PERSONAS or role_persona != persona or archived:
        return EffectiveAccess(False, fault="ACCESS_POLICY_INVALID")
    try:
        template = validate_permissions(grants, persona)
        allow: set[str] = set()
        deny: set[str] = set()
        seen: set[str] = set()
        for override in overrides:
            key, effect = override["permission"], override["effect"]
            if (
                key in seen
                or key not in PERSONA_CEILINGS[persona]
                or effect not in {"allow", "deny"}
            ):
                raise ValueError("INVALID_PERMISSION_SET")
            seen.add(key)
            (allow if effect == "allow" else deny).add(key)
        effective = (template | allow) - deny
        # A revoked prerequisite cannot leave its dependent operation executable.
        if any(not set(PERMISSIONS[key].prerequisites) <= effective for key in effective):
            raise ValueError("INVALID_PERMISSION_SET")
        return EffectiveAccess(True, frozenset(effective))
    except (KeyError, TypeError, ValueError):
        return EffectiveAccess(False, fault="ACCESS_POLICY_INVALID")
