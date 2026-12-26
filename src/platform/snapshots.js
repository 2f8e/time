// Snapshots (rule K4): data texts kept in the IndexedDB database `planfile-snapshots`, the newest 20 per docId.
// A snapshot's id is its key: `<docId>~<time, ISO 8601>~<reason>~<length of the text>`. Everything a listing
// needs is in the key, so listing never loads the texts. Best effort (K5): every call may reject.
import { APP } from '../parts/app.js'
import { openStore } from './idb.js'

const DB_NAME = APP.family + '-snapshots'
const STORE_NAME = 'snapshots'
const KEEP = 20
const SEP = '~'
const NO_DOC = '(none)'

const docPart = (docId) => (docId === null || docId === undefined ? NO_DOC : String(docId))

/** `{ id, docId, at, reason, size }` from a key, or null when the key is not one of ours. */
function describe(id) {
  if (typeof id !== 'string') return null
  const parts = id.split(SEP)
  if (parts.length !== 4) return null
  return { id, docId: parts[0] === NO_DOC ? null : parts[0], at: parts[1], reason: parts[2], size: Number(parts[3]) }
}

const newestFirst = (a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)

export function createSnapshots() {
  const db = openStore(DB_NAME, STORE_NAME)

  /** The snapshots of one workspace, newest first, without their texts. */
  function list(docId) {
    const prefix = docPart(docId) + SEP
    return db.keys().then((keys) =>
      keys.filter((key) => typeof key === 'string' && key.startsWith(prefix)).map(describe).filter(Boolean).sort(newestFirst),
    )
  }

  /** Keep `text`; then drop all but the newest 20 of this workspace. Resolves with the snapshot's description. */
  function add(docId, text, reason, at) {
    const id = [docPart(docId), at, String(reason).split(SEP).join('-'), text.length].join(SEP)
    return db
      .put(id, { text })
      .then(() => list(docId))
      .then((all) => Promise.all(all.slice(KEEP).map((old) => db.delete(old.id))))
      .then(() => describe(id))
  }

  /** One snapshot with its text, or null. */
  function get(id) {
    const meta = describe(id)
    if (meta === null) return Promise.resolve(null)
    return db.get(id).then((held) => (held && typeof held.text === 'string' ? { ...meta, text: held.text } : null))
  }

  return { list, add, get }
}
