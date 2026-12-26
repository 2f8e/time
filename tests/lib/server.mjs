// Test server (spec 16.1): http://127.0.0.1 on a random free port, serving an in-memory map of
// path → text. GET (and HEAD) read an entry, PUT replaces one, OPTIONS answers without a DAV header,
// anything unknown is 404.
import http from 'node:http'

const DEFAULT_TYPE = 'text/html; charset=utf-8'

/** '/a%20b.html?x=1' and '/a b.html' name the same entry: the decoded pathname. */
function keyOf(path) {
  let p = String(path)
  const cut = p.search(/[?#]/)
  if (cut !== -1) p = p.slice(0, cut)
  if (!p.startsWith('/')) p = '/' + p
  try {
    return decodeURIComponent(p)
  } catch {
    return p
  }
}

/**
 * → { port, origin, url(path), put(path, text, type?), get(path), close() }
 * `get` returns the entry's text, or undefined when there is none.
 */
export async function startServer() {
  const entries = new Map() // key → { body: string | Buffer, type }

  // An entry keeps its content type when it is replaced without one.
  const store = (key, text, type) => {
    const old = entries.get(key)
    const body = typeof text === 'string' || Buffer.isBuffer(text) ? text : String(text)
    entries.set(key, { body, type: type || (old && old.type) || DEFAULT_TYPE })
  }

  const server = http.createServer((req, res) => {
    const key = keyOf(req.url)
    const send = (status, body, type) => {
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8')
      res.writeHead(status, {
        'Content-Type': type,
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      })
      res.end(req.method === 'HEAD' ? undefined : buf)
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const entry = entries.get(key)
      if (!entry) return send(404, 'not found: ' + key + '\n', 'text/plain; charset=utf-8')
      return send(200, entry.body, entry.type)
    }
    if (req.method === 'OPTIONS') {
      // A page loaded over http asks its server whether it speaks WebDAV. This one does not (tests/lib/dav.mjs does).
      res.writeHead(204, { Allow: 'GET, HEAD, PUT, OPTIONS', 'Cache-Control': 'no-store' })
      return res.end()
    }
    if (req.method === 'PUT') {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('error', () => res.destroy())
      req.on('end', () => {
        // A browser adds "text/plain;charset=UTF-8" to a string body on its own, so the request's
        // Content-Type says nothing about the entry: it keeps its type (text/html when new).
        store(key, Buffer.concat(chunks).toString('utf8'))
        res.writeHead(204, { 'Cache-Control': 'no-store' })
        res.end()
      })
      return
    }
    send(404, 'not found: ' + req.method + ' ' + key + '\n', 'text/plain; charset=utf-8')
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  const origin = 'http://127.0.0.1:' + port

  let closing = null
  return {
    port,
    origin,
    url: (path = '/') => origin + (String(path).startsWith('/') ? '' : '/') + path,
    put: (path, text, type) => store(keyOf(path), text, type),
    get: (path) => {
      const entry = entries.get(keyOf(path))
      if (!entry) return undefined
      return typeof entry.body === 'string' ? entry.body : entry.body.toString('utf8')
    },
    close: () => {
      if (!closing) {
        closing = new Promise((resolve) => {
          server.close(() => resolve())
          server.closeAllConnections()
        })
      }
      return closing
    },
  }
}
