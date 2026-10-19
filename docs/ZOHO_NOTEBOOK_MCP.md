# Zoho Notebook MCP for development secrets

Use this document for the read-only Zoho Notebook project-note connection used to
retrieve project context and development secrets. It is not runtime application
configuration, defines no application behavior, and never holds a credential
value; production secrets are owned by
[Production configuration](./PRODUCTION_DEPLOYMENT.md).

This project includes a project-level MCP client configuration at `.vscode/mcp.json` for Zoho Notebook's hosted MCP server.

The configured endpoint is the US data center. If the Zoho Notebook account is in another region, use the matching endpoint instead:

- EU: `https://notebook.zoho.eu/api/mcp/v1`
- India: `https://notebook.zoho.in/api/mcp/v1`

## One-time setup

1. Open the [Zoho MCP Console](https://mcp.zoho.com) and sign in with the account containing the development notes.
2. Create an MCP server and add Zoho Notebook tools.
3. Enable only the read/search tools needed for this workflow: `listNotecards`, `getNotecardDetails`, and `searchNotecards`.
4. Do not enable note creation, update, sharing, or trash tools for a secrets-only connection.
5. In VS Code, open this repository and approve the OAuth prompt for `zoho-notebook` when it appears.

The same hosted MCP URL can be added to ChatGPT through Settings → Apps → Advanced settings →
Create App, using OAuth authentication, as described in
[Zoho's ChatGPT setup guide](https://www.zoho.com/notebook/help/mcp/connect-notebook-mcp-with-chatgpt.html).

## Recommended note layout

Use a dedicated, access-controlled notebook such as `AlphaTrade Development Secrets`. Give notes
stable titles or tags such as `alphatrade-dev`, `staging`, and `local-only`, and request only
the specific note needed for the current task.

Never commit credentials to this repository, paste them into source files, or include them in logs, screenshots, tickets, or chat transcripts. Rotate any credential that is accidentally exposed.

## Verification

After OAuth completes, test with a metadata-only request first:

> Search Zoho Notebook for notes tagged `alphatrade-dev` and return only matching note titles.

Then retrieve a specific note only when its secret is required for the current development task.
The MCP connection is read-only by tool selection, but access still depends on the Zoho account
and OAuth permissions granted during setup.
