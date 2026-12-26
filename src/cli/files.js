// The commands of the command-line tool that work on records, files and apps as such (spec section 13, rules C1 to C3).
// An app adds the everyday ones, which speak of its records by their names (src/commands); main.js reads the command line.
// Nothing here knows Node or a browser: files, output and the clock come from the shell the tool runs in (context).
//
// It is how scripts and coding agents change a workspace file without hand-editing JSON: everything it writes is
// stamped and the header is updated, so an app that has the file linked merges the change correctly (rule G9).
//
// Every command reads a file the same way (readPlanfile, openWorkspace) and writes it the same way (save):
//   read    text → extractDataText → parseDataText → migrateData → normaliseData → fillMissing → createStore
//   write   rev + 1, savedAt, savedBy, hlc → serializeData → spliceFile into the text that was read → write in one step
import { APP } from '../parts/app.js'
import { renameWorkspace } from '../shell/actions-file.js'
import { CLIENT_EXTERNAL, createClock, randomClient } from '../core/clock.js'
import { realNow, realRand } from '../core/env.js'
import { PlanfileError } from '../core/errors.js'
import { contentKey, emptyData, extractDataText, extractParts, parseDataText, sameHeader, serializeData, spliceFile, titleOf } from '../core/format.js'
import { makeId } from '../core/ids.js'
import { adoptExternal, mergeData } from '../core/merge.js'
import { migrateData } from '../core/migrate.js'
import { fillMissing, normaliseData } from '../core/normalise.js'
import { TYPE_ORDER, isFieldName, isTypeName, refFields } from '../core/registry.js'
import { createStore } from '../core/store.js'
import { compareVersions, replaceApp, spellsMarkerTwice } from '../core/upgrade.js'
import { SCHEMA } from '../core/version.js'

// ---------------------------------------------------------------------------------------------------------------------
// Failures. Everything thrown on purpose has a `code`: a PlanfileError code, or Node's own (ENOENT) for the disk.

export const fail = (code, message, info) => new PlanfileError(code, message, info)
export const usageError = (message) => fail('E_USAGE', message)
// One line for a terminal: blanks, line ends and control characters as one blank. Text from a file must not be able
// to add lines to what this tool says, or to send escape sequences to the terminal it is read in.
export const oneLine = (s) => String(s).replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim()
export const count = (n, word) => n + ' ' + word + (n === 1 ? '' : 's')
export const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x)

/** The same failure with the file it belongs to in front, so a message about one of three files says which. */
export function inFile(path, err) {
  if (!(err instanceof PlanfileError)) return err
  return fail(err.code, path + ': ' + err.message, err.info)
}

// ---------------------------------------------------------------------------------------------------------------------
// One run: where output goes, the clock and the client id (R3: a new one for every run).

/**
 * What a command works with. `io` comes from the shell the tool runs in (tools/planfile.mjs, tools/native):
 *   out(text), err(text)   one line or more for standard output and standard error
 *   stdin()                all of standard input as text
 *   read(path)             a file's text; throws an error with a `code` and a message that names the file
 *   write(path, text)      replaces a file in one step (C1), or leaves it as it was and throws the same way (C2)
 *   exists(path)           whether something has that name
 *   same(a, b)             whether two paths name one place
 *   app()                  { path, text } of the file `new` takes the app from when none is named
 *   updater                in the programs only: what `self-update` needs (update.js)
 *   program                how the tool is called, for the texts
 * `now`, `rand` and `schema` are for tests.
 */
export function context(io) {
  const now = io.now || realNow
  const rand = io.rand || realRand
  return { ...io, schema: Number.isInteger(io.schema) ? io.schema : SCHEMA, now, rand, clock: createClock({ now, client: randomClient(rand) }) }
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading.

/** R2: the clock observes the header's `hlc` and every stamp in the data. */
function observe(clock, data) {
  clock.observe(data.hlc)
  for (const rec of data.records) {
    clock.observe(rec.c)
    if (rec.fu) for (const k of Object.keys(rec.fu)) clock.observe(rec.fu[k])
  }
}

/**
 * A file's text as far as normalised data: { path, text, dataText, raw, parts, data, problems, changed, migrated }.
 * `raw` is the data as parsed (its header is what G9 compares); `data` is migrated to this tool's schema and
 * normalised (R8, R9) but not yet filled (R10); `changed` says whether that already altered the content.
 */
function parsePlanfile(path, text, ctx) {
  const dataText = extractDataText(text)
  if (dataText === null) throw fail('E_NOT_PLANFILE', path + ' is not a Planfile file: it has no data block')
  try {
    const raw = parseDataText(dataText)
    const step = migrateData(raw, ctx.schema)
    const norm = normaliseData(step.data)
    observe(ctx.clock, norm.data)
    return { path, text, dataText, raw, parts: extractParts(text), data: norm.data, problems: norm.problems, changed: step.migrated || norm.changed, migrated: step.migrated }
  } catch (err) {
    throw inFile(path, err)
  }
}

function readPlanfile(path, ctx) {
  return parsePlanfile(path, ctx.read(path), ctx)
}

function storeOf(data, ctx) {
  return createStore({ data, clock: ctx.clock, now: ctx.now, rand: ctx.rand })
}

/**
 * One file as a store. `key` is the content the file holds now, and `changed` whether loading already altered it
 * (migration, R9 repairs, R10 fills): such changes reach the disk with the next write (spec 7.6).
 */
export function openWorkspace(path, ctx) {
  const file = readPlanfile(path, ctx)
  const filled = fillMissing(file.data, ctx.clock.tick(CLIENT_EXTERNAL))
  const store = storeOf(filled.data, ctx)
  return { ...file, store, changed: file.changed || filled.changed, key: store.contentKey() }
}

// ---------------------------------------------------------------------------------------------------------------------
// Writing.

const changedMeanwhile = (path) => fail('E_CONFLICT', path + ' was changed by something else while this command ran; nothing was written: run it again')

/**
 * Write the store's data into `shell` (the text of a Planfile file) and put the result at `target`.
 * Header bookkeeping (F13): rev + 1, savedAt, savedBy = this run's client, hlc = the highest stamp seen or issued.
 * Every character of `shell` outside the data block and the title is kept (spec 6.2, splice).
 * `changing`: `shell` is what `target` held when it was read, and it must hold that still.
 */
export function save(store, { target, shell, parts, migrated, changing = false }, ctx) {
  const header = store.header
  if (migrated && parts && parts.schema < header.schema) {
    // V3: the app in the file could no longer write its own data
    throw fail('E_NEWER_SCHEMA', target + ': the data was migrated to schema ' + header.schema + ' but the app in the file understands schema ' + parts.schema + ': run update-app first')
  }
  const rev = Number.isInteger(header.rev) && header.rev >= 0 ? header.rev : 0
  store.setBookkeeping({ rev: rev + 1, savedAt: new Date(ctx.now()).toISOString(), savedBy: ctx.clock.client, hlc: ctx.clock.peek() })
  const data = store.data()
  const dataText = serializeData(data)
  const text = spliceFile(shell, dataText, titleOf(data))
  // the self-check of rule S3: what a reader will find in the file is what was meant, and it parses
  let found = null
  try {
    found = parseDataText(extractDataText(text))
  } catch {
    found = null
  }
  if (found === null || extractDataText(text) !== dataText) throw fail('E_SERIALIZE', target + ': the data did not survive being placed in the file; nothing was written')
  // the app may have the same file open and save it while this command runs: what it wrote meanwhile must not be lost
  if (changing && ctx.read(target) !== shell) throw changedMeanwhile(target)
  ctx.write(target, text)
  return { rev: rev + 1, text }
}

// ---------------------------------------------------------------------------------------------------------------------
// new

/**
 * `new <out.html> --name <name> [--from <html>] [--force]`. The app comes from the source file; its data is not
 * copied: the new workspace is empty, has its own docId, the given name, and rev 1.
 */
export function cmdNew({ out, name, from = null, force = false }, io) {
  const ctx = context(io)
  if (typeof name !== 'string' || name.trim() === '') throw usageError('new: --name needs a name that is not empty')
  if (!force && ctx.exists(out)) throw fail('E_EXISTS', out + ' already exists (use --force to replace it)')
  const { path: source, text: shell } = from === null ? ctx.app() : { path: from, text: ctx.read(from) }
  const parts = extractParts(shell)
  if (!parts || extractDataText(shell) === null) throw fail('E_NOT_PLANFILE', source + ' is not a Planfile file')
  // DECISIONS 36: a hand-made source whose styles spell the data marker would get the data spliced in at the wrong place
  if (spellsMarkerTwice(shell)) throw fail('E_NOT_PLANFILE', source + ' spells the data block marker more than once: it is not a file Planfile wrote')
  if (parts.schema < ctx.schema) {
    throw fail('E_NEWER_SCHEMA', source + ': its app understands schema ' + parts.schema + ', this tool writes schema ' + ctx.schema)
  }
  const store = storeOf(emptyData(ctx.schema), ctx)
  try {
    store.tx('New workspace', (t) => t.update('ws', { name }))
  } catch (err) {
    throw inFile('--name', err)
  }
  if (store.docId === null) store.setDocId(makeId('w', ctx.now, ctx.rand))
  save(store, { target: out, shell, parts, migrated: false }, ctx)
  ctx.out('created ' + out + '  docId ' + store.docId + '  build ' + parts.build)
  return { code: 0, docId: store.docId, build: parts.build }
}

// ---------------------------------------------------------------------------------------------------------------------
// info, validate

/** Why a record is an orphan (R11): the first required ref that names nothing live of the right type. */
function orphanReason(store, rec) {
  for (const ref of refFields(rec.type)) {
    if (ref.kind !== 'ref' || !ref.required) continue
    const id = rec[ref.field]
    if (id === undefined || id === null) return 'has no ' + ref.field
    const target = store.get(id, { deleted: true })
    if (!target) return ref.field + ' ' + id + ' does not exist'
    if (target.type !== ref.of) return ref.field + ' ' + id + ' is a ' + target.type + ', not a ' + ref.of
    if (target.deleted === true) return ref.field + ' ' + id + ' is deleted'
  }
  return 'its container is missing'
}

/**
 * Quarantine entries and orphans, as `{ where, id, reason }` (id is null when the entry has none). The reasons
 * are the ones normaliseData gave while reading: only it knows that an id repeats an earlier record's.
 */
function problemsOf(ws) {
  const held = ws.problems.map((p) => ({ where: 'quarantine', id: p.id, reason: p.reason }))
  const orphans = ws.store.orphans().map((rec) => ({ where: 'orphan', id: rec.id, reason: rec.type + ': ' + orphanReason(ws.store, rec) }))
  return held.concat(orphans)
}

/** `info <file> [--json]`: header, the app's build id and schema, counts per type (live / deleted), problems. */
export function cmdInfo({ file, json = false }, io) {
  const ctx = context(io)
  const ws = openWorkspace(file, ctx)
  const data = ws.store.data()
  const header = {}
  for (const k of Object.keys(ws.raw)) if (k !== 'records' && k !== 'quarantine') header[k] = ws.raw[k]
  const counts = {}
  for (const rec of data.records) {
    const c = counts[rec.type] || (counts[rec.type] = { live: 0, deleted: 0 })
    if (rec.deleted === true) c.deleted++
    else c.live++
  }
  const info = {
    file,
    name: titleOf(data),
    header,
    app: ws.parts ? { build: ws.parts.build, schema: ws.parts.schema } : null,
    counts,
    quarantine: ws.store.problems.length,
    orphans: ws.store.orphans().length,
  }
  if (json) {
    ctx.out(JSON.stringify(info, null, 2))
    return { code: 0, info }
  }
  const lines = ['file: ' + file, 'name: ' + oneLine(info.name)]
  for (const k of Object.keys(header)) lines.push(k + ': ' + (typeof header[k] === 'string' ? header[k] : JSON.stringify(header[k])))
  lines.push('app build: ' + (info.app ? info.app.build : '(no app found in the file)'))
  lines.push('app schema: ' + (info.app ? info.app.schema : '-'))
  lines.push('records (live / deleted):')
  for (const type of Object.keys(counts)) lines.push('  ' + type + ': ' + counts[type].live + ' / ' + counts[type].deleted)
  lines.push('quarantine: ' + info.quarantine)
  lines.push('orphans: ' + info.orphans)
  ctx.out(lines.join('\n'))
  return { code: 0, info }
}

/**
 * `validate <file>`: exit 0 when nothing is in quarantine and there are no orphans. Otherwise one line per problem
 * on standard output (`quarantine` or `orphan`, tab, id or `-`, tab, reason), one summary line on standard error, exit 1.
 */
export function cmdValidate({ file }, io) {
  const ctx = context(io)
  const ws = openWorkspace(file, ctx)
  const problems = problemsOf(ws)
  if (problems.length === 0) {
    ctx.out('ok: ' + count(ws.store.data().records.length, 'record') + ', nothing in quarantine, no orphans')
    return { code: 0, problems }
  }
  for (const p of problems) ctx.out(p.where + '\t' + (p.id === null ? '-' : oneLine(p.id)) + '\t' + oneLine(p.reason))
  const held = problems.filter((p) => p.where === 'quarantine').length
  ctx.err('planfile: ' + file + ': ' + count(problems.length, 'problem') + ' (' + held + ' in quarantine, ' + count(problems.length - held, 'orphan') + ')')
  return { code: 1, problems }
}

// ---------------------------------------------------------------------------------------------------------------------
// list, get

const LABEL_FIELDS = Object.freeze(['name', 'title', 'text', 'body'])
const LABEL_MAX = 80

/** A short human label for a record: its name, title, text or body on one line. */
function labelOf(rec) {
  for (const field of LABEL_FIELDS) {
    if (typeof rec[field] !== 'string') continue
    const s = oneLine(rec[field])
    return s.length > LABEL_MAX ? s.slice(0, LABEL_MAX - 1).replace(/[\uD800-\uDBFF]$/, '') + '…' : s // never half a character
  }
  return ''
}

/** `field=value` conditions as an object. A value is JSON when it parses as JSON, otherwise the text itself. */
function parseWhere(conds) {
  const where = {}
  for (const cond of conds) {
    const eq = cond.indexOf('=')
    const field = eq < 0 ? '' : cond.slice(0, eq)
    if (!isFieldName(field)) throw usageError('list: --where takes field=value, got ' + JSON.stringify(cond))
    const text = cond.slice(eq + 1)
    try {
      where[field] = JSON.parse(text)
    } catch {
      where[field] = text
    }
  }
  return where
}

/** One JSON array with one record per line, the way the file lays records out. */
function jsonLines(records) {
  return records.length === 0 ? '[]' : '[\n' + records.map((rec) => JSON.stringify(rec)).join(',\n') + '\n]'
}

/**
 * `list <file> --type <t> [--where field=value]… [--json] [--deleted] [--archived]`. Ordered types come by
 * (pos, id), others by id. Deleted and archived records are left out unless the flag asks for them as well;
 * orphans are always left out (`validate` lists them).
 */
export function cmdList({ file, type, where = [], json = false, deleted = false, archived = false }, io) {
  const ctx = context(io)
  if (!isTypeName(type)) throw usageError('list: --type needs a record type: ' + TYPE_ORDER.join(', '))
  const conds = Array.isArray(where) ? parseWhere(where) : where
  const ws = openWorkspace(file, ctx)
  const records = ws.store.list(type, { where: conds, deleted: !!deleted, archived: archived ? undefined : false })
  if (json) ctx.out(jsonLines(records))
  else if (records.length > 0) ctx.out(records.map((rec) => rec.id + '\t' + labelOf(rec)).join('\n'))
  return { code: 0, records }
}

/** `get <file> <id>`: one record as JSON, as the file holds it. A deleted record is shown too (`"deleted": true`). */
export function cmdGet({ file, id }, io) {
  const ctx = context(io)
  const ws = openWorkspace(file, ctx)
  const record = ws.store.get(id, { deleted: true })
  if (!record) throw fail('E_NOT_FOUND', file + ': no record has the id ' + id, { id })
  ctx.out(JSON.stringify(record, null, 2))
  return { code: 0, record }
}

// ---------------------------------------------------------------------------------------------------------------------
// apply

const OPS = Object.freeze(['create', 'update', 'remove', 'restore', 'move'])

/** The operations named by `--ops`: JSON text, `@path` (a file holding it) or `-` (standard input). */
function readOps(spec, ctx) {
  if (Array.isArray(spec)) return spec
  let text = spec
  let from = '--ops'
  if (spec === '-') {
    text = ctx.stdin()
    from = 'standard input'
  } else if (spec.startsWith('@')) {
    from = spec.slice(1)
    text = ctx.read(from)
  }
  let ops
  try {
    ops = JSON.parse(text)
  } catch (err) {
    throw fail('E_VALIDATION', from + ' is not valid JSON: ' + err.message)
  }
  if (!Array.isArray(ops)) throw fail('E_VALIDATION', from + ' must hold a JSON array of operations')
  return ops
}

/** Run one operation inside the transaction. Returns the id it created or touched. */
function runOp(t, op) {
  const invalid = (message) => fail('E_VALIDATION', message)
  if (!isObject(op)) throw invalid('an operation must be an object')
  if (!OPS.includes(op.op)) throw invalid('"op" must be one of ' + OPS.join(', '))
  const fields = op.fields === undefined || op.fields === null ? {} : op.fields
  if (!isObject(fields)) throw invalid('"fields" must be an object')
  if (op.op === 'create') {
    if (typeof op.type !== 'string') throw invalid('create needs a "type"')
    return t.create(op.type, fields, op.id === undefined || op.id === null ? undefined : { id: op.id })
  }
  if (typeof op.id !== 'string') throw invalid(op.op + ' needs an "id"')
  if (op.op === 'update') t.update(op.id, fields)
  else if (op.op === 'remove') t.remove(op.id)
  else if (op.op === 'restore') t.restore(op.id)
  else {
    const where = {}
    for (const k of ['parent', 'before', 'after']) if (op[k] !== undefined) where[k] = op[k]
    t.move(op.id, where)
  }
  return op.id
}

/**
 * `apply <file> --ops <json | @path | -> [--json]`. All operations run as ONE transaction: if any of them fails,
 * nothing is changed and the file is not touched. Prints the ids of created records, one per line, in the order of
 * the operations; with --json a JSON array of `{ op, id }`, one entry per operation.
 * When nothing changes (and loading the file changed nothing either) the file is not rewritten.
 */
export function cmdApply({ file, ops: spec, json = false }, io) {
  const ctx = context(io)
  const ops = readOps(spec, ctx)
  const ws = openWorkspace(file, ctx)
  const results = []
  let at = -1
  try {
    ws.store.tx('apply', (t) => {
      for (at = 0; at < ops.length; at++) {
        const id = runOp(t, ops[at])
        results.push({ op: ops[at].op, id })
      }
    })
  } catch (err) {
    if (!(err instanceof PlanfileError) || at < 0 || at >= ops.length) throw err
    const op = ops[at]
    const what = isObject(op) && typeof op.op === 'string' ? ' (' + op.op + (typeof op.id === 'string' ? ' ' + op.id : '') + ')' : ''
    throw fail(err.code, 'ops[' + at + ']' + what + ': ' + err.message, err.info)
  }
  const wrote = ws.changed || ws.store.contentKey() !== ws.key
  if (wrote) save(ws.store, { target: file, shell: ws.text, parts: ws.parts, migrated: ws.migrated, changing: true }, ctx)
  if (json) ctx.out(JSON.stringify(results))
  else {
    const created = results.filter((r) => r.op === 'create').map((r) => r.id)
    if (created.length > 0) ctx.out(created.join('\n'))
  }
  return { code: 0, wrote, results }
}

// ---------------------------------------------------------------------------------------------------------------------
// merge, git-merge

function mergeSummary(report, renumbered) {
  const taken = report.changes.filter((c) => c.winner === 'b').length
  return count(report.onlyB.length, 'record') + ' added from theirs, ' + count(taken, 'field') + ' taken from theirs, ' + count(renumbered, 'card number') + ' repaired'
}

/**
 * `merge <ours> <theirs> [-o <out>]`: mergeData of the two files (each migrated first if its schema is older),
 * then number repair (R14). The result is written into ours, or into <out>, always with the app of ours.
 * When ours already holds everything and no -o was given, nothing is written.
 */
export function cmdMerge({ ours, theirs, out = null }, io) {
  const ctx = context(io)
  const a = readPlanfile(ours, ctx)
  const b = readPlanfile(theirs, ctx)
  const stamp = ctx.clock.tick(CLIENT_EXTERNAL)
  const fa = fillMissing(a.data, stamp)
  const fb = fillMissing(b.data, stamp)
  const merged = mergeData(fa.data, fb.data)
  const store = storeOf(merged.data, ctx)
  const renumbered = store.repairNumbers()
  const target = out === null ? ours : out
  const changed = a.changed || fa.changed || store.contentKey() !== contentKey(fa.data)
  const inPlace = ctx.same(target, ours)
  if (!changed && inPlace) {
    ctx.out('nothing to merge: ' + ours + ' already holds everything in ' + theirs)
    return { code: 0, wrote: false, report: merged.report, renumbered }
  }
  save(store, { target, shell: a.text, parts: a.parts, migrated: a.migrated || b.migrated, changing: inPlace }, ctx)
  ctx.out('merged into ' + target + ': ' + mergeSummary(merged.report, renumbered))
  return { code: 0, wrote: true, report: merged.report, renumbered }
}

/** The file text without its data and its title: the app, as one comparable string. */
const shellOf = (text) => spliceFile(text, '', '')

/**
 * Which of the two files' app goes into the result of a git merge. The app is one unit: when only one side
 * changed it since the base, that side's is taken; when both did (or there is no base), the newer build, ours on a tie.
 */
function pickShell(base, ours, theirs) {
  const so = shellOf(ours.text)
  const st = shellOf(theirs.text)
  if (so === st) return ours
  const sb = base === null ? null : shellOf(base.text)
  if (sb === so) return theirs
  if (sb === st) return ours
  return ours.parts && theirs.parts && compareVersions(theirs.parts.build, ours.parts.build) > 0 ? theirs : ours
}

/**
 * `git-merge <base> <ours> <theirs>`, for a git merge driver (`driver = node tools/planfile.mjs git-merge %O %A %B`).
 * Rule G9 is applied to each side against the base: a side whose header equals the base's was edited by hand, so
 * its unstamped differences are stamped and the records it no longer has are deleted (adoptExternal); a side with
 * another header was saved by a Planfile writer and is taken as it is. The two results are merged, card numbers
 * are repaired, and the file is written into ours. An empty base (the file was added on both branches) means
 * there is nothing to adopt against: the two sides are simply merged.
 */
export function cmdGitMerge({ base, ours, theirs }, io) {
  const ctx = context(io)
  const o = readPlanfile(ours, ctx)
  const t = readPlanfile(theirs, ctx)
  const baseText = ctx.read(base)
  const b = baseText.trim() === '' ? null : parsePlanfile(base, baseText, ctx)
  // one stamp, newer than everything in the three files, for all that has to be stamped on either side
  const stamp = ctx.clock.tick(CLIENT_EXTERNAL)
  const baseData = b === null ? null : fillMissing(b.data, stamp).data
  const plain = fillMissing(o.data, stamp)
  const side = (s, filled) => (b !== null && sameHeader(s.raw, b.raw) ? adoptExternal(baseData, s.data, stamp) : filled)
  const merged = mergeData(side(o, plain.data), side(t, fillMissing(t.data, stamp).data))
  const store = storeOf(merged.data, ctx)
  const renumbered = store.repairNumbers()
  const shell = pickShell(b, o, t)
  const changed = o.changed || plain.changed || shell !== o || store.contentKey() !== contentKey(plain.data)
  if (changed) save(store, { target: ours, shell: shell.text, parts: shell.parts, migrated: o.migrated || t.migrated }, ctx)
  ctx.out('merged into ' + ours + ': ' + mergeSummary(merged.report, renumbered))
  return { code: 0, wrote: changed, report: merged.report, renumbered }
}

// ---------------------------------------------------------------------------------------------------------------------
// update-app

/**
 * `update-app <file> --from <html> [--force]` (spec 12.3): the source file's app (`from` null: the one ctx.app gives) with this file's data text and
 * title. The data text is kept character for character, header included; when the new app has a newer schema it
 * migrates the data itself the next time it boots.
 */
export function cmdUpdateApp({ file, from, force = false }, io) {
  const ctx = context(io)
  const text = ctx.read(file)
  const { path: name, text: source } = from === null ? ctx.app() : { path: from, text: ctx.read(from) }
  const dataText = extractDataText(text)
  if (dataText === null) throw fail('E_NOT_PLANFILE', file + ' is not a Planfile file: it has no data block')
  const parts = extractParts(text)
  let raw
  try {
    raw = parseDataText(dataText)
  } catch (err) {
    throw inFile(file, err)
  }
  let next
  try {
    next = replaceApp(source, dataText, titleOf(raw), { force, currentBuild: parts ? parts.build : null, currentApp: parts ? parts.app : APP.app })
  } catch (err) {
    if (err instanceof PlanfileError && err.code === 'E_OLDER_BUILD') throw fail(err.code, name + ': ' + err.message + ' (use --force to install it anyway)', err.info)
    throw inFile(name, err)
  }
  const now = extractParts(next)
  const was = parts ? parts.build : '(none)'
  if (next === text) {
    ctx.out(file + ' already has the app build ' + was)
    return { code: 0, wrote: false, build: was }
  }
  if (ctx.read(file) !== text) throw changedMeanwhile(file)
  ctx.write(file, next)
  ctx.out('replaced the app in ' + file + ': build ' + was + ' → ' + now.build + ' (app schema ' + now.schema + ')')
  return { code: 0, wrote: true, build: now.build }
}

// ---------------------------------------------------------------------------------------------------------------------
// export

/** `export <file> --json | --md`: the data object as pretty JSON, or what `outline(store)` of the app makes of it. */
export function cmdExport({ file, json = false, md = false, outline }, io) {
  const ctx = context(io)
  if (json === md) throw usageError('export: give exactly one of --json and --md')
  const ws = openWorkspace(file, ctx)
  const text = json ? JSON.stringify(ws.store.data(), null, 2) : outline(ws.store)
  ctx.out(text)
  return { code: 0, text }
}

// ---------------------------------------------------------------------------------------------------------------------
// For the commands of an app

/**
 * Open the file, let `fn(store, ctx)` change it and say what it did, and write once if anything changed. `fn` gives
 * { lines, ids }: lines of text, and the ids it made or changed, which --json shows by `view(store, record)`. When it
 * throws, nothing is written.
 */
export function change({ file, json = false, view = (store, rec) => rec }, io, fn) {
  const ctx = context(io)
  const ws = openWorkspace(file, ctx)
  const did = fn(ws.store, ctx)
  const wrote = ws.changed || ws.store.contentKey() !== ws.key
  if (wrote) save(ws.store, { target: file, shell: ws.text, parts: ws.parts, migrated: ws.migrated, changing: true }, ctx)
  const ids = did.ids || []
  if (json) ctx.out(JSON.stringify(ids.map((id) => view(ws.store, ws.store.get(id, { deleted: true }))), null, 2))
  else ctx.out(did.lines.length > 0 ? did.lines.join('\n') : 'nothing to change')
  return { code: 0, wrote, ids }
}

/** `name <file> [new name]`: the name of the workspace. */
export function cmdName({ file, name }, io) {
  if (name === undefined) {
    const ctx = context(io)
    ctx.out(oneLine(titleOf(openWorkspace(file, ctx).store.data())))
    return { code: 0 }
  }
  return change({ file }, io, (store) => ({ lines: renameWorkspace(store, oneLine(name)) ? ['the workspace is called "' + oneLine(titleOf(store.data())) + '" now'] : [] }))
}
