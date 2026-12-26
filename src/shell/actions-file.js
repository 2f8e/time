// The two changes the conflict journal offers (docs/PARTS.md rule 3): each is one store transaction with a label a
// person can read. Pure apart from the store it is handed: no window, no document, so it runs in Node. Each function
// throws what store.tx throws; a failed transaction changes nothing.
import { TYPES } from '../core/registry.js'

const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b)
/** What a record holds in a field: its own keys only, since a journal entry may name a field `constructor` or `toString`. */
const held = (rec, field) => (Object.hasOwn(rec, field) ? rec[field] : undefined)

/**
 * Whether the value a journal entry `{ id, field, discarded }` holds can be put back into its field: the record is
 * live, the field is a plain one of its type (not its place, not the record it lies in, not its deletion), and the
 * field does not hold that value already.
 */
export function canPutBack(store, entry) {
  if (!entry || typeof entry.id !== 'string' || typeof entry.field !== 'string') return false
  const rec = store.get(entry.id)
  if (!rec) return false
  const def = TYPES[rec.type]
  if (!def || !Object.prototype.hasOwnProperty.call(def.fields, entry.field) || entry.field === def.parent) return false
  return !same(held(rec, entry.field), entry.discarded)
}

/** Whether the record of a journal entry is live and its field holds the value the entry says was discarded. */
export function holdsValue(store, entry) {
  const rec = entry && typeof entry.id === 'string' ? store.get(entry.id) : null
  return !!rec && same(held(rec, entry.field), entry.discarded)
}

/**
 * "Put back title": the value a merge discarded goes back into its field. `word` names the field in the label
 * (default: the field's own name). → false when it cannot be put back, or is there already.
 */
export function putBack(store, entry, word) {
  if (!canPutBack(store, entry)) return false
  const value = entry.discarded === undefined ? null : entry.discarded
  store.tx('Put back ' + (word || entry.field), (t) => t.update(entry.id, { [entry.field]: value }))
  return true
}

/**
 * "Bring back card": a deleted record is live again, with what was deleted along with it. A record that lies in
 * something deleted (a card in a deleted list) brings that back too, from the top down, so that it has a place to
 * show in. `word` names the record in the label. → the ids that were brought back, the record's own last;
 * [] when the record is live or unknown.
 */
export function bringBack(store, id, word) {
  const rec = store.get(id, { deleted: true })
  if (!rec || rec.deleted !== true) return []
  const chain = [rec.id]
  let at = rec
  for (let depth = 0; depth < 8; depth++) {
    const def = TYPES[at.type]
    const parentId = def && def.parent ? at[def.parent] : null
    const parent = typeof parentId === 'string' ? store.get(parentId, { deleted: true }) : null
    if (!parent || parent.deleted !== true) break
    chain.unshift(parent.id)
    at = parent
  }
  store.tx('Bring back ' + (word || rec.type), (t) => {
    for (const one of chain) t.restore(one)
  })
  return chain
}

/** "Rename workspace". An empty name takes the name away: the workspace is called as the app again. → false when nothing changed. */
export function renameWorkspace(store, name) {
  const next = typeof name === 'string' ? name.trim() : ''
  const before = store.version
  store.tx('Rename workspace', (t) => t.update('ws', { name: next || null }))
  return store.version !== before
}
