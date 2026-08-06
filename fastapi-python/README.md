# fastapi-python (Qoder Plugin)

Community FastAPI/Python backend coding skill from the Mindrally skills
collection, packaged as a Qoder-native plugin. Covers FastAPI conventions:
async vs sync rules, Pydantic validation, guard-clause error handling,
lifespan context managers, dependency injection, and performance guidance.

## Source Provenance

- **Source:** `https://github.com/mindrally/skills` (skill `fastapi-python`)
- **Requested as:** `npx skills add https://github.com/mindrally/skills --skill fastapi-python`
- **Fetched from:** `raw.githubusercontent.com/mindrally/skills/main/fastapi-python/SKILL.md` (branch `main`)
- **Packaged content preserved verbatim.**

## Included Skills

- `skills/fastapi-python/SKILL.md` — the FastAPI Python conventions skill

### Copied Support Files

None — the source skill directory contains only `SKILL.md` and it references
no support files.

## Omitted Files

None.

## Relationship to Other Skills

This repository also contains `fastapi-skill/`, a packaging of the **official**
FastAPI skill from `fastapi/fastapi`. The two overlap on FastAPI conventions:
the official skill is version-current and procedural (CLI, SSE, routers),
while this one is a style/conventions guide. Prefer the official skill for
feature-level guidance; treat this one as complementary coding-style rules.

## Logo Provenance

`assets/avatar.svg` is a placeholder created for this packaging; it is not
an official Mindrally or FastAPI logo.

## Setup Notes

No configuration, credentials, or connectors required. Pure guidance skill —
no scripts, hooks, rules, or MCP servers.

## Validation

Validated on creation with the bundled offline validator
(`validate_qoder_plugin.py`): manifest name matches the plugin directory,
declared component paths exist.
