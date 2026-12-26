// A file on a WebDAV server, dressed as a file handle (docs/DECISIONS.md 43), so that the file engine saves,
// watches and merges it with the code it has for a file on disk. Two kinds:
//   own      the file this page was loaded from: http(s), same origin. Signing in is the browser's business
//            (HTTP authentication, cookies); Planfile never sees a password.
//   remote   a file at an address the person typed. The server has to allow this page (CORS). A user name and a
//            password live in the closure of the handle and nowhere else: not in the file, a draft or storage.
//
// A file is looked at with HEAD, read with GET and written with PUT. What a handle on disk does not have:
//   file.rev       the version of the file: its ETag, else its Last-Modified time; '' when the server says
//                  neither, or when the file is so young that another write could still get the same one.
//                  A stamp with rev '' never counts as "unchanged": the engine reads the text and compares.
//   handle.server  { host, address, own }
//   handle.pace    slower than on disk: every save sends the whole file
// A PUT carries If-Match with the version seen last. When somebody else saved in between, the server refuses it
// and close() rejects with E_SERVER_MOVED: the engine then reads, merges and writes again.
import { APP } from '../parts/app.js'
import { PlanfileError } from '../core/errors.js'

const PACE = { save: 800, max: 4000, again: 400, poll: 3000 }
const ASK_MS = 20000 // HEAD, OPTIONS
const MOVE_MS = 120000 // GET and PUT of the whole file
const YOUNG_MS = 2000 // Last-Modified counts whole seconds, and so do the ETags some servers make of it
const MAX_MISSES = 2 // so many refused If-Match in a row for a version that had not changed: the server cannot do it
const OFF_KEY = APP.family + ':dav-off:'
const ADDRESS_KEY = APP.family + ':dav-address:'
const GUARD_KEY = APP.family + ':guarded:'

/** The version an ETag names, without the marks compression adds: W/"x" (nginx), "x-gzip" (Apache). '' when it is none. */
export function davTag(raw) {
  const tag = String(raw || '').trim().replace(/^W\//, '')
  return /^"[^"]*"$/.test(tag) ? tag.replace(/[-;](gzip|br|deflate|zstd)"$/, '"') : ''
}

/** The person uses the storage `guard` although it takes no notice of If-Match; with false, it is asked again. */
export const riskGuard = (guard, on) => stored((s) => (on ? s.setItem(GUARD_KEY + guard, '0') : s.removeItem(GUARD_KEY + guard)))

/** What the headers of an answer say about the file: `{ tag, rev, modified, size }`. `strict`: only a strong ETag as it stands. */
export function davMeta(headers, strict) {
  const raw = String(headers.get('etag') || '').trim()
  const tag = strict ? (/^"[^"]*"$/.test(raw) ? raw : '') : davTag(raw)
  const modified = Date.parse(headers.get('last-modified') || '') || 0
  const date = Date.parse(headers.get('date') || '') || 0
  const young = modified > 0 && date > 0 && date - modified < YOUNG_MS
  const size = headers.get('content-encoding') ? 0 : Number(headers.get('content-length')) || 0
  return { tag, rev: young ? '' : tag || (modified ? 'm' + modified : ''), modified, size }
}

/** The error an HTTP status stands for, or null when the request was granted. */
export function davError(status) {
  if (status >= 200 && status < 300) return null
  const info = { status }
  const make = (code, message) => new PlanfileError(code, message + ' (HTTP ' + status + ')', info)
  if (status === 401) return make('E_SERVER_AUTH', 'the server wants a sign-in')
  if (status === 404 || status === 410) return make('E_SERVER_GONE', 'the server has no file at this address')
  if (status === 412) return make('E_SERVER_MOVED', 'the file on the server was changed in the meantime')
  if (status === 413 || status === 507) return make('E_SERVER_FULL', 'the server has no room for the file')
  if (status === 408 || status === 423 || status === 429 || status >= 500) return make('E_SERVER_DOWN', 'the server cannot do that right now')
  return make('E_SERVER_REFUSED', 'the server does not allow this')
}

/**
 * The address of a file on a server as a person typed it, as a URL. `page` is the address of this page. Only https,
 * so that neither the workspace nor a password crosses a network in the clear; http is taken for this very
 * computer and for the server the page itself came from. Throws E_VALIDATION with a message for the person.
 */
export function davAddress(text, page) {
  const bad = (message) => new PlanfileError('E_VALIDATION', message, { field: 'address' })
  let url
  try {
    url = new URL(String(text || '').trim())
  } catch (err) {
    throw bad('enter the whole address of the file, for example https://cloud.example/plans/' + APP.file + '.html')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw bad('the address has to start with https://')
  const near = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if (url.protocol === 'http:' && !near && url.origin !== new URL(page).origin) throw bad('the address has to start with https://, so that nobody on the way can read the file or the password')
  if (url.username || url.password) throw bad('leave the user name and the password out of the address: they have fields of their own')
  if (url.pathname.endsWith('/')) throw bad('the address has to name the file itself, not a folder')
  url.hash = ''
  return url
}

/** The value of an Authorization header for HTTP basic authentication, in UTF-8. '' without a user name. */
export function basicAuth(user, password) {
  if (!user && !password) return ''
  if (!user || user.includes(':')) throw new PlanfileError('E_VALIDATION', user ? 'a user name cannot hold a colon' : 'enter the user name that goes with the password', { field: 'user' })
  return 'Basic ' + btoa(Array.from(new TextEncoder().encode(user + ':' + password), (byte) => String.fromCharCode(byte)).join(''))
}

function nameOf(url) {
  const last = url.pathname.split('/').pop()
  try {
    return decodeURIComponent(last)
  } catch (err) {
    return last
  }
}

/** One request, its answer read to the end. Rejects with E_SERVER_DOWN when there is none, or none in time. */
async function send(url, method, { headers, body, credentials, limit = ASK_MS } = {}) {
  const giveUp = new AbortController()
  const timer = setTimeout(() => giveUp.abort(), limit)
  try {
    // 'no-cache' asks the server whether the copy in the browser's cache is still the file: unchanged costs a 304
    const res = await fetch(url, { method, headers, body, credentials, redirect: 'manual', cache: method === 'GET' ? 'no-cache' : 'no-store', signal: giveUp.signal })
    const text = method === 'HEAD' ? '' : await res.text()
    // The file is where the page came from, so a redirect leads away from it: a sign-in page, as a rule.
    if (res.type === 'opaqueredirect') return { status: 401, headers: new Headers(), text: '', redirected: true }
    return { status: res.status, headers: res.headers, text }
  } catch (err) {
    throw new PlanfileError('E_SERVER_DOWN', giveUp.signal.aborted ? 'the server did not answer in time' : 'the server could not be reached')
  } finally {
    clearTimeout(timer)
  }
}

const stored = (fn, otherwise) => {
  try {
    return fn(window.localStorage)
  } catch (err) {
    return otherwise // a convenience only
  }
}

/**
 * The handle of the file at `url` (see the top of this file). `create`: there must be no file yet; the first write
 * makes it. What stores.js adds, for a service with a sign-in of its own:
 *   sign(method, body)   the headers that sign one request, in place of `authorization`
 *   errorOf(res)         what an answer stands for, or null
 *   server, name, pace, more   what the handle says of itself; `more` are further members of it
 *   guard                a name for the storage: it has to prove once that it honours If-Match, unless the person
 *                        uses it anyway (riskGuard)
 */
export function davHandle(url, { own = false, authorization = '', create = false, sign, errorOf = (res) => davError(res.status), server, name, pace = PACE, more, guard }) {
  const credentials = own ? 'same-origin' : 'omit'
  const headersFor = sign || (async () => (authorization ? { Authorization: authorization } : {}))
  const granted = (res) => {
    const err = errorOf(res)
    if (err) throw err
    return res
  }
  let seen = '' // the ETag of the version the engine looked at last: what a write may replace
  let young = false // that version was so new that Apache calls its ETag weak, and refuses it in If-Match
  let misses = 0
  let making = create

  /** The version in an answer. Without an ETag two writers could overwrite each other: for a remote file that is refused. */
  function metaOf(res) {
    const meta = davMeta(res.headers, !own && !sign) // behind a sign-in of stores.js the marks of compression are known to be that
    if (!own && !meta.tag) throw new PlanfileError('E_SERVER_TAG', 'the server does not tell this page the version of the file (a strong ETag, exposed by its CORS settings)')
    return meta
  }
  const look = async () => metaOf(granted(await send(url.href, 'HEAD', { credentials, headers: await headersFor('HEAD') })))
  const put = async (body, condition) => send(url.href, 'PUT', { credentials, headers: { ...(await headersFor('PUT', body)), 'Content-Type': 'text/html; charset=utf-8', ...condition }, body, limit: MOVE_MS })

  /** 'yes': the storage honours If-Match; 'no': it does not, and is used all the same; null: not asked yet */
  const proof = () => stored((s) => ({ 1: 'yes', 0: 'no' })[s.getItem(GUARD_KEY + guard)], null) || null

  /**
   * A storage that takes no notice of If-Match would let two devices overwrite each other in silence. Asked once: a
   * write of the text the file has already, for a version that never was, has to be refused. When the person uses such
   * a storage anyway, what is left is what the engine does for a file on disk without a lock: it reads before every
   * write and after it, and merges what somebody else put there.
   */
  async function prove(body) {
    if (!guard || proof() !== null) return
    const res = await put(body, { 'If-Match': '"00000000000000000000000000000000"' })
    if (res.status !== 412) {
      granted(res)
      throw new PlanfileError('E_SERVER_CARELESS', 'this storage does not notice when two devices save at the same time, so work could be lost')
    }
    stored((s) => s.setItem(GUARD_KEY + guard, '1'))
  }

  async function getFile() {
    const meta = await look()
    seen = meta.tag
    young = meta.rev === ''
    const file = {
      name: handle.name,
      rev: meta.rev,
      lastModified: meta.modified,
      size: meta.size,
      async text() {
        const res = granted(await send(url.href, 'GET', { credentials, headers: await headersFor('GET'), limit: MOVE_MS }))
        const now = metaOf(res) // the file may have changed since the look: the version is the one of this text
        seen = now.tag
        young = now.rev === ''
        file.rev = now.rev
        file.lastModified = now.modified
        file.size = now.size
        await prove(res.text)
        return res.text
      },
    }
    return file
  }

  async function store(body) {
    if (making) {
      // Such a storage takes no notice of If-None-Match either: only one that says there is no file is written to.
      if (guard && proof() !== 'yes') {
        const err = errorOf(await send(url.href, 'HEAD', { credentials, headers: await headersFor('HEAD') })) || davError(412)
        if (err.code !== 'E_SERVER_GONE') throw err
      }
      granted(await put(body, { 'If-None-Match': '*' }))
      making = false
      return prove(body)
    }
    const guarded = seen !== '' && misses < MAX_MISSES
    let res = await put(body, guarded ? { 'If-Match': seen } : {})
    if (res.status === 412 && guarded && !sign && (await look()).tag === seen) {
      // Refused for a version that is still there: a server that compares tags wrongly (a weak one, one that
      // compression changed). The look just now stands in for the condition.
      if (!young) misses++
      res = await put(body, {})
    } else if (guarded && res.status !== 412) misses = 0
    granted(res)
  }

  const handle = {
    kind: 'file',
    name: name || nameOf(url),
    pace,
    server: Object.freeze(server || { host: url.host, address: url.origin + url.pathname, own }),
    async queryPermission() {
      return 'granted' // the server decides, request by request
    },
    /** Asked from a click: a request with the browser's own credentials, for which the browser shows its sign-in. */
    async requestPermission() {
      try {
        await look()
        return 'granted'
      } catch (err) {
        if (err.code === 'E_SERVER_AUTH') return 'denied'
        throw err
      }
    },
    getFile,
    async createWritable() {
      let body = ''
      return {
        async write(data) {
          body = data
        },
        close: () => store(body),
        async abort() {},
      }
    },
    ...more,
  }
  return handle
}

/**
 * WebDAV as the file engine uses it. Everything about the page is read once.
 *   detect(ask)      'yes': the server of this page takes writes by WebDAV; 'auth': it may, after a sign-in; 'no'.
 *                    Without `ask` nothing is sent that could make the browser show its sign-in window.
 *   own()            the handle of this page's own file
 *   at(options)      the handle of the file at `options.address`, with `user` and `password`; `create` for a new one
 *   off, turn(on)    whether the person disconnected this page from its server: then it does not connect by itself
 *   address(docId), keep(docId, address)   the address used last for a workspace. Never a password or a query.
 */
export function createDav() {
  const page = new URL(location.href)
  page.hash = ''
  page.search = ''
  const able = /^https?:$/.test(page.protocol) && !page.pathname.endsWith('/')
  let known = able ? null : 'no'

  const isDav = (res) => res !== null && res.status >= 200 && res.status < 300 && !!(res.headers.get('dav') || '').trim()
  const bare = (method) => send(page.href, method, { credentials: 'omit' }).catch(() => null)

  async function detect(ask) {
    if (known === 'yes' || known === 'no') return known
    if (known === 'auth' && !ask) return known
    let res = ask ? null : await bare('OPTIONS')
    if (!isDav(res)) {
      if (!ask) {
        const shut = res === null || res.status === 401 || res.status === 403
        if (!shut) return (known = 'no')
        const open = await bare('HEAD')
        // The page can be read without signing in, but writing cannot be asked about: asking would show the window.
        if (open === null) return 'no' // no answer at all: nothing is settled, a later call asks again
        if (!davError(open.status)) return (known = res !== null && res.status === 401 ? 'auth' : 'no')
      }
      // The page itself needed a sign-in: the browser has the credentials already.
      res = await send(page.href, 'OPTIONS', { credentials: 'same-origin' }).catch(() => null)
      if (res === null) return 'no'
    }
    known = isDav(res) ? 'yes' : res.status === 401 ? 'auth' : 'no'
    return known
  }

  const put = (key, value) => stored((s) => (value === null ? s.removeItem(key) : s.setItem(key, value)))

  return {
    host: page.host,
    detect,
    own: () => davHandle(page, { own: true }),
    at({ address, user = '', password = '', create = false }) {
      const url = davAddress(address, page.href)
      const own = able && url.origin === page.origin && url.pathname === page.pathname
      return davHandle(url, { own, authorization: basicAuth(user, password), create })
    },
    get off() {
      return stored((s) => s.getItem(OFF_KEY + page.pathname) !== null, false)
    },
    turn: (on) => put(OFF_KEY + page.pathname, on ? null : '1'),
    address: (docId) => stored((s) => s.getItem(ADDRESS_KEY + docId), null) || '',
    keep: (docId, address) => put(ADDRESS_KEY + docId, address),
  }
}
