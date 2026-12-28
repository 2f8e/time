// Draft storage (rules K1 to K3). A draft is `{ at, baseHash, text }`: when it was written, the hash of the data
// text it was based on, and the unsaved data text itself.
// It lives in localStorage, which is synchronous and so survives a closing window. A draft above 1,000,000
// characters, or one that localStorage refuses, goes to the IndexedDB database `planfile-drafts` instead and
// leaves a marker `{ at, baseHash, idb: true }` in localStorage. All of it is best effort (K5).
import { APP } from '../parts/app.js'
import { openStore } from './idb.js'

const PREFIX = APP.family + ':draft:'
const DB_NAME = APP.family + '-drafts'
const STORE_NAME = 'drafts'
const SYNC_LIMIT = 1000000

/**
 * K1: `planfile:draft:<docId>`, or `planfile:draft:new:<location.href>` for a file that holds no docId yet. What follows
 * a "#" is left out: it says which page is on show (src/shell/places.js), and a draft belongs to the file.
 */
export function draftKey(docId, href) {
  return docId === null || docId === undefined ? PREFIX + 'new:' + String(href).split('#')[0] : PREFIX + docId
}

function isDraft(x) {
  return x !== null && typeof x === 'object' && typeof x.text === 'string'
}

function parse(item) {
  if (typeof item !== 'string') return null
  try {
    return JSON.parse(item)
  } catch (err) {
    return null
  }
}

export function createDrafts() {
  const db = openStore(DB_NAME, STORE_NAME)

  /** The synchronous path (S9). True when the whole draft is now in localStorage. */
  function writeSync(key, draft) {
    if (draft.text.length > SYNC_LIMIT) return false
    try {
      localStorage.setItem(key, JSON.stringify({ at: draft.at, baseHash: draft.baseHash, text: draft.text }))
      return true
    } catch (err) {
      return false
    }
  }

  function setMarker(key, draft) {
    try {
      localStorage.setItem(key, JSON.stringify({ at: draft.at, baseHash: draft.baseHash, idb: true }))
    } catch (err) {
      // no marker: read() looks in IndexedDB whenever localStorage holds no draft text
    }
  }

  /** The path for a draft writeSync() did not take: IndexedDB, then the marker. Rejects when that fails too. */
  function writeLarge(key, draft) {
    return db.put(key, { at: draft.at, baseHash: draft.baseHash, text: draft.text }).then(() => {
      setMarker(key, draft)
      return true
    })
  }

  /** The stored draft, or null. Rejects only when a draft may exist but cannot be read. */
  function read(key) {
    let item = null
    let localFailed = false
    try {
      item = localStorage.getItem(key)
    } catch (err) {
      localFailed = true
    }
    const local = parse(item)
    if (isDraft(local)) return Promise.resolve(local)
    return db.get(key).then(
      (held) => (isDraft(held) ? held : null),
      (err) => {
        // IndexedDB is gone: that only matters when the draft was there (a marker) or could have been
        if (localFailed || (local !== null && local.idb === true)) throw err
        return null
      },
    )
  }

  /** K2: forget the draft, in both places. */
  function remove(key) {
    let marked = true
    try {
      const local = parse(localStorage.getItem(key))
      marked = local !== null && local.idb === true
      localStorage.removeItem(key)
    } catch (err) {
      marked = true
    }
    // An older, larger draft may still sit in IndexedDB behind a newer one in localStorage, so always delete
    // there too; a failure only matters when the marker said the draft was there.
    return marked ? db.delete(key) : db.delete(key).catch(() => undefined)
  }

  return { read, writeSync, writeLarge, remove }
}
