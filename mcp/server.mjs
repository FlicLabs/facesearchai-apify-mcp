#!/usr/bin/env node
import { pathToFileURL } from 'node:url'

export const API_BASE = 'https://api-v2.facesearchai.com/api/v1/'
export const SITE_URL = 'https://www.facesearchai.com'
export const SERVER_VERSION = '1.2.0'
const MAX_LINE_BYTES = 65_536
const MAX_RESPONSE_BYTES = 2_000_000
const MAX_SINGLE_CHECKOUT_CREDITS = 3_999_999
const MIN_INITIAL_CREDITS = 100
const BASE_UNIT_CENTS = 50

const SECRETS = /(^|[_-])(api[_-]?key|token|secret|password|authorization|stack|traceback|providers|session|device[_-]?code|base64|share[_-]?id|credits|balance|requester|key[_-]?id|result[_-]?timestamp)([_-]|$)/i
const CREDENTIAL_PARAM = /token|signature|secret|password|auth|key|^sig$|^code$|session/i
const DNS_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const PRIVATE_SUFFIX = /\.(internal|local|localhost|lan|home|arpa|corp|localdomain)$/
const SAFE_CODE = /^[A-Z0-9_]{1,64}$/
const REASONS = ['privacy', 'copyright', 'impersonation']
const MCP_PRESET_QUANTITIES = [100, 250, 500, 1000, 2500, 5000]

const CREDIT_TIERS = [
  { min: 1, max: 249, unitCents: 50, label: 'Starter' },
  { min: 250, max: 999, unitCents: 40, label: 'Growth' },
  { min: 1000, max: 2499, unitCents: 32, label: 'Scale' },
  { min: 2500, max: 4999, unitCents: 28, label: 'High Volume' },
  { min: 5000, max: null, unitCents: 25, label: 'Volume 25c' }
]

const DMCA_PACKAGES = {
  global_optout_49: {
    package_id: 'global_optout_49',
    name: 'Multi-Platform Face-Search & Web Opt-Out Concierge',
    short_name: 'Multi-Platform Opt-Out',
    total_price_usd: 49,
    max_urls: 10,
    review_url: SITE_URL + '/data-removal',
    deliverables: [
      'Done-for-you multi-platform opt-out across external face-search engines (PimEyes, FaceCheck.ID, Lenso.ai, Search4faces, Yandex)',
      'Google and Bing image de-indexing submissions',
      'Personalized GDPR / DMCA filing packets'
    ]
  },
  single_photo_filing: {
    package_id: 'single_photo_filing',
    name: 'Single-Photo Concierge Takedown Filing',
    short_name: 'Single-Photo Filing',
    total_price_usd: 149,
    max_urls: 1,
    review_url: SITE_URL + '/dmca',
    deliverables: [
      'Done-for-you DMCA / Privacy / Impersonation takedown filing with the external hosting website',
      'Upstream web host and CDN abuse escalation',
      'Google and Bing search de-indexing for 1 matched photo'
    ]
  },
  full_sweep_199: {
    package_id: 'full_sweep_199',
    name: 'Full-Sweep DMCA Takedown + Multi-Platform Opt-Out (Up to 10 URLs)',
    short_name: 'Full-Sweep Priority Filing',
    total_price_usd: 199,
    max_urls: 10,
    review_url: SITE_URL + '/dmca',
    deliverables: [
      'Priority done-for-you DMCA / Privacy takedown filing across up to 10 external source URLs',
      'Upstream web host and CDN abuse escalation',
      'Google and Bing search de-indexing plus multi-platform face-search opt-out packets with email confirmations'
    ]
  }
}

export class InputError extends Error {}

function check(value, reason = 'Check the supplied arguments and permissions.') {
  if (!value) throw new InputError(reason)
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

function validText(v, maxLen = 2048, minTrimLen = 1) {
  return typeof v === 'string' && v.length > 0 && v.length <= maxLen && v.trim().length >= minTrimLen
}

function safeErrorCode(value) {
  return typeof value === 'string' && SAFE_CODE.test(value) ? value : null
}

function normalizeKeyForSecrets(key) {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
}

export function publicURL(raw) {
  check(validText(raw, 2048) && /^https:\/\//i.test(raw) && !/[\s\\\0-\x1f\x7f]/.test(raw), 'Use a public HTTPS link.')
  let u
  try { u = new URL(raw) } catch { throw new InputError('Use a public HTTPS link.') }
  const rawQueryTokens = u.search ? u.search.slice(1).split('&').map(part => part.split('=')[0]) : []
  const decodedQueryKeys = [...u.searchParams.keys()]
  for (const token of rawQueryTokens) {
    let cur = token
    decodedQueryKeys.push(cur)
    for (let i = 0; i < 3; i++) {
      try {
        const next = decodeURIComponent(cur)
        if (next === cur) break
        cur = next
        decodedQueryKeys.push(cur)
      } catch { break }
    }
  }
  check(
    u.protocol === 'https:' && !u.port && !u.username && !u.password && !u.hash
      && u.hostname.length <= 253 && DNS_HOST.test(u.hostname) && !PRIVATE_SUFFIX.test(u.hostname)
      && !decodedQueryKeys.some(k => CREDENTIAL_PARAM.test(k)),
    'Use a public HTTPS link without credentials.'
  )
  return raw
}

export function canonicalizeUrl(raw) {
  const u = new URL(raw)
  return `${u.protocol}//${u.hostname}${u.pathname}${u.search}`
}

export function quoteB2B(args) {
  check(isPlainObject(args), 'Supply a valid B2B quote object.')
  const product = args.product
  check(product === 'api_credits' || product === 'dmca_concierge', 'Set product to api_credits or dmca_concierge.')

  if (product === 'api_credits') {
    check(args.package_id === undefined, 'Omit package_id when quoting api_credits.')
    const credits = args.credits === undefined ? MIN_INITIAL_CREDITS : args.credits
    check(
      Number.isSafeInteger(credits) && credits >= 1 && credits <= MAX_SINGLE_CHECKOUT_CREDITS,
      `Set credits to an integer between 1 and ${MAX_SINGLE_CHECKOUT_CREDITS}.`
    )
    const tier = CREDIT_TIERS.find(t => credits >= t.min && (t.max === null || credits <= t.max)) || CREDIT_TIERS[CREDIT_TIERS.length - 1]
    const totalCents = tier.unitCents * credits
    const savingsPercent = Math.max(0, Math.round((1 - tier.unitCents / BASE_UNIT_CENTS) * 100))
    const reviewUrl = `${SITE_URL}/api-keys?credits=${credits}`
    return {
      product: 'api_credits',
      credits,
      currency: 'USD',
      tier_label: tier.label,
      unit_price_usd: tier.unitCents / 100,
      total_price_usd: totalCents / 100,
      savings_percent: savingsPercent,
      minimum_initial_credits: MIN_INITIAL_CREDITS,
      requires_existing_api_access_below_100: credits < MIN_INITIAL_CREDITS,
      auto_renews: false,
      charged: false,
      payment_required: true,
      credits_never_expire: true,
      review_url: reviewUrl,
      api_access_url: `${SITE_URL}/api-access`,
      monthly_plans: [
        { plan_id: 'api_plan', name: 'API Starter', monthly_price_usd: 50, monthly_credits: 100 },
        { plan_id: 'api_scale_plan', name: 'API Scale + Founder Call', monthly_price_usd: 500, monthly_credits: 2000 }
      ],
      payment_rails: {
        stripe_checkout: {
          status: 'live',
          mode: 'one_time_payment',
          review_url: reviewUrl,
          note: 'Review credit quantity and USD total before paying. Opening the review link cannot charge you.'
        },
        hosted_mcp: {
          status: 'live',
          endpoint: `${SITE_URL}/api/mcp`,
          tool: 'prepare_checkout',
          preset_quantities: MCP_PRESET_QUANTITIES,
          direct_preset_match: MCP_PRESET_QUANTITIES.includes(credits)
        },
        x402: {
          status: 'planned',
          protocol: 'HTTP 402 / Base USDC',
          endpoint: null,
          note: 'x402 per-request machine payments are not yet live on api-v2.facesearchai.com. Use prepaid API credit packs via Stripe Checkout today.'
        }
      },
      instructions: credits < MIN_INITIAL_CREDITS
        ? 'Existing API customers can top up from 1 credit ($0.50). First-time API purchases start at 100 credits ($50.00). Review the total at review_url before paying.'
        : 'Review the quantity and total at review_url, then choose whether to pay. One successful API search uses one credit. Keep your API key out of chat.'
    }
  }

  check(args.credits === undefined, 'Omit credits when quoting dmca_concierge.')
  const packageId = args.package_id === undefined ? 'global_optout_49' : args.package_id
  const pkg = Object.hasOwn(DMCA_PACKAGES, packageId) ? DMCA_PACKAGES[packageId] : null
  check(pkg, 'Set package_id to global_optout_49, single_photo_filing, or full_sweep_199.')
  return {
    product: 'dmca_concierge',
    package_id: pkg.package_id,
    name: pkg.name,
    short_name: pkg.short_name,
    currency: 'USD',
    total_price_usd: pkg.total_price_usd,
    max_urls: pkg.max_urls,
    auto_renews: false,
    charged: false,
    payment_required: true,
    notice_filed: false,
    guest_checkout_supported: true,
    review_url: pkg.review_url,
    free_self_serve_url: `${SITE_URL}/data-removal`,
    deliverables: pkg.deliverables,
    payment_rails: {
      stripe_checkout: {
        status: 'live',
        mode: 'one_time_guest_checkout',
        review_url: pkg.review_url,
        note: 'Guest Stripe Checkout is supported with zero account creation required. No notice is filed until you submit and complete payment.'
      },
      hosted_mcp: {
        status: 'live',
        endpoint: `${SITE_URL}/api/mcp`,
        tool: 'get_pricing_and_plans'
      },
      x402: {
        status: 'planned',
        protocol: 'HTTP 402 / Base USDC',
        endpoint: null,
        note: 'DMCA Concierge requires legal perjury/accuracy attestations and currently settles via Stripe Checkout.'
      }
    },
    instructions: 'Removing your photo from Face Search AI own index is always free at free_self_serve_url. Open review_url to review package scope and start optional done-for-you filing.'
  }
}

export function classifyUpstreamError({ status = null, code = null, kind = 'http', paid = false } = {}) {
  const safeCode = safeErrorCode(code)
  if (kind === 'redirect' || (Number.isInteger(status) && status >= 300 && status < 400)) {
    return 'Unexpected redirect rejected (REDIRECT_BLOCKED). Requests are pinned to the official Face Search AI API origin.'
  }
  if (kind === 'timeout' || kind === 'network') {
    return paid
      ? 'Request timed out or failed in transit (DELIVERY_UNKNOWN_CHECK_CREDITS). A credit may have been spent; do not retry automatically without checking your balance.'
      : 'Preview request timed out or failed in transit (NETWORK_ERROR). No API credit was charged.'
  }
  if (kind === 'oversized') {
    return 'Upstream response exceeded the 2 MB safety limit (RESPONSE_TOO_LARGE). Check your balance before retrying.'
  }
  if (kind === 'invalid_json' || kind === 'invalid_payload') {
    return `Upstream returned an unusable response (${safeCode || 'INVALID_RESPONSE'}). Check your balance before retrying.`
  }
  if (status === 401) {
    return `Authentication failed (${safeCode || 'UNAUTHORIZED'}). No credit was charged. Verify FACESEARCH_API_KEY at ${SITE_URL}/api-access.`
  }
  if (status === 402) {
    return `Insufficient API credits (${safeCode || 'INSUFFICIENT_CREDITS'}). No credit was charged. Quote a prepaid pack with facesearch_b2b_quote or top up at ${SITE_URL}/api-keys.`
  }
  if (status === 403) {
    return `API access blocked (${safeCode || 'FORBIDDEN'}). No credit was charged. Check account status and email verification at ${SITE_URL}/api-access.`
  }
  if (status === 400) {
    return `Upstream rejected the input (${safeCode || 'BAD_REQUEST'}). No credit was charged because inputs are validated before deduction.`
  }
  if (status === 422) {
    return `Search returned no usable face match (${safeCode || 'UNPROCESSABLE_ENTITY'}). The API refunds credits on explicit 422 search failures; check your balance before retrying.`
  }
  if (status === 429) {
    return `Rate limit exceeded (${safeCode || 'RATE_LIMIT_EXCEEDED'}). No credit was charged. Wait before making another request.`
  }
  if (Number.isInteger(status) && status >= 500) {
    return `Upstream service error (${safeCode || 'UPSTREAM_ERROR'}, HTTP ${status}). Explicit provider failures are refunded by the API, but check your balance before retrying.`
  }
  return `Request did not complete (${safeCode || 'UPSTREAM_ERROR'}). Check your balance before retrying.`
}

export function redactPayload(data, key = '', submittedUrls = []) {
  const hidden = new Set(submittedUrls.filter(Boolean))
  for (const u of [...hidden]) {
    try { hidden.add(canonicalizeUrl(u)) } catch { /* ignore */ }
  }
  return JSON.stringify(data, (k, v) => {
    if (k && (SECRETS.test(normalizeKeyForSecrets(k)) || (key && k.includes(key)))) return undefined
    if (typeof v === 'string') {
      if (key && v.includes(key)) return '[redacted]'
      for (const u of hidden) {
        if (v.includes(u)) return '[redacted]'
      }
    }
    return v
  })
}

const text = (maxLength = 2048, minLength = 1) => ({ type: 'string', minLength, maxLength })
const ack = { type: 'boolean', const: true }
const links = maxItems => ({ type: 'array', items: { ...text(2048), format: 'uri' }, minItems: 1, maxItems, uniqueItems: true })
const externalTool = (name, description, properties, required) => ({
  name: 'facesearch_' + name,
  description: description + ' Ask the user before sending data to Face Search AI.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: { ...properties, confirmShare: ack },
    required: [...required, 'confirmShare']
  },
  annotations: {
    readOnlyHint: name !== 'reverse_search',
    destructiveHint: false,
    openWorldHint: true,
    idempotentHint: false
  }
})

export const tools = [
  externalTool(
    'reverse_search',
    'Request approval to spend one prepaid API credit on a public HTTPS image link. Do not retry automatically.',
    { image_url: { ...text(2048), format: 'uri' }, confirmCredit: ack },
    ['image_url', 'confirmCredit']
  ),
  externalTool(
    'auto_review',
    'Preview coverage of matched public HTTPS pages (0 API credits).',
    { urls: links(40) },
    ['urls']
  ),
  externalTool(
    'dmca_draft',
    'Preview DMCA / Privacy / Impersonation removal coverage (0 API credits). No notice is filed.',
    { urls: links(30), reason: { type: 'string', enum: REASONS } },
    ['urls']
  ),
  externalTool(
    'room_match',
    'Send the supplied bio, networking goal (8–1500 chars), and cast for an aggregate room preview (0 API credits).',
    {
      my_bio_and_goal: text(1500, 8),
      cast: {
        type: 'array',
        minItems: 1,
        maxItems: 40,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['face_id'],
          properties: {
            face_id: text(64),
            likely_name: text(160),
            summary: text(1200),
            platforms: { type: 'array', items: text(120), maxItems: 12 }
          }
        }
      }
    },
    ['my_bio_and_goal', 'cast']
  ),
  {
    name: 'facesearch_b2b_quote',
    description: 'Compute a local zero-charge USD quote and Stripe / hosted-MCP / x402 checkout bridge for prepaid API credit packs ($50–$1,250+) or Done-For-You DMCA Concierge packages ($49–$199). Never charges a card or sends data externally.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        product: { type: 'string', enum: ['api_credits', 'dmca_concierge'] },
        credits: { type: 'integer', minimum: 1, maximum: MAX_SINGLE_CHECKOUT_CREDITS },
        package_id: { type: 'string', enum: Object.keys(DMCA_PACKAGES) }
      },
      required: ['product']
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
      idempotentHint: true
    }
  }
]

const RESOURCES = [
  {
    uri: 'facesearchai://pricing',
    name: 'Face Search AI B2B Pricing & Checkout Bridges',
    mimeType: 'application/json'
  },
  {
    uri: 'facesearchai://install',
    name: 'Face Search AI MCP Quickstart (OpenAI, Claude, Cursor)',
    mimeType: 'text/markdown'
  }
]

const INSTALL_GUIDE = `# Face Search AI Local MCP Server

Run with Node.js 22+:
- Hosted public pricing/quote MCP (no API key): https://www.facesearchai.com/api/mcp
- Local stdio MCP: \`FACESEARCH_API_KEY=... FACESEARCH_CREDIT_LIMIT=5 node mcp/server.mjs\`

Security guardrails:
- Never paste FACESEARCH_API_KEY in chat; inject via server env only.
- Set FACESEARCH_CREDIT_LIMIT to 1–10 per process.
- Paid searches require confirmShare=true and confirmCredit=true.
- Use facesearch_b2b_quote for zero-charge USD quotes and Stripe checkout review links.
`

async function readBoundedBody(response) {
  if (!response.body) return ''
  const parts = []
  let bytes = 0
  for await (const part of response.body) {
    if ((bytes += part.byteLength) > MAX_RESPONSE_BYTES) {
      throw { kind: 'oversized', status: response.status }
    }
    parts.push(part)
  }
  return Buffer.concat(parts).toString('utf8')
}

function extractSafeErrorCode(rawText) {
  try {
    const parsed = JSON.parse(rawText)
    if (!isPlainObject(parsed)) return null
    const payload = isPlainObject(parsed.detail) ? parsed.detail : parsed
    return safeErrorCode(payload.error_code)
  } catch {
    return null
  }
}

async function readUpstreamResult(response, paid) {
  if (response.redirected || (response.status >= 300 && response.status < 400)) {
    throw { kind: 'redirect', status: response.status }
  }
  const rawText = await readBoundedBody(response)
  if (!response.ok) {
    throw { kind: 'http', status: response.status, code: extractSafeErrorCode(rawText) }
  }
  let json
  try {
    json = JSON.parse(rawText)
  } catch {
    throw { kind: 'invalid_json', status: response.status }
  }
  if (!isPlainObject(json)) {
    throw { kind: 'invalid_payload', status: response.status }
  }
  const detail = isPlainObject(json.detail) ? json.detail : json
  if (detail.status === 'error' || detail.error_code) {
    throw { kind: 'invalid_payload', status: response.status, code: safeErrorCode(detail.error_code) }
  }
  if (paid) {
    const items = Array.isArray(json.data) ? json.data : json.results
    if (json.status !== 'success' || !Array.isArray(items)) {
      throw { kind: 'invalid_payload', status: response.status }
    }
    return { status: 'success', data: items }
  }
  return json
}

const searchName = 'facesearch_reverse_search'
const quoteName = 'facesearch_b2b_quote'
const PREVIEW_COUNTS = ['source_count', 'unique_domain_count', 'platform_count', 'target_url_count', 'total_faces', 'identified_count', 'unidentified_count']

export function connector(env = process.env, sendRequest = fetch) {
  const key = env.FACESEARCH_API_KEY || ''
  const limit = env.FACESEARCH_CREDIT_LIMIT
  let remaining = /^(?:[1-9]|10)$/.test(limit || '') ? Number(limit) : 0
  const spent = new Set()

  return async function handle(request) {
    const badRequest = () => ({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } })
    if (!isPlainObject(request)) return badRequest()
    const { jsonrpc, method, id, params } = request
    if (jsonrpc !== '2.0' || typeof method !== 'string' || method.length === 0 || method.length > 80) {
      return id === undefined ? undefined : badRequest()
    }
    if (params !== undefined && !isPlainObject(params)) {
      return id === undefined ? undefined : badRequest()
    }
    if (id === undefined) return // Notifications can never spend a credit.
    const reply = result => ({ jsonrpc: '2.0', id, result })
    const error = (code, message) => ({ jsonrpc: '2.0', id: code === -32600 ? null : id, error: { code, message } })
    if (!(Number.isSafeInteger(id) || (validText(id, 128)))) return error(-32600, 'Invalid request')

    if (method === 'initialize') {
      return reply({
        protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(params?.protocolVersion)
          ? params.protocolVersion
          : '2025-11-25',
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false }
        },
        serverInfo: { name: 'facesearch-ai-mcp', version: SERVER_VERSION }
      })
    }
    if (method === 'ping') return reply({})
    if (method === 'tools/list') return reply({ tools })
    if (method === 'resources/list') return reply({ resources: RESOURCES })
    if (method === 'resources/templates/list') return reply({ resourceTemplates: [] })
    if (method === 'prompts/list') return reply({ prompts: [] })
    if (method === 'resources/read') {
      const uri = params?.uri
      if (uri === 'facesearchai://pricing') {
        const snapshot = {
          api_credit_packs: MCP_PRESET_QUANTITIES.map(credits => quoteB2B({ product: 'api_credits', credits })),
          dmca_concierge_packages: Object.keys(DMCA_PACKAGES).map(package_id => quoteB2B({ product: 'dmca_concierge', package_id }))
        }
        return reply({ contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(snapshot) }] })
      }
      if (uri === 'facesearchai://install') {
        return reply({ contents: [{ uri, mimeType: 'text/markdown', text: INSTALL_GUIDE }] })
      }
      return error(-32002, 'Unknown resource')
    }
    if (method !== 'tools/call') return error(-32601, 'Method not found')

    let paid = false
    try {
      const name = params?.name
      const schema = tools.find(t => t.name === name)?.inputSchema
      const args = params?.arguments
      check(schema && isPlainObject(args) && Object.keys(args).every(k => Object.hasOwn(schema.properties, k)))
      check(!key || !JSON.stringify(args).includes(key))

      if (name === quoteName) {
        return reply({ content: [{ type: 'text', text: JSON.stringify(quoteB2B(args)) }] })
      }

      check(args.confirmShare === true, 'Obtain user approval and set confirmShare=true before sharing.')
      paid = name === searchName
      let path, body
      const headers = { 'Content-Type': 'application/json' }
      const submittedUrls = []

      if (paid) {
        const image = publicURL(args.image_url)
        submittedUrls.push(image)
        check(args.confirmCredit === true, 'Obtain approval to spend one credit and set confirmCredit=true.')
        check(key && key.length <= 512 && /^[\x21-\x7E]+$/.test(key), 'Configure FACESEARCH_API_KEY on the server.')
        check(!spent.has(id), 'That search was already attempted. Check the balance before retrying.')
        check(remaining > 0, 'No attempts left. Set FACESEARCH_CREDIT_LIMIT to 1–10 when starting the server.')
        // Reserve synchronously. Never retry or restore the limit on an ambiguous failure.
        spent.add(id)
        remaining--
        path = 'api-service/search'
        headers['X-API-Key'] = key
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
        body = new URLSearchParams({ url: image })
      } else if (name === 'facesearch_room_match') {
        const cast = args.cast
        check(
          validText(args.my_bio_and_goal, 1500, 8),
          'Provide my_bio_and_goal with 8–1500 non-whitespace characters.'
        )
        check(Array.isArray(cast) && cast.length >= 1 && cast.length <= 40, 'Provide 1–40 cast members.')
        for (const v of cast) {
          check(
            isPlainObject(v) && validText(v.face_id, 64) && Object.entries(v).every(([field, item]) => {
              if (field === 'platforms') return Array.isArray(item) && item.length <= 12 && item.every(p => validText(p, 120))
              if (field === 'face_id') return validText(item, 64)
              if (field === 'likely_name') return validText(item, 160)
              if (field === 'summary') return validText(item, 1200)
              return false
            }),
            'Check cast member fields and length limits.'
          )
        }
        path = 'search/room-match'
        body = JSON.stringify({ cast, my_bio_and_goal: args.my_bio_and_goal })
      } else {
        check(Array.isArray(args.urls) && args.urls.length >= 1 && args.urls.length <= schema.properties.urls.maxItems)
        const cleanUrls = args.urls.map(publicURL)
        const canonical = cleanUrls.map(canonicalizeUrl)
        check(new Set(canonical).size === cleanUrls.length, 'Remove duplicate URLs.')
        if (name === 'facesearch_auto_review') {
          path = 'search/auto-review'
          body = JSON.stringify({ depth: 'brief', matches: cleanUrls.map(source_url => ({ source_url })) })
        } else {
          const reason = args.reason ?? 'copyright'
          check(REASONS.includes(reason), 'Set reason to privacy, copyright, or impersonation.')
          path = 'search/dmca-draft'
          body = JSON.stringify({ urls: cleanUrls, reason })
        }
      }

      let response
      try {
        response = await sendRequest(API_BASE + path, {
          method: 'POST',
          headers,
          body,
          redirect: 'error',
          signal: AbortSignal.timeout(40_000),
          credentials: 'omit'
        })
      } catch (err) {
        const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError'
        throw { kind: isTimeout ? 'timeout' : 'network' }
      }

      const result = await readUpstreamResult(response, paid)
      const data = paid
        ? result
        : { preview: true, ...Object.fromEntries(PREVIEW_COUNTS.filter(k => Number.isSafeInteger(result[k])).map(k => [k, result[k]])) }
      const safe = redactPayload(data, key, submittedUrls)
      return reply({ content: [{ type: 'text', text: safe }] })
    } catch (e) {
      if (e instanceof InputError) {
        return reply({ isError: true, content: [{ type: 'text', text: e.message }] })
      }
      const message = classifyUpstreamError({
        status: e?.status ?? null,
        code: e?.code ?? null,
        kind: e?.kind ?? 'http',
        paid
      })
      return reply({ isError: true, content: [{ type: 'text', text: message }] })
    }
  }
}

async function processLine(line, oversized, handle) {
  let response
  try {
    if (oversized) throw new Error('oversized')
    if (line.length) response = await handle(JSON.parse(line.toString('utf8')))
  } catch {
    response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid or oversized JSON' } }
  }
  if (response && !process.stdout.write(JSON.stringify(response) + '\n')) {
    await new Promise(resolve => process.stdout.once('drain', resolve))
  }
}

// Bound each JSON line before parsing and serialize requests to avoid unbounded work.
async function run() {
  const handle = connector()
  let line = Buffer.alloc(0)
  let oversized = false
  for await (const chunk of process.stdin) {
    let offset = 0
    while (offset < chunk.length) {
      const nl = chunk.indexOf(10, offset)
      const piece = chunk.subarray(offset, nl < 0 ? chunk.length : nl)
      oversized ||= piece.length + line.length > MAX_LINE_BYTES
      if (!oversized) line = Buffer.concat([line, piece])
      if (nl < 0) break
      await processLine(line, oversized, handle)
      line = Buffer.alloc(0)
      oversized = false
      offset = nl + 1
    }
  }
  if (line.length || oversized) {
    await processLine(line, oversized, handle)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run()
