// Vision turns for the live voice-call page (screen share / camera).
//  • POST /api/v1/vision/turn  (auth) {transcript, imageBase64 (data URL), history?, model?} → {reply}
// Runs on the user's OWN stored LLM key. Rate-limited to 20/min/user; image capped at ~1.5MB.
// h: { jsonResponse, getUserApiKeyCandidates, hitRateLimit, genId, validateSafeLlmBaseUrl }

const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024
const DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/

// Model-name heuristics for vision capability.
const VISION_HINTS = [/gpt-4o/i, /gpt-4\.1/i, /gpt-5/i, /o3|o4/i, /claude/i, /gemini/i, /vision/i, /-vl\b|vl-/i, /llava/i, /pixtral/i, /grok-(2-vision|4)/i, /llama-?4/i, /qwen.*vl/i]
const NON_VISION_PROVIDERS = new Set(['deepseek', 'groq'])
const DEFAULT_VISION_MODEL = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-5',
  google: 'gemini-2.5-flash',
  openrouter: 'openai/gpt-4o-mini',
  apisrouter: 'gpt-4o-mini',
}

function looksVision(model) {
  return VISION_HINTS.some((re) => re.test(String(model || '')))
}

const SYSTEM =
  'You are the user\'s avatar on a live voice call. The user is sharing their screen or camera; an image of the current frame is attached. ' +
  'Reply conversationally and briefly (1-4 short sentences, spoken aloud — no markdown, no lists). Reference what you see when relevant.'

function sanitizeHistory(history) {
  if (!Array.isArray(history)) return []
  return history
    .slice(-10)
    .map((t) => ({
      role: t?.role === 'agent' || t?.role === 'assistant' ? 'assistant' : 'user',
      content: String(t?.text ?? t?.content ?? '').slice(0, 2000),
    }))
    .filter((t) => t.content)
}

async function callOpenAICompat(baseUrl, apiKey, model, history, text, dataUrl) {
  const messages = [
    { role: 'system', content: SYSTEM },
    ...history,
    { role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: dataUrl } }] },
  ]
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages, max_tokens: 400 }),
  }).catch(() => null)
  if (!res) return { status: 0 }
  if (!res.ok) return { status: res.status, body: await res.text().catch(() => '') }
  const j = await res.json().catch(() => ({}))
  const c = j?.choices?.[0]?.message?.content
  const reply = Array.isArray(c) ? c.map((p) => p?.text || '').join('') : String(c || '')
  return { status: 200, reply: reply.trim() }
}

async function callAnthropic(apiKey, model, history, text, mime, b64) {
  const msgs = []
  for (const m of history) {
    if (msgs.length && msgs[msgs.length - 1].role === m.role) msgs[msgs.length - 1].content += `\n${m.content}`
    else msgs.push({ ...m })
  }
  while (msgs.length && msgs[0].role !== 'user') msgs.shift()
  if (msgs.length && msgs[msgs.length - 1].role === 'user') msgs.pop()
  msgs.push({
    role: 'user',
    content: [
      { type: 'image', source: { type: 'base64', media_type: mime, data: b64 } },
      { type: 'text', text },
    ],
  })
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, system: SYSTEM, messages: msgs, max_tokens: 400 }),
  }).catch(() => null)
  if (!res) return { status: 0 }
  if (!res.ok) return { status: res.status, body: await res.text().catch(() => '') }
  const j = await res.json().catch(() => ({}))
  const reply = (j?.content || []).filter((b) => b?.type === 'text').map((b) => b.text).join('')
  return { status: 200, reply: reply.trim() }
}

async function callGemini(apiKey, model, history, text, mime, b64) {
  const contents = history.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }))
  contents.push({ role: 'user', parts: [{ inline_data: { mime_type: mime, data: b64 } }, { text }] })
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents, generationConfig: { maxOutputTokens: 400 } }),
    },
  ).catch(() => null)
  if (!res) return { status: 0 }
  if (!res.ok) return { status: res.status, body: await res.text().catch(() => '') }
  const j = await res.json().catch(() => ({}))
  const reply = (j?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || '').join('')
  return { status: 200, reply: reply.trim() }
}

export async function handleVisionRoutes({ request, env, url, path, method, origin, user, h }) {
  if (path !== '/api/v1/vision/turn') return null
  const json = (b, s = 200) => h.jsonResponse(b, s, origin)
  if (method !== 'POST') return json({ statusCode: 405, message: 'Method not allowed' }, 405)
  if (!user) return json({ statusCode: 401, message: 'Unauthorized' }, 401)

  if (await h.hitRateLimit(env, `vision:turn:${user.id}`, 20, 60 * 1000)) {
    return json({ statusCode: 429, message: 'Too many vision turns. Wait a moment.' }, 429)
  }

  const body = await request.json().catch(() => null)
  if (!body) return json({ statusCode: 400, message: 'Invalid JSON' }, 400)
  const transcript = String(body.transcript || '').trim().slice(0, 4000) || 'Describe what you see.'
  const dataUrl = String(body.imageBase64 || '')
  const m = DATA_URL_RE.exec(dataUrl)
  if (!m) return json({ statusCode: 400, message: 'imageBase64 must be a JPEG/PNG/WebP data URL.' }, 400)
  const mime = m[1] === 'image/jpg' ? 'image/jpeg' : m[1]
  const b64 = m[2].replace(/\s+/g, '')
  if (Math.floor((b64.length * 3) / 4) > MAX_IMAGE_BYTES) {
    return json({ statusCode: 413, message: 'Image too large (max ~1.5MB).' }, 413)
  }
  const history = sanitizeHistory(body.history)

  const settings = await env.DB.prepare('SELECT preferredProvider, preferredModel FROM user_settings WHERE userId = ?')
    .bind(user.id)
    .first()
    .catch(() => null)
  let provider = settings?.preferredProvider || 'apisrouter'
  let model = String(body.model || settings?.preferredModel || '').trim()
  let keys = await h.getUserApiKeyCandidates(env, user.id, provider)
  if (keys.length === 0) {
    const anyRow = await env.DB.prepare(
      'SELECT provider FROM llm_keys WHERE userId = ? AND apiKey IS NOT NULL ORDER BY updatedAt DESC LIMIT 1',
    )
      .bind(user.id)
      .first()
      .catch(() => null)
    if (anyRow?.provider) {
      provider = anyRow.provider
      model = String(body.model || '').trim()
      keys = await h.getUserApiKeyCandidates(env, user.id, provider)
    }
  }
  if (keys.length === 0) {
    return json({ statusCode: 400, code: 'NO_KEY', message: 'Add your own LLM API key in Settings to use screen/camera vision.' }, 400)
  }
  if (NON_VISION_PROVIDERS.has(provider) || provider === 'ollama' && !looksVision(model)) {
    return json({ statusCode: 400, code: 'NOT_VISION', message: `Your provider (${provider}) doesn't support images. Switch to an OpenAI, Anthropic, Gemini or OpenRouter vision model.` }, 400)
  }
  if (!model || !looksVision(model)) {
    const fallback = DEFAULT_VISION_MODEL[provider]
    if (!fallback && model) {
      return json({ statusCode: 400, code: 'NOT_VISION', message: `The model "${model}" doesn't appear to support images. Pick a vision-capable model (e.g. GPT-4o, Claude, Gemini).` }, 400)
    }
    model = fallback || model
  }

  let last = null
  for (const k of keys) {
    let r
    if (provider === 'anthropic') r = await callAnthropic(k.apiKey, model, history, transcript, mime, b64)
    else if (provider === 'google') r = await callGemini(k.apiKey, model, history, transcript, mime, b64)
    else {
      const baseUrl = h.validateSafeLlmBaseUrl(k.baseUrl, provider)
      r = await callOpenAICompat(baseUrl, k.apiKey, model, history, transcript, dataUrl)
    }
    last = r
    if (r.status === 200) {
      return r.reply ? json({ reply: r.reply, model, provider }) : json({ statusCode: 502, message: 'The model returned no reply.' }, 502)
    }
    if (![401, 402, 403, 429].includes(r.status)) break
  }
  const detail = String(last?.body || '')
  if (last?.status === 400 && /image|vision|multimodal|content.*type/i.test(detail)) {
    return json({ statusCode: 400, code: 'NOT_VISION', message: `The model "${model}" rejected the image — it may not be vision-capable.` }, 400)
  }
  return json({ statusCode: 502, message: `Vision request failed (${last?.status || 'network'}).` }, 502)
}
