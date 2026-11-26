// Referral program routes for the Cloudflare Worker.
//
//   GET  /api/v1/referrals/me     (auth) -> { code, url, referralsCount, creditsEarned }
//   POST /api/v1/referrals/claim  (auth) { code } -> { ok: true, creditsAwarded: 200 }

const REWARD_CREDITS = 200
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function generateCode(len = 8) {
  const bytes = new Uint8Array(len)
  crypto.getRandomValues(bytes)
  let out = ''
  for (let i = 0; i < len; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]
  }
  return out
}

async function ensureReferralSchema(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS ref_codes (
       userId TEXT PRIMARY KEY,
       code TEXT NOT NULL UNIQUE,
       createdAt TEXT NOT NULL
     )`,
  ).run()
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS ref_claims (
       refereeId TEXT PRIMARY KEY,
       referrerId TEXT NOT NULL,
       code TEXT NOT NULL,
       rewardCredits INTEGER NOT NULL DEFAULT ${REWARD_CREDITS},
       createdAt TEXT NOT NULL
     )`,
  ).run()
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS user_credits (
       user_id TEXT PRIMARY KEY,
       balance INTEGER NOT NULL DEFAULT 0,
       updated_at TEXT NOT NULL
     )`,
  ).run()
}

async function getOrCreateCode(env, userId) {
  const existing = await env.DB.prepare('SELECT code FROM ref_codes WHERE userId = ?').bind(userId).first()
  if (existing?.code) return existing.code

  const now = new Date().toISOString()
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode(8)
    try {
      await env.DB.prepare('INSERT INTO ref_codes (userId, code, createdAt) VALUES (?, ?, ?)')
        .bind(userId, code, now)
        .run()
      return code
    } catch {
      const raced = await env.DB.prepare('SELECT code FROM ref_codes WHERE userId = ?').bind(userId).first()
      if (raced?.code) return raced.code
    }
  }
  throw new Error('Could not generate referral code')
}

async function awardCredits(env, userId, amount) {
  const now = new Date().toISOString()
  await env.DB.prepare(
    `INSERT INTO user_credits (user_id, balance, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET balance = balance + excluded.balance, updated_at = excluded.updated_at`,
  )
    .bind(userId, amount, now)
    .run()
}

export async function handleReferralRoutes({ request, env, url, path, method, origin, user, h }) {
  if (!path.startsWith('/api/v1/referrals')) return null
  if (!user) return null

  const json = (data, status = 200) => h.jsonResponse(data, status, origin)
  if (!env.DB) return json({ statusCode: 503, message: 'Referral storage unavailable' }, 503)

  await ensureReferralSchema(env)

  if (path === '/api/v1/referrals/me' && method === 'GET') {
    const code = await getOrCreateCode(env, user.id)
    const stats = await env.DB.prepare(
      'SELECT COUNT(*) AS count, COALESCE(SUM(rewardCredits), 0) AS earned FROM ref_claims WHERE referrerId = ?',
    )
      .bind(user.id)
      .first()
    return json({
      code,
      url: `${url.origin}/login?mode=register&ref=${code}`,
      referralsCount: Number(stats?.count || 0),
      creditsEarned: Number(stats?.earned || 0),
    })
  }

  if (path === '/api/v1/referrals/claim' && method === 'POST') {
    const body = await request.json().catch(() => ({}))
    const code = String(body.code || '').trim().toUpperCase().slice(0, 32)
    if (!code) return json({ statusCode: 400, message: 'Referral code is required' }, 400)

    const refRow = await env.DB.prepare('SELECT userId, code FROM ref_codes WHERE UPPER(code) = ?').bind(code).first()
    if (!refRow) return json({ statusCode: 404, message: 'Referral code not found' }, 404)
    if (refRow.userId === user.id) {
      return json({ statusCode: 400, message: 'You cannot claim your own referral code' }, 400)
    }

    const already = await env.DB.prepare('SELECT refereeId FROM ref_claims WHERE refereeId = ?').bind(user.id).first()
    if (already) return json({ statusCode: 409, message: 'Referral already claimed' }, 409)

    const now = new Date().toISOString()
    await env.DB.prepare(
      'INSERT INTO ref_claims (refereeId, referrerId, code, rewardCredits, createdAt) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(user.id, refRow.userId, refRow.code, REWARD_CREDITS, now)
      .run()

    await awardCredits(env, refRow.userId, REWARD_CREDITS)
    await awardCredits(env, user.id, REWARD_CREDITS)

    return json({ ok: true, creditsAwarded: REWARD_CREDITS })
  }

  return json({ statusCode: 405, message: 'Method not allowed' }, 405)
}
