// Services: the one door to the network for what an app connects to (docs/PARTS.md, "Services"). An app declares them in a folder
// of its own, src/services/, and never calls the network itself. What this file sees to, whatever a service says:
//   - a request goes to the hosts the service names, over https, and is never led elsewhere by an answer
//   - the keys are kept in localStorage and nowhere else, and are taken out of every word that comes back
//   - "it did not work" is told apart from "nobody knows". What may have been done is never called refused
import { APP } from '../parts/app.js'

const KEY = APP.family + ':service:'
const ASK_MS = 30000
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const str = (x) => (typeof x === 'string' ? x : '')

/** What a declaration has to be. It throws, so that a mistake is seen when the app is built and not when somebody sends. */
export function checkServices(list) {
  const seen = new Set()
  for (const one of list) {
    const wrong = (what) => {
      throw new Error('the service "' + str(one && one.id) + '" ' + what)
    }
    if (!isObj(one) || !/^[a-z][a-z0-9-]{1,31}$/.test(str(one.id)) || seen.has(one.id)) wrong('needs an id of its own')
    seen.add(one.id)
    if (!str(one.group) || !str(one.name) || !str(one.about) || !str(one.purpose)) wrong('needs a group, a name, what it is about and its purpose')
    if (!Array.isArray(one.hosts) || !one.hosts.length || !one.hosts.every((host) => /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host))) wrong('names its hosts, each as a plain name')
    if (!Array.isArray(one.fields) || !(one.signIn || one.fields.some((field) => field.secret)) || !one.fields.every((field) => /^[a-z]\w*$/i.test(str(field.id)) && str(field.label))) wrong('needs fields, one of them secret')
    if (!one.fields.every((field) => !('options' in field) || (Array.isArray(field.options) && field.options.length > 1 && field.options.every((each) => str(each.id) && str(each.label))))) wrong('has a field whose options are none')
    if (one.signIn && !(isObj(one.signIn) && /^https:\/\/([a-z0-9-]+\.)+[a-z]{2,}\/[^?#]*$/.test(str(one.signIn.page)) && typeof one.signIn.start === 'function' && typeof one.signIn.finish === 'function')) wrong('has a signIn without its page, start() or finish()')
    if ((!one.signIn && typeof one.check !== 'function') || !isObj(one.actions) || !Object.values(one.actions).every((fn) => typeof fn === 'function')) wrong('needs check() and its actions')
  }
  return list
}

const formOf = (values) => new URLSearchParams(Object.entries(values).filter(([, text]) => text !== null && text !== undefined).map(([name, text]) => [name, String(text)])).toString()
function partsOf(parts) {
  const body = new FormData()
  for (const [name, one] of parts) {
    if (!isObj(one)) body.append(name, String(one))
    else body.append(name, new Blob([Uint8Array.from(atob(one.base64), (c) => c.charCodeAt(0))], { type: one.type }), one.name)
  }
  return body
}

/** A request that brought no answer to go by. */
class Unanswered extends Error {}

const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const RANK = '@' // among the keys: the greatest of a group is the one in use

/** Takes the secrets out of whatever a service said: what is typed as one, and all that a sign-in brought. → { hide(x), learn(keys) } */
function hider(service) {
  const open = new Set(service.fields.filter((field) => !field.secret).map((field) => field.id))
  const secrets = new Set()
  const hide = (x) => (typeof x === 'string' ? Array.from(secrets).sort((a, b) => b.length - a.length).reduce((text, secret) => text.split(secret).join('\u2022\u2022\u2022'), x) : Array.isArray(x) ? x.map(hide) : isObj(x) ? Object.fromEntries(Object.entries(x).map(([name, value]) => [name, hide(value)])) : x)
  return { hide, learn(keys) {
    for (const [id, text] of Object.entries(keys)) if (!open.has(id) && str(text).length > 3) for (const one of [text, encodeURIComponent(text), JSON.stringify(text).slice(1, -1)]) secrets.add(one)
  } }
}

/**
 * `list`: what the app declares. `io` is for the tests: { fetch, storage, online(), open(url) }.
 *
 *   list                     the services
 *   info(id)                 { ready, keys }: `keys` without the secret ones
 *   connect(id, values)      ask the service whether it takes them, then keep them. → as run()
 *   begin(id, values)        for a service with `signIn`: { ok, url, show(), finish(pasted) } or what is refused. show() opens its page and
 *                            needs a click; finish() takes the address the browser showed at the end, and keeps the sign-in. → as run()
 *   forget(id)
 *   of(group)                the service of that group that is in use: the one connected last, or chosen with use(id). Or null
 *   use(id)
 *   run(group, action, data, { before })   → exactly one of
 *       { ok, … }            done, as the service said itself
 *       { refused, why }     not done, as the service said itself
 *       { down, why }        not done: nothing that could have done it has left this page
 *       { unknown, why }     it went out and no answer came that settles it. Never try again without asking somebody
 *       { stopped }          before() gave false
 *       { none }             no service of that group is connected
 *     before(), which may be async, is called once, right before the request that does it. What has to be kept in case the
 *     page is closed now is kept there.
 *   onChange(fn)             called when a service was connected or forgotten on this page
 */
export function createServices(list, io = {}) {
  checkServices(list)
  const go = io.fetch || ((url, init) => fetch(url, init))
  const online = io.online || (() => navigator.onLine !== false)
  const storage = () => ('storage' in io ? io.storage : window.localStorage)
  const inMemory = new Map() // where the browser keeps nothing
  const listeners = new Set()
  const byId = (id) => {
    const one = list.find((service) => service.id === id)
    if (!one) throw new Error('there is no service "' + id + '"')
    return one
  }

  function keysOf(id) {
    try {
      const value = JSON.parse(storage().getItem(KEY + id))
      if (isObj(value)) return value
    } catch (err) {
      // the browser keeps nothing, or what it kept is no longer readable
    }
    return inMemory.get(id) || null
  }
  /** `quiet`: nothing changed that anybody shows. */
  function keep(id, keys, quiet = false) {
    inMemory.delete(id)
    try {
      if (keys === null) storage().removeItem(KEY + id)
      else storage().setItem(KEY + id, JSON.stringify(keys))
    } catch (err) {
      if (keys !== null) inMemory.set(id, keys)
    }
    if (!quiet) for (const fn of listeners) fn(id)
  }

  /**
   * Let `fn(request, keys, data, keep)` of a service talk to its hosts, and say what came of it. `keep(more)`: tokens it got, which are
   * among `keys` from then on, and stay when `stored` says that this service is connected.
   */
  async function talk(service, fn, given, data, before, stored = false) {
    const keys = { ...given }
    const { hide, learn } = hider(service)
    learn(keys)
    const renew = (more) => {
      learn(more)
      Object.assign(keys, more)
      if (stored && keysOf(service.id)) keep(service.id, { ...keysOf(service.id), ...more }, true)
    }
    let left = false // whether the request that does it has gone out
    let stopped = false

    /** `opts`: { host, method, json or form (names and texts) or parts ([[name, text or { name, type, base64 }]]), headers, limit, harmless }. `harmless`: it changes nothing there, so its failing settles that nothing was done. */
    async function request(path, { host = service.hosts[0], method = 'POST', json, form, parts, headers = {}, limit = ASK_MS, harmless = false } = {}) {
      const url = new URL(path, 'https://' + host)
      if (!service.hosts.includes(host) || url.protocol !== 'https:' || url.host !== host || url.username || url.password) throw new Error('the service asked for an address that it did not name')
      if (!harmless && (left || !before)) throw new Error(left ? 'the service asked for a second thing to be done' : 'only an action may change something')
      if (!online()) throw new Unanswered('there is no connection')
      if (!harmless) {
        if ((await before()) === false) {
          stopped = true
          throw new Unanswered('it was stopped')
        }
        left = true
      }
      const giveUp = new AbortController()
      const timer = setTimeout(() => giveUp.abort(), limit)
      try {
        const res = await go(url.href, {
          method,
          headers: json !== undefined ? { 'Content-Type': 'application/json', ...headers } : form ? { 'Content-Type': 'application/x-www-form-urlencoded', ...headers } : headers,
          body: json !== undefined ? JSON.stringify(json) : form ? formOf(form) : parts ? partsOf(parts) : undefined,
          credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error', signal: giveUp.signal,
        })
        const text = await res.text()
        if (res.status >= 500 || res.status === 408) throw new Unanswered(service.name + ' has a problem right now (' + res.status + ')')
        let value = null
        try {
          value = JSON.parse(text)
        } catch (err) {
          // an error page
        }
        return { status: res.status, ok: res.ok, json: isObj(value) ? value : null }
      } catch (err) {
        if (err instanceof Unanswered) throw err
        throw new Unanswered(service.name + (giveUp.signal.aborted ? ' did not answer in time' : ' could not be reached'))
      } finally {
        clearTimeout(timer)
      }
    }

    let said
    try {
      said = await fn(request, keys, data, renew)
    } catch (err) {
      if (stopped) return { stopped: true }
      const why = hide(str(err && err.message))
      return left ? { unknown: true, why } : err instanceof Unanswered ? { down: true, why } : { refused: true, why }
    }
    if (stopped) return { stopped: true }
    const { ok, refused, down, unknown, ...rest } = isObj(said) ? hide(said) : {}
    if (ok === true) return { ...rest, ok: true }
    if (refused === true) return { ...rest, refused: true, why: str(rest.why) || service.name + ' did not say why' }
    const why = str(rest.why) || service.name + ' gave an answer that says nothing'
    return left ? { ...rest, unknown: true, why } : { ...rest, down: true, why }
  }

  /** What was typed, put right; the secrets that were left empty are the ones kept here. For a sign-in that holds for all of them. */
  function filled(service, values) {
    const old = keysOf(service.id) || {}
    const keys = Object.fromEntries(service.fields.map(({ id, secret, options }) => [id, str(values[id]).trim() || (secret || service.signIn ? str(old[id]) : '') || (options ? options[0].id : '')]))
    const missing = service.fields.find((field) => field.required && !keys[field.id])
    return { keys, missing: missing ? { refused: true, field: missing.id, why: missing.required } : null }
  }
  const rankOf = (id) => Number((keysOf(id) || {})[RANK]) || 0
  const inGroup = (group) => list.filter((one) => one.group === group && keysOf(one.id))
  const current = (group) => inGroup(group).reduce((best, one) => (best && rankOf(best.id) >= rankOf(one.id) ? best : one), null)
  /** Keep the keys of one, and use it from now on. */
  function settle(service, keys) {
    const others = inGroup(service.group).filter((one) => one.id !== service.id)
    keep(service.id, others.length ? { ...keys, [RANK]: Math.max(...others.map((one) => rankOf(one.id))) + 1 } : keys)
  }

  return {
    list,
    info(id) {
      const service = byId(id)
      const keys = keysOf(id)
      return { ready: !!keys, keys: keys ? Object.fromEntries(service.fields.filter((field) => !field.secret).map((field) => [field.id, str(keys[field.id])])) : {} }
    },
    async connect(id, values) {
      const service = byId(id)
      if (service.signIn) return { refused: true, why: service.name + ' wants a sign-in' }
      const { keys, missing } = filled(service, values)
      if (missing) return missing
      const said = await talk(service, service.check, keys, undefined, null)
      if (said.ok) settle(service, keys)
      return said
    },
    async begin(id, values) {
      const service = byId(id)
      const { keys, missing } = filled(service, values)
      if (missing) return missing
      if (!crypto.subtle) return { refused: true, why: 'A sign-in needs this page opened from your disk, or over https' }
      const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
      const state = base64url(crypto.getRandomValues(new Uint8Array(18)))
      const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
      const url = service.signIn.page + '?' + formOf(service.signIn.start(keys, { state, challenge }))
      return {
        ok: true, url,
        show: () => void (io.open || ((to) => window.open(to, '_blank', 'noopener,noreferrer')))(url),
        async finish(pasted) {
          const text = str(pasted).trim()
          const query = new URLSearchParams(text.includes('?') ? text.slice(text.indexOf('?') + 1).split('#')[0] : '')
          if (query.get('error')) return { refused: true, why: service.name + ' did not let this app in (' + query.get('error').slice(0, 80) + ').' }
          if (!query.get('code')) return { refused: true, why: 'Paste the address that the browser shows after you signed in.' }
          if (query.get('state') !== state) return { refused: true, why: 'That address belongs to another sign-in. Open the page once more, and paste what comes then.' }
          let got = {}
          const said = await talk(service, async (request, own) => {
            const { keep: tokens, ...rest } = await service.signIn.finish(request, own, { code: query.get('code'), verifier })
            got = isObj(tokens) ? tokens : {}
            return rest
          }, keys, undefined, null)
          if (said.ok) settle(service, { ...keys, ...got })
          return said
        },
      }
    },
    use(id) {
      const service = byId(id)
      if (keysOf(id)) settle(service, keysOf(id))
    },
    forget: (id) => keep(byId(id).id, null),
    of: current,
    async run(group, action, data, { before = () => true } = {}) {
      const service = current(group)
      if (!service) return { none: true }
      if (!Object.prototype.hasOwnProperty.call(service.actions, action)) throw new Error('the service "' + service.id + '" cannot "' + action + '"')
      return { ...(await talk(service, service.actions[action], keysOf(service.id), data, before, true)), service: service.name }
    },
    onChange(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}
