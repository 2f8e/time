// The words of the file bar and the file menu (docs/PARTS.md): what the
// engine reports, said so that someone who has never heard of a file handle can follow it. Pure: no window, no
// document, nothing of the engine but the values it handed out, so every sentence a person can meet runs in Node
// and is tested there (tests/unit/m8-file.test.mjs).
//
// The file state the functions take is one plain object, `env`, which src/shell/filebar.js builds:
//   state, dirty, saving, fileName, lastSavedAt, error   the fields of planfile.file.status
//   frozen        the page was loaded with data of a newer schema (store.readonly): nothing can be changed
//   draft         planfile.file.draft, or null
//   canPick       the browser has showOpenFilePicker; canSavePick: it has showSaveFilePicker
//   reload        why a reload is asked for: 'newer-schema', 'app-updated', 'app-changed', or null
//   server        planfile.file.server: { at: { host, address, own, cloud } while the connected file is on a server, else
//                 null; offer: whether the server this page came from takes writes; host: that server; address;
//                 waits: why this page could not reach its file in the cloud when it was loaded, or null }
//   second        planfile.file.second: the second place the page saves into, or null
//   storageOff    the engine said `storage-unavailable`: some of the browser's storage failed (it does not say which)
//   update        planfile.updates.info: { version, newer, put, … }, or missing
//   skew          the payload of `clock-skew`, or null
//   problems, orphans, journal   how many quarantine entries, orphan records and journal entries there are
//   dismissed     the names of the notices the person has put away
//   now           the time in milliseconds
import { dueInfo } from './dates.js'
import { clip as clipText, closed } from './text.js'
import { APP } from '../parts/app.js'
import { COUNTED, FIELD_WORDS, NUMBERED, TRACED, TYPES, TYPE_WORDS, fieldDef } from '../core/registry.js'
import { compareVersions } from '../core/upgrade.js'

/**
 * A name from outside (a file's name, a title out of a file) as it goes into a sentence of this app. Such a name can
 * hold the marks that turn the direction of writing (U+202E, "right-to-left override", and its kin), and one left open
 * turns the words after the name too: a warning then reads backwards. The name is shown as it is; whatever it opened
 * and did not close is closed right after it. A name without such marks comes back untouched.
 */
export function closedName(name) {
  return closed(String(name))
}

const DAY_MS = 86400000
const quote = (s) => '\u201c' + closedName(s) + '\u201d'
/** `s` in at most `max` characters, the mark that it was cut included, cut between two characters as a reader sees them (text.js). */
function clip(s, max) {
  return clipText(s, max)
}
/** A table of words that is looked up with a name out of the data: it has no prototype, so `constructor` and `toString` are not in it. */
const words = (table) => Object.freeze(Object.assign(Object.create(null), table))

/**
 * A text as a toast says it. The sentences of this file end in a full stop, since most stand in a sheet or a banner;
 * a toast of one sentence carries none (several keep theirs).
 */
export function asToast(text) {
  const said = String(text || '')
  return /[.!?]\s/.test(said) ? said : said.replace(/\.$/, '')
}

/** Is the connected file on a server, and not the file this page was loaded from? Reloading this page then does not reload it. */
const isAway = (env) => !!(env.server && env.server.at && !env.server.at.own)
/** Does the page save into the file it was opened from, on this computer or on its server? The storages come second then. */
export const isAtHome = (env) => (env.state === 'linked' || env.state === 'error') && !isAway(env)
/** Is the workspace only in a storage, where this browser could save it into a file on this computer as well? (DECISIONS 58) */
const lacksHome = (env) => inCloud(env) && env.canPick === true && !env.frozen && (env.state === 'linked' || env.state === 'error' || env.state === 'needs-permission')
/** Is the connected file in Dropbox or Google Drive? */
const inCloud = (env) => !!(env.server && env.server.at && env.server.at.cloud)
/** Was the file in the cloud, which this page belongs to, out of reach when the page was loaded? */
const isWaiting = (env) => !!(env.server && env.server.waits) && !env.frozen && (env.state === 'unlinked' || env.state === 'unsupported')
/** Does the server this page came from offer to store it, while the page is connected to nothing? */
const isOffered = (env) => !!(env.server && env.server.offer && !env.server.at) && !env.frozen && (env.state === 'unlinked' || env.state === 'unsupported')

/** The name of the connected file as every sentence says it: on a server, with the server's name. */
export function placeName(name, server) {
  return name && server && server.at ? closedName(name) + ' on ' + server.at.host : name
}

/** The file of the second place (planfile.file.second), in the same words. */
export function secondName(second) {
  return closedName(second.name) + ' on ' + second.host
}

/** A file's name inside a toast: in curly quotes, as every name is there; `fallback` (unquoted) when it has none. */
export function fileWords(name, fallback = 'the file') {
  return name ? quote(name) : fallback
}

/** `n` of something: count(1, 'card') is "1 card", count(2, 'entry', 'entries') is "2 entries". */
export function count(n, one, many) {
  return n + ' ' + (n === 1 ? one : many === undefined ? one + 's' : many)
}

/** How long ago `iso` was at the time `now` (ms), in words: "just now", "2 minutes ago", "3 hours ago", "5 days ago". */
export function ago(iso, now) {
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return ''
  const s = Math.max(0, Math.round((now - then) / 1000))
  if (s < 10) return 'just now'
  if (s < 60) return 'less than a minute ago'
  const m = Math.floor(s / 60)
  if (m < 60) return count(m, 'minute') + ' ago'
  const hrs = Math.floor(m / 60)
  if (hrs < 24) return count(hrs, 'hour') + ' ago'
  const days = Math.floor(hrs / 24)
  return days === 1 ? 'yesterday' : days + ' days ago'
}

/** The moment `iso` as a clock time when it is today (at `now`), else as a date with the time. '' when unreadable. */
export function moment(iso, now) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (date.toDateString() === new Date(now).toDateString()) return time
  const opts = { month: 'short', day: 'numeric' }
  if (date.getFullYear() !== new Date(now).getFullYear()) opts.year = 'numeric'
  return date.toLocaleDateString(undefined, opts) + ', ' + time
}

/**
 * A moment (milliseconds) for people: "Dec 24, 2026, 9:30 AM", in the words of the
 * device.
 */
export function stampWords(ms) {
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/**
 * The value of a time field in words, or null when it is not a time: an instant (`doneAt`, `archivedAt`) as
 * stampWords says it, a calendar day with or without a time of day (`due`, `start`) as a day. → { text, exact, datetime }: `exact` is the same moment to the second, with the day of the week and the time
 * zone, for a tooltip; `datetime` is what a <time> element carries.
 */
export function timeWords(kind, value) {
  if (typeof value !== 'string') return null
  if (kind === 'instant') {
    const ms = Date.parse(value)
    if (Number.isNaN(ms)) return null
    return { text: stampWords(ms), exact: new Date(ms).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'long' }), datetime: new Date(ms).toISOString() }
  }
  const info = kind === 'date' ? dueInfo(value, false, 0) : null
  if (!info || Number.isNaN(info.date.getTime())) return null
  const day = { month: 'short', day: 'numeric', year: 'numeric' }
  const time = info.timed ? { hour: 'numeric', minute: '2-digit' } : {}
  // A year below 1000 is written with four digits ("Dec 27, 0026"), as the dates of a card are: "Dec 27, 26" reads as 2026.
  const early = info.date.getFullYear() < 1000
  const say = (opts) => {
    const format = new Intl.DateTimeFormat(undefined, opts)
    return early ? format.formatToParts(info.date).map((part) => (part.type === 'year' ? part.value.padStart(4, '0') : part.value)).join('') : format.format(info.date)
  }
  return { text: say({ ...day, ...time }), exact: say({ weekday: 'long', ...day, month: 'long', ...time }), datetime: value }
}

/** A number of characters as a size a person knows: "840 characters", "12 KB", "3.4 MB". */
export function sizeWords(chars) {
  const n = Number(chars) || 0
  if (n < 1000) return count(n, 'character')
  if (n < 1000000) return Math.round(n / 1000) + ' KB'
  return (Math.round(n / 100000) / 10).toLocaleString('en') + ' MB'
}

/** A build id (`0.1.0+85a9719fcbb2`) as words: "version 0.1.0 (build 85a9719fcbb2)". */
export function buildWords(build) {
  const text = String(build || '')
  const plus = text.indexOf('+')
  if (!text) return 'an unknown version'
  return plus < 0 ? 'version ' + text : 'version ' + text.slice(0, plus) + ' (build ' + text.slice(plus + 1) + ')'
}

/** How a picked app compares with the one already there: 'newer', 'older', 'same', or 'rebuilt' (the same version, built again). */
export function compareBuilds(picked, known) {
  const order = compareVersions(picked, known)
  if (order !== 0) return order > 0 ? 'newer' : 'older'
  return String(picked) === String(known) ? 'same' : 'rebuilt' // another build of the same version
}

// ---- the chip ----

/** The chip in the top bar: [icon, label, tooltip] for a status. */
export function chipWords(st, now) {
  const name = closedName(st.fileName || 'the file')
  switch (st.state) {
    case 'linked':
      if (st.saving) return ['sync', 'Saving\u2026', 'Saving into ' + name]
      if (st.dirty) return ['dot', 'Unsaved changes', 'Changes are about to be saved into ' + name]
      return ['saved', 'Saved', 'Everything is saved in ' + name + (st.lastSavedAt ? ' (last saved ' + moment(st.lastSavedAt, now) + ')' : '')]
    case 'needs-permission':
      if (st.server && st.server.at) return ['lock', 'Saving paused', 'The server wants you to sign in before it takes ' + name]
      return ['lock', 'Saving paused', 'The browser needs your permission to save into ' + name]
    case 'error':
      return ['warn', 'Could not save', 'The last save into ' + name + ' failed']
    case 'conflict':
      return ['warn', 'Not saving', name + ' cannot be used right now']
    case 'readonly-newer':
      return ['lock', 'Read-only', 'This file was saved by a newer ' + APP.name]
    case 'unsupported':
      return ['warn', 'Not saved to file', 'This browser cannot save into the file']
    default:
      return ['file', 'Not saved to file', 'This page is not connected to its file yet']
  }
}

/** How the second place stands, for its row in Settings. */
export function secondWords(second, now) {
  const when = second.savedAt ? ago(second.savedAt, now) : ''
  switch (second.state) {
    case 'saved':
      return 'Also saved here' + (when ? ', ' + when : '')
    case 'signin':
      return 'Also saved here, but it wants you to sign in again' + (when ? '. Up to date ' + when : '')
    case 'paused':
      return 'Not saved here right now: it needs you' + (when ? '. Up to date ' + when : '')
    case 'error':
      return 'Also saved here, but it could not be reached' + (when ? '. Up to date ' + when : '') + '. ' + APP.name + ' keeps trying'
    default:
      return 'Also saved here. The latest changes follow in a moment'
  }
}

/** So many of what a person counts by in this app: "2 cards". */
export function countMine(n) {
  const said = COUNTED.length ? TYPE_WORDS[COUNTED[0]] : { one: 'entry', many: 'entries' }
  return count(n, said.one, said.many)
}

/** E_STALE: what the file holds that is not here any more. `info`: { entries, cards } of the error. */
export function staleWords(info) {
  const { cards = 0, entries = 0 } = info || {}
  const one = (cards || entries) === 1
  const what = cards ? countMine(cards) : count(entries, 'entry', 'entries')
  return what + ' in that file ' + (one ? 'is' : 'are') + ' not here. ' + (one ? 'It is' : 'They are') + ' old, and the file was away for so long that ' + APP.name + ' cannot tell whether ' + (one ? 'it was' : 'they were') + ' deleted here in the meantime.'
}

// ---- errors ----

/** What an error means whatever was being done. A function gets the error's own message. */
const BY_CODE = {
  E_NOT_PLANFILE: 'That is not a ' + APP.name + ' file.',
  E_NEWER_SCHEMA: 'That file was saved by a newer ' + APP.name + ' than this page runs.',
  E_MIGRATION: 'That file was saved by a ' + APP.name + ' too old for this page to read.',
  E_DIFFERENT_DOC: 'That file holds a different workspace.',
  E_STALE: 'That file was away for so long that it may hold ' + (COUNTED.length ? TYPE_WORDS[COUNTED[0]].many : 'entries') + ' which were deleted here since.',
  E_VALIDATION: (m) => APP.name + ' could not accept that' + (m ? ': ' + m + '.' : '.'),
  E_NOT_FOUND: 'That is no longer there: it was deleted or changed in the meantime.',
  E_REQUIRED: (m) => 'Something that is needed was left empty' + (m ? ' (' + m + ').' : '.'),
  E_REF: 'That points at something that no longer exists: it was deleted in the meantime.',
  E_EXISTS: 'That is already there.',
  E_READONLY: 'This workspace is read-only here, so nothing was changed.',
  E_STATE: (m) => 'That is not possible right now' + (m ? ': ' + m + '.' : '.'),
  E_ORDER: APP.name + ' could not work out the new position. Try the move again.',
  E_SERIALIZE: APP.name + ' stopped before writing: the file it was about to write did not pass its own check. Nothing was written and your changes are kept in this browser. Download a copy to be safe.',
  E_OLDER_BUILD: 'The file you picked carries an older ' + APP.name + ' than the one this file already has, so nothing was changed.',
  NotAllowedError: 'The browser did not give permission.',
  SecurityError: 'The browser did not give permission.',
  NotFoundError: 'The file is no longer where it was: it was moved, renamed or deleted.',
  NotReadableError: 'The file could not be read. Another program may have it open.',
  QuotaExceededError: 'There is no room left to write the file: the disk is full.',
  NoModificationAllowedError: 'The file cannot be changed: it is write-protected, or another program has it locked.',
  E_SERVER_AUTH: 'The server wants you to sign in, or did not accept the user name and password.',
  E_SERVER_REFUSED: 'The server does not allow this page to store the file there. Its WebDAV settings decide that.',
  E_SERVER_GONE: 'The server has no file at that address: it was moved, renamed or deleted, or the address is mistyped.',
  E_SERVER_MOVED: 'The file on the server was changed by somebody else at that very moment. Try again.',
  E_SERVER_FULL: 'The server has no room left for the file, or does not take files of this size.',
  E_SERVER_DOWN: 'The server could not be reached, or cannot do that right now.',
  E_SERVER_CARELESS: 'This storage does not notice when two devices save at the same time, so work could be lost.',
  E_SERVER_TAG: 'The server does not tell this page which version of the file it has, so saving there would not be safe. Its CORS settings have to expose a strong ETag.',
  InvalidStateError: 'The file changed while ' + APP.name + ' was working with it. Try again.',
  InvalidModificationError: 'The file changed while ' + APP.name + ' was working with it. Try again.',
}

const SAME_FILE = ' Pick the file this page was opened from.'

/** The engine's own words as a sentence. */
const sentence = (m) => (m ? m.charAt(0).toUpperCase() + m.slice(1) + '.' : 'That did not work.')

/** What an error means for one thing a person asked for; whatever is not here is said by BY_CODE. */
const BY_OP = {
  connect: {
    E_DIFFERENT_DOC: 'That file holds a different workspace.' + SAME_FILE + ' To switch to the other workspace, use \u201cOpen another file\u2026\u201d.',
    E_NOT_PLANFILE: 'That file is not a ' + APP.name + ' file.' + SAME_FILE,
    E_NEWER_SCHEMA: 'That file was saved by a newer ' + APP.name + ' than this page runs. Open that file itself to work on it.',
    NotAllowedError: 'The browser did not allow saving into that file, so nothing was changed. This page still saves where it did before.',
    E_STATE: 'This browser cannot open files for saving. Use \u201cDownload a copy\u201d, or open the file in Chrome or Edge.',
  },
  allow: {
    NotAllowedError: (m) => 'Could not allow saving: the browser did not give permission. Click \u201cAllow saving\u201d again and answer Allow when it asks.' + (m ? ' (' + m + ')' : ''),
    SecurityError: (m) => 'Could not allow saving: the browser did not give permission. Click \u201cAllow saving\u201d again and answer Allow when it asks.' + (m ? ' (' + m + ')' : ''),
    E_DIFFERENT_DOC: 'The file is no longer what this page was opened with: it was changed or replaced in the meantime. Use \u201cConnect file\u2026\u201d and pick it again; if it still holds this workspace, the two are merged.',
    E_NOT_PLANFILE: 'The file no longer holds a ' + APP.name + ' workspace. Use \u201cConnect file\u2026\u201d to pick the right one, or \u201cSave as\u2026\u201d to write a new one.',
    E_NEWER_SCHEMA: 'A newer ' + APP.name + ' has saved into the file in the meantime. Reload this page to carry on.',
    E_STATE: 'No file is waiting for permission any more.',
  },
  server: {
    E_DIFFERENT_DOC: 'The file at that address holds a different workspace.',
    E_NOT_PLANFILE: 'The address answers, but not with a ' + APP.name + ' file.',
    E_NEWER_SCHEMA: 'That file was saved by a newer ' + APP.name + ' than this page runs. Open its address itself to work on it.',
    E_VALIDATION: (m) => (m ? m.charAt(0).toUpperCase() + m.slice(1) + '.' : 'That address cannot be used.'),
    E_SERVER_GONE: 'There is no file at that address yet.',
    E_SERVER_MOVED: 'There is a file at that address already, so nothing was written.',
    E_SERVER_DOWN: 'The server could not be reached. Check the address. If it is right, the server may not allow pages from elsewhere: that is its CORS setting.',
  },
  cloud: {
    E_DIFFERENT_DOC: 'That file holds a different workspace.',
    E_NOT_PLANFILE: 'That file is not a ' + APP.name + ' file.',
    E_NEWER_SCHEMA: 'That file was saved by a newer ' + APP.name + ' than this page runs. Download it and open it itself to work on it.',
    E_VALIDATION: sentence,
    E_STATE: 'This browser does not let the page keep anything, so the sign-in would be lost at once.',
    E_SERVER_AUTH: sentence,
    E_SERVER_REFUSED: sentence,
    E_SERVER_GONE: 'The file is no longer there: it was moved to the trash or deleted, or this app may not see it.',
    E_SERVER_MOVED: 'The file was changed by another device at that very moment. Try again.',
    E_SERVER_FULL: 'There is no room left in that account.',
    E_SERVER_DOWN: 'The service could not be reached, or cannot do that right now.',
  },
  save: {
    E_READONLY: 'Nothing was saved: this page can only read the file. Reload it to carry on.',
  },
  saveAs: {
    NotAllowedError: 'The browser did not allow writing that file, so nothing was saved there. This page still saves where it did before.',
    SecurityError: 'The browser did not allow writing that file, so nothing was saved there. This page still saves where it did before.',
    E_STATE: 'This browser cannot save into a file you choose. Use \u201cDownload a copy\u201d instead.',
  },
  open: {
    E_NOT_PLANFILE: 'That file is not a ' + APP.name + ' file, so it was not opened. This page is as it was.',
    E_NEWER_SCHEMA: 'That file was saved by a newer ' + APP.name + ' than this page runs, so it was not opened here. Open that file itself: it carries its own, newer app.',
    E_MIGRATION: 'That file was saved by a ' + APP.name + ' too old for this page to read, so it was not opened.',
    E_STATE: 'This browser cannot open files directly. Open the other file itself, in a new tab.',
  },
  create: {
    E_VALIDATION: 'That name cannot be used.',
    NotAllowedError: 'The browser did not allow writing that file, so no workspace was made. This page is as it was.',
    SecurityError: 'The browser did not allow writing that file, so no workspace was made. This page is as it was.',
  },
  download: {
    E_READONLY: 'A copy cannot be made from this page. The file on your disk is the complete copy.',
  },
  overwrite: {
    E_STATE: 'No file is connected, so there is nothing to overwrite.',
  },
  merge: {
    E_DIFFERENT_DOC: 'That file holds a different workspace, so there is nothing to merge. Only copies of this workspace can be merged into it.',
    E_NOT_PLANFILE: 'That is not a ' + APP.name + ' file, so nothing was merged.',
    E_NEWER_SCHEMA: 'That file was saved by a newer ' + APP.name + ' than this page runs, so it cannot be merged here. Update the app in this file first, or merge the other way round: open that file and merge this one into it.',
    E_MIGRATION: 'That file was saved by a ' + APP.name + ' too old for this page to read, so nothing was merged.',
    E_VALIDATION: 'That file could not be read as text, so nothing was merged.',
  },
  snapshot: {
    E_NOT_FOUND: 'That copy is no longer kept: ' + APP.name + ' keeps the newest 20 and lets older ones go.',
    E_DIFFERENT_DOC: 'That copy belongs to a different workspace, so it was not restored.',
    E_STATE: 'That copy does not fit this workspace any more, so it was not restored. Nothing was changed.',
    E_NOT_PLANFILE: 'That copy is not a readable workspace: it is what an unreadable file held before it was overwritten. Nothing was restored.',
    E_NEWER_SCHEMA: 'That copy was kept by a newer ' + APP.name + ' than this page runs, so it cannot be restored here.',
    E_MIGRATION: 'That copy was kept by a ' + APP.name + ' too old for this page to read, so it was not restored.',
    E_READONLY: 'Nothing was restored: this page can only show this workspace.',
  },
  release: {
    E_NOT_PLANFILE: 'What GitHub handed out is not that version of ' + APP.name + ', so it was not used. Nothing was changed.',
    E_SERVER_DOWN: sentence,
  },
  update: {
    E_NOT_PLANFILE: 'That is not a ' + APP.name + ' file, so there is no app in it to take. Nothing was changed.',
    E_NEWER_SCHEMA: 'The app in the file you picked is too old for the data in this workspace. Nothing was changed; pick a newer ' + APP.name + ' file.',
    E_OLDER_BUILD: 'Nothing was changed: the file you picked carries an older ' + APP.name + ' than the one this file already has. ' + APP.name + ' never puts an older app into a file.',
    E_STATE: 'The app can only be updated while this page is connected to its file and the file can be written. Nothing was changed.',
    E_READONLY: 'Nothing was changed: this page can only read the file. Reload it first.',
  },
  draft: {
    E_STATE: 'Those unsaved changes are no longer waiting: they were restored or discarded already.',
  },
  bring: {
    E_NOT_FOUND: 'That can no longer be brought back: it has been removed from the file for good.',
  },
}

/**
 * An error in words for the person who caused it. `op` names what was being done (a key of BY_OP, or anything
 * else). → a sentence; null when the error is no failure (a picker that was closed); '' when the code is unknown,
 * which leaves the caller with the engine's own message.
 */
export function errorWords(err, op) {
  if (!err) return ''
  if (err.name === 'AbortError') return null
  const code = typeof err.code === 'string' ? err.code : err.name
  const own = BY_OP[op] && BY_OP[op][code]
  const said = own !== undefined ? own : BY_CODE[code]
  if (said === undefined) return ''
  return typeof said === 'function' ? said(err.message ? String(err.message) : '') : said
}

/** Why the last save failed, for the banner and the menu, from `status.error`: a sentence, or the engine's words. */
export function saveFailure(error, server) {
  if (!error) return ''
  const said = errorWords({ code: error.code, message: error.message }, server && server.at && server.at.cloud ? 'cloud' : 'status')
  return said || (error.message ? clip(String(error.message), 200) : '')
}

// ---- the status block of the file menu ----

/**
 * What Ctrl+S does: the one step that stands between the page and a saved file, where one step is all that is
 * missing. → the key of the file bar's own action: 'retry' ("Save now": a connected file, also after a save that
 * failed), 'connect' ("Connect file": no file yet, as any program answers Save with "Save as" then), 'allow'
 * ("Allow saving": the browser wants its OK), 'server' ("Save to the server": the page came from one that takes it); '' where a key can do nothing, and saveKeyWords() says why.
 */
export function saveKeyDoes(env) {
  if (env.frozen) return ''
  if (isWaiting(env)) return 'again'
  if (isOffered(env)) return 'server'
  switch (env.state) {
    case 'linked':
    case 'error':
      return 'retry'
    case 'unlinked':
      return 'connect'
    case 'needs-permission':
      return 'allow'
    default:
      return ''
  }
}

/** Ctrl+S where a key can do nothing: what a note says to do. '' where saveKeyDoes() names an action. */
export function saveKeyWords(env) {
  if (saveKeyDoes(env)) return ''
  if (env.frozen) return 'This workspace is read-only here, so there is nothing to save'
  switch (env.state) {
    case 'readonly-newer':
      return 'Saving has stopped. Reload to carry on with the newer app.'
    case 'unsupported':
      return 'This browser cannot save into the file. Use \u201cDownload a copy\u201d instead.'
    default: // a file that holds another workspace, and whatever state may be added later
      return 'Nothing can be saved into the file right now. The file menu says why.'
  }
}

const OFFERED = (env) => (env.dirty ? 'Your changes are not in a file yet. ' : 'Nothing is being saved into a file yet. ') + 'This page came from ' + env.server.host + ', which can store it: with \u201cSave to the server\u201d every change goes into the file there.'

/** Why this page is not connected to its file in the cloud, and what becomes of the work meanwhile. */
function waitWords(env) {
  const why = errorWords(env.server.waits, 'cloud') || ''
  return (why ? why + ' ' : '') + (env.storageOff ? 'Changes made now are not in a file.' : 'Changes made now are kept in this browser, and are merged into the file once it is reached.') + ' This page may show an older state than the file has.'
}

/** The state of the file in words: { tone: 'ok' | 'busy' | 'warn' | 'bad', icon, title, text }. */
export function statusWords(env) {
  const name = closedName(env.fileName || 'the file')
  const safe = !env.storageOff // with storage refused, nothing is promised about what this browser keeps
  const kept = env.dirty && safe ? ' Your latest changes are kept in this browser meanwhile.' : ''
  if (env.frozen) {
    return {
      tone: 'warn', icon: 'lock', title: 'Read-only',
      text: 'This file was saved by a newer ' + APP.name + ' than the app it carries, so this page can show it but cannot change, save or copy anything. To work on it, open a ' + APP.name + ' file that has the newer app, choose \u201cOpen another file\u2026\u201d there and pick this file; Settings, \u201cAbout and updates\u201d, then brings this file up to date.',
    }
  }
  if (isWaiting(env)) return { tone: 'warn', icon: 'cloud', title: 'The file in the cloud was not reached', text: waitWords(env) }
  switch (env.state) {
    case 'linked':
      if (env.saving) return { tone: 'busy', icon: 'sync', title: name, text: 'Saving your changes into this file\u2026' }
      if (env.dirty) return { tone: 'busy', icon: 'dot', title: name, text: 'Your latest changes are saved into this file in a moment.' }
      return {
        tone: 'ok', icon: 'saved', title: name,
        text: (env.lastSavedAt ? 'Saved ' + ago(env.lastSavedAt, env.now) + '.' : 'Everything is in this file.') + ' Every change is saved into it as you work.',
      }
    case 'needs-permission':
      if (env.server && env.server.at) return { tone: 'warn', icon: 'lock', title: name + ': saving is paused', text: 'The server wants you to sign in before ' + APP.name + ' may save into this file. Choose \u201cSign in\u2026\u201d.' + kept }
      return { tone: 'warn', icon: 'lock', title: name + ': saving is paused', text: 'The browser wants your OK before ' + APP.name + ' may save into this file. Choose \u201cAllow saving\u201d and answer Allow.' + kept }
    case 'error': {
      const why = saveFailure(env.error, env.server)
      return { tone: 'bad', icon: 'warn', title: name + ': the last save failed', text: (why ? why + ' ' : '') + 'The file still holds what it held before. ' + (safe ? 'Your changes are kept in this browser and ' + APP.name + ' keeps trying; ' : APP.name + ' keeps trying; ') + '\u201cSave now\u201d tries at once.' }
    }
    case 'conflict':
      if (env.error && env.error.code === 'E_DIFFERENT_DOC') {
        return { tone: 'bad', icon: 'warn', title: name + ' now holds a different workspace', text: 'Nothing is saved into it.' + kept + ' If the file was swapped by mistake, put the right one back and ' + APP.name + ' carries on by itself. Or keep working in a new file with \u201cSave as\u2026\u201d, or replace what the file holds with \u201cOverwrite\u2026\u201d.' }
      }
      return { tone: 'bad', icon: 'warn', title: name + ' cannot be read right now', text: 'It may be half-written or damaged, so nothing is saved into it.' + kept + ' ' + APP.name + ' keeps looking and carries on by itself once the file is readable. Or keep working in a new file with \u201cSave as\u2026\u201d, or replace what the file holds with \u201cOverwrite\u2026\u201d.' }
    case 'readonly-newer':
      if (inCloud(env)) return { tone: 'warn', icon: 'lock', title: name + ': saving has stopped', text: 'A newer ' + APP.name + ' has saved into this file, and this page is too old to save after it. Download the file from ' + env.server.at.host + ' and open it to carry on with the newer app' + (env.dirty ? '. Download a copy of this page first: your latest changes can be merged there.' : '.') }
      if (isAway(env)) return { tone: 'warn', icon: 'lock', title: name + ': saving has stopped', text: 'A newer ' + APP.name + ' has saved into this file, and this page is too old to save after it. Open the file at its own address to carry on with the newer app: ' + env.server.at.address + (env.dirty ? '. Download a copy of this page first: your latest changes can be merged there.' : '.') }
      return { tone: 'warn', icon: 'lock', title: name + ': saving has stopped', text: 'A newer ' + APP.name + ' has saved into this file, and this page is too old to save after it. Reload to carry on with the newer app.' + (!env.dirty ? '' : safe ? ' Your latest changes are kept in this browser and are offered again after the reload.' : ' Download a copy before you reload: this browser may not keep your latest changes.') }
    case 'unsupported':
      if (isOffered(env)) return { tone: 'warn', icon: 'file', title: 'Not connected to a file', text: OFFERED(env) }
      return { tone: 'warn', icon: 'warn', title: 'This browser cannot save into the file', text: (env.dirty ? (safe ? 'Your changes are kept in this browser only. ' : 'Your changes are not in a file. ') : '') + 'Use \u201cDownload a copy\u201d to get a file with everything in it, or open the file in Chrome or Edge on a computer, where every change is saved by itself.' }
    default:
      if (isOffered(env)) return { tone: 'warn', icon: 'file', title: 'Not connected to a file', text: OFFERED(env) }
      return { tone: 'warn', icon: 'file', title: 'Not connected to a file', text: (env.dirty ? (safe ? 'Your changes are kept in this browser only, not in a file. ' : 'Your changes are not in a file. ') : 'Nothing is being saved into a file yet. ') + 'Choose \u201cConnect file\u2026\u201d and pick the file this page was opened from; from then on every change is saved into it.' }
  }
}

// ---- the rows of the file menu ----

const WHY_FROZEN = 'Not possible here: this page can only show this workspace, because it was saved by a newer ' + APP.name + ' than the app in this file.'
const WHY_STALE = 'Not possible until this page is reloaded: a newer ' + APP.name + ' has saved into the file.'
const WHY_NO_PICKER = 'This browser cannot open or save files directly. Chrome and Edge on a computer can.'

/** Why the app in the file cannot be replaced in this state, as a sentence; null when it can. */
export function whyNoUpdate(env) {
  const st = env.state
  if (env.frozen === true) return 'Not possible from this page, which cannot write into the file. Open this file from a ' + APP.name + ' file that has the newer app, and update it from there.'
  if (st === 'readonly-newer') return WHY_STALE
  if (inCloud(env)) return 'This page is not the file in ' + env.server.at.host + ', so it cannot replace the app in it. Update the file this page was opened from.'
  if (isAway(env)) return 'This page is not the file on the server. Open the file at its own address and update the app there.'
  if (st === 'unsupported') return 'This browser cannot save into the file, so it cannot put a newer app into it. Chrome and Edge on a computer can.'
  if (st === 'conflict') return closedName(env.fileName || 'the file') + ' cannot be used right now, so the app in it cannot be replaced.'
  if (st !== 'linked' && st !== 'error') return 'Connect the file first: the newer app is put into the file itself.'
  return null
}

/**
 * What stands between this page and a newer app in the file on this computer, where one click takes it away:
 * 'connect' (the file has to be picked), 'allow' (the browser wants its OK), or ''.
 */
export function updateNeeds(env) {
  if (env.frozen || !env.canPick || !whyNoUpdate(env)) return ''
  if (lacksHome(env) || env.state === 'unlinked') return 'connect'
  return env.state === 'needs-permission' && !(env.server && env.server.at) ? 'allow' : ''
}

/** One storage at a time goes with the file on this computer. `stays`: the name of that one. What the page saves into besides it, or ''. */
const dropped = (env, stays) => (env.second && env.second.host !== stays ? ' ' + env.second.host + ', the second place until now, is not: it is one storage at a time.' : '')

/** That, as sentences for the page "About and updates". */
export function updateNeedsWords(env) {
  if (updateNeeds(env) === 'allow') return 'The browser asks for your OK to save into ' + closedName(env.fileName || 'the file') + ' first. Then the newer app goes into it.'
  return 'Choose the file you opened this page from. The newer app goes into it, and your work with it' + (lacksHome(env) ? '. From then on every change is saved into that file first, and ' + env.server.at.host + ' is kept in step with it.' + dropped(env, env.server.at.host) : '.')
}

/**
 * The rows of the file menu for a file state, in order: [{ id, label, icon, hint, off }].
 * `off` is null when the engine accepts the action now, else the sentence that says why it does not: such a row
 * is shown dimmed and says so. A row that makes no sense in a state (Save now without a file) is left out.
 */
export function menuRows(env) {
  const st = env.state
  const frozen = env.frozen === true
  const stale = st === 'readonly-newer' && !frozen
  const name = closedName(env.fileName || 'the file')
  const shut = frozen ? WHY_FROZEN : stale ? WHY_STALE : null
  const rows = []
  const row = (id, label, icon, off, extra) => rows.push({ id, label, icon, hint: '', off: off || null, ...extra })

  if (env.reload || stale) row('reload', 'Reload this page', 'sync', null)
  if (st === 'linked' || st === 'error') row('save', 'Save now', 'saved', null, { hint: 'Ctrl+S' })
  const at = env.server ? env.server.at : null
  if (st === 'needs-permission') row('allow', at ? 'Sign in to ' + at.host + '\u2026' : 'Allow saving into ' + name, 'lock', null)
  if (st === 'unlinked' || st === 'unsupported' || frozen) row('connect', 'Connect file\u2026', 'link', frozen ? WHY_FROZEN : env.canPick ? null : WHY_NO_PICKER)
  else if (st === 'needs-permission' || st === 'conflict') row('connect', 'Connect a different file\u2026', 'link', env.canPick ? null : WHY_NO_PICKER)
  if (lacksHome(env) && st !== 'needs-permission') row('connect', 'Save into a file on this computer\u2026', 'file', null)
  row('save-as', 'Save as\u2026', 'copy', shut || (env.canSavePick ? null : WHY_NO_PICKER + ' Use \u201cDownload a copy\u201d instead.'))
  row('open', 'Open another file\u2026', 'folder', shut || (env.canPick ? null : WHY_NO_PICKER + ' Open the other file itself, in a new tab.'))
  row('create', 'New workspace\u2026', 'plus', shut)
  row('connections', 'Connections\u2026', 'cloud', shut)
  if (at) row('leave', 'Stop saving to ' + at.host, 'x', null)
  else if (isWaiting(env)) row('leave', 'Stop using the file in the cloud', 'x', null)
  row('download', 'Download a copy', 'download', frozen ? 'A copy cannot be made from this page. The file on your disk is the complete copy.' : null)
  if (st === 'conflict') row('overwrite', 'Overwrite ' + name + '\u2026', 'warn', null)

  row('merge', 'Merge another file\u2026', 'merge', frozen ? WHY_FROZEN : null)
  return rows
}

// ---- notices: the banners under the top bar, most urgent first ----

/**
 * Everything about the file a person should be told now, most urgent first:
 * [{ name, kind: 'warn' | 'info', icon, title, text, actions: [key] }]. The order:
 *   1 reload      a newer Planfile saved into the file: saving has stopped
 *   2 conflict, error, permission   the connected file is not being saved into
 *     second      the second place needs the person, or was out of reach for a day
 *     local       the workspace is only in a storage, not in a file on this computer
 *   3 readonly    the page can only show the workspace
 *   4 connect, unsupported   there is no file to save into
 *   5 storage     the browser keeps no safety copies
 *   6 draft       unsaved changes of an earlier session wait for a decision
 *   7 update      there is a newer Planfile; or reload: the app in the file was replaced: a reload runs it
 *   8 problems    entries the app could not read, records that lost their place
 *   9 skew        the file holds changes dated in the future
 * A notice that was put away (`env.dismissed`) is left out; `all: true` keeps those too, marked `put: true`.
 */
export function notices(env, { all = false } = {}) {
  const out = []
  const name = closedName(env.fileName || 'the file')
  const st = env.state
  const frozen = env.frozen === true
  const put = new Set(env.dismissed || [])
  const kept = !env.storageOff // with storage refused, no notice promises that this browser keeps anything
  const add = (key, kind, icon, title, text, actions) => {
    if (put.has(key) && !all) return
    out.push({ name: key, kind, icon, title, text, actions, put: put.has(key) })
  }
  // One reload notice at most: a file that became newer outranks an app that was merely replaced.
  const newer = (st === 'readonly-newer' && !frozen) || env.reload === 'newer-schema'
  if (newer && inCloud(env)) add('reload', 'warn', 'warn', 'A newer ' + APP.name + ' changed the file in ' + env.server.at.host + '.', 'Saving has stopped. Download that file and open it to carry on.', ['download', 'options'])
  else if (newer && isAway(env)) add('reload', 'warn', 'warn', 'A newer ' + APP.name + ' changed the file on the server.', 'Saving has stopped. Open the file at its own address to carry on.', ['download', 'options'])
  else if (newer && (kept || !env.dirty)) add('reload', 'warn', 'warn', 'A newer ' + APP.name + ' changed this file.', kept ? 'Saving has stopped. Reload to carry on; your latest changes are kept in this browser.' : 'Saving has stopped. Reload to carry on.', ['reload'])
  else if (newer) add('reload', 'warn', 'warn', 'A newer ' + APP.name + ' changed this file.', 'Saving has stopped. Download a copy before you reload: this browser may not keep your latest changes.', ['download', 'reload'])
  if (st === 'conflict') {
    const other = env.error && env.error.code === 'E_DIFFERENT_DOC'
    add('conflict', 'warn', 'warn', other ? name + ' now holds a different workspace.' : name + ' cannot be read right now.', kept ? 'Nothing is saved into it. Your changes are kept in this browser.' : 'Nothing is saved into it. Download a copy to keep your changes.', ['download', 'options'])
  } else if (st === 'error') {
    const why = saveFailure(env.error, env.server)
    add('error', 'warn', 'warn', 'Could not save into ' + name + '.', (why ? why + ' ' : '') + (kept ? 'Your changes are kept in this browser, and ' + APP.name + ' keeps trying.' : APP.name + ' keeps trying.'), ['retry'])
  } else if (st === 'needs-permission') {
    if (env.server && env.server.at) add('permission', 'warn', 'lock', 'Saving is paused.', 'The server wants you to sign in to save into ' + name + '.', ['signin'])
    else add('permission', 'warn', 'lock', 'Saving is paused.', 'The browser needs your OK to save into ' + name + '.', ['allow'])
  }
  const two = frozen ? null : env.second
  if (two) {
    const fine = st === 'linked' ? ' The main file is saved as usual.' : ''
    const long = two.savedAt && env.now - Date.parse(two.savedAt) > DAY_MS
    if (two.state === 'signin') add('second', 'warn', 'lock', 'The second place is paused.', two.host + ' wants you to sign in again to save into ' + closedName(two.name) + '.' + fine, ['second', 'dismiss'])
    else if (two.state === 'paused') add('second', 'warn', 'warn', 'The second place is paused.', (two.error.code === 'E_STALE' ? staleWords(two.error.info) : errorWords(two.error, 'cloud') || two.error.message) + fine, ['second', 'dismiss'])
    else if (two.state === 'error' && long) add('second', 'warn', 'cloud', secondName(two) + ' was last reached ' + ago(two.savedAt, env.now) + '.', APP.name + ' keeps trying.' + fine, ['second', 'dismiss'])
  }
  if (lacksHome(env)) add('local', 'info', 'file', 'This workspace is only in ' + env.server.at.host + '.', 'Choose the file on this computer that you opened, or make a new one. Every change is then saved there first, with or without a network, and ' + env.server.at.host + ' is kept in step with it.' + dropped(env, env.server.at.host), env.canSavePick ? ['local', 'local-new', 'dismiss'] : ['local', 'dismiss'])
  if (frozen) add('readonly', 'warn', 'lock', 'Read-only.', 'This file was saved by a newer ' + APP.name + '. You can look around, but changes need the newer app.', [])
  else if (isWaiting(env)) add('connect', 'warn', 'cloud', 'The file in the cloud was not reached.', waitWords(env), ['again', 'options'])
  else if (isOffered(env)) add('connect', 'info', 'cloud', 'This page came from a server that can store it.', 'Save to ' + env.server.host + ', and every change goes into the file there.' + (kept ? ' Until then, changes stay in this browser.' : ''), env.canPick ? ['server', 'connect'] : ['server', 'download'])
  else if (st === 'unlinked') add('connect', 'info', 'file', 'Connect this page to its file.', 'Then every change is saved into it.' + (kept ? ' Until then, changes stay in this browser.' : ''), ['connect'])
  else if (st === 'unsupported') add('unsupported', 'warn', 'warn', 'This browser cannot save into the file.', 'Download a copy to keep your changes, or open the file in Chrome or Edge.', ['download'])
  if (env.storageOff) {
    // What it means depends on where the changes go, and the way out named is one this state offers.
    const safe = st === 'linked'
    const out = st === 'unlinked' ? 'Connect the file, or download a copy, to be safe.' : st === 'needs-permission' ? 'Allow saving, or download a copy, to be safe.' : 'Download a copy to be safe.'
    const text = frozen ? 'Nothing can be changed on this page, so nothing can be lost here.' : safe ? 'Saving into the file works as usual. But snapshots may not be kept, and the browser may not remember this file for next time.' : 'Changes that are not in a file may be lost when this tab closes, and snapshots may not be kept. ' + out
    add('storage', safe || frozen ? 'info' : 'warn', 'warn', 'This browser is not letting ' + APP.name + ' keep safety copies.', text, ['dismiss'])
  }
  if (env.draft && !frozen) {
    const at = moment(env.draft.at, env.now)
    add('draft', 'info', 'history', 'Unsaved changes from an earlier session', (at ? 'were found (' + at + ').' : 'were found.') + (env.draft.baseMatches ? '' : ' They were made on another version of this file.'), ['restore', 'discard'])
  }
  if (env.update && env.update.newer && !env.reload && !newer && !frozen) add('update', 'info', 'bolt', APP.name + ' ' + env.update.version + ' is available.', 'This page runs version ' + env.update.current + '.', ['update', 'dismiss'])
  if (env.reload && !newer) add('reload', 'info', 'sync', 'The app in this file was updated.', 'Reload to use the new version.', ['reload'])
  const bad = env.problems || 0
  const lost = env.orphans || 0
  if (bad + lost > 0) {
    const parts = []
    if (bad > 0) parts.push(count(bad, 'entry', 'entries') + ' in this file could not be read')
    if (lost > 0) parts.push(count(lost, 'item') + (lost === 1 ? ' has' : ' have') + ' lost the ' + APP.holder + ' ' + (lost === 1 ? 'it belongs' : 'they belong') + ' to')
    add('problems', 'info', 'info', parts.join(', and ') + '.', 'Nothing is lost: ' + (bad + lost === 1 ? 'it is' : 'they are') + ' kept in the file exactly as ' + (bad + lost === 1 ? 'it is' : 'they are') + ', but ' + (bad + lost === 1 ? 'does' : 'do') + ' not show on the ' + APP.place + '.', ['details', 'dismiss'])
  }
  if (env.skew) {
    const at = env.skew.time ? moment(new Date(env.skew.time).toISOString(), env.now) : ''
    add('skew', 'info', 'clock', 'This file holds changes dated in the future' + (at ? ' (' + at + ').' : '.'), 'The clock of a device that saved into it, or of this one, is set wrong. Nothing is lost. When two copies are merged the later change wins, so check the date and time on your devices.', ['dismiss'])
  }
  return out
}

/** The notices that fit under the top bar: the first `max`, and how many were left for the file menu. */
export function fitNotices(list, max = 2) {
  return { shown: list.slice(0, max), left: Math.max(0, list.length - max) }
}

// ---- what a flow that replaces the workspace leaves behind ----

/**
 * What happens to unsaved work when another workspace takes this tab (Open another file, New workspace):
 * 'none' (nothing is unsaved), 'save' (it can be saved into the file first) or 'park' (it cannot reach a file: the
 * engine keeps it in this browser as unsaved changes of this workspace).
 */
export function unsavedFate(env) {
  if (!env.dirty || env.frozen) return 'none'
  return env.state === 'linked' ? 'save' : 'park'
}

/** The one sentence that says what a switch to another workspace leaves behind, or '' when it leaves nothing. */
export function leftBehind(env) {
  if (unsavedFate(env) !== 'park') return ''
  const where = env.state === 'unlinked' || env.state === 'unsupported' ? 'are not in any file' : 'could not be saved into ' + closedName(env.fileName || 'the file')
  if (env.storageOff) return 'Your latest changes ' + where + ', and this browser may not keep them. Download a copy first to have them in a file.'
  return 'Your latest changes ' + where + '. They will stay in this browser, and ' + APP.name + ' offers them again the next time this workspace\u2019s file is opened here. Download a copy first to have them in a file.'
}

// ---- snapshots ----

const SNAP_WHY = words({
  save: 'Kept while saving',
  merge: 'Kept just before a merge',
  migration: 'Kept before the data was brought up to a newer ' + APP.name,
  'update-app': 'Kept just before the app was updated',
  overwrite: 'What the file held before it was overwritten',
})

/** One snapshot in words: { when, ago, why, size }. */
export function snapshotWords(snap, now) {
  return { when: moment(snap.at, now), ago: ago(snap.at, now), why: SNAP_WHY[snap.reason] || 'Kept by ' + APP.name, size: sizeWords(snap.size) + ' of data' }
}

// ---- merges ----

const KIND_WORDS = { create: 'Added', update: 'Changed', delete: 'Deleted', restore: 'Brought back' }

/** Counts by type as words: "2 lists, 5 cards". Types the board does not know are "other entries". */
function byType(counts) {
  const parts = []
  let other = 0
  for (const type of Object.keys(counts)) if (!TYPE_WORDS[type] && type !== 'workspace') other += counts[type]
  for (const type of Object.keys(TYPE_WORDS)) if (counts[type]) parts.push(count(counts[type], TYPE_WORDS[type].one, TYPE_WORDS[type].many))
  if (counts.workspace) parts.push('the workspace\u2019s own settings')
  if (other) parts.push(count(other, 'other entry', 'other entries'))
  return parts.join(', ')
}

/**
 * A change nobody made: a counter of the workspace (of card numbers) moving on because records came in, and the record
 * of a move, beside the card that moved.
 */
function bookkeeping(change) {
  if (TRACED.some((rule) => rule.into === change.type)) return true
  return change.type === 'workspace' && change.kind === 'update' && Array.isArray(change.fields) && change.fields.every((name) => NUMBERED.some((rule) => rule.counter === name))
}

/**
 * What a merge brought in, from the change events it raised (the `merge` event, and the `maintenance` event of the
 * number repair when there was one) and the engine's answer `{ changes, conflicts }`.
 * → { nothing, lines: [text], renumbered, conflicts }
 */
export function mergeWords(events, result) {
  const kinds = words({ create: Object.create(null), update: Object.create(null), delete: Object.create(null), restore: Object.create(null) }) // counts by type: a type may be named `constructor`
  let renumbered = 0
  for (const event of events || []) {
    for (const change of event.changes || []) {
      if (event.origin === 'maintenance') {
        if (NUMBERED.some((rule) => rule.type === change.type) && change.kind === 'update') renumbered++
      } else if (kinds[change.kind] && !bookkeeping(change)) kinds[change.kind][change.type] = (kinds[change.kind][change.type] || 0) + 1
    }
  }
  const lines = []
  for (const kind of ['create', 'update', 'delete', 'restore']) {
    const text = byType(kinds[kind])
    if (text) lines.push(KIND_WORDS[kind] + ': ' + text + '.')
  }
  const conflicts = (result && result.conflicts) || 0
  return { nothing: lines.length === 0 && conflicts === 0, lines, renumbered, conflicts }
}

// ---- the conflict journal ----

const FROM = words({ disk: 'from the file', link: 'from the file you connected', second: 'from the second place', draft: 'from the unsaved changes you restored', merge: 'from the merged file' })
const IN = words({ disk: 'in the file', link: 'in the file you connected', second: 'in the second place', draft: 'in the unsaved changes you restored', merge: 'in the merged file' })
/** A record as a person knows it: `Card #12 “Fix login”`, `List “To do”`, `The workspace`. */
export function recordWords(store, rec) {
  if (!rec) return ''
  if (rec.type === 'workspace') return 'The workspace'
  const said = TYPE_WORDS[rec.type] || { one: 'entry' }
  const kind = said.one.charAt(0).toUpperCase() + said.one.slice(1)
  const label = store.value(rec, said.title || 'name')
  const rule = NUMBERED.find((one) => one.type === rec.type)
  const num = rule ? store.value(rec, rule.field) : null
  return kind + (typeof num === 'number' ? ' #' + num : '') + (typeof label === 'string' && label ? ' ' + quote(clip(label, 60)) : '')
}

/** A field value as text, whole: what the journal shows so that it can be read and copied. */
function valueText(store, kind, value) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value === 'string') {
    if (kind === 'ref') {
      const rec = store.get(value, { deleted: true })
      return rec ? recordWords(store, rec) : value
    }
    return value
  }
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (Array.isArray(value)) {
    return value.map((id) => {
      const rec = typeof id === 'string' ? store.get(id, { deleted: true }) : null
      return rec ? store.value(rec, 'name') || store.value(rec, 'color') || id : String(id)
    }).join(', ')
  }
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value)
    } catch (err) {
      return String(value)
    }
  }
  return String(value)
}

/** A value inside a sentence: quoted and cut short; "nothing" when there is none. */
function short(text) {
  return text === '' ? 'nothing' : quote(clip(text.replace(/\s+/g, ' '), 60))
}

/** The same as parts of a sentence, for a value that may be a time (`at` is what timeWords made of it, or null). */
function said(text, at) {
  return at ? ['\u201c', at, '\u201d'] : [short(text)]
}

/**
 * What kind of value a journal entry is about ('instant', 'date', 'string', …; '' when unknown). A record that is
 * gone for good no longer says what it was: then every type that has a field of that name is asked.
 */
function kindOf(rec, field) {
  const def = (rec ? [rec.type] : Object.keys(TYPES)).map((type) => fieldDef(type, field)).find(Boolean)
  return def ? def.kind : ''
}

/**
 * One journal entry `{ at, id, field, kept, discarded, source }` in words:
 * { what, text, parts, mine, mineAt, theirs, restorable, gone, noun, field, id }. `text` is the whole sentence;
 * `parts` is the same sentence in pieces, each a string or, for a time, what timeWords answers (the page shows
 * such a piece as a <time> with the exact moment in its title); `mine` is the value this page held and lost, in
 * full ('' when there was none or when it says nothing by itself), `mineAt` the same when it is a time, else null;
 * `restorable` says that the entry tells of a deletion and the record is still deleted, so that it can be brought
 * back with the unsaved changes that lie in it; `gone` that the record is deleted now; `noun` and `field` name
 * the kind of record and the field in words.
 */
export function journalWords(store, entry) {
  const rec = store.get(entry.id, { deleted: true })
  const what = rec ? recordWords(store, rec) : 'Something that is gone from the file since (' + entry.id + ')'
  const from = FROM[entry.source] || 'from another copy'
  const where = IN[entry.source] || 'in another copy'
  const noun = rec ? (TYPE_WORDS[rec.type] || { one: 'entry' }).one : 'entry'
  const gone = !!rec && rec.deleted === true
  const out = { id: entry.id, what, text: '', parts: [], mine: '', mineAt: null, theirs: '', restorable: false, gone, noun, field: entry.field === 'pos' ? 'position' : FIELD_WORDS[entry.field] || entry.field }
  const say = (...parts) => {
    out.parts = parts
    out.text = parts.map((part) => (typeof part === 'string' ? part : part.text)).join('')
    return out
  }
  if (entry.field === 'deleted') {
    if (entry.kept !== true) return say(what + ': you had deleted it, and it was brought back ' + from + '.')
    out.restorable = gone
    if (entry.source === 'merge') return say(what + ' was deleted ' + where + ', so it is deleted here too.' + (gone ? ' It can be brought back.' : ' It has been brought back since.'))
    return say(what + ' was deleted ' + where + ' while you had changes to it that were not saved yet. ' + (gone ? 'Your changes are still inside the deleted ' + noun + ': bringing it back shows them again.' : 'It has been brought back since, with your changes.'))
  }
  if (entry.field === 'pos') return say(what + ': the place you had moved it to was replaced by its place ' + from + '.')
  const field = FIELD_WORDS[entry.field] || quote(entry.field)
  // A time reads as the card dialog shows one ("Dec 24, 2026, 9:30 AM"), not as the file spells it.
  const kind = kindOf(rec, entry.field)
  const mineAt = timeWords(kind, entry.discarded)
  const theirsAt = timeWords(kind, entry.kept)
  const mine = mineAt ? mineAt.text : valueText(store, kind, entry.discarded)
  const theirs = theirsAt ? theirsAt.text : valueText(store, kind, entry.kept)
  out.mine = mine
  out.mineAt = mineAt
  out.theirs = theirs
  if (mine === '') return say(what + ': you had emptied its ' + field + ', and ', ...said(theirs, theirsAt), ' ' + from + ' took its place.')
  if (theirs === '') return say(what + ': your ' + field + ' ', ...said(mine, mineAt), ' was removed, because it was emptied ' + where + ' later.')
  return say(what + ': your ' + field + ' ', ...said(mine, mineAt), ' was replaced by ', ...said(theirs, theirsAt), ' ' + from + '.')
}
