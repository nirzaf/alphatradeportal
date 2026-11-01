"""Export an enriched OpenAPI spec for the backend API.

FastAPI auto-generates the base spec, but it omits per-operation security
requirements (auth flows through custom dependencies) and tag metadata.
This script introspects the live route dependencies, enriches the spec,
and writes docs/openapi.json so the file always matches the code.

Usage:
    PYTHONPATH=backend python scripts/export_openapi.py
"""

from __future__ import annotations

import json
from copy import deepcopy
from pathlib import Path

from fastapi import routing
from fastapi.routing import APIRoute

from app.main import app

iter_route_contexts = getattr(routing, "iter_route_contexts")

REPO_ROOT = Path(__file__).resolve().parents[1]
OUTPUT_PATH = REPO_ROOT / "docs" / "openapi.json"

TAGS = [
    {"name": "system", "description": "Health and liveness probes (public, no auth)."},
    {"name": "users", "description": "Current user profile and account state."},
    {
        "name": "onboarding",
        "description": "Buyer onboarding: status and business profile submission.",
    },
    {
        "name": "portal",
        "description": "Aggregated portal payload (catalog, orders, analytics) shaped for the frontend.",
    },
    {"name": "catalog", "description": "Buyer-facing product catalog reads."},
    {"name": "orders", "description": "Buyer order placement and order history."},
    {"name": "admin", "description": "Admin buyer approval and catalog management."},
    {
        "name": "admin-orders",
        "description": "Admin order review, fulfilment, and shipment workflow.",
    },
    {
        "name": "notifications",
        "description": "In-app notifications for the current user.",
    },
]

PUBLIC_PATHS = {"/api/v1/health", "/api/v1/health/live", "/api/v1/health/ready"}


def _find_required_role(dep) -> str | None:
    call = getattr(dep, "call", None)
    if call is not None:
        if getattr(call, "__name__", None) == "require_catalog_manager":
            return "catalog_manager"
        if getattr(call, "__name__", None) == "_check":
            for cell in getattr(call, "__closure__", None) or ():
                try:
                    if cell.cell_contents in {"admin", "buyer"}:
                        return cell.cell_contents
                except (ValueError, AttributeError):
                    pass
    for sub in getattr(dep, "dependencies", []):
        r = _find_required_role(sub)
        if r:
            return r
    return None


def _required_role(route: APIRoute) -> str | None:
    """Return the role required by a require_role closure on this route, if any."""
    for dep in route.dependant.dependencies:
        r = _find_required_role(dep)
        if r:
            return r
    for dep in getattr(route, "dependencies", []):
        r = _find_required_role(dep)
        if r:
            return r
    return None


def main() -> None:
    spec = deepcopy(app.openapi())

    spec["info"] = {
        **spec.get("info", {}),
        "title": "ALPHA TRADE CENTRE API",
        "description": (
            "Backend API for the ALPHA TRADE CENTRE wholesale buyers portal. "
            "Authentication uses EdDSA JWTs issued by the auth-service "
            "(Better Auth), verified against its JWKS endpoint. Protected routes "
            "require a valid bearer token; admin routes additionally require the "
            "Admin role and email OTP (`mfa: true` claim), or elevated Super Admin. "
            "Catalog Staff has explicit product/media/banner permissions only."
        ),
    }
    spec["tags"] = TAGS

    # Replace the OAuth2PasswordBearer scheme: tokens are issued by the separate
    # auth-service, not by this API, so model it as a bearer token.
    spec.setdefault("components", {})["securitySchemes"] = {
        "bearerAuth": {
            "type": "http",
            "scheme": "bearer",
            "bearerFormat": "JWT (EdDSA)",
            "description": (
                "Access token issued by the auth-service via POST /api/auth/sign-in/email. "
                "Send as `Authorization: Bearer <token>`."
            ),
        }
    }

    for context in iter_route_contexts(app.routes):
        route = context.route
        if not isinstance(route, APIRoute):
            continue
        path_item = spec["paths"].get(context.path)
        if path_item is None:
            continue
        for method in context.methods or ():
            op = path_item.get(method.lower())
            if op is None:
                continue
            if context.path in PUBLIC_PATHS:
                op["security"] = []
            else:
                op["security"] = [{"bearerAuth": []}]
                role = _required_role(route)
                if role == "catalog_manager":
                    op["description"] = (
                        (op.get("description") or "")
                        + "\n\n**Requires active Admin or Catalog Staff with email OTP, or elevated Super Admin.**"
                        + (
                            " Catalog Staff may read/write banner fields only; business policies and broadcasts remain Admin-only."
                            if context.path == "/api/v1/admin/business-content"
                            else ""
                        )
                    ).strip()
                if role == "admin":
                    if "**Requires admin role and MFA.**" not in (
                        op.get("description") or ""
                    ):
                        op["description"] = (
                            (op.get("description") or "")
                            + "\n\n**Requires admin role and MFA.**"
                        ).strip()

    spec["paths"] = dict(sorted(spec["paths"].items()))

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(spec, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {OUTPUT_PATH} ({len(spec['paths'])} paths)")


if __name__ == "__main__":
    main()
