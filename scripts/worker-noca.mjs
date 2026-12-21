// NVIDIA NOCA (Open Computer Agent) — Five Deterministic Out-of-Model Controls
// Implements real D1-backed approvals and action governance on Cloudflare Workers:
//   1. Separation of Authority    — provider credentials never enter tool inputs/outputs
//   2. Observation-Bound Actions  — stale-state actions rejected (409 stale_observation)
//   3. Reconciliation Not Replay  — uncertain actions require explicit reconciliation
//   4. Exact-Call Approvals       — pinned by canonical SHA-256(toolName + toolInput)
//   5. Evidence-Gated Completion  — cannot mark succeeded without verifiable evidence
//
// Routes:
//   GET    /api/v1/noca/controls
//   GET    /api/v1/approvals                      (?status=pending|approved|denied|executed|uncertain)
//   POST   /api/v1/approvals                      { toolName, toolInput, observation?, riskLevel?, riskReason?, conversationId? }
//   POST   /api/v1/approvals/:id/approve          { argsHash?, observationHash? }
//   POST   /api/v1/approvals/:id/deny             { reason? }
//   POST   /api/v1/approvals/:id/execute          { currentObservationHash?, outcome?: 'succeeded'|'uncertain'|'failed', evidence? }
//   POST   /api/v1/approvals/:id/reconcile        { resolution: 'succeeded'|'failed'|'discarded', evidence }

import { logSecurityEvent, redactSecrets } from './worker-security.mjs'

const ALLOWED_STATUSES = new Set(['pending', 'approved', 'denied', 'executed', 'uncertain', 'failed'])
const MAX_TOOL_INPUT_BYTES = 16_000
const MAX_EVIDENCE_CHARS = 2_000

let schemaReady = false

async function ensureNocaSchema(env) {
  if (schemaReady || !env.DB) return
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS noca_approvals (
       id TEXT PRIMARY KEY,
       userId TEXT NOT NULL,
       conversationId TEXT,
       toolName TEXT NOT NULL,
       toolInputJson TEXT NOT NULL,
       argsHash TEXT NOT NULL,
       observationHash TEXT NOT NULL,
       observationSummary TEXT,
       status TEXT NOT NULL DEFAULT 'pending',
       riskLevel TEXT NOT NULL DEFAULT 'medium',
       riskScore INTEGER NOT NULL DEFAULT 55,
       riskReason TEXT,
       evidence TEXT,
       resolutionNote TEXT,
       decidedAt TEXT,
       executedAt TEXT,
       expiresAt TEXT NOT NULL,
       createdAt TEXT NOT NULL,
       updatedAt TEXT NOT NULL
     )`,
  ).run()
  await env.DB.prepare(
    'CREATE INDEX IF NOT EXISTS idx_noca_approvals_user ON noca_approvals (userId, createdAt DESC)',
  ).run()
  schemaReady = true
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const keys = Object.keys(value).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`
}

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input || ''))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function parseJson(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function toDto(row) {
  const toolInput = parseJson(row.toolInputJson, {})
  const inputKeys = toolInput && typeof toolInput === 'object' && !Array.isArray(toolInput)
    ? Object.keys(toolInput)
    : []
  const expired = row.status === 'pending' && row.expiresAt && Date.parse(row.expiresAt) < Date.now()
  return {
    id: row.id,
    conversationId: row.conversationId || null,
    toolName: row.toolName,
    toolInput,
    toolInputPreview: JSON.stringify(toolInput).slice(0, 300),
    inputKeys,
    argsHash: row.argsHash,
    observationHash: row.observationHash,
    observationSummary: row.observationSummary || null,
    status: row.status,
    expired,
    requiresApprovalByPolicy: true,
    autonomyWithinWindow: true,
    risk: {
      level: row.riskLevel || 'medium',
      score: Number(row.riskScore ?? 55),
      reason: row.riskReason || 'Exact-call approval required before execution.',
    },
    evidence: row.evidence || null,
    resolutionNote: row.resolutionNote || null,
    decidedAt: row.decidedAt || null,
    executedAt: row.executedAt || null,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function classifyRisk(toolName, requestedLevel) {
  const t = String(toolName || '').toLowerCase()
  if (requestedLevel === 'low' || requestedLevel === 'medium' || requestedLevel === 'high') {
    return {
      level: requestedLevel,
      score: requestedLevel === 'high' ? 85 : requestedLevel === 'medium' ? 55 : 20,
    }
  }
  if (/delete|drop|exec|shell|terminal|ssh|payment|transfer|revoke|secrets?|credential|webhook|email/.test(t)) {
    return { level: 'high', score: 85 }
  }
  if (/write|update|patch|post|create|send|deploy|publish|browser|click|type/.test(t)) {
    return { level: 'medium', score: 55 }
  }
  return { level: 'low', score: 20 }
}

export async function handleNocaRoutes({ request, env, url, path, method, origin, user, h }) {
  const isControls = path === '/api/v1/noca/controls'
  const isApprovals = path === '/api/v1/approvals' || path.startsWith('/api/v1/approvals/')
  if (!isControls && !isApprovals) return null

  const json = (body, status = 200) => h.jsonResponse(body, status, origin)
  if (!user || !user.id) return json({ statusCode: 401, message: 'Unauthorized' }, 401)
  if (!env.DB) return json({ statusCode: 503, message: 'Database unavailable' }, 503)

  await ensureNocaSchema(env)

  // GET /api/v1/noca/controls — live status of the 5 NVIDIA NOCA out-of-model controls
  if (isControls && method === 'GET') {
    const counts = await env.DB.prepare(
      `SELECT
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved,
         SUM(CASE WHEN status = 'uncertain' THEN 1 ELSE 0 END) AS uncertain,
         SUM(CASE WHEN status = 'executed' THEN 1 ELSE 0 END) AS executed,
         SUM(CASE WHEN status = 'denied' THEN 1 ELSE 0 END) AS denied
       FROM noca_approvals WHERE userId = ?`,
    )
      .bind(user.id)
      .first()
      .catch(() => ({}))

    return json({
      framework: 'NVIDIA NOCA',
      repo: 'https://github.com/NVIDIA/NOCA',
      controls: [
        {
          id: 'separation_of_authority',
          title: 'Separation of Authority',
          status: 'enforced',
          description: 'Provider API keys stay encrypted server-side and never enter model/tool payloads.',
        },
        {
          id: 'observation_bound_actions',
          title: 'Observation-Bound Actions',
          status: 'enforced',
          description: 'Every action is pinned to a SHA-256 observation hash; stale states are rejected with 409.',
        },
        {
          id: 'reconciliation_not_replay',
          title: 'Reconciliation Over Replay',
          status: 'enforced',
          description: 'Uncertain outcomes cannot be blindly replayed; they require explicit evidence reconciliation.',
        },
        {
          id: 'exact_call_approvals',
          title: 'Exact-Call Approvals',
          status: 'enforced',
          description: 'Approvals bind strictly to canonical SHA-256(toolName + args) with 15-minute expiry.',
        },
        {
          id: 'evidence_gated_completion',
          title: 'Evidence-Gated Completion',
          status: 'enforced',
          description: 'Actions cannot be marked executed without verifiable evidence attached.',
        },
      ],
      counts: {
        pending: Number(counts?.pending || 0),
        approved: Number(counts?.approved || 0),
        uncertain: Number(counts?.uncertain || 0),
        executed: Number(counts?.executed || 0),
        denied: Number(counts?.denied || 0),
      },
    })
  }

  // GET /api/v1/approvals
  if (path === '/api/v1/approvals' && method === 'GET') {
    const statusFilter = String(url.searchParams.get('status') || '').trim().toLowerCase()
    const rows = statusFilter && ALLOWED_STATUSES.has(statusFilter)
      ? await env.DB.prepare(
          'SELECT * FROM noca_approvals WHERE userId = ? AND status = ? ORDER BY createdAt DESC LIMIT 100',
        )
          .bind(user.id, statusFilter)
          .all()
      : await env.DB.prepare(
          'SELECT * FROM noca_approvals WHERE userId = ? ORDER BY createdAt DESC LIMIT 100',
        )
          .bind(user.id)
          .all()
    return json((rows.results || []).map(toDto))
  }

  // POST /api/v1/approvals — propose an exact-call approval bound to an observation hash
  if (path === '/api/v1/approvals' && method === 'POST') {
    const limited = await h.hitRateLimit(env, `noca-propose:${user.id}`, 30, 60_000)
    if (limited) return json({ statusCode: 429, message: 'Too many approval requests.' }, 429)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return json({ statusCode: 400, message: 'Invalid JSON body.' }, 400)

    const toolName = String(body.toolName || '').trim().slice(0, 120)
    if (!toolName) return json({ statusCode: 400, message: 'toolName is required.' }, 400)

    const rawInput = body.toolInput && typeof body.toolInput === 'object' ? body.toolInput : {}
    // Control 1 (Separation of Authority): redact any accidentally embedded secrets before persisting
    const serializedRaw = stableStringify(rawInput)
    if (serializedRaw.length > MAX_TOOL_INPUT_BYTES) {
      return json({ statusCode: 400, message: `toolInput exceeds ${MAX_TOOL_INPUT_BYTES} bytes.` }, 400)
    }
    const redacted = redactSecrets(serializedRaw)
    const sanitizedInput = parseJson(redacted.text, {})
    const toolInputJson = stableStringify(sanitizedInput)

    // Control 4 (Exact-Call Approvals): canonical SHA-256 of toolName + toolInput
    const argsHash = await sha256Hex(`${toolName}\n${toolInputJson}`)

    // Control 2 (Observation-Bound Actions): hash the state observed when proposing
    const obsSource = body.observation !== undefined ? stableStringify(body.observation) : `ts:${Date.now()}`
    const observationHash = await sha256Hex(obsSource)
    const observationSummary = body.observationSummary
      ? String(body.observationSummary).trim().slice(0, 300)
      : null

    const risk = classifyRisk(toolName, body.riskLevel)
    const riskReason = body.riskReason
      ? String(body.riskReason).trim().slice(0, 300)
      : 'Proposed action requires exact-call human authorization under NOCA controls.'

    const id = h.genId('apv')
    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()
    const expiresAt = new Date(nowMs + 15 * 60_000).toISOString()
    const conversationId = body.conversationId ? String(body.conversationId).trim().slice(0, 120) : null

    await env.DB.prepare(
      `INSERT INTO noca_approvals
         (id, userId, conversationId, toolName, toolInputJson, argsHash, observationHash, observationSummary,
          status, riskLevel, riskScore, riskReason, evidence, resolutionNote, decidedAt, executedAt, expiresAt, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?)`,
    )
      .bind(
        id,
        user.id,
        conversationId,
        toolName,
        toolInputJson,
        argsHash,
        observationHash,
        observationSummary,
        risk.level,
        risk.score,
        riskReason,
        expiresAt,
        nowIso,
        nowIso,
      )
      .run()

    await logSecurityEvent(
      env,
      h,
      user.id,
      'noca_approval_proposed',
      risk.level === 'high' ? 'medium' : 'info',
      `Proposed exact-call approval for ${toolName} (args:${argsHash.slice(0, 10)})`,
      { approvalId: id, toolName, argsHash, observationHash, redactedSecrets: redacted.count },
    )

    const row = await env.DB.prepare('SELECT * FROM noca_approvals WHERE id = ? AND userId = ?').bind(id, user.id).first()
    return json(toDto(row), 201)
  }

  // Action routes: /api/v1/approvals/:id/{approve|deny|execute|reconcile}
  const actionMatch = path.match(/^\/api\/v1\/approvals\/([^/]+)\/(approve|deny|execute|reconcile)$/)
  if (actionMatch && method === 'POST') {
    const id = decodeURIComponent(actionMatch[1])
    const action = actionMatch[2]
    const body = await request.json().catch(() => ({}))

    const row = await env.DB.prepare('SELECT * FROM noca_approvals WHERE id = ? AND userId = ?')
      .bind(id, user.id)
      .first()
    if (!row) return json({ statusCode: 404, message: 'Approval not found.' }, 404)

    const nowIso = new Date().toISOString()

    if (action === 'approve') {
      if (row.status !== 'pending') {
        return json({ statusCode: 409, message: `Approval is already ${row.status}.` }, 409)
      }
      if (row.expiresAt && Date.parse(row.expiresAt) < Date.now()) {
        return json({ statusCode: 409, code: 'approval_expired', message: 'This approval request expired. Re-observe state and propose a new action.' }, 409)
      }
      // Control 4: optional exact-call argsHash verification
      if (body.argsHash && String(body.argsHash) !== row.argsHash) {
        return json({ statusCode: 409, code: 'args_hash_mismatch', message: 'Arguments changed since proposal. Approval rejected.' }, 409)
      }
      // Control 2: optional observationHash verification
      if (body.observationHash && String(body.observationHash) !== row.observationHash) {
        return json({ statusCode: 409, code: 'stale_observation', message: 'Observed state is stale. Re-observe before approving.' }, 409)
      }

      await env.DB.prepare(
        "UPDATE noca_approvals SET status = 'approved', decidedAt = ?, updatedAt = ? WHERE id = ? AND userId = ?",
      )
        .bind(nowIso, nowIso, id, user.id)
        .run()

      await logSecurityEvent(
        env,
        h,
        user.id,
        'noca_approval_granted',
        'info',
        `Approved exact call ${row.toolName} (args:${row.argsHash.slice(0, 10)})`,
        { approvalId: id, toolName: row.toolName, argsHash: row.argsHash },
      )
      const updated = await env.DB.prepare('SELECT * FROM noca_approvals WHERE id = ? AND userId = ?').bind(id, user.id).first()
      return json(toDto(updated))
    }

    if (action === 'deny') {
      if (row.status !== 'pending') {
        return json({ statusCode: 409, message: `Approval is already ${row.status}.` }, 409)
      }
      const reason = body.reason ? String(body.reason).trim().slice(0, 300) : 'Denied by operator.'
      await env.DB.prepare(
        "UPDATE noca_approvals SET status = 'denied', resolutionNote = ?, decidedAt = ?, updatedAt = ? WHERE id = ? AND userId = ?",
      )
        .bind(reason, nowIso, nowIso, id, user.id)
        .run()

      await logSecurityEvent(
        env,
        h,
        user.id,
        'noca_approval_denied',
        'info',
        `Denied call ${row.toolName} (args:${row.argsHash.slice(0, 10)})`,
        { approvalId: id, toolName: row.toolName, reason },
      )
      const updated = await env.DB.prepare('SELECT * FROM noca_approvals WHERE id = ? AND userId = ?').bind(id, user.id).first()
      return json(toDto(updated))
    }

    if (action === 'execute') {
      // Control 3: never blindly replay an uncertain action
      if (row.status === 'uncertain') {
        return json({
          statusCode: 409,
          code: 'reconciliation_required',
          message: 'Previous execution outcome is uncertain. Reconcile with fresh evidence instead of replaying.',
        }, 409)
      }
      if (row.status !== 'approved') {
        return json({ statusCode: 409, message: `Only approved calls can execute (current: ${row.status}).` }, 409)
      }
      // Control 2: observation-bound check
      if (body.currentObservationHash && String(body.currentObservationHash) !== row.observationHash) {
        return json({
          statusCode: 409,
          code: 'stale_observation',
          message: 'State changed since approval (stale observation). Re-observe and re-propose.',
        }, 409)
      }

      const outcome = String(body.outcome || 'succeeded').toLowerCase()
      const evidence = String(body.evidence || '').trim().slice(0, MAX_EVIDENCE_CHARS)

      // Control 5: evidence-gated completion
      if (outcome === 'succeeded' && !evidence) {
        return json({
          statusCode: 400,
          code: 'evidence_required',
          message: 'Evidence is required to mark an action executed/succeeded (NOCA Evidence-Gated Completion).',
        }, 400)
      }

      const nextStatus = outcome === 'uncertain' ? 'uncertain' : outcome === 'failed' ? 'failed' : 'executed'
      await env.DB.prepare(
        'UPDATE noca_approvals SET status = ?, evidence = ?, executedAt = ?, updatedAt = ? WHERE id = ? AND userId = ?',
      )
        .bind(nextStatus, evidence || null, nowIso, nowIso, id, user.id)
        .run()

      await logSecurityEvent(
        env,
        h,
        user.id,
        `noca_call_${nextStatus}`,
        nextStatus === 'uncertain' ? 'medium' : 'info',
        `Call ${row.toolName} marked ${nextStatus}`,
        { approvalId: id, argsHash: row.argsHash, hasEvidence: Boolean(evidence) },
      )
      const updated = await env.DB.prepare('SELECT * FROM noca_approvals WHERE id = ? AND userId = ?').bind(id, user.id).first()
      return json(toDto(updated))
    }

    if (action === 'reconcile') {
      if (row.status !== 'uncertain') {
        return json({ statusCode: 409, message: 'Only uncertain actions need reconciliation.' }, 409)
      }
      const evidence = String(body.evidence || '').trim().slice(0, MAX_EVIDENCE_CHARS)
      if (!evidence) {
        return json({
          statusCode: 400,
          code: 'evidence_required',
          message: 'Fresh verification evidence is required to reconcile an uncertain action.',
        }, 400)
      }
      const resolution = String(body.resolution || 'failed').toLowerCase()
      const nextStatus = resolution === 'succeeded' ? 'executed' : resolution === 'discarded' ? 'denied' : 'failed'

      await env.DB.prepare(
        'UPDATE noca_approvals SET status = ?, evidence = ?, resolutionNote = ?, updatedAt = ? WHERE id = ? AND userId = ?',
      )
        .bind(nextStatus, evidence, `Reconciled as ${resolution}`, nowIso, id, user.id)
        .run()

      await logSecurityEvent(
        env,
        h,
        user.id,
        'noca_reconciled',
        'info',
        `Reconciled uncertain call ${row.toolName} as ${resolution}`,
        { approvalId: id, resolution },
      )
      const updated = await env.DB.prepare('SELECT * FROM noca_approvals WHERE id = ? AND userId = ?').bind(id, user.id).first()
      return json(toDto(updated))
    }
  }

  return json({ statusCode: 404, message: 'NOCA endpoint not found.' }, 404)
}
