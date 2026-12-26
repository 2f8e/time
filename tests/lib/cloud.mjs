// Dropbox and Google Drive for the tests (docs/DECISIONS.md 44): the requests of a browser context to the hosts of
// the two services are answered here, from memory, as their documentation says they answer. Nothing leaves the
// computer. Any other https request is refused and listed in `strays`. What `opts` can do at any time:
//   down          no request gets an answer; 'dropbox' or 'drive': none to that service
//   expire        the access tokens given out so far are no longer good (set it to true; it falls back by itself)
//   withdrawn     the refresh token is refused; or the name of the service that refuses it
//   pending       so many answers "authorization_pending" before Google's sign-in is through
//   beforeWrite   called once, right before the next write is judged; covered: called once, between Drive's look at
//                 the version and the write, which Drive cannot refuse
//   full          there is no room
//   hold          null, or { service, until, held }: requests to that service wait for the promise; `held` counts them
//   broken        'before' or 'after': the connection of the next write breaks before, or right after, the file is stored
const HOSTS = ['api.dropboxapi.com', 'content.dropboxapi.com', 'www.dropbox.com', 'oauth2.googleapis.com', 'www.googleapis.com', 'www.google.com']
const KEYS = { dropbox: 'dbx-key', drive: 'g-id.apps.googleusercontent.com', secret: 'g-secret' }

export async function fakeCloud(options = {}) {
  const opts = { down: false, expire: false, withdrawn: false, pending: 1, beforeWrite: null, covered: null, full: false, broken: '', hold: null, ...options }
  const files = new Map() // id → { id, service, name, revs: [{ rev, text, at }], trashed }
  const log = [] // { host, method, path, auth, headers, mode }
  const strays = []
  const good = new Set()
  const verifiers = new Map() // code → challenge
  let n = 0

  const add = (service, name, text) => {
    const id = (service === 'dropbox' ? 'id:' : 'g') + ++n
    files.set(id, { id, service, name, trashed: false, revs: [{ rev: 'r' + ++n, text, at: Date.now() }] })
    return id
  }
  const last = (file) => file.revs[file.revs.length - 1]
  const save = (id, text) => files.get(id).revs.push({ rev: 'r' + ++n, text, at: Date.now() })
  const token = () => {
    const t = 'access-' + ++n
    good.add(t)
    return t
  }
  const off = (name, host) => opts[name] === true || opts[name] === (host.includes('dropbox') ? 'dropbox' : 'drive')
  const hook = (name) => {
    const fn = opts[name]
    opts[name] = null
    if (fn) fn()
  }
  const dbx = (f) => ({ '.tag': 'file', id: f.id, name: f.name, path_lower: '/' + f.name.toLowerCase(), path_display: '/' + f.name, rev: last(f).rev, size: Buffer.byteLength(last(f).text), server_modified: new Date(last(f).at).toISOString() })
  const goog = (f) => ({ id: f.id, name: f.name, size: String(Buffer.byteLength(last(f).text)), modifiedTime: new Date(last(f).at).toISOString(), headRevisionId: last(f).rev, trashed: f.trashed })
  const ascii = (x) => JSON.stringify(x).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))

  async function answer(req, url) {
    const body = req.postDataBuffer() ? req.postDataBuffer().toString('utf8') : ''
    const params = new URLSearchParams(body)
    const headers = await req.allHeaders()
    const json = (status, value, more) => ({ status, headers: { 'content-type': 'application/json', ...more }, body: ascii(value) })
    if (url.host === 'www.dropbox.com' || url.host === 'www.google.com') return { status: 200, headers: { 'content-type': 'text/html' }, body: '<title>' + url.host + '</title>' }

    const grant = (refresh) => json(200, { access_token: token(), expires_in: 14400, token_type: 'bearer', ...(refresh ? { refresh_token: 'refresh-1' } : {}) })
    const renew = () => (off('withdrawn', url.host) || params.get('refresh_token') !== 'refresh-1' ? json(400, { error: 'invalid_grant', error_description: 'refresh token is revoked' }) : grant(false))
    if (url.pathname === '/oauth2/token') {
      if (params.get('client_id') !== KEYS.dropbox) return json(400, { error: 'invalid_client: Invalid client_id' })
      if (params.get('grant_type') === 'refresh_token') return renew()
      const { createHash } = await import('node:crypto')
      const challenge = createHash('sha256').update(params.get('code_verifier') || '').digest('base64url')
      return verifiers.get(params.get('code')) === challenge ? grant(true) : json(400, { error: 'invalid_grant', error_description: "code doesn't exist or has expired" })
    }
    if (url.pathname === '/device/code') return params.get('client_id') === KEYS.drive ? json(200, { device_code: 'device', user_code: 'ABCD-EFGH', verification_url: 'https://www.google.com/device', expires_in: 1800, interval: 1 }) : json(401, { error: 'invalid_client', error_description: 'The OAuth client was not found.' })
    if (url.host === 'oauth2.googleapis.com') {
      if (params.get('client_id') !== KEYS.drive || params.get('client_secret') !== KEYS.secret) return json(401, { error: 'invalid_client', error_description: 'Unauthorized' })
      if (params.get('grant_type') === 'refresh_token') return renew()
      return opts.pending-- > 0 ? json(428, { error: 'authorization_pending' }) : grant(true)
    }

    if (opts.expire) {
      good.clear()
      opts.expire = false
    }
    if (!good.has((headers.authorization || '').replace(/^Bearer /, ''))) return json(401, url.host.endsWith('dropboxapi.com') ? { error_summary: 'expired_access_token/' } : { error: { code: 401, status: 'UNAUTHENTICATED' } })

    if (url.host.endsWith('dropboxapi.com')) {
      const arg = JSON.parse(headers['dropbox-api-arg'] || body || 'null')
      const find = (p) => Array.from(files.values()).find((f) => f.service === 'dropbox' && !f.trashed && (f.id === p || '/' + f.name.toLowerCase() === String(p).toLowerCase()))
      if (url.pathname === '/2/files/list_folder') return json(200, { entries: Array.from(files.values()).filter((f) => f.service === 'dropbox' && !f.trashed).map(dbx), has_more: false, cursor: 'c' })
      const missing = json(409, { error_summary: 'path/not_found/..' })
      if (url.pathname === '/2/files/delete_v2') {
        const f = find(arg.path)
        if (!f) return json(409, { error_summary: 'path_lookup/not_found/..' })
        if (arg.parent_rev && arg.parent_rev !== last(f).rev) return json(409, { error_summary: 'path_write/conflict/..' })
        f.trashed = true
        return json(200, { metadata: dbx(f) })
      }
      if (url.pathname === '/2/files/get_metadata') return find(arg.path) ? json(200, dbx(find(arg.path))) : missing
      if (url.pathname === '/2/files/download') {
        const f = find(arg.path)
        return f ? { status: 200, headers: { 'content-type': 'application/octet-stream', 'dropbox-api-result': ascii(dbx(f)) }, body: last(f).text } : missing
      }
      if (url.pathname === '/2/files/upload') {
        hook('beforeWrite')
        if (opts.full) return json(409, { error_summary: 'path/insufficient_space/..' })
        let f = find(arg.path)
        const update = arg.mode && arg.mode['.tag'] === 'update'
        if (update ? !f || last(f).rev !== arg.mode.update : f) return json(409, { error_summary: 'path/conflict/file/..' })
        if (f) save(f.id, body)
        else f = files.get(add('dropbox', arg.path.slice(1), body))
        return json(200, dbx(f))
      }
    }

    const [, up, id, revision] = /^\/(upload\/)?drive\/v3\/files(?:\/([^/]+)(?:\/revisions(?:\/([^/]+))?)?)?$/.exec(url.pathname) || []
    if (url.host === 'www.googleapis.com' && url.pathname.includes('/drive/v3/files')) {
      if (up && !id) {
        const [, meta, text] = /\r\n\r\n(\{.*?\})\r\n--[^\r]+\r\nContent-Type: text\/html; charset=UTF-8\r\n\r\n([^]*)\r\n--[^\r]+--\r\n$/.exec(body)
        return json(200, goog(files.get(add('drive', JSON.parse(meta).name, text))))
      }
      if (!id) return json(200, { files: Array.from(files.values()).filter((f) => f.service === 'drive' && !f.trashed).map(goog) })
      const f = files.get(decodeURIComponent(id))
      if (!f) return json(404, { error: { code: 404, message: 'File not found', errors: [{ reason: 'notFound' }] } })
      if (up) {
        hook('covered')
        if (opts.full) return json(403, { error: { code: 403, message: 'full', errors: [{ reason: 'storageQuotaExceeded' }] } })
        save(f.id, body)
        return json(200, goog(f))
      }
      if (revision) return { status: 200, headers: { 'content-type': 'text/html' }, body: f.revs.find((r) => r.rev === revision).text }
      if (url.pathname.endsWith('/revisions')) return json(200, { revisions: f.revs.map((r) => ({ id: r.rev })) })
      if (req.method() === 'PATCH') f.trashed = JSON.parse(body).trashed === true
      if (url.searchParams.get('alt') === 'media') return { status: 200, headers: { 'content-type': 'text/html' }, body: last(f).text }
      return json(200, goog(f))
    }
    return json(400, { error: 'the stand-in does not know ' + url.pathname })
  }

  return {
    KEYS, opts, files, log, strays, add, save,
    text: (id) => last(files.get(id)).text,
    /** What Dropbox shows after the person allowed the access asked for at `address`. */
    allow(address) {
      const query = new URL(address).searchParams
      const code = 'code-' + ++n
      if (query.get('code_challenge_method') === 'S256' && query.get('client_id') === KEYS.dropbox) verifiers.set(code, query.get('code_challenge'))
      return code
    },
    async join(context) {
      await context.route(/^https:/, async (route) => {
        const req = route.request()
        const url = new URL(req.url())
        if (!HOSTS.includes(url.host)) {
          strays.push(req.url())
          return route.abort()
        }
        const headers = await req.allHeaders()
        log.push({ host: url.host, method: req.method(), path: url.pathname + url.search, cookie: headers.cookie || '', referer: headers.referer || '', page: req.isNavigationRequest() })
        if (off('down', url.host)) return route.abort()
        if (opts.hold && opts.hold.service === (url.host.includes('dropbox') ? 'dropbox' : 'drive')) {
          opts.hold.held++
          await opts.hold.until
        }
        const writes = url.pathname === '/2/files/upload' || (url.pathname.startsWith('/upload/') && req.method() === 'PATCH')
        const broken = writes ? opts.broken : ''
        if (broken) opts.broken = ''
        if (broken === 'before') return route.abort()
        const res = await answer(req, url)
        if (broken === 'after') return route.abort()
        const exposed = url.host.endsWith('dropboxapi.com') ? 'Dropbox-API-Result' : 'content-length'
        await route.fulfill({ ...res, headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': exposed, ...res.headers } })
      })
    },
  }
}
