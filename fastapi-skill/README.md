# fastapi-skill (Qoder Plugin)

Official FastAPI coding skill, packaged as a Qoder-native plugin. Teaches
agents current FastAPI best practices: the `fastapi` CLI, `Annotated`
declarations, dependency injection, return types vs response models, router
organization, async/sync rules, SSE and streaming responses, serving frontend
apps, and the recommended tooling (uv, Ruff, ty, Asyncer, SQLModel, HTTPX).

## Source Provenance

- **Source:** `https://github.com/fastapi/fastapi/blob/master/fastapi/.agents/skills/fastapi/SKILL.md`
- **Fetched from:** `raw.githubusercontent.com/fastapi/fastapi/master/fastapi/.agents/skills/fastapi/` (branch `master`)
- **License:** FastAPI is MIT-licensed; this packaging preserves the original
  content verbatim.

## Included Skills

- `skills/fastapi/SKILL.md` — the FastAPI skill (verbatim from source)

### Copied Support Files

All files referenced by SKILL.md, copied verbatim from the same source
directory (`references/`):

| File | Referenced for |
| --- | --- |
| `references/dependencies.md` | `yield`, scopes, class dependencies |
| `references/other-tools.md` | uv, Ruff, ty, Asyncer, SQLModel, HTTPX |
| `references/path-operations.md` | routing patterns |
| `references/pydantic.md` | model conventions, no-ellipsis/no-RootModel rules |
| `references/responses.md` | return types vs `response_model` |
| `references/streaming.md` | JSON Lines, SSE, byte streaming |

All relative links in SKILL.md resolve inside the plugin.

## Omitted Files

None — every support file referenced by the source SKILL.md was copied.

## Logo Provenance

`assets/avatar.svg` is a placeholder (FastAPI-brand green gradient with a
lightning bolt) created for this packaging; it is not the official FastAPI
logo.

## Setup Notes

No configuration, credentials, or connectors are required. The skill is pure
guidance; it does not ship scripts, hooks, rules, or MCP servers.

## Validation

Run the bundled offline validator:

```bash
python "<create-plugin skill dir>/scripts/validate_qoder_plugin.py" <this plugin root>
```

Validated on creation: manifest name matches the plugin directory, all
declared component paths exist, and every `references/*.md` link from
SKILL.md resolves.
