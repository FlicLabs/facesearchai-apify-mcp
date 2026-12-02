#!/usr/bin/env node
/**
 * Official Face Search AI MCP Server (zero external dependencies, Node 22+).
 *
 * Environment variables:
 *   FACESEARCH_API_KEY       Official API key from https://www.facesearchai.com/api-access
 *   FACESEARCH_API_BASE_URL  Optional override (default: https://api-v2.facesearchai.com)
 */

import readline from 'node:readline'

const BASE_URL = (process.env.FACESEARCH_API_BASE_URL || 'https://api-v2.facesearchai.com').replace(/\/+$/, '')
const API_KEY = (process.env.FACESEARCH_API_KEY || '').trim()

const TOOLS = [
  {
    name: 'facesearch_reverse_search',
    description: 'Run an official Face Search AI reverse face search on a public HTTPS image URL (requires FACESEARCH_API_KEY).',
    inputSchema: {
      type: 'object',
      properties: {
        image_url: { type: 'string', description: 'Public HTTPS URL of a clear face image.' },
      },
      required: ['image_url'],
    },
  },
  {
    name: 'facesearch_auto_review',
    description: 'Cross-reference matched public webpage URLs into a concise zero-hallucination Identity Brief.',
    inputSchema: {
      type: 'object',
      properties: {
        urls: { type: 'array', items: { type: 'string' }, description: 'List of matched public URLs.' },
      },
      required: ['urls'],
    },
  },
  {
    name: 'facesearch_dmca_draft',
    description: 'Draft ready-to-send 17 U.S.C. § 512(c)(3) DMCA / GDPR Art. 17 takedown notices mapped to official platform removal portals.',
    inputSchema: {
      type: 'object',
      properties: {
        urls: { type: 'array', items: { type: 'string' } },
        reason: { type: 'string', enum: ['copyright', 'privacy', 'impersonation'] },
        requester_name: { type: 'string' },
        requester_email: { type: 'string' },
      },
      required: ['urls'],
    },
  },
  {
    name: 'facesearch_room_match',
    description: 'Rank parsed event/video cast members against a user bio and networking goal.',
    inputSchema: {
      type: 'object',
      properties: {
        my_bio_and_goal: { type: 'string' },
        cast: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              face_id: { type: 'string' },
              likely_name: { type: 'string' },
              summary: { type: 'string' },
              platforms: { type: 'array', items: { type: 'string' } },
            },
            required: ['face_id'],
          },
        },
      },
      required: ['my_bio_and_goal', 'cast'],
    },
  },
]

function authHeaders(extra = {}) {
  const h = { ...extra }
  if (API_KEY) h['X-API-Key'] = API_KEY
  return h
}

async function handleToolCall(name, args = {}) {
  if (name === 'facesearch_reverse_search') {
    if (!API_KEY) {
      throw new Error('FACESEARCH_API_KEY is not set. Create one at https://www.facesearchai.com/api-access')
    }
    const form = new URLSearchParams({ url: String(args.image_url || '') })
    const res = await fetch(`${BASE_URL}/api/v1/api-service/search`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/x-www-form-urlencoded' }),
      body: form,
    })
    return await res.json()
  }

  if (name === 'facesearch_auto_review') {
    const urls = Array.isArray(args.urls) ? args.urls : []
    const res = await fetch(`${BASE_URL}/api/v1/search/auto-review`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ matches: urls.slice(0, 40).map((u) => ({ source_url: String(u) })) }),
    })
    return await res.json()
  }

  if (name === 'facesearch_dmca_draft') {
    const res = await fetch(`${BASE_URL}/api/v1/search/dmca-draft`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        urls: Array.isArray(args.urls) ? args.urls.slice(0, 30) : [],
        reason: args.reason || 'copyright',
        requester_name: args.requester_name || undefined,
        requester_email: args.requester_email || undefined,
      }),
    })
    return await res.json()
  }

  if (name === 'facesearch_room_match') {
    const res = await fetch(`${BASE_URL}/api/v1/search/room-match`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        my_bio_and_goal: String(args.my_bio_and_goal || ''),
        cast: Array.isArray(args.cast) ? args.cast.slice(0, 40) : [],
      }),
    })
    return await res.json()
  }

  throw new Error(`Unknown tool: ${name}`)
}

function send(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`)
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', async (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let req
  try {
    req = JSON.parse(trimmed)
  } catch {
    return
  }

  const { id, method, params } = req
  if (method === 'notifications/initialized') return

  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'facesearch-ai-mcp', version: '1.0.0' },
        },
      })
      return
    }
    if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } })
      return
    }
    if (method === 'tools/call') {
      const data = await handleToolCall(params?.name, params?.arguments || {})
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        },
      })
      return
    }
    if (id !== undefined) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } })
    }
  } catch (err) {
    if (id !== undefined) {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err?.message || String(err) }],
        },
      })
    }
  }
})
