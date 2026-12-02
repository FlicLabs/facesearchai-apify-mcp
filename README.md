# Face Search AI — Official Apify Actor & MCP Server

Official developer integration package for **Face Search AI** (`https://www.facesearchai.com`), built on our production v2 API (`https://api-v2.facesearchai.com`).

## 1. Deploy to Apify Store

1. Install & sign in to the Apify CLI:
   ```bash
   npm install -g apify-cli
   apify login
   ```
2. Push this official Actor to your Apify account:
   ```bash
   cd /Users/jack/.gemini/antigravity/scratch/facesearchai-apify-mcp
   apify push
   ```
3. Publish it on Apify Store under **Privacy Verification & Visual OSINT** and configure Pay-Per-Result or BYO API key monetization (get official API keys at `https://www.facesearchai.com/api-access`).

## 2. Run as a Zero-Dependency MCP Server (Claude, Cursor, Antigravity, Codex)

Requires Node.js 22+ (zero `npm install` needed):

```json
{
  "mcpServers": {
    "facesearch-ai": {
      "command": "node",
      "args": ["/Users/jack/.gemini/antigravity/scratch/facesearchai-apify-mcp/mcp/server.mjs"],
      "env": {
        "FACESEARCH_API_KEY": "your_official_api_key"
      }
    }
  }
}
```

### Exposed MCP Tools
- `facesearch_reverse_search`: Reverse face search from any public HTTPS image URL.
- `facesearch_auto_review`: Cross-reference matched public URLs into a concise Identity Brief.
- `facesearch_dmca_draft`: Draft formal 17 U.S.C. § 512(c)(3) DMCA / GDPR Art. 17 takedown packets mapped to official platform portals.
- `facesearch_room_match`: Rank parsed event/video faces against a networking bio and goal.
