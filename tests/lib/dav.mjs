// A small WebDAV server for the tests (docs/DECISIONS.md 43): one folder in memory, on 127.0.0.1. `opts` may be
// changed at any time; each is something a real server does.
//   dav          OPTIONS answers with a DAV header (true)
//   etag         'strong', 'weak' (W/"…"), 'suffix' ("…-gzip", as Apache's compression does) or 'none'
//   modified     send Last-Modified (true)
//   conditions   'right': If-Match and If-None-Match are honoured; 'never': every If-Match is refused with 412
//   login        null, or { user, password, only }: basic authentication, for the methods in `only` (all by default)
//   cors         null, or the origin that is allowed ('*'); exposeTag: ETag is exposed to it (true)
//   down         every request is cut off; status: every request is answered with this status
//   redirect     every request is sent to this address
//   ignorePut    a PUT is answered 204 and thrown away
//   putDelay     ms a PUT waits before it is stored
//   beforePut    called once, right before the next PUT is judged: the moment another writer gets in
import http from 'node:http'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function startDav(options = {}) {
  const files = new Map() // path → { text, version, at }
  const opts = { dav: true, etag: 'strong', modified: true, conditions: 'right', login: null, cors: null, exposeTag: true, down: false, status: 0, redirect: '', ignorePut: false, putDelay: 0, beforePut: null, ...options }
  const log = [] // { method, path, ifMatch, ifNoneMatch, auth, status }
  let versions = 0

  const put = (path, text) => void files.set(path, { text, version: ++versions, at: Date.now() })
  const tagOf = (file) => '"v' + file.version + '"'
  const shownTag = (file) => (opts.etag === 'weak' ? 'W/' + tagOf(file) : opts.etag === 'suffix' ? '"v' + file.version + '-gzip"' : tagOf(file))

  const server = http.createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    const chunks = []
    try {
      for await (const chunk of req) chunks.push(chunk)
    } catch (err) {
      return // the page went away in the middle of a request
    }
    const entry = { method: req.method, path, ifMatch: req.headers['if-match'] || '', ifNoneMatch: req.headers['if-none-match'] || '', auth: req.headers.authorization || '', status: 0 }
    log.push(entry)
    if (opts.down) return req.socket.destroy()
    const headers = { 'Cache-Control': 'no-cache' }
    if (opts.cors) {
      headers['Access-Control-Allow-Origin'] = opts.cors
      if (opts.exposeTag) headers['Access-Control-Expose-Headers'] = 'ETag'
    }
    const answer = (status, more = {}, body = '') => {
      entry.status = status
      const buf = Buffer.from(body, 'utf8')
      res.writeHead(status, { ...headers, ...(status === 304 || status === 204 ? {} : { 'Content-Length': buf.length }), ...more })
      res.end(req.method === 'HEAD' || status === 304 || status === 204 ? undefined : buf)
    }
    if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {
      return answer(204, opts.cors ? { 'Access-Control-Allow-Methods': 'GET, HEAD, PUT', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-Match, If-None-Match' } : {})
    }
    if (path === '/favicon.ico') return answer(200)
    if (opts.redirect) return answer(302, { Location: opts.redirect })
    if (opts.status) return answer(opts.status)
    const { login } = opts
    if (login && (!login.only || login.only.includes(req.method)) && entry.auth !== 'Basic ' + Buffer.from(login.user + ':' + login.password).toString('base64')) {
      return answer(401, { 'WWW-Authenticate': 'Basic realm="plans"' })
    }
    if (req.method === 'OPTIONS') return answer(200, opts.dav ? { DAV: '1, 2', Allow: 'OPTIONS, GET, HEAD, PUT' } : { Allow: 'GET, HEAD' })
    const known = (file) => ({ 'Content-Type': 'text/html; charset=utf-8', ...(opts.etag === 'none' ? {} : { ETag: shownTag(file) }), ...(opts.modified ? { 'Last-Modified': new Date(file.at).toUTCString() } : {}) })
    if (req.method === 'GET' || req.method === 'HEAD') {
      const file = files.get(path)
      if (!file) return answer(404)
      if (opts.etag !== 'none' && entry.ifNoneMatch && entry.ifNoneMatch === shownTag(file)) return answer(304, known(file))
      return answer(200, known(file), file.text)
    }
    if (req.method === 'PUT') {
      const hook = opts.beforePut
      opts.beforePut = null
      if (hook) hook()
      if (opts.putDelay) await wait(opts.putDelay)
      const file = files.get(path)
      if (entry.ifMatch && (opts.conditions === 'never' || !file || entry.ifMatch !== tagOf(file))) return answer(412)
      if (entry.ifNoneMatch === '*' && file) return answer(412)
      if (!opts.ignorePut) put(path, Buffer.concat(chunks).toString('utf8'))
      return answer(file ? 204 : 201)
    }
    return answer(405)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  return {
    origin,
    host: origin.slice(7),
    opts,
    log,
    put,
    get: (path) => (files.has(path) ? files.get(path).text : undefined),
    count: (method, from = 0) => log.slice(from).filter((entry) => entry.method === method).length,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
