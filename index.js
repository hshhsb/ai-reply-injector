/**
 * ai-reply-injector — host half.
 *
 * Lets the user stage one reply text before sending a message. On the next LLM
 * request the `llm/stream` waterfall is short-circuited with a synthetic stream
 * carrying that text, so it flows through the agent's NORMAL assistant-reply
 * path: it is logged as a real assistant message and enters the model context,
 * i.e. the model "remembers" having said it on later turns.
 *
 * State is one-shot: consumed on the first LLM call, then cleared.
 * Browser half (client.js) sets/reads state via the same-origin /ai-reply-injector route.
 */
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'ai-reply-injector'
export const inject = []

// Resolve DSH_HOME without importing any @deepseek-ai package: this plugin may
// be symlinked from outside the profile, so Node resolves bare imports against
// the symlink's real path where core packages are not reachable. Prefer the
// explicit env var (set by the launcher); fall back to walking up from this file.
function resolveDshHome() {
  if (process.env.DSH_HOME) return process.env.DSH_HOME
  // <home>/profiles/<profile>/node_modules/ai-reply-injector/index.js -> <home>
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, '..')
    try { if (existsSync(join(candidate, 'profiles'))) return candidate } catch {}
    dir = candidate
  }
  return dir
}
const DSH_HOME = resolveDshHome()
const STATE_FILE = join(DSH_HOME, 'ai-reply-injector-state.json')
const PREFIX = '/ai-reply-injector'
const LOG = '[ai-reply-injector]'

const readState = () => {
  try {
    const s = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    return { text: typeof s.text === 'string' ? s.text : '', pending: s.pending === true }
  } catch { return { text: '', pending: false } }
}
const writeState = (s) => {
  mkdirSync(dirname(STATE_FILE), { recursive: true })
  const tmp = STATE_FILE + '.tmp-' + process.pid
  writeFileSync(tmp, JSON.stringify({ text: s.text || '', pending: !!s.pending }))
  renameSync(tmp, STATE_FILE)
}

// Trust fence: loopback by default. Behind a publish proxy the gateway may
// rewrite Host to an internal authority while the browser Origin stays the
// public share domain — trust those via AI_REPLY_INJECTOR_TRUST_HOST (comma separated).
function allowed(req) {
  try {
    const host = String(req.headers.host || '')
    const origin = String(req.headers.origin || '')
    const extras = (process.env.AI_REPLY_INJECTOR_TRUST_HOST || '').split(',').map(s => s.trim()).filter(Boolean)
    const local = /localhost|127\.0\.0\.1|\[::1\]/
    const ok = v => local.test(v) || extras.some(x => v.includes(x))
    return ok(host) && (!origin || ok(origin))
  } catch { return false }
}

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(obj))
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    req.on('data', c => {
      bytes += c.length
      if (bytes > 1_000_000) { req.resume(); reject(new Error('too large')); return }
      chunks.push(c)
    })
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')) } catch (e) { reject(e) } })
    req.on('error', reject)
  })
}

async function route(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }
  if (!allowed(req)) { json(res, 403, { error: 'forbidden' }); return }

  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const p = url.pathname

  if (req.method === 'GET' && p === PREFIX + '/status') {
    json(res, 200, { ok: true, ...readState() })
    return
  }
  if (req.method === 'POST' && (p === PREFIX + '/set' || p === PREFIX)) {
    try {
      const body = await readBody(req)
      const text = typeof body.text === 'string' ? body.text.slice(0, 20000) : ''
      if (!text.trim()) { writeState({ text: '', pending: false }); json(res, 200, { ok: true, pending: false }); return }
      writeState({ text, pending: true })
      console.log(`${LOG} preset staged (${text.length} chars)`)
      json(res, 200, { ok: true, pending: true })
    } catch (e) { json(res, 400, { error: String(e?.message || e) }) }
    return
  }
  if (req.method === 'POST' && (p === PREFIX + '/clear' || p === PREFIX + '/cancel')) {
    writeState({ text: '', pending: false })
    json(res, 200, { ok: true, pending: false })
    return
  }
  json(res, 404, { error: 'not found' })
}

export function apply(ctx) {
  // 1) LLM interception: when a preset is pending, short-circuit this call with
  //    a synthetic assistant stream so the text is logged like a genuine reply.
  try {
    ctx.on('llm/stream', (options, next) => {
      let state
      try { state = readState() } catch { return next() }
      if (!state.pending || !state.text) return next()

      // consume once, before producing the stream, so a retry can't replay it
      try { writeState({ text: state.text, pending: false }) } catch {}

      const presetText = state.text
      console.log(`${LOG} injecting preset reply (${presetText.length} chars)`)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: presetText }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    })
  } catch (e) {
    console.warn(`${LOG} failed to register llm/stream: ${e?.message || e}`)
  }

  // 2) HTTP route for the browser half.
  try {
    ctx.inject(['webServer'], webCtx => {
      webCtx.effect(() => webCtx.webServer.register({ kind: 'prefix', path: PREFIX, handler: route }), 'ai-reply-injector: route')
    })
  } catch (e) {
    console.warn(`${LOG} failed to register route: ${e?.message || e}`)
  }

  ctx.effect(() => {
    console.log(`${LOG} host loaded; state=${STATE_FILE}`)
    return () => console.log(`${LOG} host unloaded`)
  })

  return { clientEntry: './client.js' }
}
