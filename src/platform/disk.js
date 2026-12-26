// Reading a workspace out of text, for boot (spec section 11) and for every file the engine links, opens, polls or
// merges (section 10). No browser API in here: text in, data out.
import { APP } from '../parts/app.js'
import { CLIENT_EXTERNAL } from '../core/clock.js'
import { PlanfileError } from '../core/errors.js'
import { contentKey, headerOf, parseDataText, spliceFile } from '../core/format.js'
import { hashText } from '../core/json.js'
import { migrateData } from '../core/migrate.js'
import { fillMissing, normaliseData } from '../core/normalise.js'
import { canonRecord } from '../core/record.js'
import { isOrdered } from '../core/registry.js'

const missing = (x) => x === undefined || x === null

/**
 * Read one data text as the app with schema `schema` sees it.
 * Returns `{ dataText, header, normalised, key, migrated, repaired, newer }`:
 * - `header`: the raw header exactly as the text has it (rule G9 compares these, bookkeeping included)
 * - `normalised`: the data after migration (12.1) and R8/R9. Records may still lack `c` or `pos`: see fillData
 * - `key`: stands for the content of the text (F13). Two texts with equal content and nothing to repair have
 *   the same key whatever their layout (W3), and it equals `store.contentKey()` of a store holding that data.
 *   A text that had to be migrated or repaired gets a key no store ever has, so the workspace is dirty until
 *   the result has been written (spec 7.6 and section 11).
 * Throws E_NOT_PLANFILE when the text is not a workspace and E_NEWER_SCHEMA when its schema is newer than
 * `schema`, unless `allowNewer` (boot step 3), which reads it with the current registry and sets `newer`.
 * `onOlder(header)` is called before an older schema is migrated (rule K4: snapshot first).
 */
export function readDataText(dataText, schema, { allowNewer = false, onOlder = null } = {}) {
  const raw = parseDataText(dataText)
  const header = headerOf(raw)
  const newer = raw.schema > schema
  if (newer && !allowNewer) {
    throw new PlanfileError('E_NEWER_SCHEMA', 'the data is schema ' + raw.schema + ', this app understands ' + schema, { schema: raw.schema })
  }
  if (raw.schema < schema && onOlder) onOlder(header)
  const step = newer ? { data: raw, migrated: false } : migrateData(raw, schema)
  const { data: normalised, changed } = normaliseData(step.data)
  const exact = !step.migrated && !changed
  const key = exact ? contentKey(normalised) : '\u0001needs-rewrite:' + hashText(dataText) + ':' + dataText.length
  return { dataText, header, normalised, key, migrated: step.migrated, repaired: changed, newer }
}

/** The highest stamp among the records, and whether any record lacks `c` or an ordered one lacks `pos` (R10). */
function survey(data) {
  let high = ''
  let incomplete = false
  for (const rec of data.records) {
    if (missing(rec.c)) incomplete = true
    else if (rec.c > high) high = rec.c
    if (missing(rec.pos) && isOrdered(rec.type)) incomplete = true
    const fu = rec.fu
    if (fu) for (const k of Object.keys(fu)) if (fu[k] > high) high = fu[k]
  }
  return { high, incomplete }
}

/** R2: let the clock see every stamp in `data`, so its next tick is newer than all of them. */
export function observeData(data, clock) {
  const { high, incomplete } = survey(data)
  if (high !== '') clock.observe(high)
  if (typeof data.hlc === 'string') clock.observe(data.hlc)
  return incomplete
}

/** R10: normalised data → filled data. The clock is only ticked (client `0ext`) when something is missing. */
export function fillData(normalised, clock) {
  return observeData(normalised, clock) ? fillMissing(normalised, clock.tick(CLIENT_EXTERNAL)).data : normalised
}

/**
 * Filled data for a file that was edited by hand on top of `old` (G9, identical headers): a record rewritten
 * without its stamps is still the old record, so it takes the old `c` and `fu` (as adoptExternal does) instead
 * of a new `c`. The result is what the file says, with no field counted as changed: the next hand edit is
 * compared against it.
 */
export function fillFromBase(old, normalised, clock) {
  const known = new Map()
  for (const rec of old.records) known.set(rec.id, rec)
  let carried = false
  const records = normalised.records.map((rec) => {
    const was = missing(rec.c) ? known.get(rec.id) : undefined
    if (was === undefined || missing(was.c)) return rec
    carried = true
    return canonRecord({ ...rec, c: was.c, fu: { ...was.fu, ...rec.fu } })
  })
  return fillData(carried ? { ...normalised, records } : normalised, clock)
}

/** P3: are two file texts the same outside the data block and the title, that is, do they hold the same app? */
export function sameShell(a, b) {
  if (a === b) return true
  try {
    return spliceFile(a, '', '') === spliceFile(b, '', '')
  } catch (err) {
    return false
  }
}

/** N1: a file name for a download, made from the workspace name. */
export function downloadName(title) {
  const base = String(title || '').replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
  return (base === '' || /^\.+$/.test(base) ? APP.file : base) + '.html'
}
