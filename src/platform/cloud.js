// A file in Dropbox, Google Drive, an S3 bucket or a Nextcloud (stores.js), dressed as a file handle (docs/DECISIONS.md 44) with the contract of dav.js:
// `file.rev` is the version, `handle.server` says where it is, `handle.pace` is slower than on disk, and close()
// rejects with E_SERVER_MOVED when somebody else saved in between, so that the engine reads, merges and writes again.
//
// Neither service needs an address to come back to after the sign-in, so a page opened from disk can use both:
//   Dropbox        PKCE without a redirect: Dropbox shows a code, the person pastes it
//   Google Drive   the device flow: this page shows a code, the person types it at google.com/device
// Each wants an app registered by the person; its keys are typed into the form. The keys and the tokens are kept in
// localStorage and nowhere else: never in the file, a draft, a snapshot or the journal. Every page opened from disk
// shares that storage, so the access asked for is the narrowest there is: the app's own folder in Dropbox, and in
// Drive (drive.file) the files Planfile made.
import { APP } from '../parts/app.js'
import { PlanfileError } from '../core/errors.js'
import { nextcloudStore, s3Store } from './stores.js'

const PACE = { save: 1500, max: 6000, again: 1500, poll: 4000 }
const ASK_MS = 20000
const MOVE_MS = 120000 // the whole file, up or down
const EARLY_MS = 60000 // an access token this close to its end is renewed first
const SIMPLE_MAX = 5 * 1024 * 1024 // Drive takes more than this in a resumable upload only
const APP_KEY = APP.family + ':cloud-app:'
const AUTH_KEY = APP.family + ':cloud-auth:'
const FILE_KEY = APP.family + ':cloud-file:'
const SECOND_KEY = APP.family + ':cloud-second:'

const str = (x) => (typeof x === 'string' ? x : '')
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const fail = (code, message, info) => new PlanfileError(code, message, info)
const moved = () => fail('E_SERVER_MOVED', 'the file was changed in the meantime')
const gone = () => fail('E_SERVER_GONE', 'the file is not there any more')
const givenUp = () => new DOMException('the sign-in was given up', 'AbortError')
const form = (fields) => new URLSearchParams(fields)

function readKey(key) {
  try {
    const value = JSON.parse(window.localStorage.getItem(key))
    return isObj(value) ? value : null
  } catch (err) {
    return null
  }
}
/** → whether it was kept */
function writeKey(key, value) {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch (err) {
    return false
  }
}

/** One request, its answer read to the end: { status, ok, headers, text, json }. E_SERVER_DOWN when there is none in time. */
async function send(url, { limit = ASK_MS, ...init } = {}) {
  const giveUp = new AbortController()
  const timer = setTimeout(() => giveUp.abort(), limit)
  try {
    const res = await fetch(url, { ...init, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: giveUp.signal })
    const text = await res.text()
    let json = {}
    try {
      const value = JSON.parse(text)
      if (isObj(value)) json = value
    } catch (err) {
      // a file, or an error page
    }
    return { status: res.status, ok: res.ok, headers: res.headers, text, json }
  } catch (err) {
    throw fail('E_SERVER_DOWN', giveUp.signal.aborted ? 'the service did not answer in time' : 'the service could not be reached')
  } finally {
    clearTimeout(timer)
  }
}

const busy = (res) => res.status === 408 || res.status === 429 || res.status >= 500
const tokens = (json, seconds) => ({ access: json.access_token, until: Date.now() + (Number(json.expires_in) || seconds) * 1000 })

/** The answer of a token endpoint, or the error it stands for. */
function tokenOf(res, seconds) {
  if (res.ok && str(res.json.access_token)) return tokens(res.json, seconds)
  if (busy(res)) throw fail('E_SERVER_DOWN', 'the service cannot sign in right now', { status: res.status })
  const why = str(res.json.error_description) || str(res.json.error)
  const keys = /invalid_client|unauthorized_client/.test(str(res.json.error))
  throw fail('E_SERVER_AUTH', (keys ? 'the service does not know this app key' : 'the sign-in was not accepted') + (why ? ' (' + why + ')' : ''), { status: res.status, keys })
}

const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** The value of a Dropbox-API-Arg header: JSON in ASCII. */
export const headerJson = (value) => JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))

/**
 * The revisions other devices saved between the version a write replaced and the version it made: `ids` is the
 * history, oldest first. Drive has no "write only if unchanged", so this is how an overwritten save is noticed.
 */
export function savedBetween(ids, replaced, made) {
  const from = ids.indexOf(replaced)
  const to = ids.indexOf(made)
  return from < 0 || to < 0 ? [] : ids.slice(from + 1, to)
}

// ---- Dropbox ----

function dropbox(ask) {
  const API = 'https://api.dropboxapi.com'
  const CONTENT = 'https://content.dropboxapi.com'
  const metaOf = (m) => ({ id: str(m.id), name: str(m.name), path: str(m.path_lower), rev: str(m.rev), size: Number(m.size) || 0, modified: Date.parse(m.server_modified) || 0 })

  function granted(res) {
    if (res.ok) return res
    const why = str(res.json.error_summary)
    const info = { status: res.status, why }
    if (res.status === 409) {
      if (/not_found/.test(why)) throw gone()
      if (/conflict/.test(why)) throw moved()
      if (/insufficient_space/.test(why)) throw fail('E_SERVER_FULL', 'Dropbox is full', info)
      if (/too_many_write_operations/.test(why)) throw fail('E_SERVER_DOWN', 'Dropbox is busy', info)
    }
    if (busy(res)) throw fail('E_SERVER_DOWN', 'Dropbox cannot do that right now', info)
    if (/missing_scope/.test(why)) throw fail('E_SERVER_REFUSED', 'the Dropbox app lacks a permission: turn on the files permissions, then sign in again', info)
    if (res.status === 401) throw fail('E_SERVER_AUTH', 'Dropbox wants a new sign-in', info)
    throw fail('E_SERVER_REFUSED', 'Dropbox does not allow this' + (why ? ' (' + why + ')' : ''), info)
  }
  const rpc = async (path, body) => granted(await ask(API + '/2/files/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json
  const upload = async (arg, body) => metaOf(granted(await ask(CONTENT + '/2/files/upload', { method: 'POST', limit: MOVE_MS, headers: { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': headerJson({ autorename: false, mute: true, strict_conflict: true, ...arg }) }, body })).json)

  async function stat(ref) {
    const m = await rpc('get_metadata', { path: ref.id })
    if (m['.tag'] !== 'file') throw gone()
    return metaOf(m)
  }

  return {
    name: 'Dropbox',
    fields: ['key'],
    retry401: (res) => !/missing_scope/.test(str(res.json.error_summary)),
    async begin(app) {
      const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
      const hash = crypto.subtle ? base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))) : ''
      const query = form({ client_id: app.key, response_type: 'code', token_access_type: 'offline', code_challenge: hash || verifier, code_challenge_method: hash ? 'S256' : 'plain' })
      return {
        url: 'https://www.dropbox.com/oauth2/authorize?' + query,
        code: '', // Dropbox shows one, and the person pastes it
        async finish(code) {
          const res = await send(API + '/oauth2/token', { method: 'POST', body: form({ grant_type: 'authorization_code', code: String(code || '').trim(), code_verifier: verifier, client_id: app.key }) })
          const got = tokenOf(res, 14400)
          if (!str(res.json.refresh_token)) throw fail('E_SERVER_AUTH', 'Dropbox gave no lasting sign-in')
          return { ...got, refresh: res.json.refresh_token }
        },
      }
    },
    renew: async (app, refresh) => tokenOf(await send(API + '/oauth2/token', { method: 'POST', body: form({ grant_type: 'refresh_token', refresh_token: refresh, client_id: app.key }) }), 14400),
    async list() {
      const all = []
      let page = await rpc('list_folder', { path: '', limit: 500 })
      for (let n = 0; ; n++) {
        if (Array.isArray(page.entries)) all.push(...page.entries.filter(isObj))
        if (!page.has_more || n >= 20) break
        page = await rpc('list_folder/continue', { cursor: page.cursor })
      }
      return all.filter((m) => m['.tag'] === 'file').map(metaOf)
    },
    stat,
    async read(ref) {
      const get = async () => granted(await ask(CONTENT + '/2/files/download', { method: 'POST', limit: MOVE_MS, headers: { 'Dropbox-API-Arg': headerJson({ path: ref.id }) } }))
      let res = await get()
      let m = null
      try {
        m = JSON.parse(res.headers.get('dropbox-api-result'))
      } catch (err) {
        // told apart below
      }
      if (isObj(m) && str(m.rev)) return { text: res.text, ...metaOf(m) }
      for (let before = await stat(ref), n = 0; ; n++) { // the text and its version, when the answer does not name it
        res = await get()
        const after = await stat(ref)
        if (after.rev === before.rev) return { text: res.text, ...after }
        if (n >= 3) throw fail('E_SERVER_DOWN', 'the file keeps changing')
        before = after
      }
    },
    write: async (ref, body, rev) => ({ ...(await upload({ path: ref.path || ref.id, mode: { '.tag': 'update', update: rev } }, body)), lost: [] }),
    create: (name, body) => upload({ path: '/' + name, mode: 'add' }, body),
    remove: (ref) => rpc('delete_v2', { path: ref.id, parent_rev: ref.rev }),
  }
}

// ---- Google Drive ----

/** Where a person makes the app for it, by the names visit() takes: pages of Google's console. */
const CONSOLE = 'https://console.cloud.google.com/'
const CONSOLE_PAGES = {
  project: 'projectcreate',
  api: 'apis/library/drive.googleapis.com',
  consent: 'auth/overview',
  scopes: 'auth/scopes',
  audience: 'auth/audience',
  clients: 'auth/clients',
}

function drive(ask) {
  const OAUTH = 'https://oauth2.googleapis.com'
  const FILES = 'https://www.googleapis.com/drive/v3/files'
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'
  const FIELDS = 'id,name,size,modifiedTime,headRevisionId,trashed'
  const HTML = 'text/html; charset=UTF-8'
  const metaOf = (m) => ({ id: str(m.id), name: str(m.name), path: '', rev: str(m.headRevisionId), size: Number(m.size) || 0, modified: Date.parse(m.modifiedTime) || 0 })
  const at = (ref) => '/' + encodeURIComponent(ref.id)

  function granted(res) {
    if (res.ok) return res
    const error = isObj(res.json.error) ? res.json.error : {}
    const why = str(Array.isArray(error.errors) && isObj(error.errors[0]) && error.errors[0].reason) || str(error.status)
    const info = { status: res.status, why }
    if (res.status === 404) throw gone()
    if (/storageQuota/i.test(why)) throw fail('E_SERVER_FULL', 'Google Drive is full', info)
    if (busy(res) || (res.status === 403 && /rateLimit/i.test(why))) throw fail('E_SERVER_DOWN', 'Google Drive cannot do that right now', info)
    if (res.status === 401) throw fail('E_SERVER_AUTH', 'Google Drive wants a new sign-in', info)
    throw fail('E_SERVER_REFUSED', 'Google Drive does not allow this' + (str(error.message) ? ' (' + error.message + ')' : ''), info)
  }
  const get = async (url, init) => granted(await ask(url, init))

  async function stat(ref) {
    const m = (await get(FILES + at(ref) + '?fields=' + FIELDS)).json
    if (m.trashed) throw gone()
    return metaOf(m)
  }

  /** Send the file: `method` and `url` of the simple upload; a larger one asks for a place to send it to first. */
  async function upload(method, url, meta, body) {
    const query = '?fields=' + FIELDS + '&uploadType='
    if (new Blob([body]).size <= SIMPLE_MAX) {
      if (method === 'PATCH') return metaOf((await get(url + query + 'media', { method, limit: MOVE_MS, headers: { 'Content-Type': HTML }, body })).json)
      const mark = APP.family + '-' + base64url(crypto.getRandomValues(new Uint8Array(18)))
      const parts = new Blob(['--' + mark + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + mark + '\r\nContent-Type: ' + HTML + '\r\n\r\n', body, '\r\n--' + mark + '--\r\n'])
      return metaOf((await get(url + query + 'multipart', { method, limit: MOVE_MS, headers: { 'Content-Type': 'multipart/related; boundary=' + mark }, body: parts })).json)
    }
    const start = await get(url + query + 'resumable', { method, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'text/html' }, body: JSON.stringify(meta) })
    // The place comes in Location. Where a page may not read that header, the id of the upload names the same place.
    const id = start.headers.get('x-guploader-uploadid')
    const place = start.headers.get('location') || (id ? url + query + 'resumable&upload_id=' + encodeURIComponent(id) : '')
    if (!place.startsWith('https://www.googleapis.com/')) throw fail('E_SERVER_REFUSED', 'Google Drive did not say where to send a file of this size')
    return metaOf((await get(place, { method: 'PUT', limit: MOVE_MS, headers: { 'Content-Type': HTML }, body })).json)
  }

  return {
    name: 'Google Drive',
    fields: ['key', 'secret'],
    retry401: () => true,
    async begin(app) {
      const res = await send(OAUTH + '/device/code', { method: 'POST', body: form({ client_id: app.key, scope: 'https://www.googleapis.com/auth/drive.file' }) })
      if (!res.ok || !str(res.json.device_code)) {
        if (busy(res)) throw fail('E_SERVER_DOWN', 'Google cannot sign in right now', { status: res.status })
        throw fail('E_SERVER_AUTH', 'Google does not accept this client ID. It has to be of the type \u201cTVs and Limited Input devices\u201d' + (str(res.json.error_description) ? ' (' + res.json.error_description + ')' : ''), { status: res.status, keys: true })
      }
      const until = Date.now() + (Number(res.json.expires_in) || 1800) * 1000
      let wait = Math.max(1, Number(res.json.interval) || 5) * 1000
      return {
        url: 'https://www.google.com/device',
        code: str(res.json.user_code),
        /** Ask until the person has answered at Google. `signal` ends the asking. */
        async finish(code, signal) {
          for (;;) {
            await new Promise((resolve) => setTimeout(resolve, wait))
            if (signal && signal.aborted) throw givenUp()
            if (Date.now() > until) throw fail('E_SERVER_AUTH', 'the code has expired')
            let answer
            try {
              answer = await send(OAUTH + '/token', { method: 'POST', body: form({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: res.json.device_code, client_id: app.key, client_secret: app.secret }) })
            } catch (err) {
              continue // no network for a moment: the code is still good
            }
            const said = str(answer.json.error)
            if (said === 'slow_down') wait += 5000
            if (said === 'slow_down' || said === 'authorization_pending' || busy(answer)) continue
            if (said === 'access_denied') throw fail('E_SERVER_AUTH', 'the access was declined at Google')
            const got = tokenOf(answer, 3600)
            if (!str(answer.json.refresh_token)) throw fail('E_SERVER_AUTH', 'Google gave no lasting sign-in')
            return { ...got, refresh: answer.json.refresh_token }
          }
        },
      }
    },
    renew: async (app, refresh) => tokenOf(await send(OAUTH + '/token', { method: 'POST', body: form({ grant_type: 'refresh_token', refresh_token: refresh, client_id: app.key, client_secret: app.secret }) }), 3600),
    async list() {
      const query = form({ q: "trashed=false and mimeType='text/html'", fields: 'files(' + FIELDS + ')', orderBy: 'modifiedTime desc', pageSize: '100', spaces: 'drive' })
      const { files } = (await get(FILES + '?' + query)).json
      return (Array.isArray(files) ? files : []).filter(isObj).map(metaOf)
    },
    stat,
    /** `rev`: an older version instead of the present one */
    async read(ref, rev) {
      if (rev) return { text: (await get(FILES + at(ref) + '/revisions/' + encodeURIComponent(rev) + '?alt=media', { limit: MOVE_MS })).text }
      for (let before = await stat(ref), n = 0; ; n++) {
        const { text } = await get(FILES + at(ref) + '?alt=media', { limit: MOVE_MS })
        const after = await stat(ref)
        if (after.rev === before.rev) return { text, ...after }
        if (n >= 3) throw fail('E_SERVER_DOWN', 'the file keeps changing')
        before = after
      }
    },
    async write(ref, body, rev) {
      if ((await stat(ref)).rev !== rev) throw moved()
      const made = await upload('PATCH', UPLOAD + at(ref), {}, body)
      let ids = []
      try {
        const { revisions } = (await get(FILES + at(ref) + '/revisions?pageSize=1000&fields=revisions(id)')).json
        ids = (Array.isArray(revisions) ? revisions : []).filter(isObj).map((r) => str(r.id))
      } catch (err) {
        // The file is written; only the look for a save it may have covered is missing.
      }
      return { ...made, lost: savedBetween(ids, rev, made.rev) }
    },
    create: (name, body) => upload('POST', UPLOAD, { name, mimeType: 'text/html' }, body),
    /** Into the trash. Drive has no "only this version": it is looked at right before. */
    async remove(ref) {
      if ((await stat(ref)).rev !== ref.rev) throw moved()
      await get(FILES + at(ref) + '?fields=id', { method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ trashed: true }) })
    },
  }
}

/**
 * The services as the file engine uses them.
 *   services         [{ id, name, fields, direct }]: `fields` are what a service needs to know: 'key', 'secret', …
 *   info(id)         { ready, signedIn, known, app }: are the keys there, is there a sign-in, is anything kept at all? `app`: the fields but the secret
 *   begin(id, app)   keep the keys, start a sign-in → { url, code, show(), finish(code, signal) }: show() opens the
 *                    service's page; finish() ends the sign-in, with the code the person pasted where `code` is ''
 *                    A `direct` service has no such page: finish() tries the fields. With `app.keep` the secret stays
 *                    in this browser, else it is held until the page is closed.
 *   visit(page)      open a page of Google's console, where the app for Drive is made: a key of CONSOLE_PAGES
 *   signOut(id)      forget the sign-in; the keys stay
 *   risk(id)         use the storage although it does not notice two saves at the same time
 *   list(id)         the HTML files Planfile may see, the latest first
 *   read(id, ref)    { text, rev } of the file `ref.id`; nothing is written
 *   remove(id, ref)  delete it (in Drive: into the trash), if it still is the version `ref.rev`
 *   at(id, options)  the handle of the file `{ file: { id, name } }`, or of a new one: `{ create: name }`
 *   kept(docId), keep(docId, handle | null)   the file a workspace was connected to last
 *   second(docId), keepSecond(docId, place | null)   the file it is saved into as well (second.js), and when that was last done;
 *                                            keepSecond says whether the browser kept it
 */
export function createCloud() {
  const renewing = new Map()
  const services = {}
  const appOf = (id) => {
    const app = readKey(APP_KEY + id) || {}
    return Object.fromEntries(services[id].fields.map((name) => [name, str(app[name])]))
  }
  const held = new Map() // the secrets of direct services that are not to be kept
  const authOf = (id) => {
    const auth = held.get(id) || readKey(AUTH_KEY + id)
    return auth && str(services[id].direct ? auth.secret : auth.refresh) ? auth : null
  }
  /** Everything a direct service needs, with its secret. */
  const wholeApp = (id) => {
    const auth = authOf(id)
    if (auth === null) throw fail('E_SERVER_AUTH', 'not signed in to ' + services[id].name)
    return { ...appOf(id), secret: auth.secret }
  }

  function access(id, force) {
    const auth = authOf(id)
    if (auth === null) return Promise.reject(fail('E_SERVER_AUTH', 'not signed in to ' + services[id].name))
    if (!force && str(auth.access) && auth.until > Date.now() + EARLY_MS) return Promise.resolve(auth.access)
    if (!renewing.has(id)) {
      const job = services[id].renew(appOf(id), auth.refresh).then(
        (got) => {
          writeKey(AUTH_KEY + id, { refresh: auth.refresh, ...got })
          return got.access
        },
        (err) => {
          if (err.code === 'E_SERVER_AUTH') writeKey(AUTH_KEY + id, null) // withdrawn or expired: only a new sign-in helps
          throw err
        },
      )
      renewing.set(id, job)
      const done = () => renewing.delete(id)
      job.then(done, done)
    }
    return renewing.get(id)
  }

  /** A request with the access token of the service; refused once, it is sent again with a new token. */
  const asker = (id) => async (url, init = {}) => {
    const go = async (force) => {
      const token = await access(id, force)
      return send(url, { ...init, headers: { ...init.headers, Authorization: 'Bearer ' + token } })
    }
    const res = await go(false)
    return res.status === 401 && services[id].retry401(res) ? go(true) : res
  }
  services.dropbox = dropbox(asker('dropbox'))
  services.drive = drive(asker('drive'))
  services.nextcloud = nextcloudStore(send)
  services.s3 = s3Store(send)

  const facts = (id, fileId) => ({
    server: { host: services[id].name, address: '', own: false, cloud: id },
    more: {
      fileId,
      queryPermission: async () => (authOf(id) ? 'granted' : 'prompt'),
      requestPermission: async () => (authOf(id) ? 'granted' : 'denied'),
    },
  })

  function handleOf(id, ref, create) {
    const service = services[id]
    if (service.direct) {
      const fileId = create ? service.made(appOf(id), ref.name) : ref.id
      return service.handle({ id: fileId }, { app: () => wholeApp(id), known: appOf(id), name: ref.name, create, ...facts(id, fileId) })
    }
    let seen = '' // the version a write may replace
    let lost = [] // versions a write of this page covered: the engine is shown them, and merges them back in
    let making = create

    const note = (meta) => {
      ref = { id: meta.id, name: meta.name, path: meta.path }
      handle.name = meta.name || handle.name
      return meta
    }
    async function getFile() {
      if (lost.length > 0) {
        const rev = lost[0]
        return {
          name: handle.name,
          rev,
          lastModified: 0,
          size: 0,
          async text() {
            const { text } = await service.read(ref, rev)
            lost = lost.filter((x) => x !== rev)
            return text
          },
        }
      }
      if (making) throw gone()
      const meta = note(await service.stat(ref))
      seen = meta.rev
      const file = {
        name: handle.name,
        rev: meta.rev,
        lastModified: meta.modified,
        size: meta.size,
        async text() {
          const now = note(await service.read(ref)) // the version is the one of this text
          seen = file.rev = now.rev
          file.lastModified = now.modified
          file.size = now.size
          return now.text
        },
      }
      return file
    }
    async function store(body) {
      if (making) {
        seen = note(await service.create(handle.name, body)).rev
        making = false
        return
      }
      const made = note(await service.write(ref, body, seen))
      seen = made.rev
      if (made.lost.length > 0) {
        lost = made.lost
        throw moved()
      }
    }

    const handle = {
      kind: 'file',
      name: ref.name,
      pace: PACE,
      server: Object.freeze({ host: service.name, address: '', own: false, cloud: id }),
      get fileId() {
        return ref.id
      },
      queryPermission: async () => (authOf(id) ? 'granted' : 'prompt'),
      requestPermission: async () => (authOf(id) ? 'granted' : 'denied'),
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
    }
    return handle
  }

  return {
    services: Object.keys(services).map((id) => ({ id, name: services[id].name, fields: services[id].fields.slice(), direct: !!services[id].direct })),
    info(id) {
      const app = appOf(id)
      const ready = services[id].fields.every((name) => app[name] !== '' || (services[id].direct && name === 'secret'))
      delete app.secret
      const signedIn = authOf(id) !== null
      return { ready, signedIn, known: signedIn || readKey(APP_KEY + id) !== null, app }
    },
    async begin(id, given) {
      const service = services[id]
      if (service.direct) {
        const typed = Object.fromEntries(service.fields.map((name) => [name, str(given && given[name]).trim()]))
        if (!typed.key || !typed.secret) throw fail('E_VALIDATION', 'enter both the name and the secret that goes with it', { field: 'key' })
        const app = service.check(typed)
        return {
          async finish(code, signal) {
            await service.list(app)
            if (signal && signal.aborted) throw givenUp()
            const { secret, ...open } = app
            const keep = !!given.keep
            held.delete(id)
            writeKey(AUTH_KEY + id, null)
            if (!writeKey(APP_KEY + id, open) || (keep && !writeKey(AUTH_KEY + id, { secret }))) throw fail('E_STATE', 'this browser does not let the page keep anything')
            if (!keep) held.set(id, { secret })
          },
        }
      }
      const before = appOf(id)
      const app = {}
      for (const name of service.fields) {
        app[name] = str(given && given[name]).trim() || before[name]
        if (!app[name]) throw fail('E_VALIDATION', 'enter the keys of the app you registered', { field: name })
      }
      const started = await service.begin(app)
      return {
        url: started.url,
        code: started.code,
        show: () => void window.open(started.url, '_blank', 'noopener,noreferrer'),
        async finish(code, signal) {
          const auth = await started.finish(code, signal)
          if (signal && signal.aborted) throw givenUp()
          if (!writeKey(APP_KEY + id, app) || !writeKey(AUTH_KEY + id, auth)) throw fail('E_STATE', 'this browser does not let the page keep the sign-in')
        },
      }
    },
    visit(page) {
      if (Object.hasOwn(CONSOLE_PAGES, page)) window.open(CONSOLE + CONSOLE_PAGES[page], '_blank', 'noopener,noreferrer')
    },
    signOut(id) {
      held.delete(id)
      writeKey(AUTH_KEY + id, null)
    },
    /** Use the storage of a service although it answered with E_SERVER_CARELESS. */
    risk: (id) => void (services[id].risk && services[id].risk(appOf(id), true)),
    /** Forget the sign-in and the keys. */
    forget(id) {
      if (services[id].risk) services[id].risk(appOf(id), false)
      held.delete(id)
      writeKey(AUTH_KEY + id, null)
      writeKey(APP_KEY + id, null)
    },
    list: async (id) => (await (services[id].direct ? services[id].list(wholeApp(id)) : services[id].list())).filter((f) => /\.html?$/i.test(f.name)).sort((a, b) => b.modified - a.modified),
    read: (id, ref) => (services[id].direct ? services[id].read(wholeApp(id), ref) : services[id].read({ id: ref.id })),
    remove: async (id, ref) => void (await (services[id].direct ? services[id].remove(wholeApp(id), ref) : services[id].remove(ref))),
    at: (id, { file, create }) => handleOf(id, create ? { id: '', name: create, path: '' } : { id: file.id, name: file.name, path: '' }, !!create),
    kept(docId) {
      const kept = readKey(FILE_KEY + docId)
      return kept && services[kept.cloud] && str(kept.id) ? { cloud: kept.cloud, id: kept.id, name: str(kept.name) } : null
    },
    second(docId) {
      const kept = readKey(SECOND_KEY + docId)
      return kept && services[kept.cloud] && str(kept.id) ? { cloud: kept.cloud, id: kept.id, name: str(kept.name), at: str(kept.at) || null } : null
    },
    keepSecond: (docId, place) => writeKey(SECOND_KEY + docId, place),
    keep: (docId, handle) => void writeKey(FILE_KEY + docId, handle === null ? null : { cloud: handle.server.cloud, id: handle.fileId, name: handle.name }),
  }
}
