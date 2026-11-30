// ─────────────────────────────────────────────────────────────────────────────
// worker-automation.mjs — scheduled runs (cron trigger) + two-way Telegram bot
//
//  • runScheduled(env, h, ctx)            — call from `scheduled()` every 5 min
//  • handleTelegramWebhook({ request, env, url, path, method, origin, h, ctx })
//      PUBLIC: POST /api/v1/webhooks/telegram/:userId/:secret
// ─────────────────────────────────────────────────────────────────────────────

import {
  ensureProductivitySchema,
  executeCronJob,
  computeNextRunAt,
  generateUserBriefing,
  callUserLlm,
} from './worker-productivity.mjs'
import { sendEmail } from './worker-email.mjs'

const MAX_JOBS_PER_RUN = 20
const MAX_BRIEFINGS_PER_RUN = 20
const TG_HISTORY = 12
const TG_MAX_MSG = 3900
const TG_MAX_PHOTO_BYTES = 1.5 * 1024 * 1024

const TG_VISION_HINTS = [/gpt-4o/i, /gpt-4\.1/i, /gpt-5/i, /gpt-6/i, /o3|o4/i, /claude/i, /gemini/i, /vision/i, /-vl\b|vl-/i, /llava/i, /pixtral/i, /grok-(2-vision|4)/i, /llama-?4/i, /qwen.*vl/i]
const TG_NON_VISION_PROVIDERS = new Set(['deepseek', 'groq'])
const TG_DEFAULT_VISION_MODEL = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-5',
  google: 'gemini-2.5-flash',
  openrouter: 'openai/gpt-4o-mini',
  apisrouter: 'claude-sonnet-5.5',
}

let autoSchemaReady = false
async function ensureAutoSchema(env) {
  if (autoSchemaReady) return
  const stmts = [
    `CREATE TABLE IF NOT EXISTS auto_cron_state (
       jobId TEXT PRIMARY KEY,
       userId TEXT NOT NULL,
       nextRunAt TEXT,
       lastRunAt TEXT,
       lastError TEXT,
       updatedAt TEXT NOT NULL
     )`,
    `CREATE TABLE IF NOT EXISTS auto_briefing_state (
       userId TEXT PRIMARY KEY,
       lastDateKey TEXT,
       updatedAt TEXT NOT NULL
     )`,
    `CREATE TABLE IF NOT EXISTS auto_tg_state (
       userId TEXT PRIMARY KEY,
       chatId TEXT,
       conversationId TEXT,
       updatedAt TEXT NOT NULL
     )`,
  ]
  for (const sql of stmts) await env.DB.prepare(sql).run()
  autoSchemaReady = true
}

function genId(h, prefix) {
  if (typeof h?.genId === 'function') return h.genId(prefix)
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
}

function safeEq(h, a, b) {
  a = String(a || '')
  b = String(b || '')
  if (typeof h?.timingSafeEqualStr === 'function') return h.timingSafeEqualStr(a, b)
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

function escHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

// ── Telegram helpers ────────────────────────────────────────────────────────

async function getTelegramConfig(env, h, userId) {
  const cfg = await env.DB.prepare(
    "SELECT encryptedToken, metadataJson FROM intg_channel_config WHERE userId = ? AND channel = 'telegram'",
  ).bind(userId).first().catch(() => null)
  let token = null
  if (cfg?.encryptedToken && typeof h?.decryptSecret === 'function') {
    token = await h.decryptSecret(env, cfg.encryptedToken).catch(() => null)
  }
  if (!token && env.TELEGRAM_BOT_TOKEN) token = env.TELEGRAM_BOT_TOKEN
  let meta = {}
  try { meta = JSON.parse(cfg?.metadataJson || '{}') || {} } catch { meta = {} }
  return { token, meta, exists: Boolean(cfg) }
}

async function tgSend(token, chatId, text) {
  if (!token || !chatId) return false
  const body = String(text || '').trim() || '(empty)'
  let ok = true
  for (let i = 0; i < body.length && i < TG_MAX_MSG * 4; i += TG_MAX_MSG) {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: body.slice(i, i + TG_MAX_MSG), disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => null)
    if (!res || !res.ok) ok = false
  }
  return ok
}

async function getLinkedChatId(env, userId) {
  const st = await env.DB.prepare('SELECT chatId FROM auto_tg_state WHERE userId = ?').bind(userId).first().catch(() => null)
  if (st?.chatId) return st.chatId
  const link = await env.DB.prepare(
    "SELECT externalId FROM intg_channel_links WHERE userId = ? AND channel = 'telegram' ORDER BY COALESCE(lastSeenAt, linkedAt) DESC LIMIT 1",
  ).bind(userId).first().catch(() => null)
  return link?.externalId || null
}

// ── Delivery ────────────────────────────────────────────────────────────────

async function deliverToUser(env, h, userId, subject, text) {
  const out = { telegram: false, email: false }
  try {
    const { token } = await getTelegramConfig(env, h, userId)
    const chatId = token ? await getLinkedChatId(env, userId) : null
    if (token && chatId) out.telegram = await tgSend(token, chatId, `${subject}\n\n${text}`)
  } catch { /* ignore */ }
  try {
    const u = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first().catch(() => null)
    if (u?.email) {
      const html = `<h2>${escHtml(subject)}</h2><div style="white-space:pre-wrap;font-family:sans-serif">${escHtml(text)}</div>`
      const r = await sendEmail(env, u.email, subject, html)
      out.email = r !== false && !(r && r.ok === false)
    }
  } catch { /* email not configured */ }
  return out
}

// ── Scheduled runs ──────────────────────────────────────────────────────────

function localParts(timezone, now = new Date()) {
  let tz = timezone || 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
  } catch {
    tz = 'UTC'
  }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map((p) => [p.type, p.value]),
  )
  return { dateKey: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) }
}

async function runDueCronJobs(env, h) {
  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const res = await env.DB.prepare(
    `SELECT j.*, s.nextRunAt AS stNextRunAt, s.jobId AS stJobId, s.lastRunAt AS stLastRunAt
       FROM prod_cron_jobs j LEFT JOIN auto_cron_state s ON s.jobId = j.id
      WHERE j.enabled = 1 AND (s.jobId IS NULL OR (s.nextRunAt IS NOT NULL AND s.nextRunAt <= ?))
      ORDER BY s.nextRunAt ASC LIMIT 200`,
  ).bind(nowIso).all()
  let executed = 0
  for (const job of res.results || []) {
    if (executed >= MAX_JOBS_PER_RUN) break
    try {
      if (!job.stJobId) {
        // First sighting: schedule without running (except one-shot "at" jobs already due).
        let next = job.scheduleKind === 'at'
          ? (Number.isFinite(Date.parse(job.scheduleValue)) ? new Date(Date.parse(job.scheduleValue)).toISOString() : null)
          : computeNextRunAt(true, job.scheduleKind, job.scheduleValue, nowMs)
        await env.DB.prepare(
          'INSERT OR IGNORE INTO auto_cron_state (jobId, userId, nextRunAt, lastRunAt, lastError, updatedAt) VALUES (?, ?, ?, NULL, NULL, ?)',
        ).bind(job.id, job.userId, next, nowIso).run()
        if (!(job.scheduleKind === 'at' && next && Date.parse(next) <= nowMs)) continue
      }
      executed++
      // Advance first so a crash mid-run can't cause a tight re-run loop.
      const next = job.scheduleKind === 'at' ? null : computeNextRunAt(true, job.scheduleKind, job.scheduleValue, nowMs)
      await env.DB.prepare('UPDATE auto_cron_state SET nextRunAt = ?, lastRunAt = ?, updatedAt = ? WHERE jobId = ?')
        .bind(next, nowIso, nowIso, job.id).run()
      const run = await executeCronJob(env, h, job.userId, job)
      const isSafeWebhook = (raw) => {
        try {
          const u = new URL(String(raw || '').trim())
          if (u.protocol !== 'https:' || u.username || u.password) return false
          const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
          if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false
          if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false
          if (/^(::1|::|fc|fd|fe80:)/i.test(host)) return false
          return true
        } catch {
          return false
        }
      }
      if (job.deliveryMode === 'webhook' && isSafeWebhook(job.deliveryTarget)) {
        await fetch(job.deliveryTarget, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobId: job.id, name: job.name, runId: run.runId, summary: run.summary, createdAt: run.createdAt }),
          redirect: 'manual',
          signal: AbortSignal.timeout(6000),
        }).catch(() => null)
      } else {
        await deliverToUser(env, h, job.userId, `⏰ ${job.name}`, run.summary)
      }
    } catch (err) {
      const msg = String(err?.message || err).slice(0, 500)
      try {
        await env.DB.prepare('UPDATE auto_cron_state SET lastError = ?, updatedAt = ? WHERE jobId = ?').bind(msg, nowIso, job.id).run()
        await env.DB.prepare(
          `INSERT INTO prod_cron_runs (id, cronJobId, userId, status, summary, error, durationMs, createdAt)
           VALUES (?, ?, ?, 'error', NULL, ?, NULL, ?)`,
        ).bind(genId(h, 'crn'), job.id, job.userId, msg, nowIso).run()
      } catch { /* ignore */ }
    }
  }
  return executed
}

async function runDueBriefings(env, h) {
  const res = await env.DB.prepare(
    `SELECT b.userId, b.time, b.timezone, s.lastDateKey
       FROM prod_briefing_settings b LEFT JOIN auto_briefing_state s ON s.userId = b.userId
      WHERE b.enabled = 1 LIMIT 1000`,
  ).all()
  let done = 0
  for (const row of res.results || []) {
    if (done >= MAX_BRIEFINGS_PER_RUN) break
    try {
      const { dateKey, minutes } = localParts(row.timezone)
      if (row.lastDateKey === dateKey) continue
      const m = String(row.time || '08:00').match(/^(\d{1,2}):(\d{2})$/)
      const target = m ? Number(m[1]) * 60 + Number(m[2]) : 480
      // Fire within a 60-minute window after the delivery time.
      if (minutes < target || minutes >= target + 60) continue
      done++
      const now = new Date().toISOString()
      await env.DB.prepare(
        `INSERT INTO auto_briefing_state (userId, lastDateKey, updatedAt) VALUES (?, ?, ?)
         ON CONFLICT(userId) DO UPDATE SET lastDateKey = excluded.lastDateKey, updatedAt = excluded.updatedAt`,
      ).bind(row.userId, dateKey, now).run()
      const brief = await generateUserBriefing(env, h, { id: row.userId }, 'scheduled')
      const lines = [brief?.summary || '']
      for (const c of brief?.cards || []) {
        if (c.items?.length) lines.push('', `${c.title}:`, ...c.items.slice(0, 6).map((i) => `• ${i}`))
      }
      await deliverToUser(env, h, row.userId, `☀️ Daily briefing — ${dateKey}`, lines.join('\n'))
    } catch { /* per-user isolation */ }
  }
  return done
}

export async function runScheduled(env, h, ctx) {
  const result = { cronJobs: 0, briefings: 0, errors: [] }
  try {
    await ensureProductivitySchema(env)
    await ensureAutoSchema(env)
  } catch (err) {
    result.errors.push(`schema: ${err?.message || err}`)
    return result
  }
  try { result.cronJobs = await runDueCronJobs(env, h) } catch (err) { result.errors.push(`cron: ${err?.message || err}`) }
  try { result.briefings = await runDueBriefings(env, h) } catch (err) { result.errors.push(`briefing: ${err?.message || err}`) }
  return result
}

// ── Telegram webhook ────────────────────────────────────────────────────────

const TG_ROUTE = /^\/api\/v1\/webhooks\/telegram\/([^/]+)\/([^/]+)\/?$/

export async function handleTelegramWebhook({ request, env, url, path, method, origin, h, ctx }) {
  const m = String(path || '').match(TG_ROUTE)
  if (!m) return null
  const ok = () => new Response('ok', { status: 200 })
  if (method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const userId = decodeURIComponent(m[1])
  const secret = m[2]
  let tg
  try {
    await ensureAutoSchema(env)
    tg = await getTelegramConfig(env, h, userId)
  } catch {
    return ok()
  }
  const expected = tg.meta?.webhookSecret
  if (!expected || !safeEq(h, secret, expected)) return new Response('Forbidden', { status: 403 })
  const hdr = request.headers.get('x-telegram-bot-api-secret-token')
  if (hdr && !safeEq(h, hdr, expected)) return new Response('Forbidden', { status: 403 })
  if (!tg.token) return ok()

  const raw = await request.text().catch(() => '')
  if (!raw || raw.length > 100_000) return ok()
  let update
  try { update = JSON.parse(raw) } catch { return ok() }

  const work = processTelegramUpdate(env, h, userId, tg.token, update).catch(() => null)
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work)
  else await work
  return ok()
}

async function isChatAllowed(env, h, userId, chatId, text, from) {
  const links = await env.DB.prepare(
    "SELECT externalId FROM intg_channel_links WHERE userId = ? AND channel = 'telegram'",
  ).bind(userId).all().catch(() => ({ results: [] }))
  const list = links.results || []
  const now = new Date().toISOString()
  if (list.some((l) => String(l.externalId) === String(chatId))) {
    await env.DB.prepare(
      "UPDATE intg_channel_links SET lastSeenAt = ? WHERE userId = ? AND channel = 'telegram' AND externalId = ?",
    ).bind(now, userId, String(chatId)).run().catch(() => null)
    return { allowed: true, newlyLinked: false }
  }
  // Link via pairing code (/start CODE) or, if no chat is linked yet, first /start wins.
  const startArg = (text.match(/^\/start(?:@\w+)?\s+(\S+)/) || [])[1]
  let pairingOk = false
  if (startArg) {
    const p = await env.DB.prepare(
      "SELECT id FROM intg_channel_pairings WHERE userId = ? AND channel = 'telegram' AND code = ? AND status = 'pending' AND expiresAt > ?",
    ).bind(userId, startArg, now).first().catch(() => null)
    if (p) {
      pairingOk = true
      await env.DB.prepare("UPDATE intg_channel_pairings SET status = 'linked', targetId = ?, linkedAt = ? WHERE id = ?")
        .bind(String(chatId), now, p.id).run().catch(() => null)
    }
  }
  if (pairingOk || (list.length === 0 && /^\/start\b/.test(text))) {
    const label = [from?.first_name, from?.last_name].filter(Boolean).join(' ') || from?.username || 'Telegram chat'
    await env.DB.prepare(
      `INSERT OR IGNORE INTO intg_channel_links (id, userId, channel, externalId, label, secondaryId, source, linkedAt, updatedAt, lastSeenAt)
       VALUES (?, ?, 'telegram', ?, ?, ?, 'webhook', ?, ?, ?)`,
    ).bind(genId(h, 'chl'), userId, String(chatId), label.slice(0, 120), from?.username || null, now, now, now).run()
    return { allowed: true, newlyLinked: true }
  }
  return { allowed: false, newlyLinked: false }
}

async function getOrCreateTelegramConversation(env, h, userId) {
  const now = new Date().toISOString()
  const st = await env.DB.prepare('SELECT conversationId FROM auto_tg_state WHERE userId = ?').bind(userId).first().catch(() => null)
  if (st?.conversationId) {
    const c = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND userId = ?').bind(st.conversationId, userId).first().catch(() => null)
    if (c) return c.id
  }
  const settings = await env.DB.prepare('SELECT preferredProvider, preferredModel FROM user_settings WHERE userId = ?')
    .bind(userId).first().catch(() => null)
  const convId = genId(h, 'conv')
  await env.DB.prepare(
    `INSERT INTO conversations (id, userId, title, sessionLabel, model, modelProvider, lastMessageAt, createdAt, updatedAt)
     VALUES (?, ?, 'Telegram', 'telegram', ?, ?, ?, ?, ?)`,
  ).bind(convId, userId, settings?.preferredModel || null, settings?.preferredProvider || null, now, now, now).run()
  await env.DB.prepare(
    `INSERT INTO auto_tg_state (userId, chatId, conversationId, updatedAt) VALUES (?, NULL, ?, ?)
     ON CONFLICT(userId) DO UPDATE SET conversationId = excluded.conversationId, updatedAt = excluded.updatedAt`,
  ).bind(userId, convId, now).run()
  return convId
}

async function insertMessage(env, h, convId, role, content, metadata) {
  const now = new Date().toISOString()
  await env.DB.prepare(
    `INSERT INTO messages (id, conversationId, role, content, status, metadata, toolCallJson, toolResultJson, createdAt)
     VALUES (?, ?, ?, ?, 'done', ?, NULL, NULL, ?)`,
  ).bind(genId(h, 'msg'), convId, role, content, metadata ? JSON.stringify(metadata) : null, now).run()
  await env.DB.prepare('UPDATE conversations SET lastMessageAt = ?, updatedAt = ? WHERE id = ?').bind(now, now, convId).run().catch(() => null)
}

async function transcribeVoice(env, h, userId, token, fileId) {
  const keyRow = await env.DB.prepare(
    "SELECT provider FROM llm_keys WHERE userId = ? AND provider IN ('openai', 'groq') AND apiKey IS NOT NULL ORDER BY CASE provider WHEN 'groq' THEN 0 ELSE 1 END LIMIT 1",
  ).bind(userId).first().catch(() => null)
  if (!keyRow?.provider || typeof h?.getUserApiKeyCandidates !== 'function') return { noKey: true }
  const keys = await h.getUserApiKeyCandidates(env, userId, keyRow.provider).catch(() => [])
  const apiKey = keys?.[0]?.apiKey
  if (!apiKey) return { noKey: true }
  const fRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/getFile?file_id=${encodeURIComponent(fileId)}`, {
    signal: AbortSignal.timeout(6000),
  }).catch(() => null)
  const fData = fRes ? await fRes.json().catch(() => ({})) : {}
  const filePath = fData?.result?.file_path
  if (!filePath || Number(fData?.result?.file_size || 0) > 20 * 1024 * 1024) return { error: 'Could not fetch voice note.' }
  const audioRes = await fetch(`https://api.telegram.org/file/bot${encodeURIComponent(token)}/${filePath}`, {
    signal: AbortSignal.timeout(15000),
  }).catch(() => null)
  if (!audioRes || !audioRes.ok) return { error: 'Could not download voice note.' }
  const blob = await audioRes.blob()
  const form = new FormData()
  const isGroq = keyRow.provider === 'groq'
  form.append('file', blob, filePath.split('/').pop() || 'voice.ogg')
  form.append('model', isGroq ? 'whisper-large-v3' : 'whisper-1')
  const endpoint = isGroq ? 'https://api.groq.com/openai/v1/audio/transcriptions' : 'https://api.openai.com/v1/audio/transcriptions'
  const tRes = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(30000),
  }).catch(() => null)
  const tData = tRes ? await tRes.json().catch(() => ({})) : {}
  const text = String(tData?.text || '').trim()
  return text ? { text } : { error: 'Transcription failed.' }
}

function bytesToBase64(bytes) {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function looksVisionModel(model) {
  return TG_VISION_HINTS.some((re) => re.test(String(model || '')))
}

async function downloadTelegramPhoto(token, fileId) {
  const fRes = await fetch(
    `https://api.telegram.org/bot${encodeURIComponent(token)}/getFile?file_id=${encodeURIComponent(fileId)}`,
    { signal: AbortSignal.timeout(6000) },
  ).catch(() => null)
  const fData = fRes ? await fRes.json().catch(() => ({})) : {}
  const filePath = fData?.result?.file_path
  if (!filePath) return { error: 'Could not fetch photo metadata from Telegram.' }
  if (Number(fData?.result?.file_size || 0) > TG_MAX_PHOTO_BYTES) {
    return { error: 'Photo is too large (max 1.5MB). Please send a smaller image.' }
  }
  const imgRes = await fetch(`https://api.telegram.org/file/bot${encodeURIComponent(token)}/${filePath}`, {
    signal: AbortSignal.timeout(15000),
  }).catch(() => null)
  if (!imgRes || !imgRes.ok) return { error: 'Could not download photo from Telegram.' }
  const buf = await imgRes.arrayBuffer().catch(() => null)
  if (!buf || buf.byteLength === 0) return { error: 'Downloaded photo was empty.' }
  if (buf.byteLength > TG_MAX_PHOTO_BYTES) {
    return { error: 'Photo is too large (max 1.5MB). Please send a smaller image.' }
  }
  const lower = String(filePath).toLowerCase()
  const mime = lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg'
  const b64 = bytesToBase64(new Uint8Array(buf))
  return { mime, b64, dataUrl: `data:${mime};base64,${b64}` }
}

async function callUserVisionLlm(env, h, userId, system, history, promptText, photo) {
  if (typeof h?.getUserApiKeyCandidates !== 'function') {
    return { error: 'Vision is not available right now.' }
  }
  const settings = await env.DB.prepare('SELECT preferredProvider, preferredModel FROM user_settings WHERE userId = ?')
    .bind(userId)
    .first()
    .catch(() => null)
  let provider = settings?.preferredProvider || 'apisrouter'
  let model = String(settings?.preferredModel || '').trim()
  let keys = await h.getUserApiKeyCandidates(env, userId, provider).catch(() => [])
  if (!keys.length || TG_NON_VISION_PROVIDERS.has(provider)) {
    const anyRow = await env.DB.prepare(
      "SELECT provider FROM llm_keys WHERE userId = ? AND apiKey IS NOT NULL AND provider NOT IN ('deepseek', 'groq', 'ollama') ORDER BY updatedAt DESC LIMIT 1",
    )
      .bind(userId)
      .first()
      .catch(() => null)
    if (anyRow?.provider) {
      provider = anyRow.provider
      model = ''
      keys = await h.getUserApiKeyCandidates(env, userId, provider).catch(() => [])
    }
  }
  if (!keys.length) {
    return { error: '📷 Photo vision needs a vision-capable LLM API key (OpenAI, Anthropic, Gemini, OpenRouter, or APIsRouter) in your OpenAgents settings.' }
  }
  if (TG_NON_VISION_PROVIDERS.has(provider) || (provider === 'ollama' && !looksVisionModel(model))) {
    return { error: `📷 Your configured provider (${provider}) does not support image vision. Add an OpenAI, Anthropic, Gemini, or APIsRouter key in settings.` }
  }
  if (!model || !looksVisionModel(model)) {
    model = TG_DEFAULT_VISION_MODEL[provider] || model || 'gpt-4o-mini'
  }

  for (const k of keys) {
    let res = null
    if (provider === 'anthropic') {
      const msgs = []
      for (const m of history) {
        if (msgs.length && msgs[msgs.length - 1].role === m.role) msgs[msgs.length - 1].content += `\n${m.content}`
        else msgs.push({ role: m.role, content: m.content })
      }
      while (msgs.length && msgs[0].role !== 'user') msgs.shift()
      if (msgs.length && msgs[msgs.length - 1].role === 'user') msgs.pop()
      msgs.push({
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: photo.mime, data: photo.b64 } },
          { type: 'text', text: promptText },
        ],
      })
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': k.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, system, messages: msgs, max_tokens: 900 }),
        signal: AbortSignal.timeout(25000),
      }).catch(() => null)
      if (res?.ok) {
        const j = await res.json().catch(() => ({}))
        const reply = (j?.content || []).filter((b) => b?.type === 'text').map((b) => b.text).join('').trim()
        if (reply) return { reply }
      }
    } else if (provider === 'google') {
      const contents = history.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }))
      contents.push({
        role: 'user',
        parts: [{ inline_data: { mime_type: photo.mime, data: photo.b64 } }, { text: promptText }],
      })
      res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': k.apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents,
            generationConfig: { maxOutputTokens: 900 },
          }),
          signal: AbortSignal.timeout(25000),
        },
      ).catch(() => null)
      if (res?.ok) {
        const j = await res.json().catch(() => ({}))
        const reply = (j?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || '').join('').trim()
        if (reply) return { reply }
      }
    } else {
      const baseUrl = typeof h?.validateSafeLlmBaseUrl === 'function'
        ? h.validateSafeLlmBaseUrl(k.baseUrl, provider)
        : (k.baseUrl || 'https://apisrouter.dev/v1')
      const messages = [
        { role: 'system', content: system },
        ...history,
        {
          role: 'user',
          content: [
            { type: 'text', text: promptText },
            { type: 'image_url', image_url: { url: photo.dataUrl } },
          ],
        },
      ]
      res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${k.apiKey}` },
        body: JSON.stringify({ model, messages, max_tokens: 900 }),
        signal: AbortSignal.timeout(25000),
      }).catch(() => null)
      if (res?.ok) {
        const j = await res.json().catch(() => ({}))
        const c = j?.choices?.[0]?.message?.content
        const reply = (Array.isArray(c) ? c.map((p) => p?.text || '').join('') : String(c || '')).trim()
        if (reply) return { reply }
      }
    }
    if (res && ![401, 402, 403, 429].includes(res.status)) break
  }

  return { error: '⚠️ I could not analyze that photo with your AI model. Check that a vision-capable model and API key are configured in OpenAgents settings.' }
}

async function loadMemories(env, userId) {
  try {
    const r = await env.DB.prepare(
      'SELECT entity, key, value FROM mem_facts WHERE userId = ? ORDER BY updatedAt DESC LIMIT 30',
    ).bind(userId).all()
    return (r.results || []).map((f) => `- ${f.entity}.${f.key}: ${String(f.value).slice(0, 300)}`).join('\n')
  } catch {
    return ''
  }
}

async function processTelegramUpdate(env, h, userId, token, update) {
  const msg = update?.message || update?.edited_message
  if (!msg?.chat?.id) return
  const chatId = msg.chat.id
  let text = String(msg.text || msg.caption || '').trim()

  const access = await isChatAllowed(env, h, userId, chatId, text, msg.from)
  if (!access.allowed) {
    await tgSend(token, chatId, 'This chat is not linked to an OpenAgents account. Use the pairing code from the OpenAgents Channels page: /start <code>')
    return
  }
  const now = new Date().toISOString()
  await env.DB.prepare(
    `INSERT INTO auto_tg_state (userId, chatId, conversationId, updatedAt) VALUES (?, ?, NULL, ?)
     ON CONFLICT(userId) DO UPDATE SET chatId = excluded.chatId, updatedAt = excluded.updatedAt`,
  ).bind(userId, String(chatId), now).run().catch(() => null)

  if (/^\/start\b/.test(text)) {
    await tgSend(token, chatId, access.newlyLinked
      ? '✅ Linked! This chat is now connected to your OpenAgents account. Send a message to chat, /task <text> to add a task, /remember <text> to save a memory. Scheduled job results and daily briefings will arrive here.'
      : '✅ This chat is already linked to your OpenAgents account.')
    return
  }

  // Photo messages (vision)
  if (Array.isArray(msg.photo) && msg.photo.length > 0) {
    const largest = msg.photo[msg.photo.length - 1]
    if (!largest?.file_id) {
      await tgSend(token, chatId, '📷 Could not read that photo.')
      return
    }
    const photo = await downloadTelegramPhoto(token, largest.file_id)
    if (photo.error) {
      await tgSend(token, chatId, `📷 ${photo.error}`)
      return
    }
    const caption = (String(msg.caption || '').trim() || 'Describe this image and note any action items.').slice(0, 4000)
    const convId = await getOrCreateTelegramConversation(env, h, userId)
    const histRes = await env.DB.prepare(
      "SELECT role, content FROM messages WHERE conversationId = ? AND role IN ('user', 'assistant') ORDER BY createdAt DESC LIMIT ?",
    ).bind(convId, TG_HISTORY).all().catch(() => ({ results: [] }))
    const history = (histRes.results || []).reverse().map((r) => ({ role: r.role, content: String(r.content || '').slice(0, 4000) }))
    await insertMessage(env, h, convId, 'user', `[Photo] ${caption}`, { channel: 'telegram', chatId: String(chatId), hasPhoto: true })

    const memories = await loadMemories(env, userId)
    const system = [
      'You are OpenAgents, the user\'s personal AI assistant, replying over Telegram. The user sent a photo. Be concise and use plain text (no markdown tables).',
      memories ? `Known facts about the user (may be outdated):\n${memories}` : '',
    ].filter(Boolean).join('\n\n')
    const vision = await callUserVisionLlm(env, h, userId, system, history, caption, photo)
    const answer = vision.reply || vision.error || '⚠️ Could not analyze the image.'
    if (vision.reply) await insertMessage(env, h, convId, 'assistant', vision.reply, { channel: 'telegram', vision: true })
    await tgSend(token, chatId, answer)
    return
  }

  // Voice notes
  const voice = msg.voice || msg.audio
  if (!text && voice?.file_id) {
    const tr = await transcribeVoice(env, h, userId, token, voice.file_id)
    if (tr.noKey) {
      await tgSend(token, chatId, '🎙️ Voice notes need an OpenAI or Groq API key in your OpenAgents settings. Please send text instead.')
      return
    }
    if (!tr.text) {
      await tgSend(token, chatId, `🎙️ ${tr.error || 'Could not transcribe.'} Please send text instead.`)
      return
    }
    text = tr.text
  }
  if (!text) {
    await tgSend(token, chatId, 'Please send a text message.')
    return
  }
  text = text.slice(0, 8000)

  const taskM = text.match(/^\/task(?:@\w+)?\s+([\s\S]+)/)
  if (taskM) {
    const goal = taskM[1].trim()
    await ensureProductivitySchema(env)
    await env.DB.prepare(
      'INSERT INTO prod_tasks (id, userId, title, goal, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(genId(h, 'tsk'), userId, goal.slice(0, 120), goal.slice(0, 4000), now, now).run()
    await tgSend(token, chatId, `📝 Task added: ${goal.slice(0, 120)}`)
    return
  }
  const remM = text.match(/^\/remember(?:@\w+)?\s+([\s\S]+)/)
  if (remM) {
    const value = remM[1].trim().slice(0, 2000)
    try {
      await env.DB.prepare(
        `INSERT INTO mem_facts (id, userId, entity, key, value, sourceRef, confidence, createdAt, updatedAt)
         VALUES (?, ?, 'user', ?, ?, 'telegram', 0.9, ?, ?)
         ON CONFLICT(userId, entity, key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`,
      ).bind(genId(h, 'mf'), userId, `note_${Date.now().toString(36)}`, value, now, now).run()
      await tgSend(token, chatId, '🧠 Remembered.')
    } catch {
      await tgSend(token, chatId, 'Memory is not available yet — open Memory in OpenAgents once to initialise it.')
    }
    return
  }
  if (/^\/\w+/.test(text) && !/^\/(task|remember)\b/.test(text)) {
    await tgSend(token, chatId, 'Commands: /task <text>, /remember <text>. Or just send a message to chat.')
    return
  }

  // Normal chat
  const convId = await getOrCreateTelegramConversation(env, h, userId)
  const histRes = await env.DB.prepare(
    "SELECT role, content FROM messages WHERE conversationId = ? AND role IN ('user', 'assistant') ORDER BY createdAt DESC LIMIT ?",
  ).bind(convId, TG_HISTORY).all().catch(() => ({ results: [] }))
  const history = (histRes.results || []).reverse().map((r) => ({ role: r.role, content: String(r.content || '').slice(0, 4000) }))
  await insertMessage(env, h, convId, 'user', text, { channel: 'telegram', chatId: String(chatId) })

  const memories = await loadMemories(env, userId)
  const system = [
    'You are OpenAgents, the user\'s personal AI assistant, replying over Telegram. Be concise and use plain text (no markdown tables).',
    memories ? `Known facts about the user (may be outdated):\n${memories}` : '',
  ].filter(Boolean).join('\n\n')
  const reply = await callUserLlm(env, h, userId, [{ role: 'system', content: system }, ...history, { role: 'user', content: text }], 900)
  const answer = reply || '⚠️ I could not reach your AI model. Check that an API key is configured in OpenAgents settings.'
  if (reply) await insertMessage(env, h, convId, 'assistant', reply, { channel: 'telegram' })
  await tgSend(token, chatId, answer)
}
