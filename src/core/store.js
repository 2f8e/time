// The record store (spec section 8, rules T1 to T9): the only way the app changes records.
// Also here: R7 (rebalance), R11 (orphans), 7.7 with R12 and R13 (deletion and maintenance), 7.8 with R14 (card numbers).
//
// Records live in a Map of id → canonical frozen record. A transaction works on an overlay of drafts (plain
// objects holding id, type and fields), so nothing in the store changes until its function has returned and a
// throw leaves no trace (T1). Commit compares each draft with its record field by field, stamps the fields whose
// value changed with one clock tick (T2) and replaces only those record objects (T3). Nothing in a transaction
// sorts, serialises or walks all records (T8): data(), contentKey() and orphans() are rebuilt lazily per version.
import { DAY_MS, isStamp, stampTime } from './clock.js'
import { PlanfileError } from './errors.js'
import { BOOKKEEPING, contentKey as contentKeyOf, headerOf, sortRecords } from './format.js'
import { isId, makeId } from './ids.js'
import { cmp, freezeDeep, sameValue, stableStringify } from './json.js'
import { diffData } from './merge.js'
import { quarantineReason } from './normalise.js'
import { keyBetween, keysBetween } from './order.js'
import { canonRecord, fieldNames, recordLine, stampOf, valueOf } from './record.js'
import { CONTAINS, EXPIRING, LASTING, NUMBERED, RESCUED, SETTINGS_DEFAULTS, TRACED, TYPES, compareRecords, defaultOf, fieldDef, isFieldName, isOrdered, isTypeName, normaliseValue, parentField, refFields } from './registry.js'

const UNDO_DEPTH = 200
const COALESCE_MS = 1500
const POS_MAX = 32
const SEP = '\u0000'
const NONE = Object.freeze([])
const RECOVERED = 'Recovered'
const OLD_REASON = 'quarantined earlier'

/** type → its ref and set fields, each with the key of its index (T5). Unknown types have none (R1). */
const REFS = new Map(Object.keys(TYPES).map((type) => [type, refFields(type).map((r) => Object.freeze({ field: r.field, kind: r.kind, of: r.of, required: r.required, key: type + SEP + r.field }))]))
/** type → its required refs. A live record with one of them pointing nowhere is an orphan (R11). */
const REQUIRED = new Map(Array.from(REFS, ([type, refs]) => [type, refs.filter((r) => r.kind === 'ref' && r.required)]).filter((entry) => entry[1].length > 0))
/** 7.8: type → its rule about numbers. */
const NUMBER_OF = new Map(NUMBERED.map((rule) => [rule.type, rule]))

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const missing = (x) => x === undefined || x === null
const byId = (a, b) => cmp(a.id, b.id)
const byPos = (a, b) => cmp(a.pos || '', b.pos || '') || cmp(a.id, b.id)
const byCreation = (a, b) => cmp(a.c || '', b.c || '') || cmp(a.id, b.id)
const invalid = (message, info) => new PlanfileError('E_VALIDATION', message, info)
const notFound = (id) => new PlanfileError('E_NOT_FOUND', 'no live record has the id ' + String(id), { id })

/** A counter: a field whose merge rule is "the larger wins" (today only `ws.cardSeq`). The store never lowers one behind the caller's back. */
function isCounter(type, field) {
  const def = fieldDef(type, field)
  return !!def && def.rule === 'max'
}

/** The order mergeData gives the values of a counter: no value, then numbers by size, then anything else by its JSON text. */
function cmpCounter(x, y) {
  const rx = missing(x) ? 0 : typeof x === 'number' ? 1 : 2
  const ry = missing(y) ? 0 : typeof y === 'number' ? 1 : 2
  if (rx !== ry) return rx - ry
  if (rx === 0) return 0
  if (rx === 1) return x < y ? -1 : x > y ? 1 : 0
  return cmp(stableStringify(x), stableStringify(y))
}

/** Can JSON hold this value as it is? Records never hold anything else. */
function isJson(v, depth) {
  if (v === null) return true
  const t = typeof v
  if (t === 'string' || t === 'boolean') return true
  if (t === 'number') return Number.isFinite(v)
  if (t !== 'object' || depth > 64) return false
  if (Array.isArray(v)) return v.every((x) => isJson(x, depth + 1))
  const proto = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== null) return false
  return Object.keys(v).every((k) => v[k] === undefined || isJson(v[k], depth + 1))
}

/** The largest stamp among `max` and the record's own stamps. */
function latestStamp(rec, max) {
  let out = max
  if (typeof rec.c === 'string' && rec.c > out && isStamp(rec.c)) out = rec.c
  const fu = rec.fu
  if (fu) {
    for (const k of Object.keys(fu)) {
      const s = fu[k]
      if (typeof s === 'string' && s > out && isStamp(s)) out = s
    }
  }
  return out
}

/** `ws.settings` with the defaults filled in (spec 7.5). A setting that is not a number of 0 or more counts as unset. */
export function settingsOf(ws) {
  const held = ws ? valueOf(ws, 'settings') : null
  const out = {}
  for (const k of Object.keys(SETTINGS_DEFAULTS)) {
    const v = held !== null && typeof held === 'object' && !Array.isArray(held) && own(held, k) ? held[k] : undefined
    out[k] = typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : SETTINGS_DEFAULTS[k]
  }
  return out
}

/**
 * `data` is filled data. `clock` is a createClock() clock; `now` returns ms and `rand` a number in [0, 1).
 * With `readonly`, everything that would change the store throws E_READONLY (T9). `lasting`: the types that restoring an
 * older state leaves alone.
 */
export function createStore({ data, clock, now, rand, readonly = false, lasting = LASTING }) {
  let header = headerOf(data)
  let quarantine = Object.freeze((data.quarantine || []).slice())
  const recs = new Map() // id → record, tombstones included
  const byType = new Map() // type → Set of ids
  const refIdx = new Map() // type SEP field → Map of target id → Set of ids
  const subs = new Set()
  const undoStack = []
  const redoStack = []
  const queue = []
  let emitting = false
  let version = 0
  let cur = null // the open transaction
  let recordsMemo = null
  let recordsAt = -1
  let dataMemo = null
  let keyMemo = null
  let keyAt = -1
  let orphansMemo = null
  let orphansAt = -1
  let problemsMemo = null
  let problemsFor = null

  // ---- indexes (T5) ----

  function link(key, target, id) {
    let targets = refIdx.get(key)
    if (!targets) refIdx.set(key, (targets = new Map()))
    let ids = targets.get(target)
    if (!ids) targets.set(target, (ids = new Set()))
    ids.add(id)
  }

  function unlink(key, target, id) {
    const targets = refIdx.get(key)
    const ids = targets && targets.get(target)
    if (!ids) return
    ids.delete(id)
    if (ids.size === 0) targets.delete(target)
  }

  function indexValue(ref, value, id, add) {
    const go = add ? link : unlink
    if (ref.kind === 'ref') {
      if (typeof value === 'string') go(ref.key, value, id)
    } else if (Array.isArray(value)) {
      for (const member of value) go(ref.key, member, id)
    }
  }

  /** Put `rec` in place of `old` (either may be undefined) and bring the indexes along. */
  function swap(old, rec) {
    const id = (rec || old).id
    if (rec) recs.set(id, rec)
    else recs.delete(id)
    if (old && rec && old.type === rec.type) {
      const refs = REFS.get(rec.type)
      if (!refs) return
      for (const ref of refs) {
        const a = old[ref.field]
        const b = rec[ref.field]
        if (a === b || (ref.kind === 'set' && sameValue(a, b))) continue
        indexValue(ref, a, id, false)
        indexValue(ref, b, id, true)
      }
      return
    }
    if (old) {
      const ids = byType.get(old.type)
      if (ids) {
        ids.delete(id)
        if (ids.size === 0) byType.delete(old.type)
      }
      for (const ref of REFS.get(old.type) || NONE) indexValue(ref, old[ref.field], id, false)
    }
    if (rec) {
      let ids = byType.get(rec.type)
      if (!ids) byType.set(rec.type, (ids = new Set()))
      ids.add(id)
      for (const ref of REFS.get(rec.type) || NONE) indexValue(ref, rec[ref.field], id, true)
    }
  }

  function isOrphan(rec) {
    const refs = REQUIRED.get(rec.type)
    if (!refs) return false
    for (const ref of refs) {
      const target = recs.get(rec[ref.field])
      if (!target || target.deleted === true || target.type !== ref.of) return true
    }
    return false
  }

  // ---- events ----

  function guard() {
    if (readonly) throw new PlanfileError('E_READONLY', 'this workspace is read-only: its schema is newer than this app')
    if (cur) throw new PlanfileError('E_STATE', 'a transaction is open: finish it first')
  }

  /** T4. Events are delivered in order even when a subscriber changes the store; one that throws is skipped. */
  function emit(event) {
    queue.push(Object.freeze(event))
    if (emitting) return
    emitting = true
    try {
      while (queue.length) {
        const ev = queue.shift()
        for (const fn of Array.from(subs)) {
          try {
            fn(ev)
          } catch (err) {
            // a subscriber's failure must not break the store or keep the event from the others
          }
        }
      }
    } finally {
      emitting = false
    }
  }

  // ---- reading ----

  function get(id, opts) {
    const rec = recs.get(id)
    return rec && (rec.deleted !== true || (opts && opts.deleted)) ? rec : undefined
  }

  function list(type, opts) {
    const o = opts || {}
    const where = o.where
    const deleted = o.deleted === undefined ? false : o.deleted
    let ids = byType.get(type)
    if (!ids) return []
    let conds = null
    if (where !== null && typeof where === 'object') {
      conds = Object.keys(where).map((field) => {
        const def = fieldDef(type, field)
        const want = where[field]
        return { field, want, kind: def && typeof want === 'string' ? def.kind : null }
      })
      // one condition on a ref, or on membership of a set, narrows the search through its index
      const narrow = conds.find((c) => c.kind === 'ref' || c.kind === 'set')
      if (narrow) {
        const targets = refIdx.get(type + SEP + narrow.field)
        ids = (targets && targets.get(narrow.want)) || NONE
      }
    }
    const out = []
    for (const id of ids) {
      const rec = recs.get(id)
      if (rec.deleted === true ? deleted === false : deleted === 'only') continue
      if (o.archived !== undefined && (valueOf(rec, 'archived') === true) !== !!o.archived) continue
      if (conds && !conds.every((c) => (c.kind === 'set' ? valueOf(rec, c.field).includes(c.want) : sameValue(valueOf(rec, c.field), c.want)))) continue
      if (typeof where === 'function' && !where(rec)) continue
      if (!o.orphans && rec.deleted !== true && isOrphan(rec)) continue
      out.push(rec)
    }
    return out.sort(isOrdered(type) ? byPos : byId)
  }

  function children(parentId, type) {
    const field = parentField(type)
    if (field === null) return missing(parentId) ? list(type) : []
    const parent = recs.get(parentId)
    if (!parent || parent.deleted === true || parent.type !== fieldDef(type, field).of) return []
    const targets = refIdx.get(type + SEP + field)
    const ids = targets && targets.get(parentId)
    if (!ids) return []
    const out = []
    for (const id of ids) {
      const rec = recs.get(id)
      if (rec.deleted !== true && !isOrphan(rec)) out.push(rec)
    }
    return out.sort(isOrdered(type) ? byPos : byId)
  }

  function orphans() {
    if (orphansAt !== version) {
      const out = []
      for (const type of REQUIRED.keys()) {
        for (const id of byType.get(type) || NONE) {
          const rec = recs.get(id)
          if (rec.deleted !== true && isOrphan(rec)) out.push(rec)
        }
      }
      orphansMemo = sortRecords(out)
      orphansAt = version
    }
    return orphansMemo.slice()
  }

  /** The records in F9 order. The Map keeps them nearly sorted, so this costs little more than a copy. */
  function records() {
    if (recordsAt !== version) {
      recordsMemo = Object.freeze(sortRecords(Array.from(recs.values())))
      recordsAt = version
      dataMemo = null
    }
    return recordsMemo
  }

  function currentData() {
    const sorted = records()
    if (dataMemo === null) dataMemo = Object.freeze({ ...header, records: sorted, quarantine })
    return dataMemo
  }

  function contentKey() {
    if (keyAt !== version) {
      keyMemo = contentKeyOf(currentData())
      keyAt = version
    }
    return keyMemo
  }

  let problemsAt = -1

  function problems() {
    if (problemsFor !== quarantine || problemsAt !== version) {
      problemsMemo = quarantine.map((entry) => ({
        where: 'quarantine',
        id: entry !== null && typeof entry === 'object' && !Array.isArray(entry) && typeof entry.id === 'string' ? entry.id : null,
        // R8: an entry that would be a valid record on its own is kept out by the record that has its id
        reason: quarantineReason(entry) || (recs.has(entry.id) ? 'duplicate id ' + entry.id + ': a record has it' : OLD_REASON),
        entry,
      }))
      problemsFor = quarantine
      problemsAt = version
    }
    return problemsMemo.slice()
  }

  // ---- inside a transaction: the overlay ----

  const need = () => {
    if (!cur) throw new PlanfileError('E_STATE', 'the transaction is over')
  }
  /** The record as the transaction sees it: its draft when it has one. Tombstones included. */
  const peek = (id) => cur.overlay.get(id) || recs.get(id)

  /** The draft of a record, made on first use. */
  function open(id) {
    let draft = cur.overlay.get(id)
    if (draft) return draft
    const base = recs.get(id)
    if (!base) return undefined
    draft = {}
    for (const k of Object.keys(base)) if (k !== 'c' && k !== 'fu') draft[k] = base[k]
    cur.overlay.set(id, draft)
    return draft
  }

  /** A draft for a record that does not exist yet. */
  function begin(id, type) {
    const draft = { id, type }
    cur.overlay.set(id, draft)
    const made = cur.made.get(type)
    if (made) made.push(id)
    else cur.made.set(type, [id])
    return draft
  }

  /** Write one field of a draft, unchecked. null clears it. Refs are noted so related() finds the draft. */
  function setField(draft, field, value) {
    if (missing(value)) {
      delete draft[field]
      return
    }
    draft[field] = typeof value === 'object' && !Object.isFrozen(value) ? freezeDeep(value) : value
    const def = fieldDef(draft.type, field)
    if (def && def.kind === 'ref') {
      const key = draft.type + SEP + field + SEP + value
      const ids = cur.links.get(key)
      if (ids) ids.add(draft.id)
      else cur.links.set(key, new Set([draft.id]))
    }
  }

  /** Change a field without validation (undo, redo, maintenance, replaceLive). False when the record is gone. */
  function rawSet(id, field, value) {
    const rec = peek(id)
    if (!rec) return false
    if (sameValue(valueOf(rec, field), missing(value) ? defaultOf(rec.type, field) : value)) return true
    setField(open(id), field, value)
    if (field === 'pos' || field === 'deleted' || field === parentField(rec.type)) cur.tails.clear()
    return true
  }

  function rawCreate(rec) {
    const draft = begin(rec.id, rec.type)
    for (const k of Object.keys(rec)) if (k !== 'id' && k !== 'type' && k !== 'c' && k !== 'fu') setField(draft, k, rec[k])
    cur.tails.clear()
  }

  /** Records of `type` whose ref `field` names `target`, as the transaction sees them. Tombstones included. */
  function related(type, field, target) {
    const out = []
    const key = type + SEP + field
    const noted = cur.links.get(key + SEP + target)
    const targets = refIdx.get(key)
    const ids = targets && targets.get(target)
    if (ids) {
      for (const id of ids) {
        if (noted && noted.has(id)) continue
        const rec = peek(id)
        if (rec[field] === target) out.push(rec)
      }
    }
    if (noted) {
      for (const id of noted) {
        const rec = cur.overlay.get(id)
        if (rec && rec.type === type && rec[field] === target) out.push(rec)
      }
    }
    return out
  }

  /** The live siblings in one container, as the transaction sees them, without the record `except`. */
  function siblings(type, parent, except) {
    const field = parentField(type)
    let all
    if (field !== null) all = missing(parent) ? [] : related(type, field, parent)
    else {
      all = []
      for (const id of byType.get(type) || NONE) all.push(peek(id))
      for (const id of cur.made.get(type) || NONE) all.push(cur.overlay.get(id))
    }
    return all.filter((rec) => rec.deleted !== true && rec.id !== except)
  }

  /** A key between two siblings (null: an open end), or null when R7 asks for a rebalance instead. */
  function between(lo, hi) {
    const a = lo ? lo.pos : null
    const b = hi ? hi.pos : null
    if ((lo && typeof a !== 'string') || (hi && typeof b !== 'string') || (a !== null && a === b)) return null
    let key
    try {
      key = keyBetween(a, b)
    } catch (err) {
      if (err && err.code === 'E_ORDER') return null
      throw err
    }
    return key.length <= POS_MAX && (a === null || key > a) && (b === null || key < b) ? key : null
  }

  /** R7: every sibling gets a short, evenly spaced key; `draft` lands at `index` among the sorted `sibs`. */
  function rebalance(sibs, index, draft) {
    const order = sibs.slice(0, index).concat([draft], sibs.slice(index))
    const keys = keysBetween(null, null, order.length)
    for (let i = 0; i < order.length; i++) {
      if (order[i].pos !== keys[i]) setField(open(order[i].id), 'pos', keys[i])
    }
  }

  const tailKey = (type, parent) => type + SEP + (missing(parent) ? '' : parent)

  /** Give a new ordered record the key after its last sibling. The last key of each container is remembered. */
  function append(draft) {
    const field = parentField(draft.type)
    const parent = field === null ? null : draft[field]
    const key = tailKey(draft.type, parent)
    let tail = cur.tails.get(key)
    let sibs = null
    if (tail === undefined) {
      sibs = siblings(draft.type, parent, draft.id)
      tail = null
      for (const rec of sibs) if (typeof rec.pos === 'string' && (tail === null || rec.pos > tail)) tail = rec.pos
    }
    const pos = between(tail === null ? null : { pos: tail }, null)
    if (pos !== null) draft.pos = pos
    else {
      if (sibs === null) sibs = siblings(draft.type, parent, draft.id)
      sibs.sort(byPos)
      rebalance(sibs, sibs.length, draft)
    }
    cur.tails.set(key, draft.pos)
  }

  /** 7.8: a new record of a numbered type (a card) takes the next number. One that brings a number keeps it and the counter follows. */
  function number(draft, { field, counter }) {
    if (!peek('ws')) rawCreate({ id: 'ws', type: 'workspace' })
    const seq = valueOf(peek('ws'), counter) || 0
    if (!own(draft, field)) {
      draft[field] = seq + 1
      rawSet('ws', counter, seq + 1)
    } else if (draft[field] > seq) rawSet('ws', counter, draft[field])
  }

  /**
   * DECISIONS 67: one record (a `move`) for every record of a traced type (a card) whose container (the list) is another
   * one than before the transaction, whoever changed it and however. Written past the checks of create(): what it comes
   * from may be deleted. `since` says how long it had been there, where no other of these records does (it came there by
   * an older app, or by hand): the stamp of the field is the only thing that knows, and this transaction replaces it.
   */
  function noteMoves() {
    for (const { type, field, into } of TRACED) {
      for (const [id, draft] of Array.from(cur.overlay)) {
        if (draft.type !== type || draft.deleted === true) continue
        const base = recs.get(id)
        if (!base || valueOf(base, field) === valueOf(draft, field)) continue
        let moveId
        do moveId = makeId(TYPES[into].prefix, now, rand)
        while (peek(moveId))
        const move = begin(moveId, into)
        setField(move, type, id)
        setField(move, 'from', valueOf(base, field))
        setField(move, 'to', valueOf(draft, field))
        const came = stampOf(base, field)
        const told = related(into, type, id).some((m) => m.id !== moveId && [recs.get(m.id).c, stampOf(recs.get(m.id), 'deleted')].includes(came))
        if (came !== base.c && !told && isStamp(came)) setField(move, 'since', new Date(stampTime(came)).toISOString())
      }
    }
  }

  /** The record and everything it contains (7.7), as the transaction sees them, tombstones included. */
  function subtree(root) {
    const out = [root]
    const seen = new Set([root.id])
    for (let i = 0; i < out.length; i++) {
      const rec = out[i]
      for (const [type, field] of CONTAINS[rec.type] || NONE) {
        for (const child of related(type, field, rec.id)) {
          if (seen.has(child.id)) continue
          seen.add(child.id)
          out.push(child)
        }
      }
    }
    return out
  }

  /** What tells one deletion from another: the stamp of `deleted`, or '' for one made in this transaction. */
  function deletionMark(id) {
    const base = recs.get(id)
    return base && base.deleted === true ? stampOf(base, 'deleted') : ''
  }

  /** Check a value given by a caller. Returns it normalised, or null for "no value". */
  function clean(type, field, value) {
    if (!isFieldName(field)) throw invalid('not a field name: ' + String(field), { field })
    if (field === 'deleted') throw invalid('`deleted` is changed with remove() and restore()', { field })
    if (missing(value)) return null
    if (!isJson(value, 0)) throw invalid(type + '.' + field + ': not a JSON value', { type, field })
    const res = normaliseValue(fieldDef(type, field), value)
    if (!res.ok) throw invalid(type + '.' + field + ': ' + res.reason, { type, field, reason: res.reason })
    return res.value
  }

  const alive = (id, type) => {
    const rec = peek(id)
    return !!rec && rec.deleted !== true && rec.type === type
  }

  /** E_REF unless a new ref, or each member a set did not have before, names a live record of the right type. */
  function checkRefs(type, field, value, current) {
    const def = fieldDef(type, field)
    if (!def || value === null) return
    const fail = (id) => new PlanfileError('E_REF', type + '.' + field + ': no live ' + def.of + ' has the id ' + id, { type, field, ref: id })
    if (def.kind === 'ref') {
      if (!alive(value, def.of)) throw fail(value)
    } else if (def.kind === 'set') {
      for (const member of value) {
        if (!(Array.isArray(current) && current.includes(member)) && !alive(member, def.of)) throw fail(member)
      }
    }
  }

  const api = Object.freeze({
    get(id, opts) {
      need()
      const draft = cur.overlay.get(id)
      if (!draft) return get(id, opts)
      if (draft.deleted === true && !(opts && opts.deleted)) return undefined
      const base = recs.get(id)
      return canonRecord(base ? { ...draft, c: base.c, fu: base.fu } : draft)
    },

    create(type, fields, opts) {
      need()
      if (!isTypeName(type)) throw invalid('not a type name: ' + String(type), { type })
      const input = missing(fields) ? {} : fields
      if (typeof input !== 'object' || Array.isArray(input)) throw invalid('the fields of a new record must be an object')
      let id = opts && !missing(opts.id) ? opts.id : null
      if (id !== null) {
        if (!isId(id)) throw invalid('not an id: ' + String(id), { id })
        if (peek(id)) throw new PlanfileError('E_EXISTS', 'the id ' + id + ' is already used', { id })
      }
      if (type === 'workspace' && id !== 'ws') throw invalid('a workspace has one workspace record, `ws`')
      const values = {}
      for (const field of Object.keys(input)) {
        const value = clean(type, field, input[field])
        if (value !== null) values[field] = value
      }
      const known = own(TYPES, type) ? TYPES[type] : null
      if (known) {
        for (const field of Object.keys(known.fields)) {
          if (known.fields[field].required && !own(values, field)) throw new PlanfileError('E_REQUIRED', type + '.' + field + ' is required', { type, field })
        }
      }
      for (const field of Object.keys(values)) checkRefs(type, field, values[field], null)
      if (id === null) {
        do id = makeId(known ? known.prefix : 'x', now, rand)
        while (peek(id))
      }
      const draft = begin(id, type)
      for (const field of Object.keys(values)) setField(draft, field, values[field])
      if (isOrdered(type)) {
        if (own(draft, 'pos')) cur.tails.delete(tailKey(type, draft[parentField(type)]))
        else append(draft)
      }
      if (NUMBER_OF.has(type)) number(draft, NUMBER_OF.get(type))
      return id
    },

    update(id, patch) {
      need()
      const rec = peek(id)
      if (!rec || rec.deleted === true) throw notFound(id)
      if (missing(patch) || typeof patch !== 'object' || Array.isArray(patch)) throw invalid('a patch must be an object', { id })
      const type = rec.type
      const sets = []
      for (const field of Object.keys(patch)) {
        if (patch[field] === undefined) continue // not given: null is what clears a field
        const value = clean(type, field, patch[field])
        const current = valueOf(rec, field)
        if (sameValue(current, value === null ? defaultOf(type, field) : value)) continue
        const def = fieldDef(type, field)
        if (value === null && def && (def.required || def.kind === 'pos')) throw new PlanfileError('E_REQUIRED', type + '.' + field + ' is required', { id, type, field })
        checkRefs(type, field, value, current)
        sets.push(field, value)
      }
      if (sets.length === 0) return
      const draft = open(id)
      for (let i = 0; i < sets.length; i += 2) {
        setField(draft, sets[i], sets[i + 1])
        if (sets[i] === 'pos' || sets[i] === parentField(type)) cur.tails.clear()
      }
    },

    remove(id) {
      need()
      const rec = peek(id)
      if (!rec) throw notFound(id)
      if (id === 'ws') throw invalid('the workspace record cannot be removed', { id })
      if (rec.deleted === true) return
      for (const r of subtree(rec)) if (r.deleted !== true) setField(open(r.id), 'deleted', true)
      cur.tails.clear()
    },

    restore(id) {
      need()
      const rec = peek(id)
      if (!rec) throw notFound(id)
      if (rec.deleted !== true) return
      const mark = deletionMark(id)
      for (const r of subtree(rec)) if (r.deleted === true && deletionMark(r.id) === mark) setField(open(r.id), 'deleted', null)
      cur.tails.clear()
    },

    move(id, where) {
      need()
      const rec = peek(id)
      if (!rec || rec.deleted === true) throw notFound(id)
      const type = rec.type
      if (!isOrdered(type)) throw invalid(type + ' records have no order', { id, type })
      const w = where || {}
      if (!missing(w.before) && !missing(w.after)) throw invalid('give `before` or `after`, not both', { id })
      const anchorId = !missing(w.before) ? w.before : !missing(w.after) ? w.after : null
      if (anchorId === id) throw invalid('a record cannot be placed next to itself', { id })
      let anchor = null
      if (anchorId !== null) {
        anchor = peek(anchorId)
        if (!anchor || anchor.deleted === true || anchor.type !== type) throw notFound(anchorId)
      }
      const field = parentField(type)
      const from = field === null ? null : valueOf(rec, field)
      let parent = from
      if (field === null) {
        if (!missing(w.parent)) throw invalid(type + ' records have no parent', { id, type })
      } else {
        if (w.parent !== undefined) parent = w.parent
        else if (anchor) parent = valueOf(anchor, field)
        if (missing(parent)) throw new PlanfileError('E_REQUIRED', type + '.' + field + ' is required', { id, type, field })
        if (anchor && valueOf(anchor, field) !== parent) throw invalid(anchorId + ' is not in ' + String(parent), { id, anchor: anchorId })
        if (parent !== from) {
          const res = normaliseValue(fieldDef(type, field), parent)
          if (!res.ok) throw invalid(type + '.' + field + ': ' + res.reason, { id, type, field })
          checkRefs(type, field, parent, from)
        }
      }
      const sibs = siblings(type, parent, id).sort(byPos)
      let index = sibs.length
      if (anchor) {
        const at = sibs.findIndex((s) => s.id === anchorId)
        if (at < 0) throw invalid(anchorId + ' is not a sibling', { id, anchor: anchorId })
        index = missing(w.before) ? at + 1 : at
      }
      const lo = index > 0 ? sibs[index - 1] : null
      const hi = index < sibs.length ? sibs[index] : null
      // already there: same container and already between the two neighbours
      if (parent === from && typeof rec.pos === 'string' && (!lo || byPos(lo, rec) < 0) && (!hi || byPos(rec, hi) < 0)) return
      const draft = open(id)
      if (parent !== from) setField(draft, field, parent)
      const pos = between(lo, hi)
      if (pos === null) rebalance(sibs, index, draft)
      else setField(draft, 'pos', pos)
      cur.tails.clear()
    },
  })

  // ---- commit ----

  /** Fields whose value differs between a record and its draft. */
  function changedFields(base, draft) {
    const out = []
    for (const k of Object.keys(draft)) {
      if (k !== 'id' && k !== 'type' && !sameValue(valueOf(base, k), valueOf(draft, k))) out.push(k)
    }
    for (const k of Object.keys(base)) {
      if (k === 'id' || k === 'type' || k === 'c' || k === 'fu' || own(draft, k)) continue
      if (!sameValue(base[k], defaultOf(base.type, k))) out.push(k)
    }
    return out
  }

  /** T7: add a step to the undo stack, or fold it into the last one. Any local change ends the chance to redo. */
  function remember(label, coalesce, items) {
    redoStack.length = 0
    if (items.length === 0) return
    const at = now()
    const key = missing(coalesce) ? null : coalesce
    const top = undoStack[undoStack.length - 1]
    if (key !== null && top && top.coalesce === key && at - top.at <= COALESCE_MS) {
      for (const item of items) {
        const old = top.items.find((x) => x.id === item.id && x.field === item.field)
        if (old) old.after = item.after
        else top.items.push(item)
      }
      top.items = top.items.filter((x) => !sameValue(x.before, x.after))
      top.at = at
      if (top.items.length === 0) undoStack.pop()
      return
    }
    undoStack.push({ label, coalesce: key, at, items })
    if (undoStack.length > UNDO_DEPTH) undoStack.shift()
  }

  /**
   * T6: what was done with these records is done. It leaves every step of undo and redo; the rest of a step stays. A
   * step nothing is left of goes, and typing no longer goes into the last one.
   */
  function seal(ids) {
    redoStack.length = 0 // any local change ends the chance to redo
    for (const step of undoStack) step.items = step.items.filter((item) => !ids.has(item.id))
    const left = undoStack.filter((step) => step.items.length > 0)
    undoStack.splice(0, undoStack.length, ...left)
    if (undoStack.length > 0) undoStack[undoStack.length - 1].coalesce = null
  }

  /**
   * `final`: the ids that are sealed beside the records changed here, or null. A record of which only a counter grew is
   * not. `settle`, when given, runs once the store has changed and before anyone hears of it.
   */
  function commit(state, label, origin, coalesce, final, settle) {
    const todo = []
    for (const [id, draft] of state.overlay) {
      if (state.purged.has(id)) continue
      const base = recs.get(id)
      const fields = base ? changedFields(base, draft) : null
      if (!base || fields.length > 0) todo.push({ base, draft, fields })
    }
    const gone = []
    for (const id of state.purged) {
      const base = recs.get(id)
      if (base) gone.push(base)
    }
    if (todo.length === 0 && gone.length === 0) return NONE // T2: no stamp, no undo step, no event
    const stamp = todo.length > 0 ? clock.tick() : null
    for (const entry of todo) {
      if (!entry.base) entry.rec = canonRecord({ ...entry.draft, c: stamp })
      else {
        const fu = { ...entry.base.fu }
        for (const f of entry.fields) fu[f] = stamp
        entry.rec = canonRecord({ ...entry.draft, c: entry.base.c, fu })
      }
    }
    // F9 order, so the event reads the same as diffData of the whole data before and after
    if (todo.length > 1) todo.sort((a, b) => compareRecords(a.rec, b.rec))
    if (gone.length > 1) gone.sort(compareRecords)
    const befores = gone.slice()
    const afters = []
    const items = []
    for (const entry of todo) {
      const base = entry.base
      const rec = entry.rec
      afters.push(rec)
      if (!base) {
        // T6: undoing a create deletes the record
        if (rec.deleted !== true) items.push({ id: rec.id, field: 'deleted', before: true, after: false })
        continue
      }
      befores.push(base)
      for (const f of entry.fields) {
        // a counter is no part of an undo step: undo and redo leave it where it is, so no number is handed out twice
        if (!isCounter(rec.type, f)) items.push({ id: rec.id, field: f, before: valueOf(base, f), after: valueOf(rec, f) })
      }
    }
    const changes = Object.freeze(diffData({ records: befores }, { records: afters }))
    // nothing above touched the store; nothing below can throw
    for (const entry of todo) swap(entry.base, entry.rec)
    for (const base of gone) swap(base, undefined)
    version++
    if (missing(header.docId)) header.docId = makeId('w', now, rand) // F12
    if (final) seal(new Set([...final, ...items.map((item) => item.id), ...gone.map((rec) => rec.id)]))
    else if (origin === 'local') remember(label, coalesce, items)
    if (settle) settle()
    emit({ origin, label, changes })
    return changes
  }

  /** Run `fn` as one transaction. Returns { result, changes }. */
  function run(label, fn, origin, coalesce, final, settle) {
    guard()
    let state
    let result
    cur = { overlay: new Map(), purged: new Set(), links: new Map(), made: new Map(), tails: new Map() }
    try {
      result = fn(api)
      state = cur
    } finally {
      cur = null
    }
    return { result, changes: commit(state, label, origin, coalesce, final, settle) }
  }

  function tx(label, fn, opts) {
    guard()
    if (typeof fn !== 'function') throw invalid('a transaction needs a function')
    const o = opts || {}
    const final = o.final === true ? NONE : missing(o.final) || o.final === false ? null : o.final
    if (final !== null && (!Array.isArray(final) || !final.every(isId))) throw invalid('`final` is true or a list of ids', { final })
    const noted = (t) => {
      const result = fn(t)
      noteMoves()
      return result
    }
    return run(label, noted, missing(o.origin) ? 'local' : o.origin, o.coalesce, final).result
  }

  // ---- undo and redo (T6) ----

  function replay(from, to, dir) {
    guard()
    const step = from.pop()
    if (!step) return { applied: 0, skipped: 0 }
    const done = []
    let skipped = 0
    let settled = false
    // the stacks are brought up to date before the event goes out, so a subscriber reads the right canUndo / canRedo
    const settle = () => {
      if (settled) return
      settled = true
      if (done.length > 0) {
        to.push({ label: step.label, coalesce: null, at: step.at, items: done })
        if (to.length > UNDO_DEPTH) to.shift()
      }
      // a step that was stepped over no longer takes new typing
      if (undoStack.length > 0) undoStack[undoStack.length - 1].coalesce = null
    }
    try {
      run(step.label, () => {
        for (const item of step.items) {
          const expect = dir === 'undo' ? item.after : item.before
          const rec = peek(item.id)
          if (!rec || !sameValue(valueOf(rec, item.field), expect)) {
            skipped++
            continue
          }
          rawSet(item.id, item.field, dir === 'undo' ? item.before : item.after)
          done.push(item)
        }
      }, dir, undefined, null, settle)
    } catch (err) {
      if (!settled) from.push(step)
      throw err
    }
    settle()
    return { applied: done.length, skipped }
  }

  // ---- whole-data operations ----

  function setBookkeeping(values) {
    guard() // T9: a read-only store keeps the bookkeeping it was given too
    const v = values || {}
    for (const k of BOOKKEEPING) {
      if (v[k] === undefined || v[k] === header[k]) continue
      header[k] = v[k]
      dataMemo = null
    }
  }

  function setDocId(id) {
    guard()
    if (id !== null && !isId(id)) throw invalid('not an id: ' + String(id), { id })
    if ((missing(header.docId) ? null : header.docId) === id) return
    header.docId = id
    version++
    emit({ origin: 'local', label: 'docId', changes: NONE })
  }

  const contentOf = (h) => contentKeyOf({ ...h, records: NONE, quarantine: NONE })
  const larger = (a, b) => (missing(a) ? b : missing(b) || a >= b ? a : b)

  /** Make the store equal to filled `incoming`. `whole`: take its bookkeeping too (a different workspace). */
  function adopt(incoming, origin, label, whole) {
    guard()
    const befores = []
    const afters = []
    const before = recs.size
    let matched = 0
    let seen = ''
    for (const raw of incoming.records) {
      const rec = Object.isFrozen(raw) ? raw : canonRecord(raw)
      const old = recs.get(rec.id)
      if (old !== undefined) {
        matched++
        if (old === rec || recordLine(old) === recordLine(rec)) continue
        befores.push(old)
      }
      afters.push(rec)
      seen = latestStamp(rec, seen)
    }
    const gone = []
    if (matched < before) {
      const kept = new Set()
      for (const raw of incoming.records) kept.add(raw.id)
      for (const rec of recs.values()) if (!kept.has(rec.id)) gone.push(rec)
    }
    // only the records that differ go through diffData; in F9 order it answers as it would for the whole data
    const changes = gone.length > 0 || afters.length > 0 ? Object.freeze(diffData({ records: sortRecords(gone).concat(befores) }, { records: sortRecords(afters) })) : NONE
    const next = headerOf(incoming)
    const contentChanged = contentOf(next) !== contentOf(header)
    const held = incoming.quarantine || NONE
    const quarantineChanged = held !== quarantine && JSON.stringify(held) !== JSON.stringify(quarantine)
    if (!whole) {
      // F13: bookkeeping belongs to saves. `rev` and `hlc` only grow; the rest stays as the last save left it.
      next.rev = larger(header.rev, next.rev)
      next.hlc = larger(header.hlc, next.hlc)
      next.savedAt = header.savedAt
      next.savedBy = header.savedBy
      for (const k of BOOKKEEPING) if (next[k] === undefined) delete next[k]
    }
    // nothing above touched the store
    for (const rec of afters) swap(recs.get(rec.id), rec)
    for (const old of gone) swap(old, undefined)
    if (contentChanged || BOOKKEEPING.some((k) => next[k] !== header[k])) {
      header = next
      dataMemo = null
    }
    if (quarantineChanged) quarantine = Object.freeze(held.slice())
    if (seen !== '') clock.observe(seen)
    if (typeof incoming.hlc === 'string') clock.observe(incoming.hlc)
    if (whole) {
      // T6: another workspace; cleared before the event goes out, so a subscriber reads the right canUndo / canRedo
      undoStack.length = 0
      redoStack.length = 0
    }
    if (changes.length > 0 || contentChanged || quarantineChanged) {
      version++
      emit({ origin, label, changes })
    }
    return changes
  }

  function applyData(incoming, origin, label) {
    const from = missing(origin) ? 'external' : origin
    return adopt(incoming, from, missing(label) ? from : label, false)
  }

  function load(incoming) {
    return adopt(incoming, 'load', 'load', true)
  }

  /**
   * K4: one undoable transaction after which the live records are those of `target`, field for field.
   * A counter is an exception: it keeps the larger of its value here and in `target`, and so never goes down.
   * So are the lasting types: what is here of them stays as it is, and only what this store never had comes.
   */
  function replaceLive(target, label) {
    guard()
    return run(missing(label) ? 'Replace records' : label, () => {
      const live = new Set()
      for (const raw of target.records) {
        if (raw.deleted === true) continue
        const want = Object.isFrozen(raw) ? raw : canonRecord(raw)
        live.add(want.id)
        const have = recs.get(want.id)
        if (!have) {
          rawCreate(want)
          continue
        }
        if (lasting.includes(have.type)) continue
        if (have === want || recordLine(have) === recordLine(want)) continue
        if (have.type !== want.type) throw new PlanfileError('E_STATE', 'the record ' + want.id + ' is a ' + have.type + ' here and a ' + want.type + ' there', { id: want.id })
        const names = new Set(fieldNames(have))
        for (const f of fieldNames(want)) names.add(f)
        for (const f of names) {
          if (isCounter(have.type, f) && cmpCounter(valueOf(have, f), valueOf(want, f)) >= 0) continue
          rawSet(want.id, f, valueOf(want, f))
        }
      }
      for (const rec of recs.values()) if (rec.deleted !== true && !live.has(rec.id) && !lasting.includes(rec.type)) rawSet(rec.id, 'deleted', true)
    }, 'local').changes.length
  }

  // ---- maintenance ----

  /** R13 then R12. Returns the number of records deleted or purged. Not undoable. */
  function maintain() {
    guard()
    const at = now()
    const settings = settingsOf(recs.get('ws'))
    return run('Maintenance', (t) => {
      for (const rule of EXPIRING) {
        if (!(settings[rule.setting] > 0)) continue
        const limit = at - settings[rule.setting] * DAY_MS
        for (const id of byType.get(rule.type) || NONE) {
          const rec = recs.get(id)
          if (rec.deleted === true || rec[rule.flag] !== true || typeof rec[rule.at] !== 'string') continue
          if (Date.parse(rec[rule.at]) < limit) t.remove(id)
        }
      }
      // the moves of a card that is gone for good. (Of one that is deleted they stay: it may be restored.)
      for (const { type, into } of TRACED) {
        for (const id of byType.get(into) || NONE) {
          const move = recs.get(id)
          if (move.deleted !== true && typeof move[type] === 'string' && !recs.has(move[type])) t.remove(id)
        }
      }
      const limit = at - settings.purgeDays * DAY_MS
      for (const rec of recs.values()) {
        if (rec.deleted !== true || rec.id === 'ws') continue
        const stamp = stampOf(rec, 'deleted')
        if (isStamp(stamp) && stampTime(stamp) < limit) cur.purged.add(rec.id)
      }
    }, 'maintenance').changes.length
  }

  /** R14. Returns the number of records (cards) that got a new number. Not undoable. */
  function repairNumbers() {
    guard()
    let repaired = 0
    for (const rule of NUMBERED) repaired += repairNumbersOf(rule)
    return repaired
  }

  function repairNumbersOf({ type, field, counter, label }) {
    const groups = new Map()
    let top = 0
    for (const id of byType.get(type) || NONE) {
      const rec = recs.get(id)
      if (rec.deleted === true || typeof rec[field] !== 'number') continue
      if (rec[field] > top) top = rec[field]
      const group = groups.get(rec[field])
      if (group) group.push(rec)
      else groups.set(rec[field], [rec])
    }
    const losers = []
    for (const group of groups.values()) {
      if (group.length < 2) continue
      group.sort(byCreation)
      for (let i = 1; i < group.length; i++) losers.push(group[i])
    }
    if (losers.length === 0) return 0
    losers.sort(byCreation)
    run(label, () => {
      if (!peek('ws')) rawCreate({ id: 'ws', type: 'workspace' })
      // never below a number a live record already has, so one pass always ends without duplicates
      let seq = Math.max(valueOf(peek('ws'), counter) || 0, top)
      for (const rec of losers) rawSet(rec.id, field, ++seq)
      rawSet('ws', counter, seq)
    }, 'maintenance')
    return losers.length
  }

  /**
   * R11: an orphan of a rescued type (a card) goes to a container named "Recovered" (a list) on the last known
   * place of its container (the board), or on the first one there is.
   */
  function adoptOrphans() {
    guard()
    let adopted = 0
    for (const rule of RESCUED) adopted += adoptOrphansOf(rule)
    return adopted
  }

  function adoptOrphansOf({ type, into, on }) {
    const lost = orphans().filter((rec) => rec.type === type).sort(byPos)
    if (lost.length === 0) return 0
    run('Recover orphans', (t) => {
      const homes = new Map()
      let first = null
      const firstPlace = () => {
        if (first === null) {
          const places = list(on)
          first = places.length > 0 ? places[0].id : t.create(on, { name: RECOVERED })
        }
        return first
      }
      const homeOn = (placeId) => {
        let id = homes.get(placeId)
        if (id === undefined) {
          const found = children(placeId, into).find((l) => l.name === RECOVERED && l.archived !== true)
          id = found ? found.id : t.create(into, { [parentField(into)]: placeId, name: RECOVERED })
          homes.set(placeId, id)
        }
        return id
      }
      for (const rec of lost) {
        const was = recs.get(rec[parentField(type)])
        const place = was && was.type === into ? recs.get(was[parentField(into)]) : undefined
        const placeId = place && place.type === on && place.deleted !== true ? place.id : firstPlace()
        t.move(rec.id, { parent: homeOn(placeId) })
      }
      noteMoves()
    }, 'local')
    return lost.length
  }

  // ---- build ----

  let high = typeof header.hlc === 'string' && isStamp(header.hlc) ? header.hlc : ''
  for (const raw of data.records) {
    const rec = Object.isFrozen(raw) ? raw : canonRecord(raw)
    swap(recs.get(rec.id), rec)
    high = latestStamp(rec, high)
  }
  if (high !== '') clock.observe(high) // R2: the largest stamp stands for all of them

  return {
    get version() {
      return version
    },
    get readonly() {
      return readonly
    },
    get header() {
      return { ...header }
    },
    get docId() {
      return missing(header.docId) ? null : header.docId
    },
    get canUndo() {
      return undoStack.length > 0
    },
    get canRedo() {
      return redoStack.length > 0
    },
    /** The label of the step undo() would take back, or null: what an interface says beside "Undo". */
    get undoLabel() {
      return undoStack.length > 0 ? undoStack[undoStack.length - 1].label : null
    },
    /** The label of the step redo() would bring back, or null. */
    get redoLabel() {
      return redoStack.length > 0 ? redoStack[redoStack.length - 1].label : null
    },
    get problems() {
      return problems()
    },
    get,
    list,
    children,
    value: valueOf,
    tx,
    undo: () => replay(undoStack, redoStack, 'undo'),
    redo: () => replay(redoStack, undoStack, 'redo'),
    subscribe(fn) {
      subs.add(fn)
      return () => {
        subs.delete(fn)
      }
    },
    data: currentData,
    contentKey,
    orphans,
    adoptOrphans,
    maintain,
    repairNumbers,
    setBookkeeping,
    setDocId,
    applyData,
    load,
    replaceLive,
  }
}
