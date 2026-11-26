// ─────────────────────────────────────────────────────────────────────────────
// worker-personal-api.mjs — Personal OpenAI-compatible API keys & /v1 proxy
//
// Exports:
//  • handlePersonalApiRoutes({ request, env, url, path, method, origin, user, h })
//      GET    /api/v1/personal-keys
//      POST   /api/v1/personal-keys
//      DELETE /api/v1/personal-keys/:id
//  • handleOpenAICompatProxy({ request, env, url, path, method, origin, h })
//      GET    /v1/models
//      POST   /v1/chat/completions
// ─────────────────────────────────────────────────────────────────────────────

const MAX_KEYS_PER_USER = 10
const RATE_LIMIT_MAX = 30
const RATE_LIMIT_WINDOW_MS = 60_000

const DEFAULT_MODEL_BY_PROVIDER = {
  apisrouter: 'claude-sonnet-5.5',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-5',
  google: 'gemini-2.5-flash',
  openrouter: 'openai/gpt-4o-mini',
  deepseek: 'deepseek-chat',
  groq: 'llama-3.3-70b-versatile',
  mistral: 'mistral-small-2603',
  xai: 'grok-3',
  together: 'meta-llama/Llama-4-Scout-17B-16E-Instruct',
  perplexity: 'sonar',
  nvidia: 'google/gemma-4-31b-it',
  minimax: 'minimax-m3.1-flash',
  atlascloud: 'deepseek-v4.1-flash',
  meta: 'muse-spark-1.3',
}

let papiSchemaReady = false

async function ensurePapiSchema(env) {
  if (papiSchemaReady) return
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS papi_keys (
       id TEXT PRIMARY KEY,
       userId TEXT NOT NULL,
       label TEXT NOT NULL,
       keyPrefix TEXT NOT NULL,
       keyHash TEXT NOT NULL UNIQUE,
       lastUsedAt TEXT,
       createdAt TEXT NOT NULL
     )`,
  ).run()
  await env.DB.prepare(
    'CREATE INDEX IF NOT EXISTS idx_papi_keys_user ON papi_keys(userId, createdAt)',
  ).run()
  papiSchemaReady = true
}

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

async function sha256Hex(text) {
  const buf = new TextEncoder().encode(String(text))
  const digest = await crypto.subtle.digest('SHA-256', buf)
  return bytesToHex(new Uint8Array(digest))
}

function genId(h, prefix) {
  if (typeof h?.genId === 'function') return h.genId(prefix)
  const bytes = new Uint8Array(10)
  crypto.getRandomValues(bytes)
  return `${prefix}_${Date.now().toString(36)}${bytesToHex(bytes)}`.slice(0, 25)
}

function generatePersonalApiKey() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return `oa_${bytesToHex(bytes)}`
}

function openaiError(h, origin, status, message, type = 'invalid_request_error') {
  return h.jsonResponse({ error: { message, type } }, status, origin)
}

function corsHeadersForStream(origin) {
  return {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store, no-cache, must-revalidate, private',
    'access-control-allow-origin': origin || 'https://openagents.us',
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'access-control-allow-headers': 'Content-Type, Authorization, Accept, X-Requested-With',
    vary: 'Origin',
  }
}

// ── Memory injection ────────────────────────────────────────────────────────

function extractTextFromContent(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .filter(Boolean)
      .join(' ')
  }
  return ''
}

function tokenize(text) {
  return new Set(
    String(text || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3),
  )
}

function overlapScore(queryTokens, candidateText) {
  if (!queryTokens.size) return 0
  const cand = tokenize(candidateText)
  let hits = 0
  for (const t of queryTokens) {
    if (cand.has(t)) hits++
  }
  return hits
}

async function loadUserMemoryPrompt(env, userId, lastUserText) {
  const queryTokens = tokenize(lastUserText)
  const candidates = []

  try {
    const factsRes = await env.DB.prepare(
      'SELECT entity, key, value, updatedAt FROM mem_facts WHERE userId = ? ORDER BY updatedAt DESC LIMIT 20',
    )
      .bind(userId)
      .all()
    for (const f of factsRes.results || []) {
      const text = `${f.entity}.${f.key}: ${String(f.value || '').slice(0, 260)}`
      candidates.push({
        text,
        score: overlapScore(queryTokens, text) * 10 + 1,
        updatedAt: f.updatedAt || '',
      })
    }
  } catch {
    // mem_facts table may not exist yet
  }

  try {
    const entriesRes = await env.DB.prepare(
      'SELECT type, content, pinned, updatedAt FROM mem_entries WHERE userId = ? AND sensitive = 0 ORDER BY pinned DESC, updatedAt DESC LIMIT 20',
    )
      .bind(userId)
      .all()
    for (const e of entriesRes.results || []) {
      const text = `[${e.type || 'fact'}] ${String(e.content || '').slice(0, 280)}`
      candidates.push({
        text,
        score: overlapScore(queryTokens, text) * 10 + (e.pinned ? 3 : 0),
        updatedAt: e.updatedAt || '',
      })
    }
  } catch {
    // mem_entries table may not exist yet
  }

  candidates.sort((a, b) => b.score - a.score || String(b.updatedAt).localeCompare(String(a.updatedAt)))
  const topMemories = candidates.slice(0, 6).map((c) => `- ${c.text}`)

  const lessons = []
  try {
    const lessonsRes = await env.DB.prepare(
      'SELECT kind, text FROM mem_lessons WHERE userId = ? AND enabled = 1 ORDER BY score DESC, createdAt DESC LIMIT 5',
    )
      .bind(userId)
      .all()
    for (const l of lessonsRes.results || []) {
      if (l?.text) lessons.push(`- (${l.kind || 'do'}) ${String(l.text).slice(0, 220)}`)
    }
  } catch {
    // mem_lessons table may not exist yet
  }

  if (!topMemories.length && !lessons.length) return ''

  const sections = []
  if (topMemories.length) {
    sections.push(`Relevant OpenAgents memories about the user:\n${topMemories.join('\n')}`)
  }
  if (lessons.length) {
    sections.push(`User preferences & standing rules:\n${lessons.join('\n')}`)
  }
  return sections.join('\n\n')
}

function prependMemoryToMessages(messages, memoryBlock) {
  if (!memoryBlock) return messages
  const cloned = messages.map((m) => ({ ...m }))
  if (cloned.length > 0 && cloned[0]?.role === 'system') {
    const existing = extractTextFromContent(cloned[0].content)
    cloned[0].content = existing ? `${memoryBlock}\n\n${existing}` : memoryBlock
    return cloned
  }
  return [{ role: 'system', content: memoryBlock }, ...cloned]
}

// ── Provider resolution & adapters ──────────────────────────────────────────

async function resolveUserLlmConfig(env, h, userId, requestedModel) {
  const settings = await env.DB.prepare(
    'SELECT preferredProvider, preferredModel FROM user_settings WHERE userId = ?',
  )
    .bind(userId)
    .first()
    .catch(() => null)

  let provider = settings?.preferredProvider || 'apisrouter'
  let keys = await h.getUserApiKeyCandidates(env, userId, provider).catch(() => [])

  if (!keys.length) {
    const anyRow = await env.DB.prepare(
      'SELECT provider FROM llm_keys WHERE userId = ? AND apiKey IS NOT NULL ORDER BY updatedAt DESC LIMIT 1',
    )
      .bind(userId)
      .first()
      .catch(() => null)
    if (anyRow?.provider) {
      provider = anyRow.provider
      keys = await h.getUserApiKeyCandidates(env, userId, provider).catch(() => [])
    }
  }

  const req = String(requestedModel || '').trim()
  const isAuto = !req || req === 'openagents-auto' || req === 'auto' || req === 'default'
  const model = isAuto
    ? (settings?.preferredModel || DEFAULT_MODEL_BY_PROVIDER[provider] || 'gpt-4o-mini')
    : req

  return { provider, model, keys }
}

function buildOpenAICompletionJson(model, content, usage) {
  const id = `chatcmpl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  return {
    id,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop',
      },
    ],
    usage: usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  }
}

function buildSingleChunkSseResponse(model, content, origin) {
  const id = `chatcmpl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  const created = Math.floor(Date.now() / 1000)
  const chunk1 = {
    id,
    object: 'chat.completion.chunk',
    created,
    model,
    choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }],
  }
  const chunk2 = {
    id,
    object: 'chat.completion.chunk',
    created,
    model,
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
  }
  const payload = `data: ${JSON.stringify(chunk1)}\n\ndata: ${JSON.stringify(chunk2)}\n\ndata: [DONE]\n\n`
  return new Response(payload, { status: 200, headers: corsHeadersForStream(origin) })
}

async function callAnthropicCompat(apiKey, model, messages, { temperature, max_tokens }) {
  const systemParts = []
  const conv = []
  for (const m of messages) {
    const role = m?.role
    const text = extractTextFromContent(m?.content)
    if (role === 'system') {
      if (text) systemParts.push(text)
      continue
    }
    const mappedRole = role === 'assistant' ? 'assistant' : 'user'
    if (conv.length && conv[conv.length - 1].role === mappedRole) {
      conv[conv.length - 1].content += `\n${text}`
    } else {
      conv.push({ role: mappedRole, content: text || ' ' })
    }
  }
  while (conv.length && conv[0].role !== 'user') conv.shift()
  if (!conv.length) conv.push({ role: 'user', content: 'Hello' })

  const payload = {
    model,
    messages: conv,
    max_tokens: Number.isFinite(Number(max_tokens)) && Number(max_tokens) > 0 ? Math.min(Number(max_tokens), 8192) : 2048,
    ...(systemParts.length ? { system: systemParts.join('\n\n') } : {}),
    ...(Number.isFinite(Number(temperature)) ? { temperature: Number(temperature) } : {}),
  }

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(payload),
  }).catch(() => null)

  if (!res) return { status: 0, errorText: 'Network error contacting Anthropic' }
  if (!res.ok) return { status: res.status, errorText: await res.text().catch(() => '') }
  const data = await res.json().catch(() => ({}))
  const reply = (data?.content || [])
    .filter((b) => b?.type === 'text')
    .map((b) => b.text)
    .join('')
  const usage = data?.usage
    ? {
        prompt_tokens: Number(data.usage.input_tokens || 0),
        completion_tokens: Number(data.usage.output_tokens || 0),
        total_tokens: Number(data.usage.input_tokens || 0) + Number(data.usage.output_tokens || 0),
      }
    : undefined
  return { status: 200, content: reply, usage }
}

async function callGeminiCompat(apiKey, model, messages, { temperature, max_tokens }) {
  const systemParts = []
  const contents = []
  for (const m of messages) {
    const text = extractTextFromContent(m?.content)
    if (m?.role === 'system') {
      if (text) systemParts.push(text)
      continue
    }
    contents.push({
      role: m?.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: text || ' ' }],
    })
  }
  if (!contents.length) contents.push({ role: 'user', parts: [{ text: 'Hello' }] })

  const generationConfig = {}
  if (Number.isFinite(Number(max_tokens)) && Number(max_tokens) > 0) {
    generationConfig.maxOutputTokens = Math.min(Number(max_tokens), 8192)
  }
  if (Number.isFinite(Number(temperature))) {
    generationConfig.temperature = Number(temperature)
  }

  const payload = {
    contents,
    ...(systemParts.length ? { systemInstruction: { parts: [{ text: systemParts.join('\n\n') }] } } : {}),
    ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
  }

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(payload),
    },
  ).catch(() => null)

  if (!res) return { status: 0, errorText: 'Network error contacting Google Gemini' }
  if (!res.ok) return { status: res.status, errorText: await res.text().catch(() => '') }
  const data = await res.json().catch(() => ({}))
  const reply = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p?.text || '')
    .join('')
  const u = data?.usageMetadata
  const usage = u
    ? {
        prompt_tokens: Number(u.promptTokenCount || 0),
        completion_tokens: Number(u.candidatesTokenCount || 0),
        total_tokens: Number(u.totalTokenCount || 0),
      }
    : undefined
  return { status: 200, content: reply, usage }
}

// ── 1. Authenticated key-management routes ──────────────────────────────────

const KEY_ID_RE = /^\/api\/v1\/personal-keys\/([^/]+)$/

export async function handlePersonalApiRoutes({ request, env, url, path, method, origin, user, h }) {
  const isBase = path === '/api/v1/personal-keys'
  const idMatch = KEY_ID_RE.exec(path || '')
  if (!isBase && !idMatch) return null

  const json = (body, status = 200) => h.jsonResponse(body, status, origin)
  if (!user) return json({ statusCode: 401, message: 'Unauthorized' }, 401)

  await ensurePapiSchema(env)

  if (isBase && method === 'GET') {
    const res = await env.DB.prepare(
      'SELECT id, label, keyPrefix, lastUsedAt, createdAt FROM papi_keys WHERE userId = ? ORDER BY createdAt DESC',
    )
      .bind(user.id)
      .all()
    return json(res.results || [], 200)
  }

  if (isBase && method === 'POST') {
    const countRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM papi_keys WHERE userId = ?')
      .bind(user.id)
      .first()
    if (Number(countRow?.cnt || 0) >= MAX_KEYS_PER_USER) {
      return json(
        { statusCode: 400, message: `Maximum of ${MAX_KEYS_PER_USER} personal API keys reached. Revoke one first.` },
        400,
      )
    }

    const body = await request.json().catch(() => ({}))
    const label = String(body?.label || '').trim().slice(0, 80) || 'Personal Key'
    const apiKey = generatePersonalApiKey()
    const keyPrefix = `${apiKey.slice(0, 11)}...`
    const keyHash = await sha256Hex(apiKey)
    const id = genId(h, 'pk')
    const createdAt = new Date().toISOString()

    await env.DB.prepare(
      `INSERT INTO papi_keys (id, userId, label, keyPrefix, keyHash, lastUsedAt, createdAt)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
    )
      .bind(id, user.id, label, keyPrefix, keyHash, createdAt)
      .run()

    return json({ id, label, keyPrefix, apiKey, createdAt }, 201)
  }

  if (idMatch && method === 'DELETE') {
    const keyId = decodeURIComponent(idMatch[1])
    const res = await env.DB.prepare('DELETE FROM papi_keys WHERE id = ? AND userId = ?')
      .bind(keyId, user.id)
      .run()
    if (res?.meta && res.meta.changes === 0) {
      return json({ statusCode: 404, message: 'API key not found' }, 404)
    }
    return json({ ok: true, id: keyId }, 200)
  }

  return json({ statusCode: 405, message: 'Method not allowed' }, 405)
}

// ── 2. Public OpenAI-compatible proxy (/v1/models, /v1/chat/completions) ───

export async function handleOpenAICompatProxy({ request, env, url, path, method, origin, h }) {
  if (path !== '/v1/models' && path !== '/v1/chat/completions') return null

  if ((path === '/v1/models' && method !== 'GET') || (path === '/v1/chat/completions' && method !== 'POST')) {
    return openaiError(h, origin, 405, 'Method not allowed', 'invalid_request_error')
  }

  await ensurePapiSchema(env)

  const authHeader = request.headers.get('authorization') || ''
  const rawKey = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : ''
  if (!rawKey || !rawKey.startsWith('oa_')) {
    return openaiError(h, origin, 401, 'Invalid OpenAgents API key', 'authentication_error')
  }

  const keyHash = await sha256Hex(rawKey)
  const row = await env.DB.prepare('SELECT id, userId, label FROM papi_keys WHERE keyHash = ? LIMIT 1')
    .bind(keyHash)
    .first()
    .catch(() => null)
  if (!row?.userId) {
    return openaiError(h, origin, 401, 'Invalid OpenAgents API key', 'authentication_error')
  }

  if (await h.hitRateLimit(env, `papi:${row.userId}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS)) {
    return openaiError(h, origin, 429, 'Rate limit exceeded. Please retry shortly.', 'rate_limit_error')
  }

  // Update lastUsedAt asynchronously (best-effort)
  const touchPromise = env.DB.prepare('UPDATE papi_keys SET lastUsedAt = ? WHERE id = ?')
    .bind(new Date().toISOString(), row.id)
    .run()
    .catch(() => null)

  if (path === '/v1/models') {
    const settings = await env.DB.prepare(
      'SELECT preferredProvider, preferredModel FROM user_settings WHERE userId = ?',
    )
      .bind(row.userId)
      .first()
      .catch(() => null)
    const created = Math.floor(Date.now() / 1000)
    const modelIds = ['openagents-auto']
    if (settings?.preferredModel && !modelIds.includes(settings.preferredModel)) {
      modelIds.push(settings.preferredModel)
    }
    for (const fallbackId of ['claude-sonnet-5.5', 'gpt-4o-mini', 'gemini-2.5-flash']) {
      if (!modelIds.includes(fallbackId)) modelIds.push(fallbackId)
    }
    await touchPromise
    return h.jsonResponse(
      {
        object: 'list',
        data: modelIds.map((id) => ({
          id,
          object: 'model',
          created,
          owned_by: id === 'openagents-auto' ? 'openagents' : (settings?.preferredProvider || 'openagents'),
        })),
      },
      200,
      origin,
    )
  }

  // POST /v1/chat/completions
  const body = await request.json().catch(() => null)
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    return openaiError(h, origin, 400, 'Request body must include a non-empty "messages" array.', 'invalid_request_error')
  }

  const { model: requestedModel, messages, stream = false, temperature, max_tokens } = body
  const { provider, model: targetModel, keys } = await resolveUserLlmConfig(env, h, row.userId, requestedModel)
  if (!keys.length) {
    return openaiError(
      h,
      origin,
      400,
      'No LLM API key configured in your OpenAgents account. Add one at https://openagents.us/settings/config.',
      'invalid_request_error',
    )
  }

  // Load up to 6 relevant memories + enabled lessons and prepend to system prompt
  let lastUserText = ''
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user') {
      lastUserText = extractTextFromContent(messages[i].content)
      break
    }
  }
  const memoryBlock = await loadUserMemoryPrompt(env, row.userId, lastUserText).catch(() => '')
  const augmentedMessages = prependMemoryToMessages(messages, memoryBlock)

  // Anthropic native adapter
  if (provider === 'anthropic') {
    let last = null
    for (const k of keys) {
      const r = await callAnthropicCompat(k.apiKey, targetModel, augmentedMessages, { temperature, max_tokens })
      last = r
      if (r.status === 200) {
        await touchPromise
        if (stream) return buildSingleChunkSseResponse(targetModel, r.content, origin)
        return h.jsonResponse(buildOpenAICompletionJson(targetModel, r.content, r.usage), 200, origin)
      }
      if (![401, 402, 403, 429].includes(r.status)) break
    }
    return openaiError(
      h,
      origin,
      last?.status && last.status >= 400 ? last.status : 502,
      `Upstream Anthropic error (${last?.status || 'network'}): ${String(last?.errorText || '').slice(0, 300)}`,
      'upstream_error',
    )
  }

  // Google Gemini native adapter
  if (provider === 'google') {
    let last = null
    for (const k of keys) {
      const r = await callGeminiCompat(k.apiKey, targetModel, augmentedMessages, { temperature, max_tokens })
      last = r
      if (r.status === 200) {
        await touchPromise
        if (stream) return buildSingleChunkSseResponse(targetModel, r.content, origin)
        return h.jsonResponse(buildOpenAICompletionJson(targetModel, r.content, r.usage), 200, origin)
      }
      if (![401, 402, 403, 429].includes(r.status)) break
    }
    return openaiError(
      h,
      origin,
      last?.status && last.status >= 400 ? last.status : 502,
      `Upstream Gemini error (${last?.status || 'network'}): ${String(last?.errorText || '').slice(0, 300)}`,
      'upstream_error',
    )
  }

  // OpenAI-compatible providers (apisrouter, openai, openrouter, deepseek, groq, etc.)
  const upstreamPayload = {
    model: targetModel,
    messages: augmentedMessages,
    stream: Boolean(stream),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(max_tokens !== undefined ? { max_tokens } : {}),
  }

  let lastStatus = 0
  let lastErrorText = ''
  for (const k of keys) {
    const baseUrl = h.validateSafeLlmBaseUrl(k.baseUrl, provider)
    const upstreamRes = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${k.apiKey}`,
      },
      body: JSON.stringify(upstreamPayload),
    }).catch(() => null)

    if (!upstreamRes) {
      lastStatus = 0
      lastErrorText = 'Network error contacting upstream provider'
      continue
    }

    if (upstreamRes.ok) {
      await touchPromise
      const ct = (upstreamRes.headers.get('content-type') || '').toLowerCase()
      if (stream && ct.includes('text/event-stream') && upstreamRes.body) {
        return new Response(upstreamRes.body, {
          status: 200,
          headers: corsHeadersForStream(origin),
        })
      }
      const data = await upstreamRes.json().catch(() => null)
      if (!data) {
        return openaiError(h, origin, 502, 'Invalid JSON from upstream provider', 'upstream_error')
      }
      return h.jsonResponse(data, 200, origin)
    }

    lastStatus = upstreamRes.status
    lastErrorText = await upstreamRes.text().catch(() => '')
    if (![401, 402, 403, 429].includes(upstreamRes.status)) break
  }

  return openaiError(
    h,
    origin,
    lastStatus >= 400 ? lastStatus : 502,
    `Upstream ${provider} error (${lastStatus || 'network'}): ${String(lastErrorText).slice(0, 300)}`,
    'upstream_error',
  )
}
