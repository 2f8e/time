// Interface state (docs/PARTS.md rule 8): the theme, the accent, and what the app adds, such as a filter. It is not content: it
// never goes through the store or into the file. It is remembered best-effort in localStorage under
// `<family>:ui:<docId>`, one entry per workspace, and everything works without it.
//
// A workspace that has no docId yet (a fresh file that was never changed) has nothing to be remembered under: its
// state lives in memory until the first change gives the workspace its id.
import { APP } from '../parts/app.js'
import { isAccent } from './accents.js'

/** The themes a person can choose; `system` follows the device. */
export const THEMES = Object.freeze(['system', 'light', 'dark'])

const PREFIX = APP.family + ':' + (APP.app === null ? '' : APP.app + ':') + 'ui:' // each app of a family remembers its own view of a workspace

/** window.localStorage, or null where the browser refuses it. */
export function browserStorage() {
  try {
    return window.localStorage || null
  } catch (err) {
    return null
  }
}

/**
 * The interface state of one page. `storage` is localStorage or anything with getItem and setItem, or null.
 * `usual`: the app's own keys with the values they start with. `never`: keys of those that are not remembered.
 * → { get(key), set(patch), subscribe(fn), use(docId) }
 *   get(key)       the value: `theme`, `accent` (accents.js), a key of `usual`, or any key a module has set
 *   set(patch)     change keys; listeners hear about it once, and only when a value really changed
 *   subscribe(fn)  fn(changedKeys) after every change; returns a function that ends the subscription
 *   use(docId)     follow a workspace: load what is remembered for it; when nothing is, keep the state as it is
 *                  and remember that. null: keep in memory only. Listeners hear about the keys that changed.
 */
export function createState(storage, { usual = {}, never = [] } = {}) {
  const DEFAULTS = Object.freeze({ theme: 'system', accent: 'plain', ...usual })
  let values = { ...DEFAULTS }
  let docId = null
  const listeners = new Set()

  function read(id) {
    if (!storage || !id) return null
    try {
      const found = JSON.parse(storage.getItem(PREFIX + id))
      return found && typeof found === 'object' && !Array.isArray(found) ? found : null
    } catch (err) {
      return null
    }
  }

  function save() {
    if (!storage || !docId) return
    const kept = {}
    for (const key of Object.keys(values)) if (!never.includes(key)) kept[key] = values[key]
    try {
      storage.setItem(PREFIX + docId, JSON.stringify(kept))
    } catch (err) {
      // storage is full or switched off: the state stays in memory
    }
  }

  function apply(next) {
    const changed = Object.keys(next).filter((key) => JSON.stringify(next[key]) !== JSON.stringify(values[key]))
    if (!changed.length) return changed
    values = { ...values, ...next }
    if (!THEMES.includes(values.theme)) values.theme = DEFAULTS.theme
    if (!isAccent(values.accent)) values.accent = DEFAULTS.accent
    for (const fn of Array.from(listeners)) {
      try {
        fn(changed)
      } catch (err) {
        console.warn(APP.name + ': an interface-state listener threw', err)
      }
    }
    return changed
  }

  return {
    get: (key) => values[key],
    set(patch) {
      if (apply(patch).length) save()
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    use(id) {
      if (id === docId) return
      docId = id || null
      const found = read(docId)
      if (found) apply({ ...DEFAULTS, ...found, ...Object.fromEntries(never.map((key) => [key, values[key]])) })
      else if (Object.keys(values).some((key) => values[key] !== DEFAULTS[key])) save() // nothing to remember yet: write nothing
    },
  }
}
