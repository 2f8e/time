// The schema-1 registry: record types, their fields, field kinds and value normalisation (spec 7.4, 7.5, R9).
// The types themselves belong to the parts the app is made of (src/parts). Only the workspace record is here.
import { PARTS } from '../parts/index.js'
import { isId } from './ids.js'
import { cmp } from './json.js'
import { PALETTE, json, str } from './kinds.js'

export const COLORS = PALETTE
export const RESERVED = Object.freeze(['id', 'type', 'c', 'fu'])
export const NAME_RE = /^[a-z][A-Za-z0-9]{0,31}$/
export const POS_RE = /^[0-9A-Za-z]{1,64}$/

const EMPTY = Object.freeze([])
const DELETED = { kind: 'bool' }
const POS = { kind: 'pos' }

/**
 * The parts of an app as one description. Pure, and exported for the tests: two parts that claim the same type,
 * the same first letter of an id, the same setting or the same field of the workspace are a mistake in the app,
 * and it is told before anything is read or written.
 */
export function joinParts(parts) {
  const once = (into, key, value, what) => {
    if (Object.prototype.hasOwnProperty.call(into, key)) throw new Error('two parts of the app have the ' + what + ' "' + key + '"')
    into[key] = value
  }
  const types = { __proto__: null } // no inherited keys: a record may have the type `constructor` or `toString` (R1)
  const contains = { __proto__: null }
  const letters = { w: 'workspace', x: 'unknown types' }
  const fields = { name: str }
  const settings = { purgeDays: 90 }
  const words = { __proto__: null }
  const fieldWords = { __proto__: null, name: 'name', settings: 'settings' }
  const lists = { numbered: [], expiring: [], rescued: [], traced: [], counted: [], lasting: [] }
  types.workspace = { prefix: 'w', parent: null, ordered: false, fields }
  for (const part of parts) {
    for (const key of Object.keys(part.workspace || {})) once(fields, key, part.workspace[key], 'workspace field')
    for (const key of Object.keys(part.settings || {})) once(settings, key, part.settings[key], 'setting')
    for (const type of Object.keys(part.types || {})) {
      once(types, type, part.types[type], 'record type')
      once(letters, part.types[type].prefix, type, 'id letter')
    }
    for (const type of Object.keys(part.contains || {})) contains[type] = (contains[type] || []).concat(part.contains[type])
    Object.assign(words, part.words)
    for (const key of Object.keys(part.fieldWords || {})) if (!(key in fieldWords)) fieldWords[key] = part.fieldWords[key] // the first part to name a field gives the word
    for (const key of Object.keys(lists)) lists[key].push(...(part[key] || []))
  }
  // A part may add fields to a type of another part. The other part stays as it is, and so does an app without this one.
  for (const part of parts) {
    for (const type of Object.keys(part.adds || {})) {
      if (type === 'workspace' || !Object.prototype.hasOwnProperty.call(types, type)) throw new Error('a part of the app adds fields to the record type "' + type + '", which ' + (type === 'workspace' ? 'has a key of its own for that' : 'no part has'))
      const all = { ...types[type].fields }
      for (const field of Object.keys(part.adds[type])) once(all, field, part.adds[type][field], 'field of ' + type)
      types[type] = Object.freeze({ ...types[type], fields: Object.freeze(all) })
    }
  }
  once(fields, 'settings', json, 'workspace field')
  for (const type of lists.lasting) if (!Object.prototype.hasOwnProperty.call(types, type)) throw new Error('a part of the app says that the record type "' + type + '" is lasting, which no part has')
  for (const { type, field, into } of lists.traced) {
    const trace = Object.prototype.hasOwnProperty.call(types, into) ? types[into].fields : {}
    if (!Object.prototype.hasOwnProperty.call(types, type) || !types[type].fields[field] || ![type, 'from', 'to', 'since'].every((name) => trace[name])) throw new Error('a part of the app keeps where a "' + type + '" has been, but the types for it are not whole')
  }
  for (const key of Object.keys(lists)) Object.freeze(lists[key])
  return Object.freeze({ types: Object.freeze(types), order: Object.freeze(Object.keys(types)), contains: Object.freeze(contains), settings: Object.freeze(settings), words: Object.freeze(words), fieldWords: Object.freeze(fieldWords), ...lists })
}

const APP = joinParts(PARTS)

/**
 * prefix: id prefix letter. parent: the ref field that names the container (null for top-level types).
 * ordered: has `pos`. Every type also has `deleted` (bool).
 */
export const TYPES = APP.types
/** F9 order of types in the file. */
export const TYPE_ORDER = APP.order
/** Settings defaults (spec 7.5). */
export const SETTINGS_DEFAULTS = APP.settings
/** 7.7: what a record contains, as [type, ref field] pairs. */
export const CONTAINS = APP.contains
/** The rules of the parts, for the store: see docs/PARTS.md. */
export const NUMBERED = APP.numbered
export const EXPIRING = APP.expiring
export const RESCUED = APP.rescued
export const TRACED = APP.traced
export const COUNTED = APP.counted
export const LASTING = APP.lasting
/** How types are called, { one, many, title } by type, and fields, by name. */
export const TYPE_WORDS = APP.words
export const FIELD_WORDS = APP.fieldWords

export function isFieldName(name) {
  return typeof name === 'string' && NAME_RE.test(name) && !RESERVED.includes(name)
}
export function isTypeName(name) {
  return typeof name === 'string' && NAME_RE.test(name)
}

/** Sort rank of a type for F9. Unknown types come after the known ones (and then sort by name). */
export function typeRank(type) {
  const i = TYPE_ORDER.indexOf(type)
  return i < 0 ? TYPE_ORDER.length : i
}
/** F9 comparison of two records: type rank, then type name (unknown types), then id. */
export function compareRecords(a, b) {
  const ra = typeRank(a.type)
  const rb = typeRank(b.type)
  if (ra !== rb) return ra - rb
  if (a.type !== b.type) return cmp(a.type, b.type)
  return cmp(a.id, b.id)
}

/** The definition of a field, or null when the field (or the type) is unknown to this registry. */
export function fieldDef(type, field) {
  if (field === 'deleted') return DELETED
  const t = TYPES[type]
  if (!t) return null
  if (field === 'pos' && t.ordered) return POS
  return Object.prototype.hasOwnProperty.call(t.fields, field) ? t.fields[field] : null
}
/** The schema default of a field: false for bool, [] for set, the enum default, otherwise null. */
export function defaultOf(type, field) {
  const def = fieldDef(type, field)
  if (!def) return null
  if (def.kind === 'bool') return false
  if (def.kind === 'set') return EMPTY
  return def.default === undefined ? null : def.default
}
/** The ref field naming a record's container, or null. */
export function parentField(type) {
  const t = TYPES[type]
  return t ? t.parent : null
}
export function isOrdered(type) {
  const t = TYPES[type]
  return !!(t && t.ordered)
}
/** Names of the fields of a type that are refs or sets (for indexes): [{ field, kind, of, required }]. */
export function refFields(type) {
  const t = TYPES[type]
  if (!t) return EMPTY
  const out = []
  for (const field of Object.keys(t.fields)) {
    const def = t.fields[field]
    if (def.kind === 'ref' || def.kind === 'set') out.push({ field, kind: def.kind, of: def.of, required: !!def.required })
  }
  return out
}

const good = (value, fixed) => ({ ok: true, value, fixed: !!fixed })
const bad = (reason) => ({ ok: false, reason })
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const DATETIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/
const ISO = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z$/
const realDate = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1

/**
 * Check and normalise one field value against its definition (`def` from fieldDef, or null for an unknown field).
 * Returns { ok: true, value, fixed } or { ok: false, reason }. `fixed` is true when a lossless repair (R9) changed
 * the value. null and undefined are always valid and mean "no value". No text is too long (DECISIONS 65).
 */
export function normaliseValue(def, value) {
  if (value === null || value === undefined) return good(null, false)
  if (!def) return good(value, false)
  switch (def.kind) {
    case 'string':
    case 'text': {
      if (typeof value !== 'string') return bad('not a string')
      const v = def.kind === 'string' ? value.trim() : value
      if (v === '') return good(null, true)
      return good(v, v !== value)
    }
    case 'pos':
      return typeof value === 'string' && POS_RE.test(value) ? good(value) : bad('not an ordering key')
    case 'int':
    case 'number': {
      let v = value
      let fixed = false
      if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) {
        v = Number(v)
        fixed = true
      }
      if (typeof v !== 'number' || !Number.isFinite(v)) return bad('not a number')
      if (def.kind === 'int' && !Number.isInteger(v)) return bad('not a whole number')
      return good(v, fixed)
    }
    case 'bool':
      return typeof value === 'boolean' ? good(value) : bad('not true or false')
    case 'date': {
      if (typeof value !== 'string') return bad('not a date')
      let m = DATE.exec(value) || DATETIME.exec(value)
      if (m) return realDate(+m[1], +m[2], +m[3]) ? good(value) : bad('not a real date')
      m = ISO.exec(value)
      if (!m) return bad('not a date')
      if (!realDate(+m[1].slice(0, 4), +m[1].slice(5, 7), +m[1].slice(8, 10))) return bad('not a real date')
      return good(m[2] === '00:00' ? m[1] : m[1] + 'T' + m[2], true)
    }
    case 'instant':
      return typeof value === 'string' && INSTANT.test(value) && !Number.isNaN(Date.parse(value)) ? good(value) : bad('not a UTC instant')
    case 'ref':
      return isId(value) ? good(value) : bad('not an id')
    case 'set': {
      if (isId(value)) return good(Object.freeze([value]), true)
      if (!Array.isArray(value) || !value.every(isId)) return bad('not a list of ids')
      const v = Array.from(new Set(value)).sort()
      const fixed = v.length !== value.length || v.some((x, i) => x !== value[i])
      return good(Object.freeze(v), fixed)
    }
    case 'enum':
      return def.values.includes(value) ? good(value) : bad('not one of ' + def.values.join(', '))
    case 'json':
      return good(value)
    default:
      return bad('unknown kind ' + def.kind)
  }
}
