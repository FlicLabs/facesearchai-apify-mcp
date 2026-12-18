import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  API_BASE,
  SITE_URL,
  connector,
  publicURL,
  canonicalizeUrl,
  quoteB2B,
  classifyUpstreamError,
  redactPayload,
  tools
} from './server.mjs'

const key = 'example-test-secret'
const image = 'https://example.org/a.jpg'
const env = {
  FACESEARCH_API_KEY: key,
  FACESEARCH_CREDIT_LIMIT: '2',
  FACESEARCH_API_BASE_URL: 'https://untrusted.example'
}

const req = (id, patch = {}, name = 'reverse_search') => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: {
    name: 'facesearch_' + name,
    arguments: {
      ...(name === 'reverse_search' ? { image_url: image, confirmCredit: true } : {}),
      ...(name !== 'b2b_quote' ? { confirmShare: true } : {}),
      ...patch
    }
  }
})

const success = (bodyOverride = {}) => Response.json({
  status: 'success',
  data: [{
    url: 'https://example.org/b.jpg',
    x_api_key: key,
    apiKey: key,
    accessToken: 'secret-tok',
    hint: image,
    providers_used: ['private'],
    dbProvidersConfigured: ['vendor-internal'],
    imageBase64: 'raw-b64',
    requesterEmail: 'owner@example.org'
  }],
  remaining_credits: 412,
  creditBalance: 412,
  share_id: 'private-share',
  shareId: 'private-share-camel',
  keyId: 77,
  resultTimestamp: 1730000000,
  ...bodyOverride
})

test('tool registry exposes 5 strict schemas with annotations', async () => {
  const handle = connector(env, async () => { throw new Error('no network') })
  const res = await handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  assert.equal(res.result.tools.length, 5)
  assert.deepEqual(
    res.result.tools.map(t => t.name),
    ['facesearch_reverse_search', 'facesearch_auto_review', 'facesearch_dmca_draft', 'facesearch_room_match', 'facesearch_b2b_quote']
  )
  for (const t of res.result.tools) {
    assert.equal(t.inputSchema.additionalProperties, false)
    assert.equal(t.annotations.destructiveHint, false)
    if (t.name === 'facesearch_b2b_quote') {
      assert.equal(t.annotations.readOnlyHint, true)
      assert.equal(t.annotations.openWorldHint, false)
      assert.equal(t.annotations.idempotentHint, true)
    } else {
      assert.equal(t.annotations.openWorldHint, true)
      assert.ok(t.inputSchema.required.includes('confirmShare'))
    }
  }
  const room = res.result.tools.find(t => t.name === 'facesearch_room_match')
  assert.equal(room.inputSchema.properties.my_bio_and_goal.minLength, 8)
  assert.equal(room.inputSchema.properties.my_bio_and_goal.maxLength, 1500)
  assert.equal(room.inputSchema.properties.cast.items.properties.face_id.maxLength, 64)
})

test('invalid consent, missing budgets, private/malformed/credentialed links and notifications make no requests', async () => {
  let calls = 0
  const stub = async () => { calls++; return success() }
  const handle = connector(env, stub)

  const invalidPatches = [
    { confirmShare: false },
    { confirmShare: 'true' },
    { confirmCredit: false },
    { confirmCredit: 'true' },
    { image_url: '' },
    { image_url: 'http://example.org/a.jpg' },
    { image_url: 'file:///etc/passwd' },
    { image_url: 'data:image/png;base64,AAAA' },
    { image_url: 'https://127.0.0.1/a.jpg' },
    { image_url: 'https://10.0.0.1/a.jpg' },
    { image_url: 'https://169.254.169.254/latest/meta-data/' },
    { image_url: 'https://[::1]/a.jpg' },
    { image_url: 'https://localhost/a.jpg' },
    { image_url: 'https://service.internal/a.jpg' },
    { image_url: 'https://printer.local/a.jpg' },
    { image_url: 'https://router.lan/a.jpg' },
    { image_url: 'https://nas.home/a.jpg' },
    { image_url: 'https://host.arpa/a.jpg' },
    { image_url: 'https://intranet.corp/a.jpg' },
    { image_url: 'https://bad..example.org/a.jpg' },
    { image_url: 'https://-bad.example.org/a.jpg' },
    { image_url: 'https://example.org:8443/a.jpg' },
    { image_url: 'https://u:p@example.org/a.jpg' },
    { image_url: 'https://example.org/a.jpg#frag' },
    { image_url: image + '?api_key=hidden' },
    { image_url: image + '?token' },
    { image_url: image + '?sig=abc' },
    { image_url: image + '?code=oauth123' },
    { image_url: image + '?X-Amz-Signature=deadbeef' },
    { image_url: image + '?%2574oken=double-encoded' },
    { image_url: 'https://example.org/a\x00.jpg' },
    { image_url: 'https://example.org/a\n.jpg' },
    { image_url: 'https://example.org/' + 'a'.repeat(2050) },
    { image_url: 'https://example.org/' + key + '.jpg' },
    { api_key: 'other' }
  ]
  for (const p of invalidPatches) {
    assert.equal((await handle(req(1, p))).result.isError, true, `Expected error for ${JSON.stringify(p)}`)
  }

  // Notifications without id never make requests or return a payload.
  assert.equal(await handle(req(undefined)), undefined)
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), undefined)

  // Invalid credit limits disable paid searches completely.
  for (const limit of ['0', '11', '-1', '1e0', '1.5', ' 2 ', '', undefined]) {
    assert.equal((await connector({ ...env, FACESEARCH_CREDIT_LIMIT: limit }, stub)(req(1))).result.isError, true)
  }

  // Missing or malformed API keys fail before any fetch.
  for (const badKey of ['', 'has space', 'has\nnewline', 'x'.repeat(513)]) {
    assert.equal((await connector({ FACESEARCH_API_KEY: badKey, FACESEARCH_CREDIT_LIMIT: '2' }, stub)(req(1))).result.isError, true)
  }

  assert.equal(calls, 0)
})

test('publicURL accepts valid HTTPS URLs including default port 443 and non-credential query params', () => {
  assert.equal(publicURL('https://example.org/photo.jpg'), 'https://example.org/photo.jpg')
  assert.equal(publicURL('https://example.org:443/photo.jpg?width=800&format=jpg'), 'https://example.org:443/photo.jpg?width=800&format=jpg')
  assert.equal(canonicalizeUrl('https://EXAMPLE.ORG:443/Photo.jpg?v=1'), 'https://example.org/Photo.jpg?v=1')
})

test('concurrent requests, repeated id, fixed destination, and camelCase + snake_case redaction', async () => {
  const calls = []
  const handle = connector(env, async (url, init) => { calls.push({ url, init }); return success() })
  const responses = await Promise.all([1, 1, 2, 3, 4].map(id => handle(req(id))))
  assert.equal(calls.length, 2)
  assert.equal(responses.filter(r => r.result.isError).length, 3)

  const serialized = JSON.stringify(responses)
  for (const forbidden of [
    'private',
    'vendor-internal',
    'raw-b64',
    'secret-tok',
    'owner@example.org',
    key,
    'a.jpg',
    'remaining_credits',
    'creditBalance',
    'share_id',
    'shareId',
    'keyId',
    'resultTimestamp'
  ]) {
    assert.ok(!serialized.includes(forbidden), `Leaked forbidden string: ${forbidden}`)
  }
  assert.match(serialized, /b\.jpg/)

  for (const { url, init } of calls) {
    assert.equal(url, API_BASE + 'api-service/search')
    assert.equal(init.headers['X-API-Key'], key)
    assert.equal(init.redirect, 'error')
    assert.equal(init.credentials, 'omit')
  }
})

test('reverse_search normalizes both deployed `data` and documented `results` formats and rejects HTTP 200 error bodies', async () => {
  const handleResults = connector(
    { FACESEARCH_API_KEY: key, FACESEARCH_CREDIT_LIMIT: '3' },
    async () => Response.json({ status: 'success', results: [{ url: 'https://example.org/doc-match.jpg', score: 0.91 }], credits_remaining: 99 })
  )
  const ok = await handleResults(req(100))
  assert.equal(ok.result.isError, undefined)
  const parsed = JSON.parse(ok.result.content[0].text)
  assert.deepEqual(parsed, { status: 'success', data: [{ url: 'https://example.org/doc-match.jpg', score: 0.91 }] })

  const handleHttp200Error = connector(
    { FACESEARCH_API_KEY: key, FACESEARCH_CREDIT_LIMIT: '2' },
    async () => Response.json({ status: 'error', error_code: 'SEARCH_ERROR', message: key })
  )
  const errRes = await handleHttp200Error(req(101))
  assert.equal(errRes.result.isError, true)
  assert.match(errRes.result.content[0].text, /SEARCH_ERROR/)
  assert.ok(!errRes.result.content[0].text.includes(key))
})

test('charge-aware error classification never leaks secrets, never retries, and always consumes local attempt', async () => {
  const scenarios = [
    {
      name: '401 missing/invalid key',
      fn: async () => Response.json({ detail: { error_code: 'INVALID_API_KEY', message: key } }, { status: 401 }),
      expectPattern: /INVALID_API_KEY.*No credit was charged/
    },
    {
      name: '402 insufficient credits points to facesearch_b2b_quote',
      fn: async () => Response.json({ detail: { error_code: 'INSUFFICIENT_CREDITS', message: key } }, { status: 402 }),
      expectPattern: /INSUFFICIENT_CREDITS.*facesearch_b2b_quote/
    },
    {
      name: '403 email not verified',
      fn: async () => Response.json({ detail: { error_code: 'EMAIL_NOT_VERIFIED' } }, { status: 403 }),
      expectPattern: /EMAIL_NOT_VERIFIED.*No credit was charged/
    },
    {
      name: '422 no face detected notes refund',
      fn: async () => Response.json({ detail: { error_code: 'NO_FACE_DETECTED' } }, { status: 422 }),
      expectPattern: /NO_FACE_DETECTED.*refunds credits/
    },
    {
      name: '429 rate limit',
      fn: async () => Response.json({ detail: { error_code: 'RATE_LIMIT_EXCEEDED' } }, { status: 429 }),
      expectPattern: /RATE_LIMIT_EXCEEDED.*No credit was charged/
    },
    {
      name: '502 provider failure notes refund',
      fn: async () => Response.json({ detail: { error_code: 'SEARCH_ERROR' } }, { status: 502 }),
      expectPattern: /SEARCH_ERROR.*HTTP 502.*refunded/
    },
    {
      name: '307 redirect blocked',
      fn: async () => new Response('', { status: 307, headers: { Location: 'https://evil.example/' } }),
      expectPattern: /REDIRECT_BLOCKED/
    },
    {
      name: 'network timeout warns credit may have been spent',
      fn: async () => { const e = new Error(key); e.name = 'TimeoutError'; throw e },
      expectPattern: /DELIVERY_UNKNOWN_CHECK_CREDITS.*may have been spent/
    },
    {
      name: 'oversized >2MB payload rejected',
      fn: async () => new Response('x'.repeat(2_000_010), { status: 200 }),
      expectPattern: /RESPONSE_TOO_LARGE/
    },
    {
      name: 'malformed JSON rejected',
      fn: async () => new Response('<html>' + key + '</html>', { status: 200 }),
      expectPattern: /INVALID_RESPONSE/
    }
  ]

  for (const s of scenarios) {
    let count = 0
    const handle = connector({ FACESEARCH_API_KEY: key, FACESEARCH_CREDIT_LIMIT: '1' }, async () => {
      count++
      return s.fn()
    })
    const res1 = await handle(req('a'))
    assert.equal(res1.result.isError, true, s.name)
    assert.match(res1.result.content[0].text, s.expectPattern, s.name)
    assert.ok(!JSON.stringify(res1).includes(key), `Key leaked in ${s.name}`)
    // Second call must be blocked because local budget of 1 was already consumed!
    const res2 = await handle(req('b'))
    assert.equal(res2.result.isError, true, `${s.name} second attempt blocked`)
    assert.match(res2.result.content[0].text, /No attempts left/)
    assert.equal(count, 1, `${s.name} must never retry`)
  }
})

test('previews send no key, validate backend-aligned room_match bounds, catch case-folded duplicates, and refuse contact extras', async () => {
  const calls = []
  const handle = connector(env, async (url, init) => {
    calls.push({ url, init })
    return Response.json({
      source_count: 2,
      platform_count: 1,
      total_faces: 3,
      identified_count: 2,
      unidentified_count: 1,
      contacts: { db_providers_configured: ['private'] }
    })
  })

  // Valid calls across all 3 preview tools
  const validBio = 'AI founder looking to meet Series A infrastructure investors at this summit.'
  for (const [name, fields] of [
    ['auto_review', { urls: [image] }],
    ['dmca_draft', { urls: [image], reason: 'privacy' }],
    ['room_match', { my_bio_and_goal: validBio, cast: [{ face_id: 'face-01', likely_name: 'Alex Rivera', summary: 'Partner at Example Ventures', platforms: ['LinkedIn'] }] }]
  ]) {
    const res = await handle(req(10, fields, name))
    assert.equal(res.result.isError, undefined, `Expected success for ${name}`)
    const out = JSON.parse(res.result.content[0].text)
    assert.equal(out.preview, true)
    assert.equal(out.source_count, 2)
    assert.equal(out.contacts, undefined)
  }
  assert.equal(calls.length, 3)
  assert.ok(!JSON.stringify(calls).includes(key))
  for (const c of calls) {
    assert.equal(c.init.headers['X-API-Key'], undefined)
  }

  // Invalid preview inputs must all fail BEFORE hitting fetch
  const before = calls.length
  const badPreviewCalls = [
    ['dmca_draft', { urls: [image], requester_email: 'ignored@example.org' }],
    ['dmca_draft', { urls: [image], reason: 'trademark' }],
    ['dmca_draft', { urls: Array.from({ length: 31 }, (_, i) => `https://example.org/${i}.jpg`) }],
    ['auto_review', { urls: [image, 'https://EXAMPLE.ORG/a.jpg'] }], // case-folded host duplicate
    ['auto_review', { urls: Array.from({ length: 41 }, (_, i) => `https://example.org/${i}.jpg`) }],
    ['room_match', { my_bio_and_goal: 'short', cast: [{ face_id: 'f1' }] }], // < 8 chars
    ['room_match', { my_bio_and_goal: '        ', cast: [{ face_id: 'f1' }] }], // whitespace only
    ['room_match', { my_bio_and_goal: 'a'.repeat(1501), cast: [{ face_id: 'f1' }] }], // > 1500 chars
    ['room_match', { my_bio_and_goal: validBio, cast: [{ face_id: 'f'.repeat(65) }] }], // face_id > 64
    ['room_match', { my_bio_and_goal: validBio, cast: [{ face_id: 'f1', likely_name: 'n'.repeat(161) }] }],
    ['room_match', { my_bio_and_goal: validBio, cast: [{ face_id: 'f1', summary: 's'.repeat(1201) }] }],
    ['room_match', { my_bio_and_goal: validBio, cast: [{ face_id: 'f1', platforms: Array.from({ length: 13 }, (_, i) => `p${i}`) }] }],
    ['room_match', { my_bio_and_goal: validBio, cast: [{ face_id: 'f1', extra_field: 'nope' }] }]
  ]
  for (const [name, fields] of badPreviewCalls) {
    const r = await handle(req(11, fields, name))
    assert.equal(r.result.isError, true, `Expected validation error for ${name}: ${JSON.stringify(fields)}`)
  }
  assert.equal(calls.length, before)
})

test('facesearch_b2b_quote computes exact API credit tiers and $49-$199 DMCA Concierge bridges with zero network calls', async () => {
  let calls = 0
  const handle = connector({}, async () => { calls++; return success() })

  // API credit volume tier boundaries (aligned 1:1 with backend api_pricing.py)
  const expectedTiers = [
    [1, 0.5, 0.5, 0, 'Starter', true],
    [99, 0.5, 49.5, 0, 'Starter', true],
    [100, 0.5, 50, 0, 'Starter', false],
    [249, 0.5, 124.5, 0, 'Starter', false],
    [250, 0.4, 100, 20, 'Growth', false],
    [500, 0.4, 200, 20, 'Growth', false],
    [1000, 0.32, 320, 36, 'Scale', false],
    [2500, 0.28, 700, 44, 'High Volume', false],
    [5000, 0.25, 1250, 50, 'Volume 25c', false],
    [3999999, 0.25, 999999.75, 50, 'Volume 25c', false]
  ]
  for (const [credits, unitUsd, totalUsd, savings, label, needsExisting] of expectedTiers) {
    const res = await handle(req(20, { product: 'api_credits', credits }, 'b2b_quote'))
    assert.equal(res.result.isError, undefined)
    const q = JSON.parse(res.result.content[0].text)
    assert.equal(q.credits, credits)
    assert.equal(q.unit_price_usd, unitUsd)
    assert.equal(q.total_price_usd, totalUsd)
    assert.equal(q.savings_percent, savings)
    assert.equal(q.tier_label, label)
    assert.equal(q.requires_existing_api_access_below_100, needsExisting)
    assert.equal(q.charged, false)
    assert.equal(q.auto_renews, false)
    assert.equal(q.review_url, `${SITE_URL}/api-keys?credits=${credits}`)
    assert.equal(q.payment_rails.stripe_checkout.status, 'live')
    assert.equal(q.payment_rails.hosted_mcp.endpoint, `${SITE_URL}/api/mcp`)
    assert.equal(q.payment_rails.x402.status, 'planned')
  }

  // DMCA Concierge packages ($49, $149, $199)
  const expectedDmca = [
    ['global_optout_49', 49, 10, `${SITE_URL}/data-removal`],
    ['single_photo_filing', 149, 1, `${SITE_URL}/dmca`],
    ['full_sweep_199', 199, 10, `${SITE_URL}/dmca`]
  ]
  for (const [package_id, totalUsd, maxUrls, reviewUrl] of expectedDmca) {
    const res = await handle(req(21, { product: 'dmca_concierge', package_id }, 'b2b_quote'))
    assert.equal(res.result.isError, undefined)
    const q = JSON.parse(res.result.content[0].text)
    assert.equal(q.package_id, package_id)
    assert.equal(q.total_price_usd, totalUsd)
    assert.equal(q.max_urls, maxUrls)
    assert.equal(q.charged, false)
    assert.equal(q.notice_filed, false)
    assert.equal(q.guest_checkout_supported, true)
    assert.equal(q.review_url, reviewUrl)
    assert.equal(q.free_self_serve_url, `${SITE_URL}/data-removal`)
    assert.equal(q.payment_rails.stripe_checkout.status, 'live')
    assert.equal(q.payment_rails.x402.status, 'planned')
  }

  // Cross-parameter and bounds rejections
  for (const badArgs of [
    { product: 'unknown' },
    { product: 'api_credits', credits: 0 },
    { product: 'api_credits', credits: -10 },
    { product: 'api_credits', credits: 100.5 },
    { product: 'api_credits', credits: 4_000_000 },
    { product: 'api_credits', package_id: 'global_optout_49' },
    { product: 'dmca_concierge', credits: 100 },
    { product: 'dmca_concierge', package_id: 'nonexistent' }
  ]) {
    assert.equal((await handle(req(22, badArgs, 'b2b_quote'))).result.isError, true)
  }
  assert.equal(calls, 0)
})

test('JSON-RPC lifecycle, resources, and malformed payload handling', async () => {
  const handle = connector({}, async () => { throw new Error('no network') })

  // Malformed JSON-RPC root values return -32600 instead of silently dropping
  for (const bad of [null, [], 'hello', 42, { jsonrpc: '1.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 1, method: 'ping', params: [] }]) {
    const r = await handle(bad)
    assert.equal(r.error.code, -32600)
  }

  // Initialize version negotiation & capabilities
  const init = await handle({ jsonrpc: '2.0', id: 'init-1', method: 'initialize', params: { protocolVersion: '2025-03-26' } })
  assert.equal(init.result.protocolVersion, '2025-03-26')
  assert.equal(init.result.serverInfo.name, 'facesearch-ai-mcp')
  assert.ok(init.result.capabilities.resources)

  // Ping, resources, prompts, unknown method
  assert.deepEqual((await handle({ jsonrpc: '2.0', id: 2, method: 'ping' })).result, {})
  assert.equal((await handle({ jsonrpc: '2.0', id: 3, method: 'resources/list' })).result.resources.length, 2)
  assert.deepEqual((await handle({ jsonrpc: '2.0', id: 4, method: 'resources/templates/list' })).result.resourceTemplates, [])
  assert.deepEqual((await handle({ jsonrpc: '2.0', id: 5, method: 'prompts/list' })).result.prompts, [])

  const pricingRes = await handle({ jsonrpc: '2.0', id: 6, method: 'resources/read', params: { uri: 'facesearchai://pricing' } })
  const pricingJson = JSON.parse(pricingRes.result.contents[0].text)
  assert.equal(pricingJson.api_credit_packs.length, 6)
  assert.equal(pricingJson.dmca_concierge_packages.length, 3)

  const installRes = await handle({ jsonrpc: '2.0', id: 7, method: 'resources/read', params: { uri: 'facesearchai://install' } })
  assert.match(installRes.result.contents[0].text, /FACESEARCH_API_KEY/)

  assert.equal((await handle({ jsonrpc: '2.0', id: 8, method: 'resources/read', params: { uri: 'facesearchai://missing' } })).error.code, -32002)
  assert.equal((await handle({ jsonrpc: '2.0', id: 9, method: 'unknown/method' })).error.code, -32601)
})

test('stdio recovers from oversized line, lists five tools, and handles EOF without trailing newline', () => {
  const input = 'x'.repeat(70_000) + '\n{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n{"jsonrpc":"2.0","id":2,"method":"ping"}'
  const run = spawnSync(process.execPath, ['mcp/server.mjs'], { input, encoding: 'utf8', env: {} })
  assert.equal(run.status, 0)
  const lines = run.stdout.trim().split('\n').map(s => JSON.parse(s))
  assert.equal(lines.length, 3)
  assert.equal(lines[0].error.code, -32700)
  assert.equal(lines[1].result.tools.length, 5)
  assert.deepEqual(lines[2].result, {})
})

test('stdio end-to-end handshake, notification, tool calls, and resource reads work cleanly', () => {
  const messages = [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }),
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'facesearch_b2b_quote', arguments: { product: 'api_credits', credits: 500 } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'facesearch_b2b_quote', arguments: { product: 'dmca_concierge', package_id: 'full_sweep_199' } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'facesearchai://pricing' } })
  ].join('\n') + '\n'
  const run = spawnSync(process.execPath, ['mcp/server.mjs'], { input: messages, encoding: 'utf8', env: {} })
  assert.equal(run.status, 0)
  assert.equal(run.stderr, '')
  const lines = run.stdout.trim().split('\n').map(s => JSON.parse(s))
  assert.equal(lines.length, 4)
  assert.equal(lines[0].id, 1)
  assert.equal(lines[0].result.serverInfo.name, 'facesearch-ai-mcp')
  const apiQuote = JSON.parse(lines[1].result.content[0].text)
  assert.equal(apiQuote.total_price_usd, 200)
  assert.equal(apiQuote.charged, false)
  const dmcaQuote = JSON.parse(lines[2].result.content[0].text)
  assert.equal(dmcaQuote.total_price_usd, 199)
  assert.equal(dmcaQuote.guest_checkout_supported, true)
  const resource = JSON.parse(lines[3].result.contents[0].text)
  assert.equal(resource.api_credit_packs.length, 6)
  assert.equal(resource.dmca_concierge_packages.length, 3)
})

test('direct exports quoteB2B, classifyUpstreamError, redactPayload, and tools work programmatically', () => {
  assert.equal(tools.length, 5)
  assert.equal(quoteB2B({ product: 'api_credits', credits: 1000 }).total_price_usd, 320)
  assert.match(classifyUpstreamError({ status: 402, code: 'INSUFFICIENT_CREDITS', paid: true }), /INSUFFICIENT_CREDITS/)
  const redacted = JSON.parse(redactPayload({ apiKey: 'secret-key-val', creditBalance: 5, ok: 'keep' }, 'secret-key-val', []))
  assert.deepEqual(redacted, { ok: 'keep' })
})
