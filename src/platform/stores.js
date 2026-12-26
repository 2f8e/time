// A bucket that speaks the S3 protocol, and a Nextcloud (docs/DECISIONS.md 46). Both keep a file at an address of its
// own and refuse a write for a version that is gone (If-Match), so the file itself is a handle of dav.js. Here is
// what comes before it: the fields a person fills in, the list of files, and what an answer means.
//
// A service here is `direct`: there is no sign-in page, the secret is typed in. `app` holds all its fields.
//   check(app)              the fields, put right; throws E_VALIDATION
//   list(app)               [{ id, name, size, modified }] of the folder
//   handle(ref, options)    the handle of the file `ref.id`. `known`: the fields without the secret, `app()`: with it;
//                           it throws while the secret is still to be asked for
//   read(app, ref)          { text, rev } of the file `ref.id`, without writing anything (a handle proves the storage)
//   remove(app, ref)        delete it, if it still is the version `ref.rev`
//   risk(app, on)           S3: use the storage although it does not notice two saves at once; with false, no longer
import { PlanfileError } from '../core/errors.js'
import { basicAuth, davAddress, davError, davHandle, davTag, riskGuard } from './dav.js'
import { s3Address, s3Encode, s3Sign } from './s3.js'

const PACE = { save: 1500, max: 6000, again: 1500, poll: 4000 }
const fail = (code, message, info) => new PlanfileError(code, message, info)
const wrong = (message, field) => fail('E_VALIDATION', message, { field })
const lastOf = (path) => path.split('/').pop()
const parse = (text) => new DOMParser().parseFromString(text, 'application/xml')
const textIn = (el, name) => {
  const found = el.getElementsByTagNameNS('*', name)[0]
  return found ? found.textContent : ''
}
const MOVE_MS = 120000 // the whole file

/**
 * read() and remove() of a direct service. `ask(app, method, ref, limit)` sends one request for the file, `errorOf` says
 * what an answer stands for. There is no "delete only this version" that every storage knows, so the version is
 * looked at right before.
 */
function filesOf(ask, errorOf) {
  const granted = (res) => {
    const err = errorOf(res)
    if (err) throw err
    return res
  }
  const revOf = (res) => {
    const rev = davTag(res.headers.get('etag'))
    if (!rev) throw fail('E_SERVER_TAG', 'the server does not tell this page the version of the file')
    return rev
  }
  return {
    async read(app, ref) {
      const res = granted(await ask(app, 'GET', ref, MOVE_MS))
      return { text: res.text, rev: revOf(res) }
    },
    async remove(app, ref) {
      if (revOf(granted(await ask(app, 'HEAD', ref))) !== ref.rev) throw fail('E_SERVER_MOVED', 'the file was changed in the meantime')
      let res
      try {
        res = await ask(app, 'DELETE', ref)
      } catch (err) {
        // The server answered a moment ago: what is not let through is the method.
        if (err.code !== 'E_SERVER_DOWN' || /in time/.test(err.message)) throw err
        throw fail('E_SERVER_REFUSED', 'the storage does not let this page delete files: its CORS setting has to allow the method DELETE')
      }
      granted(res)
    },
  }
}
const trimmed = (text) => text.replace(/^\/+|\/+$/g, '')

// ---- S3 ----

/** What an answer of an S3 server stands for, or null. The answer to a HEAD has no text to say more. */
export function s3Error({ status, text = '', redirected }) {
  if (status >= 200 && status < 300) return null
  const said = (/<Code>([^<]*)<\/Code>/.exec(text) || [])[1] || ''
  const info = { status, why: said }
  if (redirected || /PermanentRedirect|AuthorizationHeaderMalformed|IllegalLocationConstraint/.test(said)) return fail('E_SERVER_REFUSED', 'the bucket is in another region, or has another address', info)
  if (/TimeTooSkewed/.test(said)) return fail('E_SERVER_REFUSED', 'the clock of this computer is wrong, so the storage does not trust the request', info)
  if (/NoSuchBucket/.test(said)) return fail('E_SERVER_REFUSED', 'there is no bucket of that name', info)
  if (status === 409) return fail('E_SERVER_MOVED', 'the file was changed in the meantime', info)
  if (status === 401 || (status === 403 && !/AccessDenied/.test(said))) return fail('E_SERVER_AUTH', 'the storage does not accept this key', info)
  if (status === 403) return fail('E_SERVER_REFUSED', 'this key may not do that in the bucket', info)
  const err = davError(status)
  return said && err.code === 'E_SERVER_REFUSED' ? fail(err.code, 'the storage does not allow this (' + said + ')', info) : err
}

export function s3Store(send) {
  /** 'bucket/folder/in/it' → the bucket, and what the keys of the files start with */
  const place = (app) => {
    const [bucket, ...folder] = trimmed(app.bucket).split('/')
    return { ...app, bucket, prefix: folder.length ? folder.join('/') + '/' : '' }
  }
  const guardOf = ({ address, bucket }) => address + '/' + bucket
  const ask = async (app, method, ref, limit) => {
    const at = place(app)
    const url = s3Address({ endpoint: at.address, bucket: at.bucket }, ref.id)
    return send(url.href, { method, headers: await s3Sign(at, method, url), ...(limit ? { limit } : {}) })
  }
  return {
    name: 'S3',
    direct: true,
    fields: ['address', 'bucket', 'region', 'key', 'secret'],
    check(app) {
      let url
      try {
        url = davAddress(trimmed(app.address) + '/x', window.location.href)
      } catch (err) {
        throw wrong(/https:\/\/, so/.test(err.message) ? err.message : 'enter the address of the storage, for example https://s3.eu-central-1.amazonaws.com', 'address')
      }
      if (url.pathname !== '/x' || url.search) throw wrong('the address of the storage ends after its name: the bucket has a field of its own', 'address')
      if (!trimmed(app.bucket)) throw wrong('enter the name of the bucket', 'bucket')
      return { ...app, address: url.origin, bucket: trimmed(app.bucket), region: app.region || 'us-east-1' }
    },
    async list(app) {
      const at = place(app)
      const files = []
      for (let next = '', n = 0; n < 20; n++) {
        const url = s3Address({ endpoint: at.address, bucket: at.bucket })
        url.search = '?' + (next ? 'continuation-token=' + s3Encode(next) + '&' : '') + 'delimiter=%2F&list-type=2&prefix=' + s3Encode(at.prefix)
        const res = await send(url.href, { headers: await s3Sign(at, 'GET', url) })
        const err = s3Error(res)
        if (err) throw err
        const page = parse(res.text)
        for (const el of page.getElementsByTagNameNS('*', 'Contents')) {
          const id = textIn(el, 'Key')
          files.push({ id, name: lastOf(id), size: Number(textIn(el, 'Size')) || 0, modified: Date.parse(textIn(el, 'LastModified')) || 0 })
        }
        next = textIn(page, 'NextContinuationToken')
        if (!next) break
      }
      return files
    },
    made: (app, name) => place(app).prefix + name,
    handle(ref, { app, known, ...options }) {
      const at = place(known)
      const url = s3Address({ endpoint: at.address, bucket: at.bucket }, ref.id)
      return davHandle(url, { ...options, pace: PACE, sign: (method, body) => s3Sign(place(app()), method, url, body), errorOf: s3Error, guard: guardOf(at) })
    },
    ...filesOf(ask, s3Error),
    risk: (app, on) => void (app.bucket && riskGuard(guardOf(place(app)), on)),
  }
}

// ---- Nextcloud ----

const FILES = '/remote.php/dav/files/'

/** The folder a person means: the WebDAV address Nextcloud shows, or only its server, which means the top folder of `user`. */
export function cloudFolder(address, user, page) {
  let url
  try {
    url = davAddress(address.trim().replace(/\/*$/, '') + '/x', page)
  } catch (err) {
    throw wrong(/https:\/\/, so|fields of their own/.test(err.message) ? err.message : 'enter the address of your Nextcloud, for example https://cloud.example', 'address')
  }
  const path = url.pathname.slice(0, -2)
  const old = /^(.*)\/remote\.php\/webdav(\/.*)?$/.exec(path)
  const base = old ? old[1] : path.replace(/\/(index\.php|apps)(\/.*)?$/, '')
  url.pathname = path.includes(FILES) ? path + '/' : base + FILES + encodeURIComponent(user) + ((old && old[2]) || '') + '/'
  url.search = ''
  return url.href
}

/** What an answer of a Nextcloud stands for, or null. */
const ncError = ({ status }) => (status === 401 ? fail('E_SERVER_AUTH', 'Nextcloud does not accept this user name and app password', { status }) : davError(status))

export function nextcloudStore(send) {
  const auth = (app) => ({ Authorization: basicAuth(app.key, app.secret) })
  /** The address of a file. The password goes to the server it was given for, whatever address was kept for the file. */
  const placeOf = (app, ref) => {
    const url = new URL(ref.id)
    if (url.origin !== new URL(app.address).origin) throw fail('E_SERVER_GONE', 'the file was on another server')
    return url
  }
  return {
    name: 'Nextcloud',
    direct: true,
    fields: ['address', 'key', 'secret'],
    check(app) {
      basicAuth(app.key, app.secret)
      return { ...app, address: cloudFolder(app.address, app.key, window.location.href) }
    },
    async list(app) {
      const res = await send(app.address, { method: 'PROPFIND', headers: { ...auth(app), Depth: '1', 'Content-Type': 'application/xml' }, body: '<propfind xmlns="DAV:"><prop><getlastmodified/><getcontentlength/><resourcetype/></prop></propfind>' })
      if (res.status === 404) throw fail('E_SERVER_REFUSED', 'there is no such folder. If you sign in with an e-mail address, paste the WebDAV address that Nextcloud shows in the settings of Files', { status: 404 })
      const err = ncError(res)
      if (err) throw err
      const files = []
      for (const el of parse(res.text).getElementsByTagNameNS('DAV:', 'response')) {
        if (el.getElementsByTagNameNS('DAV:', 'collection').length) continue
        const url = new URL(textIn(el, 'href'), app.address)
        if (url.origin !== new URL(app.address).origin) continue
        files.push({ id: url.href, name: decodeURIComponent(lastOf(url.pathname)), size: Number(textIn(el, 'getcontentlength')) || 0, modified: Date.parse(textIn(el, 'getlastmodified')) || 0 })
      }
      return files
    },
    made: (app, name) => app.address + encodeURIComponent(name),
    ...filesOf(async (app, method, ref, limit) => send(placeOf(app, ref).href, { method, headers: auth(app), ...(limit ? { limit } : {}) }), ncError),
    handle(ref, { app, known, ...options }) {
      const url = placeOf(known, ref)
      return davHandle(url, { ...options, pace: PACE, sign: async () => auth(app()), errorOf: ncError })
    },
  }
}
