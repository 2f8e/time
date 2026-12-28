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
    if (!Array.isArray(one.fields) || !one.fields.some((field) => field.secret) || !one.fields.every((field) => str(field.id) && str(field.label))) wrong('needs fields, one of them secret')
    if (typeof one.check !== 'function' || !isObj(one.actions) || !Object.values(one.actions).every((fn) => typeof fn === 'function')) wrong('needs check() and its actions')
  }
  return list
}

/** A request that brought no answer to go by. */
class Unanswered extends Error {}

/** Takes the secrets out of whatever a service said. */
function hider(service, keys) {
  const secrets = service.fields.filter((field) => field.secret).map((field) => str(keys[field.id])).filter((text) => text.length > 3)
  const all = Array.from(new Set(secrets.flatMap((text) => [text, encodeURIComponent(text), JSON.stringify(text).slice(1, -1)]))).sort((a, b) => b.length - a.length)
  const hide = (x) => (typeof x === 'string' ? all.reduce((text, secret) => text.split(secret).join('\u2022\u2022\u2022'), x) : Array.isArray(x) ? x.map(hide) : isObj(x) ? Object.fromEntries(Object.entries(x).map(([name, value]) => [name, hide(value)])) : x)
  return hide
}

/**
 * `list`: what the app declares. `io` is for the tests: { fetch, storage, online() }.
 *
 *   list                     the services
 *   info(id)                 { ready, keys }: `keys` without the secret ones
 *   connect(id, values)      ask the service whether it takes them, then keep them. → as run()
 *   forget(id)
 *   of(group)                the service of that group that is connected, or null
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
  function keep(id, keys) {
    inMemory.delete(id)
    try {
      if (keys === null) storage().removeItem(KEY + id)
      else storage().setItem(KEY + id, JSON.stringify(keys))
    } catch (err) {
      if (keys !== null) inMemory.set(id, keys)
    }
    for (const fn of listeners) fn(id)
  }

  /** Let `fn(request, keys, data)` of a service talk to its hosts, and say what came of it. */
  async function talk(service, fn, keys, data, before) {
    const hide = hider(service, keys)
    let left = false // whether the request that does it has gone out
    let stopped = false

    /** `opts`: { host, method, json, headers, limit, harmless }. `harmless`: it changes nothing there, so its failing settles that nothing was done. */
    async function request(path, { host = service.hosts[0], method = 'POST', json, headers = {}, limit = ASK_MS, harmless = false } = {}) {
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
          headers: json === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
          body: json === undefined ? undefined : JSON.stringify(json),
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
      said = await fn(request, keys, data)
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

  /** What was typed, put right; the secrets that were left empty are the ones kept here. */
  function filled(service, values) {
    const old = keysOf(service.id) || {}
    return Object.fromEntries(service.fields.map(({ id, secret }) => [id, str(values[id]).trim() || (secret ? str(old[id]) : '')]))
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
      const keys = filled(service, values)
      const missing = service.fields.find((field) => field.required && !keys[field.id])
      if (missing) return { refused: true, field: missing.id, why: missing.required }
      const said = await talk(service, service.check, keys, undefined, null)
      if (said.ok) keep(id, keys)
      return said
    },
    forget: (id) => keep(byId(id).id, null),
    of: (group) => list.find((service) => service.group === group && keysOf(service.id)) || null,
    async run(group, action, data, { before = () => true } = {}) {
      const service = list.find((one) => one.group === group && keysOf(one.id))
      if (!service) return { none: true }
      if (!Object.prototype.hasOwnProperty.call(service.actions, action)) throw new Error('the service "' + service.id + '" cannot "' + action + '"')
      return { ...(await talk(service, service.actions[action], keysOf(service.id), data, before)), service: service.name }
    },
    onChange(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}
