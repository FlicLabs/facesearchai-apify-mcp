# Face Search AI — Official Apify Actor & Zero-Dependency MCP Server

Official B2B developer connectors for [Face Search AI](https://www.facesearchai.com): **Reverse Face Search**, **Auto-Review Coverage Preview**, **DMCA & Privacy Takedown Concierge (`$49–$199`)**, **Event Room Matchmaker**, and a zero-charge **B2B Pricing & Checkout Bridge**.

---

## Choose Your Integration Surface

| Surface | Endpoint / Runtime | Best For | Auth Required | FaceSearchAI Credits Spent |
|---|---|---|---|---|
| **Hosted Remote MCP** | `https://www.facesearchai.com/api/mcp` (`streamable-http`) | Comparing plans, quoting prepaid API credits (`prepare_checkout`), smart-glasses setup instructions | None (public, read-only) | `0` |
| **Local Stdio MCP** | `node mcp/server.mjs` (Node.js 22+, zero npm deps) | OpenAI Codex / Agents SDK, Claude Desktop, Claude Code, Cursor | `FACESEARCH_API_KEY` env var (only for `facesearch_reverse_search`) | `1` per successful `facesearch_reverse_search` (`0` for previews & quotes) |
| **Apify Actor** | `face-search-ai-official` (Python 3.11 / `Dockerfile`) | Scheduled batch reverse searches (1–10 credits/run), dataset workflows, coverage previews, B2B quotes | Secret `apiKey` input (only for `reverse_search`) | `1` per successful `reverse_search` (`0` for previews & quotes) |

> **Privacy & credential boundary:** Never send API keys, pairing codes, personal contact details, or photo links to the public hosted MCP (`https://www.facesearchai.com/api/mcp`). Keep `FACESEARCH_API_KEY` in your local MCP server environment or Apify's secret `apiKey` input — never paste keys into chat prompts.

---

## Transparent B2B Pricing & Checkout Bridges

### 1. Prepaid API Credit Packs (One-Time Stripe Checkout — Credits Never Expire)

One successful API search uses **1 credit**. Initial direct API purchases start at **100 credits ($50.00)** and unlock API key access without a monthly subscription. Existing API customers can top up any exact integer count starting at **1 credit ($0.50)** up to `3,999,999` credits per checkout.

| Pack / Tier | Credits | Unit Price | Total (USD) | Volume Savings | Stripe Review Bridge |
|---|---:|---:|---:|---:|---|
| Starter (Initial Min) | 100 | $0.50 | **$50** | — | `https://www.facesearchai.com/api-keys?credits=100` |
| Growth | 250 | $0.40 | **$100** | 20% | `https://www.facesearchai.com/api-keys?credits=250` |
| Growth | 500 | $0.40 | **$200** | 20% | `https://www.facesearchai.com/api-keys?credits=500` |
| Scale | 1,000 | $0.32 | **$320** | 36% | `https://www.facesearchai.com/api-keys?credits=1000` |
| High Volume | 2,500 | $0.28 | **$700** | 44% | `https://www.facesearchai.com/api-keys?credits=2500` |
| Volume 25¢ | 5,000 | $0.25 | **$1,250** | 50% | `https://www.facesearchai.com/api-keys?credits=5000` |

Monthly subscriptions are also available at [facesearchai.com/api-access](https://www.facesearchai.com/api-access): **API Starter** (`$50/mo`, 100 credits/mo) and **API Scale + Founder Call** (`$500/mo`, 2,000 credits/mo). Prepaid API credits are separate from browser subscriptions and web search credits.

### 2. Done-For-You DMCA & Privacy Takedown Concierge (`$49–$199`)

Removing your own photo from Face Search AI's index is **always free** at [facesearchai.com/data-removal](https://www.facesearchai.com/data-removal) (no account required). For external hosting websites, CDNs, Google/Bing image de-indexing, and third-party face-search opt-outs, one-time guest Stripe Checkout packages are available without creating an account:

| Package ID | Name | Price (USD) | Scope | Guest Checkout Bridge |
|---|---|---:|---|---|
| `global_optout_49` | Multi-Platform Face-Search & Web Opt-Out Concierge | **$49** | Up to 10 URLs + external face-search opt-outs + Google/Bing de-indexing | `https://www.facesearchai.com/data-removal` |
| `single_photo_filing` | Single-Photo Concierge Takedown Filing | **$149** | 1 matched photo + host/CDN abuse escalation + Google/Bing de-indexing | `https://www.facesearchai.com/dmca` |
| `full_sweep_199` | Full-Sweep Priority DMCA Takedown + Multi-Platform Opt-Out | **$199** | Up to 10 external URLs + host/CDN escalation + multi-platform opt-out packets | `https://www.facesearchai.com/dmca` |

### 3. Payment Rails & `x402` Status

- **Stripe Checkout (`live`):** Direct one-time checkout review links for prepaid API credit packs (`/api-keys?credits=<N>`) and guest-enabled DMCA Concierge packages (`/data-removal`, `/dmca`). Opening any review link never charges a card.
- **Hosted MCP `prepare_checkout` (`live`):** `https://www.facesearchai.com/api/mcp` quotes `100`, `250`, `500`, `1,000`, `2,500`, or `5,000` credits and returns a non-charging review link. If you consent to analytics and marketing, a temporary reference in the checkout tab matches a quote to a completed purchase after credits are issued (excluding photos, results, and account details).
- **HTTP `x402` / Base USDC (`planned`):** Machine-payable `x402` per-request billing is **not yet enabled** on `api-v2.facesearchai.com`. Both `facesearch_b2b_quote` (MCP) and `mode="b2b_quote"` (Apify Actor) return structured `payment_rails` metadata (`stripe_checkout: live`, `hosted_mcp: live`, `x402: planned`) so automated agents route cleanly to Stripe prepaid packs today without failing on unlaunched rails.

### 4. Apify Actor Pricing Clarity

- **BYOK Model (Current Default):** You bring your own prepaid Face Search AI `apiKey` (`1` Face Search AI API credit per successful `reverse_search`, capped at `1–10` credits per run via `maxSearchCredits`). Preview modes (`auto_review`, `dmca_draft`) and `b2b_quote` consume **0 Face Search AI credits**.
- **Apify Platform Compute:** Apify bills separately for container compute/storage according to your Apify plan, and Apify runs/datasets can retain outputs — **always keep your dataset private**.
- **Recommended Apify Store Pay-Per-Event (PPE) Reference:** If publishing as a managed PPE Actor on Apify Store, map `reverse_search` successes (`$0.25–$0.50` underlying API credit COGS) to a single per-successful-search event and keep `auto_review` / `dmca_draft` / `b2b_quote` previews low-cost or included.

---

## MCP Quickstart (OpenAI, Claude, Cursor)

Full step-by-step instructions and SDK snippets are in [docs/MCP_SETUP.md](./docs/MCP_SETUP.md).

### Prerequisites (Local Stdio MCP)

- **Node.js 22+** (zero external npm packages required)
- Get an API key at [facesearchai.com/api-access](https://www.facesearchai.com/api-access) (only required for `facesearch_reverse_search`; previews and `facesearch_b2b_quote` work without a key)
- Always set `FACESEARCH_CREDIT_LIMIT` to an integer `1–10` when enabling `facesearch_reverse_search`

### OpenAI Codex CLI (`~/.codex/config.toml`)

```toml
# Public read-only hosted MCP (pricing, credit quotes, API docs, glasses setup)
[mcp_servers.facesearchai_public]
url = "https://www.facesearchai.com/api/mcp"

# Local stdio MCP (authenticated BYOK searches with hard per-process credit cap)
[mcp_servers.facesearchai_local]
command = "node"
args = ["/ABS/PATH/TO/facesearchai-apify-mcp/mcp/server.mjs"]

[mcp_servers.facesearchai_local.env]
FACESEARCH_API_KEY = "YOUR_FACESEARCH_API_KEY"
FACESEARCH_CREDIT_LIMIT = "5"
```

### Claude Desktop (`claude_desktop_config.json`)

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

### Claude Code CLI

```bash
# Public hosted MCP (no API key needed)
claude mcp add --transport http facesearchai-public https://www.facesearchai.com/api/mcp

# Local stdio MCP (BYOK searches + previews + B2B quotes)
claude mcp add facesearchai-local \
  -e FACESEARCH_API_KEY="YOUR_FACESEARCH_API_KEY" \
  -e FACESEARCH_CREDIT_LIMIT="5" \
  -- node /ABS/PATH/TO/facesearchai-apify-mcp/mcp/server.mjs
```

### Cursor (`.cursor/mcp.json`)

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

---

## Tool & Actor Mode Reference

### Local MCP Tools (`mcp/server.mjs`)

| Tool | Required Args | Credits | External Network? | Notes |
|---|---|---:|:---:|---|
| `facesearch_reverse_search` | `image_url`, `confirmShare: true`, `confirmCredit: true` | 1 | Yes (`api-v2.facesearchai.com`) | Requires `FACESEARCH_API_KEY` + `FACESEARCH_CREDIT_LIMIT` (`1–10`). Never auto-retried. |
| `facesearch_auto_review` | `urls` (`1–40`), `confirmShare: true` | 0 | Yes (`api-v2.facesearchai.com`) | Returns sanitized matched-page coverage counts (`preview: true`). Sends no API key. |
| `facesearch_dmca_draft` | `urls` (`1–30`), `confirmShare: true` (`reason`: `copyright`\|`privacy`\|`impersonation`) | 0 | Yes (`api-v2.facesearchai.com`) | Returns removal coverage preview (`preview: true`). Never files a notice or accepts contact PII. |
| `facesearch_room_match` | `my_bio_and_goal` (`8–1500` chars), `cast` (`1–40`), `confirmShare: true` | 0 | Yes (`api-v2.facesearchai.com`) | Returns aggregate room preview counts (`preview: true`). Sends no API key. |
| `facesearch_b2b_quote` | `product` (`api_credits`\|`dmca_concierge`) + optional `credits` / `package_id` | 0 | **No (100% local)** | Deterministic USD quote + Stripe/hosted-MCP/x402 bridge metadata. Never charges a card. |

MCP Resources exposed via `resources/list` and `resources/read`:
- `facesearchai://pricing` — JSON catalog of all prepaid API credit packs & `$49–$199` DMCA Concierge tiers.
- `facesearchai://install` — Concise local setup & security checklist.

### Apify Actor Modes (`.actor/input_schema.json`)

| Mode | Required Inputs | Credits | Notes |
|---|---|---:|---|
| `reverse_search` | `confirmShare: true`, `apiKey`, `maxSearchCredits` (`1–10`), `imageUrls` | `1` per image | Optional `includeAutoReview: true` previews valid matched pages without another search credit. |
| `auto_review` | `confirmShare: true`, `sourceUrls` (`1–40`) | 0 | Sends no `X-API-Key`. Emits sanitized coverage counts only. |
| `dmca_draft` | `confirmShare: true`, `sourceUrls` (`1–30`), optional `dmcaReason` | 0 | Previews removal coverage only; no notices filed, no personal contact inputs allowed. |
| `b2b_quote` | `quoteProduct` (`api_credits`\|`dmca_concierge`), optional `quoteCredits` or `dmcaPackageId` | 0 | Zero external network calls; works with `confirmShare: false` and no `apiKey`. |

---

## Error & Credit-Handling Semantics

Both the MCP server and Apify Actor classify upstream failures into **charge-aware, secret-free** messages without retrying charged searches automatically:

| Condition / HTTP Status | Safe Error Code | Credit Impact | Behavior |
|---|---|---|---|
| Validation failure (URL, budget, consent) | Local `InputError` / `ValueError` | **0 charged** | Fails before any network call |
| `400` Bad Input | `BAD_REQUEST` / `NO_INPUT` | **0 charged** | Backend validates input before credit deduction |
| `401` Unauthorized | `MISSING_API_KEY` / `INVALID_API_KEY` | **0 charged** | Verify key at `/api-access` |
| `402` Payment Required | `INSUFFICIENT_CREDITS` / `SUBSCRIPTION_EXPIRED` | **0 charged** | Directs caller to `facesearch_b2b_quote` / `/api-keys` |
| `403` Forbidden | `ACCOUNT_SUSPENDED` / `EMAIL_NOT_VERIFIED` | **0 charged** | Verify account status at `/api-access` |
| `422` Unprocessable | `NO_FACE_DETECTED` / `NO_RESULTS` | **Refunded by API** | Check balance before retrying; MCP local attempt stays consumed |
| `429` Too Many Requests | `RATE_LIMIT_EXCEEDED` | **0 charged** | Wait before issuing another request |
| `502` / `503` / `504` | `SEARCH_ERROR` / `UPSTREAM_ERROR` | **Refunded on explicit failure** | Check balance before retrying; never auto-retried |
| Network / Timeout | `DELIVERY_UNKNOWN_CHECK_CREDITS` | **Unknown (may have spent 1 credit)** | Do not retry automatically; reconcile balance first |
| `3xx` Redirect | `REDIRECT_BLOCKED` | **Blocked client-side** | Requests are pinned to `https://api-v2.facesearchai.com` (`redirect: error`) |

---

## Security & Consent Guardrails

- **Pinned official API origin:** Every API request targets `https://api-v2.facesearchai.com` only. `apiBaseUrl` and `FACESEARCH_API_BASE_URL` overrides are rejected/ignored, and HTTP redirects are never followed.
- **Explicit per-action consent & hard budget caps:** External sharing requires `confirmShare: true`. Paid searches require `confirmCredit: true` + `FACESEARCH_CREDIT_LIMIT` (`1–10`) in MCP, or `maxSearchCredits` (`1–10`) in Apify. Submit only public HTTPS links you have permission to share.
- **SSRF & credentialed-URL blocking:** Rejects `http://`, IP literals (IPv4/IPv6), `.local`/`.internal`/`.localhost`/`.lan`/`.home`/`.arpa`/`.corp` hosts, userinfo (`user:pass@`), non-443 ports, fragments, control characters, and query parameters carrying tokens/signatures/keys/codes/sessions (including URL-encoded variants).
- **Deep output redaction:** Strips both `snake_case` and `camelCase` sensitive/internal fields (`api_key`, `apiKey`, `x_api_key`, `accessToken`, `credit_balance`, `creditBalance`, `remaining_credits`, `share_id`, `shareId`, `image_base64`, `imageBase64`, `providers_used`, `db_providers_configured`, `requesterEmail`, `keyId`, `resultTimestamp`), redacts any API key echoes, and omits submitted search image URLs from dataset/tool outputs.

---

## Local Development & Automated Tests

All unit and integration tests run hermetically against mocked transports (`$0` spent, zero biometric searches executed):

```bash
# 1. Node.js MCP Server unit + stdio integration tests (Node 22+, zero npm deps)
npm test

# 2. Python Apify Actor unit + schema + edge-case tests (Python 3.11)
python3 -m pip install -r requirements.txt
python3 -m unittest test_actor.py -v
# Or with uv (no global installs):
uv run --python 3.11 --with-requirements requirements.txt python3 -m unittest test_actor.py -v
```
