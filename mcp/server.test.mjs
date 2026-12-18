import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { connector } from './server.mjs'

const key = 'example-test-secret'
const image = 'https://example.org/a.jpg'
const env = { FACESEARCH_API_KEY: key, FACESEARCH_CREDIT_LIMIT: '2', FACESEARCH_API_BASE_URL: 'https://untrusted.example' }
const req = (id, patch = {}, name = 'reverse_search') => ({
  jsonrpc: '2.0', id, method: 'tools/call', params: {
    name: 'facesearch_' + name,
    arguments: { ...(name === 'reverse_search' ? { image_url: image, confirmCredit: true } : {}), confirmShare: true, ...patch }
  }
})
const success = () => Response.json({ status: 'success', data: [{ url: 'https://example.org/b.jpg', x_api_key: key, hint: image, providers_used: ['private'] }], share_id: 'private' })
test('invalid consent, missing budgets, private or credentialed links and notifications make no requests', async () => {
  let calls = 0
  const stub = async () => { calls++; return success() }
  const handle = connector(env, stub)
  for (const p of [{ confirmShare: false }, { confirmCredit: 'true' }, { image_url: 'http://example.org' },
    { image_url: 'https://127.0.0.1/a' }, { image_url: 'https://u:p@example.org/' },
    { image_url: image + '?api_key=hidden' }, { api_key: 'other' }]) {
    assert.equal((await handle(req(1, p))).result.isError, true)
  }
  assert.equal(await handle(req(undefined)), undefined)
  for (const limit of ['0', '11', '-1', '1e0', '1.5', undefined]) {
    assert.ok((await connector({ ...env, FACESEARCH_CREDIT_LIMIT: limit }, stub)(req(1))).result.isError)
  }
  assert.equal(calls, 0)
})
test('concurrent requests, repeated id, fixed destination, no provider or credential output', async () => {
  const calls = []
  const handle = connector(env, async (url, init) => { calls.push({url, init}); return success() })
  const responses = await Promise.all([1, 1, 2, 3, 4].map(id => handle(req(id))))
  assert.equal(calls.length, 2)
  assert.equal(responses.filter(r => r.result.isError).length, 3)
  assert.doesNotMatch(JSON.stringify(responses), /private|example-test-secret|a\.jpg/)
  assert.match(JSON.stringify(responses), /b\.jpg/)
  for (const { url, init } of calls) {
    assert.equal(url, 'https://api-v2.facesearchai.com/api/v1/api-service/search')
    assert.equal(init.headers['X-API-Key'], key)
    assert.equal(init.redirect, 'error')
  }
})
test('errors are sanitized, never retried, and consume the local attempt', async () => {
  let count = 0
  const handle = connector(env, async () => {
    if (++count === 1) throw new Error(key)
    return new Response(key, {status: 403})
  })
  for (let i = 0; i < 3; i++) {
    const res = await handle(req(i))
    assert.ok(res.result.isError)
    assert.ok(!JSON.stringify(res).includes(key))
  }
  assert.equal(count, 2)
})
test('previews send no key, suppress provider and account data, refuse personal contact extras', async () => {
  const calls = []
  const handle = connector(env, async (url, init) => { calls.push(init); return Response.json({ source_count: 2, contacts: { db_providers_configured: ['private'] } }) })
  for (const [name, fields] of [['auto_review', { urls: [image] }], ['dmca_draft', { urls: [image] }],
    ['room_match', { my_bio_and_goal: 'demo', cast: [{ face_id: 'sample' }] }]]) {
    const res = await handle(req(10, fields, name))
    assert.deepEqual(JSON.parse(res.result.content[0].text), { preview: true, source_count: 2 })
  }
  assert.ok((await handle(req(11, { urls: [image], requester_email: 'ignored' }, 'dmca_draft'))).result.isError)
  assert.equal(calls.length, 3)
  assert.ok(!JSON.stringify(calls).includes(key))
})
test('stdio recovers from oversized line and lists four tools', () => {
  const run = spawnSync(process.execPath, ['mcp/server.mjs'], { input: 'x'.repeat(70_000) + '\n{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n', encoding: 'utf8', env: {} })
  assert.equal(run.status, 0)
  const [error, result] = run.stdout.trim().split('\n').map(s => JSON.parse(s))
  assert.equal(error.error.code, -32700)
  assert.equal(result.result.tools.length, 4)
})
