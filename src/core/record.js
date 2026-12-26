// Records in their canonical in-memory form (spec 7.1, F10, F11).
// A canonical record is a frozen object: id, type, fields in code-unit order, c, fu. Fields equal to their
// default (or null) are omitted, so read values with valueOf(), not by touching the property directly.
import { escapeForScript, freezeDeep, sameValue } from './json.js'
import { RESERVED, defaultOf } from './registry.js'

/** The value of a field, falling back to its schema default (null when there is none). */
export function valueOf(rec, field) {
  const v = Object.hasOwn(rec, field) ? rec[field] : undefined // own keys only: a field may be named `constructor` (R1)
  return v === undefined || v === null ? defaultOf(rec.type, field) : v
}

/** The effective stamp of a field: its entry in `fu`, else the record's `c`. */
export function stampOf(rec, field) {
  const fu = rec.fu
  return fu && Object.hasOwn(fu, field) && fu[field] !== undefined ? fu[field] : rec.c
}

/** Field names present on a record, plus fields that only have a stamp (cleared fields), in code-unit order. */
export function fieldNames(rec) {
  const names = new Set()
  for (const k of Object.keys(rec)) if (!RESERVED.includes(k)) names.add(k)
  if (rec.fu) for (const k of Object.keys(rec.fu)) names.add(k)
  return Array.from(names).sort()
}

/**
 * Build the canonical frozen form of a record (F10, F11). Accepts any object with id and type.
 * A record without `c` stays without `c` (see fillMissing in normalise.js).
 */
export function canonRecord(rec) {
  const out = { id: rec.id, type: rec.type }
  const keys = Object.keys(rec).filter((k) => !RESERVED.includes(k)).sort()
  for (const k of keys) {
    const v = rec[k]
    if (v === null || v === undefined) continue
    if (sameValue(v, defaultOf(rec.type, k))) continue
    out[k] = freezeDeep(v)
  }
  if (rec.c !== undefined && rec.c !== null) out.c = rec.c
  if (rec.fu) {
    const fu = {}
    let n = 0
    for (const k of Object.keys(rec.fu).sort()) {
      const s = rec.fu[k]
      if (s === undefined || s === null || s === rec.c) continue
      fu[k] = s
      n++
    }
    if (n) out.fu = Object.freeze(fu)
  }
  return Object.freeze(out)
}

const LINES = new WeakMap()

/** The record's line in the data text (JSON with F4 escaping). Cached by object identity (rule S10). */
export function recordLine(rec) {
  let line = LINES.get(rec)
  if (line === undefined) {
    line = escapeForScript(JSON.stringify(rec))
    if (Object.isFrozen(rec)) LINES.set(rec, line)
  }
  return line
}

/** Is the record a tombstone? */
export function isDeleted(rec) {
  return rec.deleted === true
}
