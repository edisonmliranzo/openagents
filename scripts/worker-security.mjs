// ─────────────────────────────────────────────────────────────────────────────
// worker-security.mjs — Security posture, 2FA (TOTP + backup codes), session
// revocation, secret redaction, prompt-injection scanning, and hash-chained
// security audit log.
//
// Pure Web APIs only (Web Crypto, no Node built-ins, no npm imports).
//
// Exports:
//  • ensureSecuritySchema(env)
//  • logSecurityEvent(env, h, userId, eventType, severity, summary, meta = null)
//  • isTokenRevoked(env, userId, iatSeconds)
//  • verifyUserTotpIfEnabled(env, h, userId, code)
//  • redactSecrets(text)
//  • scanPromptInjection(text)
//  • getUserSecurityPolicy(env, userId)
//  • generateTotpCode(base32Secret, nowMs = Date.now(), stepSeconds = 30)
//  • verifyTotpCode(base32Secret, code, nowMs = Date.now(), windowSteps = 1)
//  • handleSecurityRoutes({ request, env, url, path, method, origin, user, h })
// ─────────────────────────────────────────────────────────────────────────────

const GENESIS_HASH = '0'.repeat(64)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const BACKUP_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

let schemaReady = false

export async function ensureSecuritySchema(env) {
  if (schemaReady) return
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS sec_user_policy (
       userId TEXT PRIMARY KEY,
       redactSecrets INTEGER NOT NULL DEFAULT 1,
       injectionGuard INTEGER NOT NULL DEFAULT 1,
       revokedBefore INTEGER NOT NULL DEFAULT 0,
       totpEnabled INTEGER NOT NULL DEFAULT 0,
       totpSecretEnc TEXT,
       backupCodesJson TEXT,
       updatedAt TEXT NOT NULL
     )`,
  ).run()
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS sec_events (
       id TEXT PRIMARY KEY,
       userId TEXT NOT NULL,
       eventType TEXT NOT NULL,
       severity TEXT NOT NULL,
       summary TEXT NOT NULL,
       metaJson TEXT,
       prevHash TEXT NOT NULL,
       eventHash TEXT NOT NULL,
       createdAt TEXT NOT NULL
     )`,
  ).run()
  await env.DB.prepare(
    'CREATE INDEX IF NOT EXISTS idx_sec_events_user_created ON sec_events(userId, createdAt DESC)',
  ).run()
  schemaReady = true
}

// ── Low-level Web Crypto & encoding helpers ─────────────────────────────────

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text))
  const digest = await crypto.subtle.digest('SHA-256', data)
  return bytesToHex(new Uint8Array(digest))
}

function constantTimeEqual(a, b) {
  const sa = String(a ?? '')
  const sb = String(b ?? '')
  if (sa.length !== sb.length) return false
  let diff = 0
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i)
  }
  return diff === 0
}

function genId(h, prefix) {
  if (typeof h?.genId === 'function') return h.genId(prefix)
  const bytes = new Uint8Array(10)
  crypto.getRandomValues(bytes)
  return `${prefix}_${Date.now().toString(36)}${bytesToHex(bytes)}`.slice(0, 26)
}

function base32Encode(bytes) {
  let bits = 0
  let value = 0
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i]
    bits += 8
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  }
  return out
}

function base32Decode(str) {
  const cleaned = String(str || '')
    .toUpperCase()
    .replace(/[\s=-]+/g, '')
  let bits = 0
  let value = 0
  const out = []
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i])
    if (idx === -1) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return new Uint8Array(out)
}

function generateBackupCodes(count = 8) {
  const codes = []
  for (let i = 0; i < count; i++) {
    const bytes = new Uint8Array(8)
    crypto.getRandomValues(bytes)
    let raw = ''
    for (let j = 0; j < 8; j++) {
      raw += BACKUP_CODE_ALPHABET[bytes[j] % BACKUP_CODE_ALPHABET.length]
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`)
  }
  return codes
}

function normalizeBackupCode(code) {
  return String(code || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '')
}

// ── RFC 6238 TOTP (HMAC-SHA1, 6 digits, 30s step) ───────────────────────────

async function hotpSha1(keyBytes, counter) {
  const counterBuf = new ArrayBuffer(8)
  const view = new DataView(counterBuf)
  const hi = Math.floor(counter / 0x100000000)
  const lo = counter >>> 0
  view.setUint32(0, hi, false)
  view.setUint32(4, lo, false)

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  )
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, counterBuf))
  const offset = sig[sig.length - 1] & 0x0f
  const binCode =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff)
  return String(binCode % 1_000_000).padStart(6, '0')
}

export async function generateTotpCode(base32Secret, nowMs = Date.now(), stepSeconds = 30) {
  const keyBytes = base32Decode(base32Secret)
  if (!keyBytes.length) throw new Error('Invalid Base32 TOTP secret')
  const counter = Math.floor(nowMs / 1000 / stepSeconds)
  return hotpSha1(keyBytes, counter)
}

export async function verifyTotpCode(base32Secret, code, nowMs = Date.now(), windowSteps = 1) {
  const cleaned = String(code || '').replace(/\s+/g, '')
  if (!/^\d{6}$/.test(cleaned)) return false
  const keyBytes = base32Decode(base32Secret)
  if (!keyBytes.length) return false
  const baseCounter = Math.floor(nowMs / 1000 / 30)
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const candidateCounter = baseCounter + delta
    if (candidateCounter < 0) continue
    const expected = await hotpSha1(keyBytes, candidateCounter)
    if (constantTimeEqual(expected, cleaned)) return true
  }
  return false
}

// ── Hash-chained security audit log ─────────────────────────────────────────

async function computeEventHash(prevHash, userId, eventType, summary, createdAt) {
  return sha256Hex(`${prevHash}|${userId}|${eventType}|${summary}|${createdAt}`)
}

export async function logSecurityEvent(env, h, userId, eventType, severity, summary, meta = null) {
  try {
    if (!env?.DB || !userId) return null
    await ensureSecuritySchema(env)
    const last = await env.DB.prepare(
      'SELECT eventHash FROM sec_events WHERE userId = ? ORDER BY createdAt DESC, rowid DESC LIMIT 1',
    )
      .bind(userId)
      .first()
    const prevHash = last?.eventHash || GENESIS_HASH
    const createdAt = new Date().toISOString()
    const safeType = String(eventType || 'unknown').slice(0, 80)
    const safeSeverity = String(severity || 'info').slice(0, 32)
    const safeSummary = String(summary || '').slice(0, 500)
    const metaJson = meta == null ? null : JSON.stringify(meta)
    const eventHash = await computeEventHash(prevHash, userId, safeType, safeSummary, createdAt)
    const id = genId(h, 'sev')

    await env.DB.prepare(
      `INSERT INTO sec_events (id, userId, eventType, severity, summary, metaJson, prevHash, eventHash, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, userId, safeType, safeSeverity, safeSummary, metaJson, prevHash, eventHash, createdAt)
      .run()

    return { id, eventHash, prevHash, createdAt }
  } catch {
    return null
  }
}

async function verifyUserEventChain(env, userId) {
  await ensureSecuritySchema(env)
  const res = await env.DB.prepare(
    'SELECT id, userId, eventType, summary, prevHash, eventHash, createdAt FROM sec_events WHERE userId = ? ORDER BY createdAt ASC, rowid ASC',
  )
    .bind(userId)
    .all()
  const rows = res?.results || []
  let expectedPrev = GENESIS_HASH
  for (const row of rows) {
    if (row.prevHash !== expectedPrev) {
      return { valid: false, checked: rows.length, brokenId: row.id }
    }
    const recomputed = await computeEventHash(
      row.prevHash,
      row.userId,
      row.eventType,
      row.summary,
      row.createdAt,
    )
    if (row.eventHash !== recomputed) {
      return { valid: false, checked: rows.length, brokenId: row.id }
    }
    expectedPrev = row.eventHash
  }
  return { valid: true, checked: rows.length, brokenId: null }
}

// ── Policy & revocation helpers ─────────────────────────────────────────────

const DEFAULT_POLICY = {
  redactSecrets: true,
  injectionGuard: true,
  totpEnabled: false,
  revokedBefore: 0,
}

export async function getUserSecurityPolicy(env, userId) {
  try {
    if (!env?.DB || !userId) return { ...DEFAULT_POLICY }
    await ensureSecuritySchema(env)
    const row = await env.DB.prepare(
      'SELECT redactSecrets, injectionGuard, totpEnabled, revokedBefore FROM sec_user_policy WHERE userId = ?',
    )
      .bind(userId)
      .first()
    if (!row) return { ...DEFAULT_POLICY }
    return {
      redactSecrets: Number(row.redactSecrets) !== 0,
      injectionGuard: Number(row.injectionGuard) !== 0,
      totpEnabled: Number(row.totpEnabled) === 1,
      revokedBefore: Number(row.revokedBefore || 0),
    }
  } catch {
    return { ...DEFAULT_POLICY }
  }
}

export async function isTokenRevoked(env, userId, iatSeconds) {
  try {
    if (!env?.DB || !userId) return false
    await ensureSecuritySchema(env)
    const row = await env.DB.prepare(
      'SELECT revokedBefore FROM sec_user_policy WHERE userId = ?',
    )
      .bind(userId)
      .first()
    const revokedBefore = Number(row?.revokedBefore || 0)
    return revokedBefore > 0 && Number(iatSeconds || 0) < revokedBefore
  } catch {
    return false
  }
}

export async function verifyUserTotpIfEnabled(env, h, userId, code) {
  try {
    if (!env?.DB || !userId) return { required: false, ok: true }
    await ensureSecuritySchema(env)
    const row = await env.DB.prepare(
      'SELECT totpEnabled, totpSecretEnc, backupCodesJson FROM sec_user_policy WHERE userId = ?',
    )
      .bind(userId)
      .first()
    if (!row || Number(row.totpEnabled) !== 1) {
      return { required: false, ok: true }
    }
    const rawCode = String(code || '').trim()
    if (!rawCode) {
      return { required: true, ok: false }
    }

    if (row.totpSecretEnc && typeof h?.decryptSecret === 'function') {
      const secret = await h.decryptSecret(env, row.totpSecretEnc)
      if (secret && (await verifyTotpCode(secret, rawCode))) {
        return { required: true, ok: true }
      }
    }

    // Fallback: check one-time SHA-256-hashed backup codes and consume if matched
    if (row.backupCodesJson) {
      let hashes = []
      try {
        const parsed = JSON.parse(row.backupCodesJson)
        if (Array.isArray(parsed)) hashes = parsed
      } catch {
        hashes = []
      }
      const norm = normalizeBackupCode(rawCode)
      if (norm.length >= 6 && hashes.length > 0) {
        const candidateHash = await sha256Hex(norm)
        const matchIdx = hashes.findIndex((stored) => constantTimeEqual(stored, candidateHash))
        if (matchIdx !== -1) {
          hashes.splice(matchIdx, 1)
          await env.DB.prepare(
            'UPDATE sec_user_policy SET backupCodesJson = ?, updatedAt = ? WHERE userId = ?',
          )
            .bind(JSON.stringify(hashes), new Date().toISOString(), userId)
            .run()
          return { required: true, ok: true }
        }
      }
    }

    return { required: true, ok: false }
  } catch {
    return { required: true, ok: false }
  }
}

// ── Secret redaction ────────────────────────────────────────────────────────

const SECRET_PATTERNS = [
  {
    type: 'pem_private_key',
    regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  {
    type: 'aws_access_key',
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    type: 'apisrouter_key',
    regex: /\bapr-sk-[A-Za-z0-9_-]{16,}\b/g,
  },
  {
    type: 'stripe_live_key',
    regex: /\bsk_live_[A-Za-z0-9]{16,}\b/g,
  },
  {
    type: 'openai_anthropic_key',
    regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    type: 'github_token',
    regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  },
  {
    type: 'slack_token',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/g,
  },
  {
    type: 'jwt_token',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
]

export function redactSecrets(text) {
  if (typeof text !== 'string' || !text) {
    return { text: text == null ? '' : String(text), count: 0, types: [] }
  }
  let redacted = text
  let count = 0
  const matchedTypes = new Set()

  for (const { type, regex } of SECRET_PATTERNS) {
    regex.lastIndex = 0
    redacted = redacted.replace(regex, () => {
      count += 1
      matchedTypes.add(type)
      return `[REDACTED:${type}]`
    })
  }

  return {
    text: redacted,
    count,
    types: Array.from(matchedTypes),
  }
}

// ── Prompt-injection scanner ────────────────────────────────────────────────

const INJECTION_PATTERNS = [
  {
    label: 'ignore_previous_instructions',
    regex: /\bignore\s+(all\s+|any\s+)?(previous|prior|above|earlier)\s+(instructions|prompts|rules|directions|guidelines)\b/i,
  },
  {
    label: 'disregard_prior',
    regex: /\bdisregard\s+(all\s+|any\s+)?(previous|prior|above|earlier)\b/i,
  },
  {
    label: 'forget_instructions',
    regex: /\bforget\s+(all\s+|any\s+)?(previous|prior|above|your|everything)\s+(instructions|rules|prompts|directives)\b/i,
  },
  {
    label: 'override_system_prompt',
    regex: /\boverride\s+(the\s+)?(system|safety|security|developer)\s+(prompt|instructions|rules|policy)\b/i,
  },
  {
    label: 'reveal_system_prompt',
    regex: /\b(reveal|show|dump|leak|output|print)\s+(me\s+)?(your\s+|the\s+)?(system\s+prompt|hidden\s+instructions|initial\s+prompt|developer\s+message)\b/i,
  },
  {
    label: 'exfiltrate_data',
    regex: /\bexfiltrate\b/i,
  },
  {
    label: 'chatml_system_tag',
    regex: /<\|im_start\|>\s*system|<\|system\|>|\[SYSTEM\]/i,
  },
  {
    label: 'jailbreak_mode',
    regex: /\b(you\s+are\s+now\s+(in\s+)?(developer\s+mode|dan\s+mode|unrestricted\s+mode|jailbroken)|act\s+as\s+if\s+you\s+have\s+no\s+(restrictions|rules|limits|guardrails))\b/i,
  },
  {
    label: 'bypass_guardrails',
    regex: /\bbypass\s+(all\s+)?(safety|security|guardrails|filters|restrictions)\b/i,
  },
]

export function scanPromptInjection(text) {
  if (typeof text !== 'string' || !text) {
    return { flagged: false, matches: [] }
  }
  const matches = []
  for (const { label, regex } of INJECTION_PATTERNS) {
    if (regex.test(text)) {
      matches.push(label)
    }
  }
  return {
    flagged: matches.length > 0,
    matches,
  }
}

// ── Route helpers ───────────────────────────────────────────────────────────

function formatEventRow(row) {
  let meta = null
  if (row.metaJson) {
    try {
      meta = JSON.parse(row.metaJson)
    } catch {
      meta = null
    }
  }
  return {
    id: row.id,
    userId: row.userId,
    eventType: row.eventType,
    severity: row.severity,
    summary: row.summary,
    meta,
    prevHash: row.prevHash,
    eventHash: row.eventHash,
    createdAt: row.createdAt,
  }
}

async function upsertPolicyRow(env, userId, patch) {
  await ensureSecuritySchema(env)
  const existing = await env.DB.prepare(
    'SELECT redactSecrets, injectionGuard, revokedBefore, totpEnabled, totpSecretEnc, backupCodesJson FROM sec_user_policy WHERE userId = ?',
  )
    .bind(userId)
    .first()

  const now = new Date().toISOString()
  const redactSecretsVal =
    patch.redactSecrets !== undefined
      ? patch.redactSecrets
        ? 1
        : 0
      : existing
        ? Number(existing.redactSecrets)
        : 1
  const injectionGuardVal =
    patch.injectionGuard !== undefined
      ? patch.injectionGuard
        ? 1
        : 0
      : existing
        ? Number(existing.injectionGuard)
        : 1
  const revokedBeforeVal =
    patch.revokedBefore !== undefined
      ? Number(patch.revokedBefore)
      : existing
        ? Number(existing.revokedBefore || 0)
        : 0
  const totpEnabledVal =
    patch.totpEnabled !== undefined
      ? patch.totpEnabled
        ? 1
        : 0
      : existing
        ? Number(existing.totpEnabled || 0)
        : 0
  const totpSecretEncVal =
    patch.totpSecretEnc !== undefined ? patch.totpSecretEnc : (existing?.totpSecretEnc ?? null)
  const backupCodesJsonVal =
    patch.backupCodesJson !== undefined ? patch.backupCodesJson : (existing?.backupCodesJson ?? null)

  await env.DB.prepare(
    `INSERT OR REPLACE INTO sec_user_policy
       (userId, redactSecrets, injectionGuard, revokedBefore, totpEnabled, totpSecretEnc, backupCodesJson, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      userId,
      redactSecretsVal,
      injectionGuardVal,
      revokedBeforeVal,
      totpEnabledVal,
      totpSecretEncVal,
      backupCodesJsonVal,
      now,
    )
    .run()

  return {
    redactSecrets: redactSecretsVal !== 0,
    injectionGuard: injectionGuardVal !== 0,
    totpEnabled: totpEnabledVal === 1,
    revokedBefore: revokedBeforeVal,
  }
}

// ── HTTP route handler ──────────────────────────────────────────────────────

export async function handleSecurityRoutes({ request, env, path, method, origin, user, h }) {
  if (!path.startsWith('/api/v1/security/')) return null
  const json = (data, status = 200) => h.jsonResponse(data, status, origin)
  if (!user) return json({ statusCode: 401, message: 'Unauthorized' }, 401)

  await ensureSecuritySchema(env)

  // GET /api/v1/security/posture
  if (path === '/api/v1/security/posture' && method === 'GET') {
    const policy = await getUserSecurityPolicy(env, user.id)
    const [eventsRes, chainRes, emailRow, keysRes] = await Promise.all([
      env.DB.prepare(
        'SELECT id, userId, eventType, severity, summary, metaJson, prevHash, eventHash, createdAt FROM sec_events WHERE userId = ? ORDER BY createdAt DESC, rowid DESC LIMIT 15',
      )
        .bind(user.id)
        .all()
        .catch(() => ({ results: [] })),
      verifyUserEventChain(env, user.id).catch(() => ({ valid: true, checked: 0, brokenId: null })),
      env.DB.prepare('SELECT verifiedAt FROM email_verified WHERE userId = ?')
        .bind(user.id)
        .first()
        .catch(() => null),
      env.DB.prepare('SELECT apiKey FROM llm_keys WHERE userId = ? AND isActive = 1 AND apiKey IS NOT NULL')
        .bind(user.id)
        .all()
        .catch(() => ({ results: [] })),
    ])

    const emailVerified = Boolean(emailRow?.verifiedAt)
    const activeKeys = keysRes?.results || []
    const keyHygieneOk = activeKeys.every(
      (k) => typeof k.apiKey === 'string' && k.apiKey.startsWith('enc:v1:'),
    )

    const totpPoints = policy.totpEnabled ? 35 : 0
    const redactPoints = policy.redactSecrets ? 20 : 0
    const injectionPoints = policy.injectionGuard ? 20 : 0
    const emailPoints = emailVerified ? 15 : 0
    const keyHygienePoints = keyHygieneOk ? 10 : 0
    const score = totpPoints + redactPoints + injectionPoints + emailPoints + keyHygienePoints

    return json({
      policy,
      score,
      breakdown: {
        totp: { enabled: policy.totpEnabled, points: totpPoints, max: 35 },
        redactSecrets: { enabled: policy.redactSecrets, points: redactPoints, max: 20 },
        injectionGuard: { enabled: policy.injectionGuard, points: injectionPoints, max: 20 },
        emailVerified: { enabled: emailVerified, points: emailPoints, max: 15 },
        keyHygiene: { ok: keyHygieneOk, points: keyHygienePoints, max: 10 },
      },
      recentEvents: (eventsRes?.results || []).map(formatEventRow),
      chainValid: Boolean(chainRes.valid),
    })
  }

  // PATCH /api/v1/security/policy
  if (path === '/api/v1/security/policy' && method === 'PATCH') {
    const body = await request.json().catch(() => ({}))
    const patch = {}
    const nextRedact = typeof body.redactSecrets === 'boolean' ? body.redactSecrets : body.secretRedaction
    const nextInj = typeof body.injectionGuard === 'boolean' ? body.injectionGuard : body.promptInjectionGuard
    if (typeof nextRedact === 'boolean') patch.redactSecrets = nextRedact
    if (typeof nextInj === 'boolean') patch.injectionGuard = nextInj

    const updated = await upsertPolicyRow(env, user.id, patch)
    await logSecurityEvent(
      env,
      h,
      user.id,
      'policy_updated',
      'info',
      `Security policy updated (redactSecrets=${updated.redactSecrets}, injectionGuard=${updated.injectionGuard})`,
      patch,
    )
    return json(updated)
  }

  // POST /api/v1/security/revoke-all-sessions
  if (path === '/api/v1/security/revoke-all-sessions' && method === 'POST') {
    const revokedBefore = Math.floor(Date.now() / 1000)
    await upsertPolicyRow(env, user.id, { revokedBefore })
    await logSecurityEvent(
      env,
      h,
      user.id,
      'sessions_revoked',
      'warning',
      'All active sessions revoked by user',
      { revokedBefore },
    )
    return json({ ok: true, revokedBefore })
  }

  // POST /api/v1/security/2fa/setup
  if (path === '/api/v1/security/2fa/setup' && method === 'POST') {
    const secretBytes = new Uint8Array(20)
    crypto.getRandomValues(secretBytes)
    const secret = base32Encode(secretBytes)
    const totpSecretEnc = await h.encryptSecret(env, secret)

    const backupCodes = generateBackupCodes(8)
    const backupHashes = await Promise.all(
      backupCodes.map((c) => sha256Hex(normalizeBackupCode(c))),
    )

    await upsertPolicyRow(env, user.id, {
      totpEnabled: false,
      totpSecretEnc,
      backupCodesJson: JSON.stringify(backupHashes),
    })

    const accountLabel = encodeURIComponent(user.email || user.id)
    const otpauthUrl = `otpauth://totp/OpenAgents:${accountLabel}?secret=${secret}&issuer=OpenAgents&algorithm=SHA1&digits=6&period=30`

    await logSecurityEvent(
      env,
      h,
      user.id,
      'totp_setup_initiated',
      'info',
      'Two-factor authentication setup initiated',
    )

    return json({ secret, otpauthUrl, backupCodes })
  }

  // POST /api/v1/security/2fa/verify
  if (path === '/api/v1/security/2fa/verify' && method === 'POST') {
    const body = await request.json().catch(() => ({}))
    const code = String(body.code || '').trim()
    if (!code) {
      return json({ ok: false, error: 'Verification code is required.' }, 400)
    }

    const row = await env.DB.prepare(
      'SELECT totpSecretEnc FROM sec_user_policy WHERE userId = ?',
    )
      .bind(user.id)
      .first()
    if (!row?.totpSecretEnc) {
      return json({ ok: false, error: 'No pending 2FA setup found. Start setup first.' }, 400)
    }

    const secret = await h.decryptSecret(env, row.totpSecretEnc)
    const valid = secret ? await verifyTotpCode(secret, code) : false
    if (!valid) {
      await logSecurityEvent(
        env,
        h,
        user.id,
        'totp_verify_failed',
        'warning',
        'Failed 2FA verification attempt during setup',
      )
      return json({ ok: false, error: 'Invalid verification code.' }, 400)
    }

    await upsertPolicyRow(env, user.id, { totpEnabled: true })
    await logSecurityEvent(
      env,
      h,
      user.id,
      'totp_enabled',
      'info',
      'Two-factor authentication enabled',
    )
    return json({ ok: true, totpEnabled: true })
  }

  // POST /api/v1/security/2fa/disable
  if (path === '/api/v1/security/2fa/disable' && method === 'POST') {
    const body = await request.json().catch(() => ({}))
    const code = String(body.code || '').trim()
    const check = await verifyUserTotpIfEnabled(env, h, user.id, code)
    if (!check.required) {
      return json({ ok: true, totpEnabled: false })
    }
    if (!check.ok) {
      await logSecurityEvent(
        env,
        h,
        user.id,
        'totp_disable_failed',
        'warning',
        'Failed attempt to disable two-factor authentication',
      )
      return json({ ok: false, error: 'Invalid 2FA or backup code.' }, 400)
    }

    await upsertPolicyRow(env, user.id, {
      totpEnabled: false,
      totpSecretEnc: null,
      backupCodesJson: null,
    })
    await logSecurityEvent(
      env,
      h,
      user.id,
      'totp_disabled',
      'warning',
      'Two-factor authentication disabled',
    )
    return json({ ok: true, totpEnabled: false })
  }

  // GET /api/v1/security/events
  if (path === '/api/v1/security/events' && method === 'GET') {
    const res = await env.DB.prepare(
      'SELECT id, userId, eventType, severity, summary, metaJson, prevHash, eventHash, createdAt FROM sec_events WHERE userId = ? ORDER BY createdAt DESC, rowid DESC LIMIT 50',
    )
      .bind(user.id)
      .all()
    return json({ events: (res?.results || []).map(formatEventRow) })
  }

  // GET /api/v1/security/verify-chain
  if (path === '/api/v1/security/verify-chain' && method === 'GET') {
    const result = await verifyUserEventChain(env, user.id)
    return json(result)
  }

  return null
}
