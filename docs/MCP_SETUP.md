# Face Search AI MCP & Apify Setup Guide (OpenAI, Claude, Cursor)

This guide covers clean, production-safe setup for:
1. **Hosted Public MCP** (`https://www.facesearchai.com/api/mcp`) — read-only pricing, prepaid API credit quotes (`prepare_checkout`), API docs, and smart-glasses setup instructions (zero credentials).
2. **Local Stdio MCP** (`mcp/server.mjs`) — authenticated BYOK reverse face search with hard per-process credit budgets (`1–10`), Auto-Review / DMCA / Room Match coverage previews, and local zero-charge B2B quotes (`facesearch_b2b_quote`).
3. **Apify Actor** (`face-search-ai-official`) — containerized batch workflows on Apify.

---

## Prerequisites

- **Node.js 22 or newer** (`node --version`) — `mcp/server.mjs` has **zero external npm dependencies**.
- Clone this repository:
  ```bash
  git clone https://github.com/FlicLabs/facesearchai-apify-mcp.git
  cd facesearchai-apify-mcp
  npm test
  ```
- Optional (only for `facesearch_reverse_search`): create an API key at [https://www.facesearchai.com/api-access](https://www.facesearchai.com/api-access).
  - Never paste `FACESEARCH_API_KEY` into any chat prompt or commit it to git.
  - Set `FACESEARCH_CREDIT_LIMIT` between `1` and `10` per MCP server process (defaults to `0`, disabling paid searches).

---

## 1. OpenAI Setup

### A. OpenAI Codex CLI (`~/.codex/config.toml`)

Add either the public hosted MCP, the local stdio MCP, or both:

```toml
[mcp_servers.facesearchai_public]
url = "https://www.facesearchai.com/api/mcp"

[mcp_servers.facesearchai_local]
command = "node"
args = ["/ABS/PATH/TO/facesearchai-apify-mcp/mcp/server.mjs"]

[mcp_servers.facesearchai_local.env]
FACESEARCH_API_KEY = "YOUR_FACESEARCH_API_KEY"
FACESEARCH_CREDIT_LIMIT = "5"
```

Verify in Codex CLI:
```bash
codex mcp list
```

### B. OpenAI Agents SDK (Python)

```python
import os
from agents import Agent
from agents.mcp import MCPServerStdio, MCPServerStreamableHttp

# Option 1: Public hosted pricing / quote / docs MCP (no key needed)
public_mcp = MCPServerStreamableHttp(
    name="FaceSearchAI Public",
    params={"url": "https://www.facesearchai.com/api/mcp"},
)

# Option 2: Local stdio MCP with explicit credit cap (BYOK)
local_mcp = MCPServerStdio(
    name="FaceSearchAI Local",
    params={
        "command": "node",
        "args": ["/ABS/PATH/TO/facesearchai-apify-mcp/mcp/server.mjs"],
        "env": {
            "FACESEARCH_API_KEY": os.environ["FACESEARCH_API_KEY"],
            "FACESEARCH_CREDIT_LIMIT": "3",
        },
    },
)
```

### C. OpenAI Agents SDK (TypeScript)

```ts
import { MCPServerStdio, MCPServerStreamableHttp } from '@openai/agents'

export const publicMcp = new MCPServerStreamableHttp({
  name: 'FaceSearchAI Public',
  url: 'https://www.facesearchai.com/api/mcp',
})

export const localMcp = new MCPServerStdio({
  name: 'FaceSearchAI Local',
  fullCommand: 'node /ABS/PATH/TO/facesearchai-apify-mcp/mcp/server.mjs',
  env: {
    FACESEARCH_API_KEY: process.env.FACESEARCH_API_KEY ?? '',
    FACESEARCH_CREDIT_LIMIT: '3',
  },
})
```

### D. ChatGPT Connector Policy Note

In user-facing ChatGPT connectors, use the public read-only hosted MCP (`https://www.facesearchai.com/api/mcp`) only for documentation and plan reference. Do not prompt users to paste `FACESEARCH_API_KEY` into ChatGPT chat or perform biometric person identification through an assistant.

---

## 2. Claude Setup

### A. Claude Desktop

Edit your Claude Desktop configuration file:
- **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "facesearchai": {
      "command": "node",
      "args": ["/ABS/PATH/TO/facesearchai-apify-mcp/mcp/server.mjs"],
      "env": {
        "FACESEARCH_API_KEY": "YOUR_FACESEARCH_API_KEY",
        "FACESEARCH_CREDIT_LIMIT": "5"
      }
    }
  }
}
```

Restart Claude Desktop and verify the 5 `facesearch_*` tools appear under the MCP tools menu. To use only free previews and B2B pricing quotes without enabling paid searches, omit `FACESEARCH_API_KEY` and set `"FACESEARCH_CREDIT_LIMIT": "0"`.

### B. Claude Code CLI

```bash
# Public hosted MCP (pricing, prepaid credit quotes, API reference)
claude mcp add --transport http facesearchai-public https://www.facesearchai.com/api/mcp

# Local stdio MCP (BYOK reverse search + previews + B2B quotes)
claude mcp add facesearchai-local \
  -e FACESEARCH_API_KEY="YOUR_FACESEARCH_API_KEY" \
  -e FACESEARCH_CREDIT_LIMIT="5" \
  -- node /ABS/PATH/TO/facesearchai-apify-mcp/mcp/server.mjs

# Verify configured servers
claude mcp list
```

---

## 3. Cursor Setup

Add to your project `.cursor/mcp.json` (or global `~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "facesearchai-public": {
      "url": "https://www.facesearchai.com/api/mcp"
    },
    "facesearchai-local": {
      "command": "node",
      "args": ["/ABS/PATH/TO/facesearchai-apify-mcp/mcp/server.mjs"],
      "env": {
        "FACESEARCH_API_KEY": "YOUR_FACESEARCH_API_KEY",
        "FACESEARCH_CREDIT_LIMIT": "5"
      }
    }
  }
}
```

Open **Cursor Settings -> Tools & MCP** and confirm `facesearchai-local` shows 5 active tools (`facesearch_reverse_search`, `facesearch_auto_review`, `facesearch_dmca_draft`, `facesearch_room_match`, `facesearch_b2b_quote`).

---

## 4. Smoke-Test Your Local MCP Without Spending Any Credits

You can verify JSON-RPC 2.0 handshake, tool listing, and zero-charge B2B quotes directly from your terminal (`$0` spent, zero external network calls):

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"facesearch_b2b_quote","arguments":{"product":"api_credits","credits":500}}}' \
  '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"facesearch_b2b_quote","arguments":{"product":"dmca_concierge","package_id":"full_sweep_199"}}}' \
| node mcp/server.mjs
```

---

## 5. Apify Actor Examples

### Zero-Charge B2B Pricing Quote (`mode: "b2b_quote"`)

```json
{
  "mode": "b2b_quote",
  "quoteProduct": "dmca_concierge",
  "dmcaPackageId": "global_optout_49"
}
```

### Coverage Preview (`mode: "dmca_draft"`, 0 FaceSearchAI API Credits)

```json
{
  "mode": "dmca_draft",
  "confirmShare": true,
  "sourceUrls": ["https://example.org/reposted-photo"],
  "dmcaReason": "copyright"
}
```

### Prepaid Reverse Face Search (`mode: "reverse_search"`, 1 API Credit per Image)

```json
{
  "mode": "reverse_search",
  "confirmShare": true,
  "apiKey": "YOUR_SECRET_API_KEY",
  "maxSearchCredits": 2,
  "imageUrls": [
    "https://example.org/consented-photo-1.jpg",
    "https://example.org/consented-photo-2.jpg"
  ],
  "includeAutoReview": false
}
```

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `No attempts left. Set FACESEARCH_CREDIT_LIMIT to 1–10...` | Default limit is `0`, or local process attempts reached the cap (even failed attempts count) | Set `FACESEARCH_CREDIT_LIMIT` to `1–10` in server `env` and restart only after checking your API credit balance |
| `Obtain user approval and set confirmShare=true before sharing.` | Explicit consent flag missing on external API tools | Confirm user permission to send public HTTPS URLs and pass `confirmShare: true` (plus `confirmCredit: true` for paid searches) |
| `Use a public HTTPS link without credentials.` | URL uses `http://`, IP address, `.local`/`.internal`, non-443 port, fragment, userinfo, or signed query params (`?token=`, `?sig=`, `?X-Amz-Signature=`) | Supply a clean public HTTPS URL without embedded secrets or presigned tokens |
| `Insufficient API credits (INSUFFICIENT_CREDITS)` | API key balance is `0` | Call `facesearch_b2b_quote` (`product: "api_credits"`) or visit `https://www.facesearchai.com/api-keys?credits=100` |
| `DELIVERY_UNKNOWN_CHECK_CREDITS` | Network timeout during a paid search | Do **not** retry automatically; check your balance at `https://www.facesearchai.com/api-access` first |
