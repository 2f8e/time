// Is there a newer version of this app? (docs/DECISIONS.md 45.) Asks GitHub for the latest release of UPDATE_REPO, and fetches
// the app of that release when the person wants it. Putting it into a file is file.updateApp()'s business.
//
// The file attached to a release cannot be read by a page (it comes without CORS headers), so the release workflow
// also commits it under the tag of the release (.github/workflows/release.yml), where raw.githubusercontent.com
// serves it to any page.
//
// A request says nothing about the workspace: no cookie, no referrer, no id. The check runs by itself a few seconds
// after the page has loaded and then twice a day, shared by all pages that share this browser's storage. The person
// can turn that off; a browser driven by a program only checks when it is turned on.
import { APP } from '../parts/app.js'
import { PlanfileError } from '../core/errors.js'
import { extractParts } from '../core/format.js'
import { HOME, LATEST, UPDATE_REPO, versionOf } from '../core/release.js'
import { compareVersions } from '../core/upgrade.js'

const FILES = 'https://raw.githubusercontent.com/' + UPDATE_REPO + '/'
/** Each app of a family has its own releases, so its own memory of them. */
const OWN = APP.family + ':' + (APP.app === null ? '' : APP.app + ':')
const KNOWN_KEY = OWN + 'update' // { at, version }: the last answer; `version` is null when there is no release
const AUTO_KEY = OWN + 'update-auto' // 'on' or 'off'
const PUT_KEY = OWN + 'update-put' // the version whose notice was put away
const EVERY_MS = 12 * 3600 * 1000
const FIRST_MS = 4000
const RETRY_MS = 30 * 60 * 1000
const ASK_MS = 20000
const FETCH_MS = 120000

/** How long to wait for the next check by itself. `at`: when an answer came last; `tried`: when one was asked for last. */
export function nextCheck(now, at, tried) {
  const since = at > now ? 0 : at // a clock that was set back does not put the check off for years
  return Math.min(EVERY_MS, Math.max(FIRST_MS, since + EVERY_MS - now, tried > 0 ? tried + RETRY_MS - now : 0))
}

/** `current`: the version this page runs. `changed()` is called when `info` has something new to say. */
export function createUpdates({ current, changed }) {
  let tried = 0
  let timer = 0
  let asking = null

  const read = (key) => {
    try {
      return window.localStorage.getItem(key)
    } catch (err) {
      return null
    }
  }
  const write = (key, value) => {
    try {
      window.localStorage.setItem(key, value)
    } catch (err) {
      // asked again next time
    }
  }
  /** What was found out last. Every file of this app shares that memory, so an app without a place for releases must not use it. */
  function parse(text) {
    if (UPDATE_REPO === null) return { at: 0, version: null }
    try {
      const value = JSON.parse(text)
      return { at: Number(value.at) || 0, version: versionOf('v' + value.version) }
    } catch (err) {
      return { at: 0, version: null }
    }
  }
  let known = parse(read(KNOWN_KEY))

  const isAuto = () => {
    if (UPDATE_REPO === null) return false
    const set = read(AUTO_KEY)
    return set === null ? !navigator.webdriver : set === 'on'
  }

  async function get(url, limit) {
    const giveUp = new AbortController()
    const wait = setTimeout(() => giveUp.abort(), limit)
    try {
      const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-cache', signal: giveUp.signal })
      return { status: res.status, ok: res.ok, text: await res.text() }
    } catch (err) {
      throw new PlanfileError('E_SERVER_DOWN', giveUp.signal.aborted ? 'GitHub did not answer in time' : 'GitHub could not be reached')
    } finally {
      clearTimeout(wait)
    }
  }

  async function ask() {
    if (UPDATE_REPO === null) throw new PlanfileError('E_STATE', 'this app has no releases')
    tried = Date.now()
    const res = await get(LATEST, ASK_MS)
    let version = null
    if (res.ok) {
      try {
        version = versionOf(JSON.parse(res.text).tag_name)
      } catch (err) {
        // no release this page understands
      }
    } else if (res.status !== 404) { // 404: there is no release yet
      throw new PlanfileError('E_SERVER_DOWN', res.status === 403 || res.status === 429 ? 'GitHub has had too many questions from this network; try again in an hour' : 'GitHub answered with an error (HTTP ' + res.status + ')')
    }
    known = { at: Date.now(), version }
    write(KNOWN_KEY, JSON.stringify(known))
    changed()
  }

  /** Ask now. Resolves with `info`; rejects with E_SERVER_DOWN. */
  function check() {
    if (asking === null) {
      asking = ask()
      const done = () => {
        asking = null
        schedule()
      }
      asking.then(done, done)
    }
    return asking.then(info)
  }

  function schedule() {
    clearTimeout(timer)
    if (!isAuto()) return
    timer = setTimeout(() => {
      known = parse(read(KNOWN_KEY)) // another page may have asked meanwhile
      changed()
      if (nextCheck(Date.now(), known.at, tried) > FIRST_MS) return schedule()
      if (navigator.onLine === false) {
        tried = Date.now()
        return schedule()
      }
      check().catch(() => {}) // a check nobody asked for fails in silence
    }, nextCheck(Date.now(), known.at, tried))
  }

  /** { current, version, newer, put, auto, at, none }: a new object on every read. `version`: the latest release known. `none`: this app has no releases. */
  function info() {
    const newer = known.version !== null && compareVersions(known.version, current) > 0
    return { current, version: known.version, newer, put: newer && read(PUT_KEY) === known.version, auto: isAuto(), at: known.at, none: UPDATE_REPO === null }
  }

  return {
    get info() {
      return info()
    },
    check,
    /** The file text of the latest release, which is what it says it is. */
    async load() {
      const { version } = known
      if (version === null) throw new PlanfileError('E_STATE', 'no release is known')
      const res = await get(FILES + 'v' + version + '/' + APP.file + '.html', FETCH_MS)
      if (!res.ok) throw new PlanfileError('E_SERVER_DOWN', 'GitHub did not hand out the file (HTTP ' + res.status + ')')
      const parts = extractParts(res.text)
      if (!parts || parts.app !== APP.app || parts.build.split('+')[0] !== version) throw new PlanfileError('E_NOT_PLANFILE', 'what came is not ' + APP.name + ' ' + version)
      return { version, build: parts.build, text: res.text }
    },
    /** Open a page of the project: 'notes' says what is new, in the latest version known or else in this one. */
    show: (what = 'notes') => void window.open(HOME + (what === 'home' ? '' : what === 'report' ? '/issues/new' : '/releases/tag/v' + (info().newer ? known.version : current)), '_blank', 'noopener,noreferrer'),
    putAway() {
      if (known.version !== null) write(PUT_KEY, known.version)
      changed()
    },
    setAuto(on) {
      write(AUTO_KEY, on ? 'on' : 'off')
      schedule()
      changed()
    },
    start: schedule,
  }
}
