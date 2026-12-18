#!/usr/bin/env node
import { pathToFileURL } from 'node:url'

const API = 'https://api-v2.facesearchai.com/api/v1/'
const SECRETS = /(^|[_-])(api[_-]?key|token|secret|password|authorization|stack|traceback|providers|session|device[_-]?code|base64|share[_-]?id|credits|balance|requester|key[_-]?id|result_timestamp)([_-]|$)/i
const check = (value, reason = 'Check the supplied arguments and permissions.') => {
  if (!value) throw new InputError(reason)
}
class InputError extends Error {}

const text = { type: 'string', minLength: 1, maxLength: 2048 }
const ack = { type: 'boolean', const: true }
const links = maxItems => ({ type: 'array', items: { ...text, format: 'uri' }, minItems: 1, maxItems, uniqueItems: true })
const tool = (name, description, properties, required) => ({
  name: 'facesearch_' + name,
  description: description + ' Ask the user before sending data to Face Search AI.',
  inputSchema: { type: 'object', additionalProperties: false, properties: { ...properties, confirmShare: ack }, required: [...required, 'confirmShare'] },
  annotations: { readOnlyHint: name !== 'reverse_search', openWorldHint: true, idempotentHint: false }
})
const reasons = ['privacy', 'copyright', 'impersonation']
const searchName = 'facesearch_reverse_search'
const tools = [
  tool('reverse_search', 'Request approval to spend one API credit on a public HTTPS image link. Do not retry automatically.',
    { image_url: { ...text, format: 'uri' }, confirmCredit: ack }, ['image_url', 'confirmCredit']),
  tool('auto_review', 'Preview coverage of matched public HTTPS pages.', { urls: links(40) }, ['urls']),
  tool('dmca_draft', 'Preview removal coverage. No notice is filed.', { urls: links(30), reason: { type: 'string', enum: reasons } }, ['urls']),
  tool('room_match', 'Send the supplied bio, goal and cast for an aggregate room preview.', {
    my_bio_and_goal: text,
    cast: { type: 'array', minItems: 1, maxItems: 40, items: {
      type: 'object', additionalProperties: false, required: ['face_id'],
      properties: { face_id: text, likely_name: text, summary: text, platforms: { type: 'array', items: text, maxItems: 12 } }
    } }
  }, ['my_bio_and_goal', 'cast'])
]

function validText(v) { return typeof v === 'string' && v.length > 0 && v.length <= 2048 }
function publicURL(raw) {
  check(validText(raw) && /^https:\/\//i.test(raw) && !/[\s\\\0-\x1f]/.test(raw))
  let u
  try { u = new URL(raw) } catch { throw new InputError('Use a public HTTPS link.') }
  check(u && !u.port && !u.username && !u.password && !u.hash && /^[a-z0-9.-]+\.[a-z]{2,63}$/.test(u.hostname)
    && !/\.(internal|local|localhost|lan|home|arpa)$/.test(u.hostname)
    && ![...u.searchParams.keys()].some(k => /token|signature|secret|password|auth|key|^sig$|^code$|session/i.test(k)),
    'Use a public HTTPS link without credentials.')
  return raw
}

async function readResult(response) {
  if (!response.ok || response.redirected || !response.body) throw new Error()
  const parts = []
  let bytes = 0
  for await (const part of response.body) {
    if ((bytes += part.byteLength) > 2_000_000) throw new Error()
    parts.push(part)
  }
  const json = JSON.parse(Buffer.concat(parts).toString())
  if (!json || Array.isArray(json) || typeof json !== 'object') throw new Error()
  return json
}

export function connector(env = process.env, sendRequest = fetch) {
  const key = env.FACESEARCH_API_KEY || ''
  const limit = env.FACESEARCH_CREDIT_LIMIT
  let remaining = /^(?:[1-9]|10)$/.test(limit || '') ? Number(limit) : 0
  const spent = new Set()
  return async function handle(request) {
    const { method, id, params } = request || {}
    if (id === undefined) return // Notifications can never spend a credit.
    const reply = result => ({ jsonrpc: '2.0', id, result })
    const error = (code, message) => ({ jsonrpc: '2.0', id: code === -32600 ? null : id, error: { code, message } })
    if (request.jsonrpc !== '2.0' || !(Number.isSafeInteger(id) || (validText(id) && id.length <= 128))) return error(-32600, 'Invalid request')
    if (method === 'initialize') return reply({
      protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(params?.protocolVersion) ? params.protocolVersion : '2025-11-25',
      capabilities: { tools: {} }, serverInfo: { name: 'facesearch-ai-mcp', version: '1.1.0' }
    })
    if (method === 'ping') return reply({})
    if (method === 'tools/list') return reply({ tools })
    if (method !== 'tools/call') return error(-32601, 'Method not found')
    try {
      const name = params?.name
      const schema = tools.find(t => t.name === name)?.inputSchema
      const args = params?.arguments
      check(schema && args && Object.keys(args).every(k => Object.hasOwn(schema.properties, k)))
      check(args.confirmShare === true, 'Obtain user approval and set confirmShare=true before sharing.')
      check(!key || !JSON.stringify(args).includes(key))
      const paid = name === searchName
      let path, body
      const headers = { 'Content-Type': 'application/json' }
      if (paid) {
        const image = publicURL(args.image_url)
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
        check(validText(args.my_bio_and_goal) && Array.isArray(cast) && cast.length >= 1 && cast.length <= 40)
        for (const v of cast) {
          check(v && validText(v.face_id) && Object.entries(v).every(([field, item]) =>
            field === 'platforms' ? Array.isArray(item) && item.length <= 12 && item.every(validText)
              : ['summary', 'likely_name', 'face_id'].includes(field) && validText(item)))
        }
        path = 'search/room-match'
        body = JSON.stringify({ cast, my_bio_and_goal: args.my_bio_and_goal })
      } else {
        check(Array.isArray(args.urls) && args.urls.length && args.urls.length <= schema.properties.urls.maxItems)
        const urls = args.urls.map(publicURL)
        check(new Set(urls).size === urls.length)
        if (name === 'facesearch_auto_review') {
          path = 'search/auto-review'
          body = JSON.stringify({ depth: 'brief', matches: urls.map(source_url => ({ source_url })) })
        } else {
          const reason = args.reason ?? 'copyright'
          check(reasons.includes(reason))
          path = 'search/dmca-draft'
          body = JSON.stringify({ urls, reason })
        }
      }
      const result = await readResult(await sendRequest(API + path, {
        method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(40_000), credentials: 'omit'
      }))
      if (paid && (result.status !== 'success' || !Array.isArray(result.data))) throw new Error()
      const counts = ['source_count', 'unique_domain_count', 'platform_count', 'target_url_count', 'total_faces', 'identified_count', 'unidentified_count']
      const data = paid ? { status: 'success', data: result.data }
        : { preview: true, ...Object.fromEntries(counts.filter(k => Number.isSafeInteger(result[k])).map(k => [k, result[k]])) }
      const safe = JSON.stringify(data, (k, v) => {
        if (SECRETS.test(k) || (key && k.includes(key))) return undefined
        if (typeof v === 'string' && ((key && v.includes(key)) || (paid && v.includes(args.image_url)))) return '[redacted]'
        return v
      })
      return reply({ content: [{ type: 'text', text: safe }] })
    } catch (e) {
      return reply({ isError: true, content: [{ type: 'text', text: e instanceof InputError ? e.message : 'Request did not complete. Check the balance before retrying.' }] })
    }
  }
}

// Bound each JSON line before parsing and serialize requests to avoid unbounded work.
async function run() {
  const handle = connector()
  let line = Buffer.alloc(0), oversized = false
  for await (const chunk of process.stdin) {
    let offset = 0
    while (offset < chunk.length) {
      const nl = chunk.indexOf(10, offset)
      const piece = chunk.subarray(offset, nl < 0 ? chunk.length : nl)
      oversized ||= piece.length + line.length > 65_536
      if (!oversized) line = Buffer.concat([line, piece])
      if (nl < 0) break
      let response
      try {
        if (oversized) throw new Error()
        if (line.length) response = await handle(JSON.parse(line.toString()))
      } catch {
        response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid or oversized JSON' } }
      }
      if (response && !process.stdout.write(JSON.stringify(response) + '\n')) {
        await new Promise(resolve => process.stdout.once('drain', resolve))
      }
      line = Buffer.alloc(0)
      oversized = false
      offset = nl + 1
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run()
