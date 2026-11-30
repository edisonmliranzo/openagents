// Publicly hosted HTML artifacts (1-click publish from chat).
//  • GET    /s/:slug                          (public)  → rendered HTML with subtle OpenAgents badge
//  • POST   /api/v1/artifacts/publish         (auth)    → { title?, html } → { slug, url, title }
//  • GET    /api/v1/artifacts/published       (auth)    → list user's published artifacts
//  • DELETE /api/v1/artifacts/published/:slug (auth)    → delete artifact scoped to user.id

const MAX_HTML_CHARS = 250_000
const PUBLIC_SLUG_RE = /^\/s\/([a-zA-Z0-9_-]{1,80})\/?$/
const DELETE_SLUG_RE = /^\/api\/v1\/artifacts\/published\/([a-zA-Z0-9_-]{1,80})$/

const HTML_SECURITY_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  // sandbox WITHOUT allow-same-origin puts published HTML in an opaque null origin,
  // completely preventing scripts from accessing openagents.us localStorage, cookies, or APIs.
  'Content-Security-Policy':
    "sandbox allow-scripts allow-forms allow-popups; default-src 'unsafe-inline' https: data: blob:; frame-ancestors 'none';",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
}

let schemaReady = false

async function ensureSchema(env) {
  if (schemaReady) return
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS pub_artifacts (
       slug TEXT PRIMARY KEY,
       userId TEXT NOT NULL,
       title TEXT NOT NULL,
       html TEXT NOT NULL,
       createdAt TEXT NOT NULL
     )`,
  ).run()
  await env.DB.prepare(
    `CREATE INDEX IF NOT EXISTS idx_pub_artifacts_user ON pub_artifacts (userId, createdAt DESC)`,
  ).run()
  schemaReady = true
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function buildBadgeHtml() {
  return (
    '<a href="https://openagents.us" target="_blank" rel="noopener noreferrer" ' +
    'style="position:fixed;right:12px;bottom:12px;z-index:2147483647;' +
    'display:inline-flex;align-items:center;gap:6px;padding:5px 10px;' +
    'border-radius:9999px;background:rgba(15,23,42,0.84);color:#f8fafc;' +
    'border:1px solid rgba(255,255,255,0.16);font:600 11px/1.2 -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;' +
    'text-decoration:none;box-shadow:0 4px 14px rgba(15,23,42,0.25);backdrop-filter:blur(6px);">' +
    'Built with OpenAgents</a>'
  )
}

function wrapArtifactHtml(html, title) {
  const source = String(html || '')
  const badge = buildBadgeHtml()

  if (/<\/body\s*>/i.test(source)) {
    return source.replace(/<\/body\s*>/i, `${badge}</body>`)
  }
  if (/<\/html\s*>/i.test(source)) {
    return source.replace(/<\/html\s*>/i, `${badge}</html>`)
  }
  if (!/<!doctype\s+html/i.test(source) && !/<html[\s>]/i.test(source)) {
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head><body>${source}${badge}</body></html>`
  }
  return `${source}${badge}`
}

function renderNotFoundHtml() {
  return (
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Artifact Not Found — OpenAgents</title>' +
    '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f172a;color:#e2e8f0;' +
    'font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;text-align:center;padding:24px;}' +
    'a{color:#fb7185;text-decoration:none;font-weight:600;}</style></head>' +
    '<body><main><h1 style="font-size:20px;margin:0 0 8px;">Artifact not found</h1>' +
    '<p style="color:#94a3b8;font-size:14px;margin:0 0 16px;">This published page may have been removed or the link is invalid.</p>' +
    '<a href="https://openagents.us">Return to OpenAgents</a></main></body></html>'
  )
}

function makeSlug(title, h) {
  const prefix = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
  const rawRand = typeof h?.genId === 'function'
    ? h.genId('s')
    : `s${crypto.randomUUID().replace(/-/g, '')}`
  const rand = rawRand.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12)
  return prefix ? `${prefix}-${rand.slice(0, 8)}` : rand
}

export async function handlePublicArtifactRoutes({ request, env, url, path, method, origin, user, h }) {
  const json = (body, status = 200) => h.jsonResponse(body, status, origin)

  // 1. Public view route: GET /s/:slug (accessible with or without auth)
  const publicMatch = PUBLIC_SLUG_RE.exec(path)
  if (publicMatch) {
    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405 })
    }
    await ensureSchema(env)
    const slug = publicMatch[1]
    const row = await env.DB.prepare(
      'SELECT slug, title, html, createdAt FROM pub_artifacts WHERE slug = ?',
    )
      .bind(slug)
      .first()
    if (!row) {
      return new Response(renderNotFoundHtml(), {
        status: 404,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }
    const wrappedHtml = wrapArtifactHtml(row.html, row.title)
    return new Response(method === 'HEAD' ? null : wrappedHtml, {
      status: 200,
      headers: HTML_SECURITY_HEADERS,
    })
  }

  // 2. Authenticated publish / list / delete routes
  const isPublish = path === '/api/v1/artifacts/publish'
  const isList = path === '/api/v1/artifacts/published'
  const deleteMatch = DELETE_SLUG_RE.exec(path)
  if (!isPublish && !isList && !deleteMatch) return null

  if (!user) {
    return json({ statusCode: 401, message: 'Unauthorized' }, 401)
  }

  await ensureSchema(env)

  if (isPublish) {
    if (method !== 'POST') return json({ statusCode: 405, message: 'Method not allowed' }, 405)
    if (typeof h?.hitRateLimit === 'function') {
      const limited = await h.hitRateLimit(env, `pubart:${user.id}`, 15, 60_000)
      if (limited) return json({ statusCode: 429, message: 'Too many publish requests. Try again shortly.' }, 429)
    }
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return json({ statusCode: 400, message: 'Invalid JSON body' }, 400)
    }
    const rawHtml = typeof body.html === 'string' ? body.html : ''
    if (!rawHtml.trim()) {
      return json({ statusCode: 400, message: 'html is required' }, 400)
    }
    const html = rawHtml.slice(0, MAX_HTML_CHARS)
    const title = String(body.title || '').trim().slice(0, 120) || 'Untitled Artifact'
    const slug = makeSlug(title, h)
    const createdAt = new Date().toISOString()

    await env.DB.prepare(
      'INSERT INTO pub_artifacts (slug, userId, title, html, createdAt) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(slug, user.id, title, html, createdAt)
      .run()

    return json({ slug, url: `${url.origin}/s/${slug}`, title }, 201)
  }

  if (isList) {
    if (method !== 'GET') return json({ statusCode: 405, message: 'Method not allowed' }, 405)
    const { results } = await env.DB.prepare(
      'SELECT slug, title, createdAt FROM pub_artifacts WHERE userId = ? ORDER BY createdAt DESC LIMIT 100',
    )
      .bind(user.id)
      .all()
    const items = (results || []).map((row) => ({
      slug: row.slug,
      title: row.title,
      url: `${url.origin}/s/${row.slug}`,
      createdAt: row.createdAt,
    }))
    return json(items, 200)
  }

  if (deleteMatch) {
    if (method !== 'DELETE') return json({ statusCode: 405, message: 'Method not allowed' }, 405)
    const slug = deleteMatch[1]
    await env.DB.prepare('DELETE FROM pub_artifacts WHERE slug = ? AND userId = ?')
      .bind(slug, user.id)
      .run()
    return json({ deleted: true, slug }, 200)
  }

  return null
}
