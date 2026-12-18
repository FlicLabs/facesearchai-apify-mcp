# Face Search AI connectors

Compare plans, quote prepaid API credits and get glasses setup instructions at https://www.facesearchai.com/api/mcp. This public endpoint does not search photos or pair devices. Start pairing on your device and approve it at https://www.facesearchai.com/glasses. Keep device codes, keys and photo links out of public MCP requests.

Use `prepare_checkout` for 100, 250, 500, 1,000, 2,500 or 5,000 prepaid API credits. One successful API search uses one credit. The first purchase is at least 100 credits ($50). Eligible customers can buy smaller top-ups online. Review quantity and price before buying. Opening the checkout link cannot charge you. Prepaid API credits are separate from subscriptions and web credits. If you consent to analytics and marketing, a temporary reference in the checkout tab can match a quote to a completed purchase after credits are issued. The report excludes photos, results and account details.

## Local MCP and Apify

Both send data to Face Search AI. Submit only data you have permission to share. For URL inputs, use public HTTPS links. Get a key at https://www.facesearchai.com/api-access. Keep it out of chat.

For local searches, set `FACESEARCH_API_KEY` and a per-process `FACESEARCH_CREDIT_LIMIT` of 1–10 in the server environment. Launch `node mcp/server.mjs` from the repository root with Node.js 22 or newer. The MCP client should ask the user before sending data and before spending a credit. Set `confirmShare=true` to send data and `confirmCredit=true` for a one-credit search. Even failed attempts count toward the local limit, which resets on restart. The API refunds explicit search failures. Check your balance before retrying a timeout.

For this Apify source version, set `confirmShare=true`. For searches, supply your key in the secret `apiKey` field and set `maxSearchCredits` to 1–10 per run instead of `confirmCredit`. Apify can charge for runs and retain inputs and results. Keep the dataset private.

Auto-review is off by default. It previews matched pages without another search. Removal tools preview coverage without filing a notice. The local room preview sends the supplied bio and cast to the API.
