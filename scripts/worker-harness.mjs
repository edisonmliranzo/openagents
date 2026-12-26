// DeepSeek Harness (dsh) Inspired Plugin Runtime Layer for OpenAgents
// Adapts the five highest-value primitives from deepseek-ai/deepseek-harness
// directly onto Cloudflare Workers + D1 (zero extra infrastructure, zero new pages):
//   1. Tool Output Spill (`spill`)          — offload oversized tool outputs with searchable handle
//   2. Structured Compaction (`compaction`) — preserve goal, decisions, outcomes & artifacts
//   3. Composable Profiles (`profiles`)     — base bundle + user patch + resolved dump-config
//   4. Unified Guard Pipeline (`guard`)     — evaluate tool/MCP/webhook calls with policy + SSRF + secrets
//   5. Plan & Deliverables (`plan`/`todo`)  — structured run steps & verifiable deliverables
//
// Routes:
//   GET    /api/v1/harness/overview
//   GET    /api/v1/harness/profiles
//   GET    /api/v1/harness/profiles/effective     (?profile=base)
//   PUT    /api/v1/harness/profiles/:name/patch
//   DELETE /api/v1/harness/profiles/:name/patch
//   POST   /api/v1/harness/guard/check            { toolName, toolInput?, profileName?, conversationId? }
//   GET    /api/v1/harness/guard/events           (?limit=40)
//   GET    /api/v1/harness/spills                 (?conversationId=&limit=40)
//   POST   /api/v1/harness/spills                 { title?, toolName?, content, conversationId? }
//   GET    /api/v1/harness/spills/:id             (?q=&offset=0&limit=4000)
//   DELETE /api/v1/harness/spills/:id
//   GET    /api/v1/harness/compactions            (?conversationId=&limit=20)
//   POST   /api/v1/harness/compactions            { conversationId, messages?, goal?, decisions?, toolOutcomes?, artifacts?, openItems?, summary? }
//   GET    /api/v1/harness/plans                  (?conversationId=)
//   POST   /api/v1/harness/plans                  { conversationId?, title, steps: [{ title, status? }] }
//   PATCH  /api/v1/harness/plans/:id              { title?, steps?, status? }
//   DELETE /api/v1/harness/plans/:id
//   GET    /api/v1/harness/deliverables           (?conversationId=)
//   POST   /api/v1/harness/deliverables           { conversationId?, planId?, title, kind?, uri?, summary? }
//   DELETE /api/v1/harness/deliverables/:id

import { logSecurityEvent, redactSecrets, scanPromptInjection } from './worker-security.mjs'

const MAX_SPILL_BYTES = 250_000
const DEFAULT_SPILL_THRESHOLD = 4_000
const ALLOWED_GUARD_MODES = new Set(['strict', 'balanced', 'permissive'])
const ALLOWED_STEP_STATUSES = new Set(['pending', 'in_progress', 'done', 'skipped', 'failed'])
const ALLOWED_MEMORY_SCOPES = new Set(['conversation', 'workspace', 'global', 'none'])

const BASE_PROFILES = {
  base: {
    name: 'base',
    label: 'dsh-base (Default)',
    description: 'Balanced default bundle with spill protection, compaction, and NOCA-aligned guards.',
    model: 'openrouter/free',
    provider: 'apisrouter',
    temperature: 0.4,
    maxTokens: 4096,
    guardMode: 'balanced',
    spillThresholdChars: 4000,
    autoCompactAtTokens: 24000,
    memoryScope: 'workspace',
    systemPromptPatch: '',
    enabledTools: ['web_search', 'memory', 'artifacts', 'approvals', 'spill', 'plan'],
    disabledTools: [],
  },
  coder: {
    name: 'coder',
    label: 'Coder Bundle',
    description: 'Low-temperature engineering preset with strict tool guards and larger output spill budget.',
    model: 'claude-sonnet-5.6',
    provider: 'apisrouter',
    temperature: 0.15,
    maxTokens: 8192,
    guardMode: 'strict',
    spillThresholdChars: 6000,
    autoCompactAtTokens: 32000,
    memoryScope: 'workspace',
    systemPromptPatch: 'Verify edits with concrete evidence before claiming completion.',
    enabledTools: ['web_search', 'memory', 'artifacts', 'approvals', 'spill', 'plan', 'sandbox'],
    disabledTools: ['external_webhook'],
  },
  'cyber-defense': {
    name: 'cyber-defense',
    label: 'Cyber Defense Bundle',
    description: 'Defensive security posture: strict guards, SSRF blocking, secret redaction, exact-call approvals.',
    model: 'gpt-6.2-cyber',
    provider: 'apisrouter',
    temperature: 0.1,
    maxTokens: 4096,
    guardMode: 'strict',
    spillThresholdChars: 4000,
    autoCompactAtTokens: 20000,
    memoryScope: 'conversation',
    systemPromptPatch: 'Operate strictly in defensive mode. Never emit secrets or execute unapproved actions.',
    enabledTools: ['memory', 'approvals', 'spill', 'plan', 'security_audit'],
    disabledTools: ['external_webhook', 'untrusted_fetch'],
  },
  researcher: {
    name: 'researcher',
    label: 'Researcher Bundle',
    description: 'High-context synthesis preset with aggressive spill offloading and structured compaction.',
    model: 'gemini-helium',
    provider: 'apisrouter',
    temperature: 0.35,
    maxTokens: 8192,
    guardMode: 'balanced',
    spillThresholdChars: 3000,
    autoCompactAtTokens: 28000,
    memoryScope: 'workspace',
    systemPromptPatch: 'Cite sources verbatim and spill raw large extracts instead of truncating findings.',
    enabledTools: ['web_search', 'memory', 'artifacts', 'spill', 'compaction', 'plan'],
    disabledTools: ['shell_exec'],
  },
  receptionist: {
    name: 'receptionist',
    label: 'Receptionist Bundle',
    description: 'Customer-facing mode with tight guardrails, no shell/file tools, and concise replies.',
    model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    provider: 'apisrouter',
    temperature: 0.5,
    maxTokens: 1024,
    guardMode: 'strict',
    spillThresholdChars: 2500,
    autoCompactAtTokens: 12000,
    memoryScope: 'conversation',
    systemPromptPatch: 'Be concise, polite, and collect booking details without revealing internal configuration.',
    enabledTools: ['booking', 'memory', 'plan'],
    disabledTools: ['shell_exec', 'external_webhook', 'file_write', 'sandbox'],
  },
}

const HIGH_RISK_TOOL_RE = /(shell|exec|bash|cmd|powershell|delete|drop|rm|transfer|payment|refund|webhook|secret|credential|deploy|ssh)/i
const PRIVATE_HOST_RE = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[::1\])/i
const INVISIBLE_UNICODE_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/
const DESTRUCTIVE_INJECTION_RE = /(rm\s+-rf\s+\/|curl\s+[^\n|]+\|\s*(sh|bash)|wget\s+[^\n|]+\|\s*(sh|bash)|powershell(\.exe)?\s+-(e|enc|encodedcommand)|\bdrop\s+table\b|\bunion\s+select\b)/i
const PII_SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/
const PII_CARD_RE = /\b(?:\d{4}[-\s]?){3}\d{4}\b/

let schemaReady = false

async function ensureHarnessSchema(env) {
  if (schemaReady || !env.DB) return
  await env.DB.batch([
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS harness_profiles (
         userId TEXT NOT NULL,
         name TEXT NOT NULL,
         patchJson TEXT NOT NULL,
         updatedAt TEXT NOT NULL,
         PRIMARY KEY (userId, name)
       )`,
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS harness_spills (
         id TEXT PRIMARY KEY,
         userId TEXT NOT NULL,
         conversationId TEXT,
         toolName TEXT,
         title TEXT,
         content TEXT NOT NULL,
         preview TEXT NOT NULL,
         byteLength INTEGER NOT NULL,
         lineCount INTEGER NOT NULL,
         sha256 TEXT NOT NULL,
         createdAt TEXT NOT NULL
       )`,
    ),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_harness_spills_user ON harness_spills (userId, createdAt DESC)'),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS harness_compactions (
         id TEXT PRIMARY KEY,
         userId TEXT NOT NULL,
         conversationId TEXT NOT NULL,
         sourceMessageCount INTEGER NOT NULL DEFAULT 0,
         sourceChars INTEGER NOT NULL DEFAULT 0,
         checkpointJson TEXT NOT NULL,
         createdAt TEXT NOT NULL
       )`,
    ),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_harness_compactions_user ON harness_compactions (userId, conversationId, createdAt DESC)'),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS harness_guard_events (
         id TEXT PRIMARY KEY,
         userId TEXT NOT NULL,
         conversationId TEXT,
         profileName TEXT NOT NULL,
         toolName TEXT NOT NULL,
         decision TEXT NOT NULL,
         riskLevel TEXT NOT NULL,
         reasonsJson TEXT NOT NULL,
         argsPreview TEXT,
         createdAt TEXT NOT NULL
       )`,
    ),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_harness_guard_user ON harness_guard_events (userId, createdAt DESC)'),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS harness_plans (
         id TEXT PRIMARY KEY,
         userId TEXT NOT NULL,
         conversationId TEXT,
         title TEXT NOT NULL,
         status TEXT NOT NULL DEFAULT 'active',
         stepsJson TEXT NOT NULL,
         createdAt TEXT NOT NULL,
         updatedAt TEXT NOT NULL
       )`,
    ),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_harness_plans_user ON harness_plans (userId, updatedAt DESC)'),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS harness_deliverables (
         id TEXT PRIMARY KEY,
         userId TEXT NOT NULL,
         conversationId TEXT,
         planId TEXT,
         title TEXT NOT NULL,
         kind TEXT NOT NULL DEFAULT 'output',
         uri TEXT,
         summary TEXT,
         createdAt TEXT NOT NULL
       )`,
    ),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_harness_deliverables_user ON harness_deliverables (userId, createdAt DESC)'),
  ])
  schemaReady = true
}

function parseJson(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input || ''))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function sanitizeProfileName(name) {
  const cleaned = String(name || 'base').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
  return cleaned || 'base'
}

function sanitizeStringArray(value) {
  if (!Array.isArray(value)) return undefined
  return [...new Set(value.map((v) => String(v || '').trim()).filter(Boolean).slice(0, 64))]
}

function sanitizePatch(body = {}) {
  const patch = {}
  if (typeof body.model === 'string' && body.model.trim()) patch.model = body.model.trim().slice(0, 160)
  if (typeof body.provider === 'string' && body.provider.trim()) patch.provider = body.provider.trim().slice(0, 60)
  if (body.temperature !== undefined) {
    const t = Number(body.temperature)
    if (Number.isFinite(t)) patch.temperature = Math.min(2, Math.max(0, t))
  }
  if (body.maxTokens !== undefined) {
    const m = Math.round(Number(body.maxTokens))
    if (Number.isFinite(m)) patch.maxTokens = Math.min(32768, Math.max(256, m))
  }
  if (typeof body.guardMode === 'string' && ALLOWED_GUARD_MODES.has(body.guardMode)) {
    patch.guardMode = body.guardMode
  }
  if (body.spillThresholdChars !== undefined) {
    const s = Math.round(Number(body.spillThresholdChars))
    if (Number.isFinite(s)) patch.spillThresholdChars = Math.min(100_000, Math.max(500, s))
  }
  if (body.autoCompactAtTokens !== undefined) {
    const c = Math.round(Number(body.autoCompactAtTokens))
    if (Number.isFinite(c)) patch.autoCompactAtTokens = Math.min(200_000, Math.max(2_000, c))
  }
  if (typeof body.memoryScope === 'string' && ALLOWED_MEMORY_SCOPES.has(body.memoryScope)) {
    patch.memoryScope = body.memoryScope
  }
  if (typeof body.systemPromptPatch === 'string') {
    patch.systemPromptPatch = redactSecrets(body.systemPromptPatch.slice(0, 4000)).text
  }
  const enabledTools = sanitizeStringArray(body.enabledTools)
  if (enabledTools) patch.enabledTools = enabledTools
  const disabledTools = sanitizeStringArray(body.disabledTools)
  if (disabledTools) patch.disabledTools = disabledTools
  return patch
}

async function resolveEffectiveProfile(env, userId, profileName = 'base') {
  const name = sanitizeProfileName(profileName)
  const base = BASE_PROFILES[name] || BASE_PROFILES.base
  const row = await env.DB.prepare(
    'SELECT patchJson, updatedAt FROM harness_profiles WHERE userId = ? AND name = ?',
  )
    .bind(userId, name)
    .first()
  const patch = row ? parseJson(row.patchJson, {}) : {}
  const effective = {
    ...base,
    ...patch,
    name,
    layers: row ? [`dsh-base`, `bundle:${base.name}`, `user-patch:${name}`] : ['dsh-base', `bundle:${base.name}`],
    patchUpdatedAt: row?.updatedAt || null,
    hasUserPatch: Boolean(row && Object.keys(patch).length > 0),
  }
  const disabled = new Set(effective.disabledTools || [])
  effective.activeTools = (effective.enabledTools || []).filter((t) => !disabled.has(t))
  return { base, patch, effective }
}

function hasPrivateUrlInInput(raw) {
  const urls = String(raw || '').match(/https?:\/\/[^\s"'<>]+/gi) || []
  for (const u of urls) {
    try {
      const parsed = new URL(u)
      if (PRIVATE_HOST_RE.test(parsed.hostname)) return parsed.hostname
    } catch {
      // ignore invalid url fragments
    }
  }
  return null
}

function buildAutoCompaction(messages = [], overrides = {}) {
  const safeMessages = Array.isArray(messages) ? messages : []
  const userMsgs = safeMessages.filter((m) => String(m?.role || '').toLowerCase() === 'user')
  const toolMsgs = safeMessages.filter((m) => String(m?.role || '').toLowerCase() === 'tool')
  const allText = safeMessages.map((m) => String(m?.content || '')).join('\n')
  const urls = [...new Set((allText.match(/https?:\/\/[^\s)"'<>]+/gi) || []).slice(0, 12))]

  const firstGoal = overrides.goal || (userMsgs[0]?.content ? String(userMsgs[0].content).slice(0, 240) : 'Ongoing OpenAgents session')
  const recentTurns = safeMessages.slice(-4).map((m) => ({
    role: String(m?.role || 'user'),
    preview: redactSecrets(String(m?.content || '')).text.slice(0, 220),
  }))

  const decisions = Array.isArray(overrides.decisions) && overrides.decisions.length
    ? overrides.decisions.map((d) => String(d).slice(0, 240)).slice(0, 20)
    : safeMessages
        .map((m) => String(m?.content || ''))
        .flatMap((txt) => txt.split(/\n+/))
        .filter((line) => /\b(decided|decision|selected|switched|enabled|disabled|deployed|fixed)\b/i.test(line))
        .map((line) => redactSecrets(line.trim()).text.slice(0, 220))
        .slice(0, 8)

  const toolOutcomes = Array.isArray(overrides.toolOutcomes) && overrides.toolOutcomes.length
    ? overrides.toolOutcomes.map((d) => String(d).slice(0, 240)).slice(0, 20)
    : toolMsgs.slice(-8).map((m) => redactSecrets(String(m?.content || '')).text.slice(0, 200))

  const artifacts = Array.isArray(overrides.artifacts) && overrides.artifacts.length
    ? overrides.artifacts.map((a) => String(a).slice(0, 240)).slice(0, 20)
    : urls

  const openItems = Array.isArray(overrides.openItems)
    ? overrides.openItems.map((i) => String(i).slice(0, 240)).slice(0, 20)
    : []

  const summary = typeof overrides.summary === 'string' && overrides.summary.trim()
    ? redactSecrets(overrides.summary.trim()).text.slice(0, 2000)
    : `Compacted ${safeMessages.length} messages (${allText.length} chars). Goal: ${firstGoal}`

  return {
    goal: redactSecrets(firstGoal).text,
    summary,
    decisions,
    toolOutcomes,
    artifacts,
    openItems,
    recentTurns,
  }
}

export async function spillIfLarge(env, userId, { content, title, toolName, conversationId, thresholdChars = DEFAULT_SPILL_THRESHOLD }) {
  const raw = String(content || '')
  if (raw.length <= thresholdChars) return { spilled: false, content: raw }
  await ensureHarnessSchema(env)
  const bounded = raw.slice(0, MAX_SPILL_BYTES)
  const sanitized = redactSecrets(bounded).text
  const id = `spill_${crypto.randomUUID().slice(0, 12)}`
  const preview = sanitized.slice(0, 600)
  const lineCount = sanitized.split('\n').length
  const byteLength = new TextEncoder().encode(sanitized).byteLength
  const sha256 = await sha256Hex(sanitized)
  const now = new Date().toISOString()
  await env.DB.prepare(
    `INSERT INTO harness_spills (id, userId, conversationId, toolName, title, content, preview, byteLength, lineCount, sha256, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, userId, conversationId || null, toolName || null, title || `${toolName || 'tool'} output`, sanitized, preview, byteLength, lineCount, sha256, now)
    .run()
  return {
    spilled: true,
    id,
    handle: `spill://${id}`,
    byteLength,
    lineCount,
    sha256,
    preview,
    createdAt: now,
  }
}

export async function evaluateHarnessGuard(env, userId, { toolName, toolInput = {}, profileName = 'base', conversationId = null, h = null }) {
  await ensureHarnessSchema(env)
  const { effective } = await resolveEffectiveProfile(env, userId, profileName)
  const cleanTool = String(toolName || '').trim()
  const rawInput = typeof toolInput === 'string' ? toolInput : JSON.stringify(toolInput || {})
  const reasons = []
  let decision = 'allow'
  let riskLevel = 'low'

  const disabled = new Set((effective.disabledTools || []).map((t) => t.toLowerCase()))
  if (disabled.has(cleanTool.toLowerCase())) {
    decision = 'deny'
    riskLevel = 'high'
    reasons.push(`Tool "${cleanTool}" is disabled by profile "${effective.name}".`)
  }

  const secretCheck = redactSecrets(rawInput)
  if (secretCheck.count > 0) {
    decision = 'deny'
    riskLevel = 'high'
    reasons.push(`Detected ${secretCheck.count} credential/secret pattern(s) in tool input.`)
  }

  const privateHost = hasPrivateUrlInInput(rawInput)
  if (privateHost) {
    decision = 'deny'
    riskLevel = 'high'
    reasons.push(`SSRF guard blocked private/loopback host "${privateHost}".`)
  }

  const injection = scanPromptInjection(rawInput)
  if (injection?.detected || injection?.flagged || injection?.score >= 2) {
    if (effective.guardMode === 'strict') {
      decision = 'deny'
      riskLevel = 'high'
      reasons.push('Strict guard blocked suspected prompt-injection payload.')
    } else if (decision === 'allow') {
      decision = 'require_approval'
      riskLevel = 'medium'
      reasons.push('Suspected prompt-injection payload flagged for human approval.')
    }
  }

  // llm-guard inspired scanners: invisible unicode smuggling, destructive injection, PII
  if (INVISIBLE_UNICODE_RE.test(rawInput)) {
    riskLevel = effective.guardMode === 'strict' ? 'high' : riskLevel === 'high' ? 'high' : 'medium'
    if (effective.guardMode === 'strict') {
      decision = 'deny'
      reasons.push('Blocked hidden/zero-width Unicode characters (smuggling guard).')
    } else if (decision === 'allow') {
      decision = 'require_approval'
      reasons.push('Flagged hidden/zero-width Unicode characters for review.')
    }
  }

  if (DESTRUCTIVE_INJECTION_RE.test(rawInput)) {
    decision = 'deny'
    riskLevel = 'high'
    reasons.push('Blocked destructive shell/SQL injection pattern.')
  }

  if (PII_SSN_RE.test(rawInput) || PII_CARD_RE.test(rawInput)) {
    riskLevel = 'high'
    if (effective.guardMode === 'strict') {
      decision = 'deny'
      reasons.push('Blocked sensitive PII pattern (SSN or payment card) in strict mode.')
    } else if (decision === 'allow') {
      decision = 'require_approval'
      reasons.push('Flagged potential PII pattern (SSN or payment card) for human approval.')
    }
  }

  if (decision === 'allow' && HIGH_RISK_TOOL_RE.test(cleanTool)) {
    riskLevel = effective.guardMode === 'permissive' ? 'medium' : 'high'
    if (effective.guardMode === 'strict' || effective.guardMode === 'balanced') {
      decision = 'require_approval'
      reasons.push(`High-risk tool "${cleanTool}" requires exact-call NOCA approval under "${effective.guardMode}" mode.`)
    } else {
      reasons.push(`Allowed in permissive mode; logged for audit.`)
    }
  }

  if (!reasons.length) {
    reasons.push(`Passed profile "${effective.name}" (${effective.guardMode}) guard pipeline.`)
  }

  const id = `grd_${crypto.randomUUID().slice(0, 12)}`
  const now = new Date().toISOString()
  await env.DB.prepare(
    `INSERT INTO harness_guard_events (id, userId, conversationId, profileName, toolName, decision, riskLevel, reasonsJson, argsPreview, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, userId, conversationId || null, effective.name, cleanTool, decision, riskLevel, JSON.stringify(reasons), secretCheck.text.slice(0, 300), now)
    .run()

  if (decision === 'deny' && h) {
    await logSecurityEvent(
      env,
      h,
      userId,
      'harness_guard_denied',
      'warn',
      `tool=${cleanTool} profile=${effective.name} reasons=${reasons.join(' | ')}`,
      { toolName: cleanTool, profileName: effective.name },
    ).catch(() => {})
  }

  return {
    id,
    profileName: effective.name,
    guardMode: effective.guardMode,
    toolName: cleanTool,
    decision,
    riskLevel,
    reasons,
    nocaApprovalRecommended: decision === 'require_approval',
    createdAt: now,
  }
}

export async function handleHarnessRoutes({ request, env, url, path, method, origin, user, h }) {
  if (!path.startsWith('/api/v1/harness')) return null
  const { jsonResponse } = h
  await ensureHarnessSchema(env)

  try {
    // Overview counts for compact UI dashboard
    if (path === '/api/v1/harness/overview' && method === 'GET') {
      const [patches, spills, compactions, guards, plans, deliverables] = await Promise.all([
        env.DB.prepare('SELECT COUNT(*) AS c FROM harness_profiles WHERE userId = ?').bind(user.id).first(),
        env.DB.prepare('SELECT COUNT(*) AS c FROM harness_spills WHERE userId = ?').bind(user.id).first(),
        env.DB.prepare('SELECT COUNT(*) AS c FROM harness_compactions WHERE userId = ?').bind(user.id).first(),
        env.DB.prepare('SELECT COUNT(*) AS c FROM harness_guard_events WHERE userId = ?').bind(user.id).first(),
        env.DB.prepare('SELECT COUNT(*) AS c FROM harness_plans WHERE userId = ?').bind(user.id).first(),
        env.DB.prepare('SELECT COUNT(*) AS c FROM harness_deliverables WHERE userId = ?').bind(user.id).first(),
      ])
      return jsonResponse({
        runtime: 'deepseek-harness-compatible',
        profiles: Object.keys(BASE_PROFILES),
        counts: {
          patches: Number(patches?.c || 0),
          spills: Number(spills?.c || 0),
          compactions: Number(compactions?.c || 0),
          guardEvents: Number(guards?.c || 0),
          plans: Number(plans?.c || 0),
          deliverables: Number(deliverables?.c || 0),
        },
      }, 200, origin)
    }

    // List base profiles + user patches
    if (path === '/api/v1/harness/profiles' && method === 'GET') {
      const rows = await env.DB.prepare(
        'SELECT name, patchJson, updatedAt FROM harness_profiles WHERE userId = ?',
      )
        .bind(user.id)
        .all()
      const byName = new Map((rows.results || []).map((r) => [r.name, r]))
      const list = await Promise.all(
        Object.keys(BASE_PROFILES).map(async (name) => {
          const resolved = await resolveEffectiveProfile(env, user.id, name)
          return {
            ...resolved.effective,
            label: BASE_PROFILES[name].label,
            description: BASE_PROFILES[name].description,
            patch: resolved.patch,
            patchUpdatedAt: byName.get(name)?.updatedAt || null,
          }
        }),
      )
      return jsonResponse({ profiles: list }, 200, origin)
    }

    // Effective dump-config resolver
    if (path === '/api/v1/harness/profiles/effective' && method === 'GET') {
      const profile = url.searchParams.get('profile') || 'base'
      const resolved = await resolveEffectiveProfile(env, user.id, profile)
      return jsonResponse(resolved, 200, origin)
    }

    // Save or delete user patch layer
    const patchMatch = path.match(/^\/api\/v1\/harness\/profiles\/([^/]+)\/patch$/)
    if (patchMatch && method === 'PUT') {
      const name = sanitizeProfileName(decodeURIComponent(patchMatch[1]))
      const body = await request.json().catch(() => ({}))
      const patch = sanitizePatch(body)
      const now = new Date().toISOString()
      await env.DB.prepare(
        `INSERT INTO harness_profiles (userId, name, patchJson, updatedAt)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(userId, name) DO UPDATE SET patchJson = excluded.patchJson, updatedAt = excluded.updatedAt`,
      )
        .bind(user.id, name, JSON.stringify(patch), now)
        .run()
      const resolved = await resolveEffectiveProfile(env, user.id, name)
      return jsonResponse(resolved, 200, origin)
    }
    if (patchMatch && method === 'DELETE') {
      const name = sanitizeProfileName(decodeURIComponent(patchMatch[1]))
      await env.DB.prepare('DELETE FROM harness_profiles WHERE userId = ? AND name = ?')
        .bind(user.id, name)
        .run()
      const resolved = await resolveEffectiveProfile(env, user.id, name)
      return jsonResponse(resolved, 200, origin)
    }

    // Guard check & events
    if (path === '/api/v1/harness/guard/check' && method === 'POST') {
      const body = await request.json().catch(() => ({}))
      if (!body.toolName || typeof body.toolName !== 'string') {
        return jsonResponse({ statusCode: 400, message: 'toolName is required.' }, 400, origin)
      }
      const result = await evaluateHarnessGuard(env, user.id, {
        toolName: body.toolName,
        toolInput: body.toolInput || {},
        profileName: body.profileName || 'base',
        conversationId: body.conversationId || null,
        h,
      })
      return jsonResponse(result, result.decision === 'deny' ? 403 : 200, origin)
    }
    if (path === '/api/v1/harness/guard/events' && method === 'GET') {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 40))
      const rows = await env.DB.prepare(
        'SELECT id, conversationId, profileName, toolName, decision, riskLevel, reasonsJson, argsPreview, createdAt FROM harness_guard_events WHERE userId = ? ORDER BY createdAt DESC LIMIT ?',
      )
        .bind(user.id, limit)
        .all()
      return jsonResponse({
        events: (rows.results || []).map((r) => ({ ...r, reasons: parseJson(r.reasonsJson, []) })),
      }, 200, origin)
    }

    // Tool Output Spill
    if (path === '/api/v1/harness/spills' && method === 'GET') {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 40))
      const convId = url.searchParams.get('conversationId')
      const rows = convId
        ? await env.DB.prepare(
            'SELECT id, conversationId, toolName, title, preview, byteLength, lineCount, sha256, createdAt FROM harness_spills WHERE userId = ? AND conversationId = ? ORDER BY createdAt DESC LIMIT ?',
          ).bind(user.id, convId, limit).all()
        : await env.DB.prepare(
            'SELECT id, conversationId, toolName, title, preview, byteLength, lineCount, sha256, createdAt FROM harness_spills WHERE userId = ? ORDER BY createdAt DESC LIMIT ?',
          ).bind(user.id, limit).all()
      return jsonResponse({
        spills: (rows.results || []).map((r) => ({ ...r, handle: `spill://${r.id}` })),
      }, 200, origin)
    }
    if (path === '/api/v1/harness/spills' && method === 'POST') {
      const body = await request.json().catch(() => ({}))
      const content = String(body.content || '')
      if (!content) {
        return jsonResponse({ statusCode: 400, message: 'content is required.' }, 400, origin)
      }
      const threshold = body.force ? 0 : (Number(body.thresholdChars) || DEFAULT_SPILL_THRESHOLD)
      const res = await spillIfLarge(env, user.id, {
        content,
        title: body.title ? String(body.title).slice(0, 140) : undefined,
        toolName: body.toolName ? String(body.toolName).slice(0, 80) : 'manual',
        conversationId: body.conversationId || null,
        thresholdChars: threshold,
      })
      return jsonResponse(res, 201, origin)
    }
    const spillMatch = path.match(/^\/api\/v1\/harness\/spills\/([^/]+)$/)
    if (spillMatch && method === 'GET') {
      const id = decodeURIComponent(spillMatch[1])
      const row = await env.DB.prepare(
        'SELECT * FROM harness_spills WHERE id = ? AND userId = ?',
      )
        .bind(id, user.id)
        .first()
      if (!row) return jsonResponse({ statusCode: 404, message: 'Spill not found.' }, 404, origin)
      const q = (url.searchParams.get('q') || '').trim().toLowerCase()
      const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0)
      const limit = Math.min(20_000, Math.max(100, Number(url.searchParams.get('limit')) || 4_000))
      const matchedLines = q
        ? row.content.split('\n').map((line, i) => ({ line: i + 1, text: line })).filter((l) => l.text.toLowerCase().includes(q)).slice(0, 50)
        : null
      return jsonResponse({
        id: row.id,
        handle: `spill://${row.id}`,
        conversationId: row.conversationId,
        toolName: row.toolName,
        title: row.title,
        byteLength: row.byteLength,
        lineCount: row.lineCount,
        sha256: row.sha256,
        createdAt: row.createdAt,
        slice: row.content.slice(offset, offset + limit),
        offset,
        hasMore: offset + limit < row.content.length,
        matches: matchedLines,
      }, 200, origin)
    }
    if (spillMatch && method === 'DELETE') {
      const id = decodeURIComponent(spillMatch[1])
      await env.DB.prepare('DELETE FROM harness_spills WHERE id = ? AND userId = ?')
        .bind(id, user.id)
        .run()
      return jsonResponse({ deleted: true, id }, 200, origin)
    }

    // Structured Compaction
    if (path === '/api/v1/harness/compactions' && method === 'GET') {
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 20))
      const convId = url.searchParams.get('conversationId')
      const rows = convId
        ? await env.DB.prepare(
            'SELECT * FROM harness_compactions WHERE userId = ? AND conversationId = ? ORDER BY createdAt DESC LIMIT ?',
          ).bind(user.id, convId, limit).all()
        : await env.DB.prepare(
            'SELECT * FROM harness_compactions WHERE userId = ? ORDER BY createdAt DESC LIMIT ?',
          ).bind(user.id, limit).all()
      return jsonResponse({
        compactions: (rows.results || []).map((r) => ({
          id: r.id,
          conversationId: r.conversationId,
          sourceMessageCount: r.sourceMessageCount,
          sourceChars: r.sourceChars,
          checkpoint: parseJson(r.checkpointJson, {}),
          createdAt: r.createdAt,
        })),
      }, 200, origin)
    }
    if (path === '/api/v1/harness/compactions' && method === 'POST') {
      const body = await request.json().catch(() => ({}))
      const conversationId = String(body.conversationId || '').trim() || 'default'
      let messages = Array.isArray(body.messages) ? body.messages : []
      if (!messages.length && conversationId !== 'default') {
        const dbMsgs = await env.DB.prepare(
          'SELECT role, content FROM messages WHERE conversationId = ? ORDER BY createdAt ASC LIMIT 200',
        )
          .bind(conversationId)
          .all()
          .catch(() => ({ results: [] }))
        messages = dbMsgs.results || []
      }
      const sourceChars = messages.reduce((acc, m) => acc + String(m?.content || '').length, 0)
      const checkpoint = buildAutoCompaction(messages, body)
      const id = `cmp_${crypto.randomUUID().slice(0, 12)}`
      const now = new Date().toISOString()
      await env.DB.prepare(
        `INSERT INTO harness_compactions (id, userId, conversationId, sourceMessageCount, sourceChars, checkpointJson, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(id, user.id, conversationId, messages.length, sourceChars, JSON.stringify(checkpoint), now)
        .run()
      return jsonResponse({
        id,
        conversationId,
        sourceMessageCount: messages.length,
        sourceChars,
        checkpoint,
        createdAt: now,
      }, 201, origin)
    }

    // Plan / Todo Tracker
    if (path === '/api/v1/harness/plans' && method === 'GET') {
      const convId = url.searchParams.get('conversationId')
      const rows = convId
        ? await env.DB.prepare(
            'SELECT * FROM harness_plans WHERE userId = ? AND conversationId = ? ORDER BY updatedAt DESC LIMIT 50',
          ).bind(user.id, convId).all()
        : await env.DB.prepare(
            'SELECT * FROM harness_plans WHERE userId = ? ORDER BY updatedAt DESC LIMIT 50',
          ).bind(user.id).all()
      return jsonResponse({
        plans: (rows.results || []).map((r) => ({ ...r, steps: parseJson(r.stepsJson, []) })),
      }, 200, origin)
    }
    if (path === '/api/v1/harness/plans' && method === 'POST') {
      const body = await request.json().catch(() => ({}))
      const title = String(body.title || '').trim().slice(0, 180)
      if (!title) return jsonResponse({ statusCode: 400, message: 'title is required.' }, 400, origin)
      const steps = Array.isArray(body.steps)
        ? body.steps.slice(0, 30).map((s, idx) => ({
            id: String(s?.id || `step_${idx + 1}`),
            title: String(s?.title || s || '').trim().slice(0, 180),
            status: ALLOWED_STEP_STATUSES.has(s?.status) ? s.status : 'pending',
          })).filter((s) => s.title)
        : []
      const id = `pln_${crypto.randomUUID().slice(0, 12)}`
      const now = new Date().toISOString()
      await env.DB.prepare(
        `INSERT INTO harness_plans (id, userId, conversationId, title, status, stepsJson, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
      )
        .bind(id, user.id, body.conversationId || null, title, JSON.stringify(steps), now, now)
        .run()
      return jsonResponse({ id, conversationId: body.conversationId || null, title, status: 'active', steps, createdAt: now, updatedAt: now }, 201, origin)
    }
    const planMatch = path.match(/^\/api\/v1\/harness\/plans\/([^/]+)$/)
    if (planMatch && method === 'PATCH') {
      const id = decodeURIComponent(planMatch[1])
      const existing = await env.DB.prepare('SELECT * FROM harness_plans WHERE id = ? AND userId = ?').bind(id, user.id).first()
      if (!existing) return jsonResponse({ statusCode: 404, message: 'Plan not found.' }, 404, origin)
      const body = await request.json().catch(() => ({}))
      const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 180) : existing.title
      const steps = Array.isArray(body.steps)
        ? body.steps.slice(0, 30).map((s, idx) => ({
            id: String(s?.id || `step_${idx + 1}`),
            title: String(s?.title || s || '').trim().slice(0, 180),
            status: ALLOWED_STEP_STATUSES.has(s?.status) ? s.status : 'pending',
          })).filter((s) => s.title)
        : parseJson(existing.stepsJson, [])
      const allDone = steps.length > 0 && steps.every((s) => s.status === 'done' || s.status === 'skipped')
      const status = typeof body.status === 'string' ? body.status.slice(0, 30) : (allDone ? 'completed' : existing.status)
      const now = new Date().toISOString()
      await env.DB.prepare('UPDATE harness_plans SET title = ?, status = ?, stepsJson = ?, updatedAt = ? WHERE id = ? AND userId = ?')
        .bind(title, status, JSON.stringify(steps), now, id, user.id)
        .run()
      return jsonResponse({ id, conversationId: existing.conversationId, title, status, steps, createdAt: existing.createdAt, updatedAt: now }, 200, origin)
    }
    if (planMatch && method === 'DELETE') {
      const id = decodeURIComponent(planMatch[1])
      await env.DB.prepare('DELETE FROM harness_plans WHERE id = ? AND userId = ?').bind(id, user.id).run()
      return jsonResponse({ deleted: true, id }, 200, origin)
    }

    // Deliverables
    if (path === '/api/v1/harness/deliverables' && method === 'GET') {
      const convId = url.searchParams.get('conversationId')
      const rows = convId
        ? await env.DB.prepare(
            'SELECT * FROM harness_deliverables WHERE userId = ? AND conversationId = ? ORDER BY createdAt DESC LIMIT 50',
          ).bind(user.id, convId).all()
        : await env.DB.prepare(
            'SELECT * FROM harness_deliverables WHERE userId = ? ORDER BY createdAt DESC LIMIT 50',
          ).bind(user.id).all()
      return jsonResponse({ deliverables: rows.results || [] }, 200, origin)
    }
    if (path === '/api/v1/harness/deliverables' && method === 'POST') {
      const body = await request.json().catch(() => ({}))
      const title = String(body.title || '').trim().slice(0, 180)
      if (!title) return jsonResponse({ statusCode: 400, message: 'title is required.' }, 400, origin)
      const id = `dlv_${crypto.randomUUID().slice(0, 12)}`
      const now = new Date().toISOString()
      const kind = String(body.kind || 'output').slice(0, 40)
      const uri = body.uri ? String(body.uri).slice(0, 500) : null
      const summary = body.summary ? redactSecrets(String(body.summary).slice(0, 1000)).text : null
      await env.DB.prepare(
        `INSERT INTO harness_deliverables (id, userId, conversationId, planId, title, kind, uri, summary, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(id, user.id, body.conversationId || null, body.planId || null, title, kind, uri, summary, now)
        .run()
      return jsonResponse({ id, conversationId: body.conversationId || null, planId: body.planId || null, title, kind, uri, summary, createdAt: now }, 201, origin)
    }
    const dlvMatch = path.match(/^\/api\/v1\/harness\/deliverables\/([^/]+)$/)
    if (dlvMatch && method === 'DELETE') {
      const id = decodeURIComponent(dlvMatch[1])
      await env.DB.prepare('DELETE FROM harness_deliverables WHERE id = ? AND userId = ?').bind(id, user.id).run()
      return jsonResponse({ deleted: true, id }, 200, origin)
    }

    return jsonResponse({ statusCode: 404, message: `Unknown harness route: ${method} ${path}` }, 404, origin)
  } catch (err) {
    return jsonResponse({ statusCode: 500, message: err?.message || 'Harness runtime error' }, 500, origin)
  }
}
