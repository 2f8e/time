// File persistence (spec section 10 and 12.3): linking to the file on disk, safe saves, noticing outside changes,
// drafts when saving is impossible, snapshots, new files and replacing the app.
//
// The words used throughout:
//   base     what the linked file held when it was last read or written: `{ text, stamp, dataText, header, data,
//            key }`. `stamp` is the file's lastModified and size, `header` its raw header (G9 compares these),
//            `data` its records as filled data, `key` stands for its content (see readDataText in disk.js).
//            While nothing is linked the base is what the page booted with.
//   clean    the content in memory is the base's content (F13: bookkeeping is never compared). `dirty` in
//            file.status only asks whether the store or the base moved since the two were last found equal;
//            the comparison itself is made in a timer or a queue task, never in a transaction or a store
//            subscriber (T8).
//   queue    one promise chain for every read and write of the file (S1).
//   lock     the Web Lock `planfile:<docId>` that two tabs on one file take turns with (W6).
import { APP } from '../parts/app.js'
import { CLIENT_EXTERNAL, DAY_MS, SEED_STAMP, isSkewed } from '../core/clock.js'
import { PlanfileError } from '../core/errors.js'
import { contentKey, extractDataText, extractParts, headerOf, parseDataText, renderFile, sameHeader, serializeData, spliceFile, titleOf } from '../core/format.js'
import { makeId } from '../core/ids.js'
import { hashText, sameValue } from '../core/json.js'
import { adoptExternal, mergeData } from '../core/merge.js'
import { canonRecord, valueOf } from '../core/record.js'
import { COUNTED, fieldDef, normaliseValue } from '../core/registry.js'
import { replaceApp } from '../core/upgrade.js'
import { SCHEMA } from '../core/version.js'
import { describe, isMoved, isPermissionError, readFrom, replaceText, selfCheck, stampOf, unmoved } from './access.js'
import { downloadName, fillData, fillFromBase, observeData, readDataText, sameShell } from './disk.js'
import { draftKey } from './drafts.js'
import { handleKey } from './handles.js'
import { createSecond } from './second.js'

// S6 and W1, for a file on disk: a change schedules a write `save` ms later; continuous changes force one after
// `max`; a change that arrived during a write waits `again`; `poll` between two looks at the file. A handle may
// bring a `pace` of its own (dav.js).
const PACE = { save: 400, max: 2000, again: 250, poll: 1000 }
const BROKEN_MS = 10000 // W2: how long a file may stay unreadable before it is a conflict
const RETRY_MS = [3000, 6000, 12000, 24000, 48000] // S8
const RETRY_STEADY_MS = 60000 // S8
const DRAFT_MS = 1000 // K1: at most one draft write a second
const SNAPSHOT_MS = 600000 // K4: at most one snapshot per ten minutes of saving
const LOCK_WAIT_MS = 10000 // W6: after this long the task runs without the lock; S2 still guards it
const JOURNAL_MAX = 200 // G12
const VERIFY_POLLS = 2 // polls after a write that compare the text, not only the stamp
const SERVER_WAIT_MS = 1500 // boot waits this long for the server the page came from, then goes on without it
const MAX_ROUNDS = 6 // read-merge-write rounds one save task may take
const DOCID_QUIET = 10 // looks at an untouched file after which its docId is taken as settled (see isForeign)
const WARN_CHARS = 32 * 1024 * 1024 // F14
const PICK_TYPES = [{ description: APP.name + ' workspace', accept: { 'text/html': ['.html', '.htm'] } }]

const missing = (x) => x === undefined || x === null
const nothing = () => undefined
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : 0)
const isoNow = () => new Date().toISOString()
function isHandle(x) {
  return !!x && typeof x.getFile === 'function' && typeof x.createWritable === 'function'
}

/** P2: a handle without queryPermission counts as granted. */
async function isGranted(handle) {
  if (typeof handle.queryPermission !== 'function') return true
  return (await handle.queryPermission({ mode: 'readwrite' })) === 'granted'
}

/** N1: hand a text to the browser as a download. */
function startDownload(name, text, type = 'text/html') {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }))
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  } catch (err) {
    // the caller still gets the text
  }
}

async function pickOpen() {
  if (typeof window.showOpenFilePicker !== 'function') throw new PlanfileError('E_STATE', 'this browser has no file picker')
  const picked = (await window.showOpenFilePicker({ types: PICK_TYPES, multiple: false }))[0]
  // ask for write access while the click still counts; after a refusal link() and open() say needs-permission (P2)
  try {
    if (typeof picked.requestPermission === 'function') await picked.requestPermission({ mode: 'readwrite' })
  } catch (err) {
    // the same: link() and open() find out
  }
  return picked
}

async function pickSave(suggestedName) {
  if (typeof window.showSaveFilePicker !== 'function') throw new PlanfileError('E_STATE', 'this browser has no file picker; use downloadCopy()')
  return window.showSaveFilePicker({ suggestedName, types: PICK_TYPES })
}

/** P1: the last segment of location.pathname, decoded. */
function pageFileName() {
  const last = location.pathname.split('/').pop()
  try {
    return decodeURIComponent(last)
  } catch (err) {
    return last
  }
}

/**
 * `page`: `{ css, js, build, schema }` captured at boot. `boot`: `{ dataText, header, data, key, newer, snapshot }`,
 * what the page booted with (`data` is the filled data the store was built from). `emit(event, payload)` reaches
 * the listeners of `planfile.on`. `journal` is the live conflict journal. Returns `{ file, start }`: the public
 * `planfile.file` and boot step 6.
 */
export function createFile({ store, clock, page, boot, emit, journal, handleStore, drafts, snapshots, dav, cloud, now, rand }) {
  const readonly = boot.newer === true // boot step 3: nothing below links, saves or drafts
  const idleState = typeof window.showOpenFilePicker === 'function' ? 'unlinked' : 'unsupported'

  let state = readonly ? 'readonly-newer' : idleState
  let lastError = null
  let handle = null
  // P2: `handle` still needs a click. true: a remembered handle, which then gets the P1 text check; 'link': one given to link()
  let waiting = false
  let rememberedKey = null // P1: the key under which `handle` is remembered
  let bootState = { dataText: boot.dataText, header: boot.header, data: boot.data, key: boot.key }
  let base = { text: null, stamp: null, dataText: boot.dataText, header: boot.header, data: boot.data, key: boot.key }
  let clean = { version: -1, key: null } // the store version whose content was found equal to a base with this key
  let docIdOpen = missing(boot.header.docId) // the workspace came without a docId: the linked file settles it
  let quiet = 0 // looks in a row that found the linked file untouched
  let saving = false
  let lastSavedAt = null
  let announced = ''
  let applying = 0 // > 0 while the engine itself changes the store and deals with the consequences

  let chain = Promise.resolve()
  let saveTimer = null
  let saveRuns = 0 // how many saves have come to an end, whatever the end was
  let firstChangeAt = null
  let retryTimer = null
  let retries = 0
  let pollTimer = null
  let pollQueued = false
  let pollFailing = false
  let verifyLeft = 0
  let blocked = null // W2, W7: `{ kind, since, stamp, error }` while the file cannot be used
  let heldBack = false // a save is waiting for the file to become readable again
  let maintainedAt = null
  let snapshotAt = null
  let snapshotText = null
  let snapshotChain = Promise.resolve()
  const earlySnapshots = [] // K4: `{ id, owner }` of the snapshots this page kept under no docId; owner: a `tenancy`
  let tenancy = 0 // how often another workspace took this tab over (open, newWorkspace, a separate copy): 0 is the page's own
  let storedKey = null // K1: the key under which the draft this session wrote or found is stored
  let draftTimer = null
  let draftedAt = 0
  let draftedVersion = -1
  let ownDraft = false // this session wrote (or restored) the stored draft, so a save may remove it (K2)
  let pendingDraft = null // K3: `{ at, baseMatches, data, fresh }` found and not yet restored or discarded
  let storageWarned = false
  let skewReported = false
  let sizeWarned = false
  let offer = null // 'yes' or 'auth' when the server this page came from takes writes by WebDAV (dav.js)
  let ready = nothing
  const started = new Promise((resolve) => {
    ready = resolve
  })

  const pace = () => (handle !== null && handle.pace) || PACE
  /** The linked file is on a server, and it is not the file this page was loaded from. */
  const isRemote = () => handle !== null && !!handle.server && !handle.server.own
  const isCloud = (h) => h !== null && !!h.server && !!h.server.cloud
  /** What this page is remembered by: the workspace it was loaded with; an empty one has no id yet, so its place. */
  const home = store.docId || 'at:' + window.location.pathname

  // ---- status (10.2) ----

  /** Neither the store nor the base has moved since their contents were found equal. */
  const isClean = () => store.version === clean.version && clean.key === base.key
  const isDirty = () => !readonly && !isClean()

  /**
   * F13, S7: is the content in memory the base's? Content only, never bookkeeping. This serialises, so it is
   * never called in a transaction or a store subscriber (T8).
   */
  function settle() {
    if (readonly) return true
    if (!isClean() && store.contentKey() === base.key) clean = { version: store.version, key: base.key }
    return isClean()
  }

  function status() {
    // `error` is a copy: a status object is the caller's to keep or change, the engine's own record is not
    return { state, dirty: isDirty(), saving, fileName: handle ? handle.name : null, lastSavedAt, error: lastError && { ...lastError } }
  }

  /** Emit `status` when anything in it changed. */
  function announce() {
    second.check()
    const current = status()
    const text = JSON.stringify(current)
    if (text === announced) return
    announced = text
    emit('status', current)
  }

  function enter(next, err) {
    state = next
    lastError = err ? describe(err) : null
  }

  function report(err) {
    emit('error', { code: describe(err).code, message: describe(err).message, cause: err })
  }

  /** T9, V3: a workspace with a newer schema is never changed or written by this app. */
  function refuseStore() {
    if (readonly) throw new PlanfileError('E_READONLY', 'this workspace is read-only: its schema is newer than this app')
  }

  function refuseWrite() {
    refuseStore()
    if (state === 'readonly-newer') throw new PlanfileError('E_READONLY', 'the file on disk has a newer schema than this app: reload')
  }

  /** Run store changes the engine makes itself; the task that makes them also saves or drafts them. */
  function engine(fn) {
    applying++
    try {
      return fn()
    } finally {
      applying--
    }
  }

  // ---- K5: browser storage is best effort ----

  function storageFailed(err) {
    if (storageWarned) return
    storageWarned = true
    emit('storage-unavailable', { message: (err && err.message) || String(err) })
  }

  /** The promise's value, or undefined after reporting that storage failed. Never rejects. */
  function soft(promise) {
    return Promise.resolve(promise).then((value) => value, (err) => {
      storageFailed(err)
      return undefined
    })
  }

  /** The same for the handle store, where a handle that cannot be cloned (a test's fake) is not a storage failure. */
  function softHandle(promise) {
    return Promise.resolve(promise).then((value) => value, (err) => {
      if (!err || err.name !== 'DataCloneError') storageFailed(err)
      return undefined
    })
  }

  // ---- S1 and W6: the queue and the lock ----

  /** S1: every task that touches the file runs here, one after the other. */
  function enqueue(task) {
    const result = chain.then(task)
    chain = result.then(nothing, nothing)
    return result
  }

  /**
   * W6: hold `planfile:<docId>` around a read-merge-write, where the browser has locks. A file that has no docId
   * yet is locked by its name. Correctness never depends on the lock (S2 and the read-back in written() do that),
   * so a lock that cannot be had in time is skipped.
   */
  const locked = (task) => withLock(APP.family + ':' + (missing(base.header.docId) ? 'file:' + (handle ? handle.name : '') : base.header.docId), task)

  function withLock(name, task) {
    const locks = navigator.locks
    if (!locks || typeof locks.request !== 'function') return task()
    return new Promise((resolve, reject) => {
      let begun = false
      const run = () => {
        begun = true
        return Promise.resolve().then(task).then(resolve, reject)
      }
      const giveUp = new AbortController()
      const timer = setTimeout(() => giveUp.abort(), LOCK_WAIT_MS)
      const held = () => {
        clearTimeout(timer)
        return run()
      }
      let request
      try {
        request = locks.request(name, { signal: giveUp.signal }, held)
      } catch (err) {
        request = Promise.reject(err)
      }
      Promise.resolve(request).catch(() => {
        clearTimeout(timer)
        if (!begun) run()
      })
    })
  }

  // ---- G12 and R4: what a merge reports ----

  /**
   * G12: record the values the memory side of a merge lost. With a `baseline` (the base's data) only values that
   * differ from it count: those are unsaved edits made here. A value that merely was the base's has not been
   * discarded, it has been updated. Without one (merging another copy, N4) every value that was there counts.
   */
  function noteLosses(report, source, baseline) {
    let known = null
    let count = 0
    const at = isoNow()
    for (const change of report.changes) {
      if (change.winner !== 'b' || isCounter(change)) continue
      if (!baseline) {
        if (missing(change.a)) continue // nothing was there to discard
      } else if (change.field !== 'type') {
        if (known === null) {
          known = new Map()
          for (const rec of baseline.records) known.set(rec.id, rec)
        }
        const was = known.get(change.id)
        if (was && sameValue(valueOf(was, change.field), change.a) && !buried(change, was)) continue
      }
      const entry = { at, id: change.id, field: change.field, kept: change.b, discarded: change.a, source }
      journal.push(entry)
      if (journal.length > JOURNAL_MAX) journal.splice(0, journal.length - JOURNAL_MAX)
      emit('conflict', entry)
      count++
    }
    return count
  }

  /** A counter (`ws.cardSeq`) merges by "the larger wins": the smaller number is not a value anyone lost. */
  function isCounter(change) {
    const rec = store.get(change.id, { deleted: true })
    const def = rec ? fieldDef(rec.type, change.field) : null
    return !!def && def.rule === 'max'
  }

  /**
   * G12: an outside deletion of a record that carries an unsaved local edit. Memory's `deleted` was the base's
   * (false), but the edit is now out of sight under the tombstone, so the deletion counts as a loss. Called
   * before the merge is applied: the store still holds memory's record.
   */
  function buried(change, was) {
    if (change.field !== 'deleted' || change.b !== true) return false
    const mine = store.get(change.id, { deleted: true })
    if (!mine || mine === was) return false
    for (const field of Object.keys({ ...was, ...mine })) {
      if (field !== 'c' && field !== 'fu' && !sameValue(valueOf(mine, field), valueOf(was, field))) return true
    }
    return false
  }

  /** R4: say once when the data carries a stamp more than 24 hours ahead of this device's clock. */
  function reportSkew() {
    const high = clock.peek()
    if (!isSkewed(high, Date.now())) {
      skewReported = false
      return
    }
    if (skewReported) return
    skewReported = true
    emit('clock-skew', { stamp: high, at: isoNow() })
  }

  /** mergeData into the store as one change, then R14. `baseline`: see noteLosses. */
  function mergeIn(incoming, source, baseline, origin) {
    return applyMerge(mergeData(store.data(), incoming), source, baseline, origin)
  }

  /** The result of a merge with the store's data on its `a` side, into the store as one change; then R14. */
  function applyMerge(merged, source, baseline, origin) {
    const conflicts = noteLosses(merged.report, source, baseline)
    const changes = store.applyData(merged.data, origin)
    store.repairNumbers() // R14: after every merge applied to the store
    reportSkew()
    return { changes: changes.length, conflicts }
  }

  // ---- 10.3: linking ----

  /**
   * Rows 1 and 2 of the table in 10.3: what a file text holds. Throws E_NOT_PLANFILE or E_NEWER_SCHEMA.
   * `known` is set when it is the text of the base, or the text this page booted with: nothing is parsed then.
   */
  function examine(text) {
    const dataText = extractDataText(text)
    if (dataText === null) throw new PlanfileError('E_NOT_PLANFILE', 'the file has no Planfile data block')
    if (dataText === base.dataText) return { dataText, header: base.header, data: base.data, key: base.key, normalised: null, known: true }
    if (bootState !== null && dataText === bootState.dataText) {
      return { dataText, header: bootState.header, data: bootState.data, key: bootState.key, normalised: null, known: true }
    }
    const read = readDataText(dataText, SCHEMA, { onOlder: (header) => snapshotOnce('migration', dataText, missing(header.docId) ? null : header.docId) })
    return { dataText, header: read.header, data: null, key: read.key, normalised: read.normalised, known: false }
  }

  const filled = (disk) => disk.data || (disk.data = fillData(disk.normalised, clock))

  /** Make `h` the linked file, with what was just read from it as the base. */
  function attach(h, read, disk) {
    release()
    if (h !== handle) rememberedKey = null // DECISIONS 30: the file being left stays remembered for its own page
    handle = h
    waiting = false
    base = { text: read.text, stamp: stampOf(read.file), dataText: disk.dataText, header: disk.header, data: filled(disk), key: disk.key }
    blocked = null
    heldBack = false
    retries = 0
    verifyLeft = 0
    quiet = 0
    pollFailing = false
    enter('linked')
    settle()
    rehomeDraft() // K1: the linked file is the one this page would boot from now
    watch()
    announce()
  }

  /** Stop every timer that works for the linked file. */
  function release() {
    clearTimeout(saveTimer)
    clearTimeout(retryTimer)
    clearTimeout(pollTimer)
    saveTimer = null
    retryTimer = null
    pollTimer = null
    firstChangeAt = null
  }

  /**
   * P1: remember the handle under `<docId>\u001f<file name>`; again when the docId has been minted since, and
   * then the key this same handle had before (`null\u001f<name>`) goes. No other file's key is touched.
   */
  function remember() {
    if (handle === null || waiting || handle.server) return // a file on a server is found again by its address
    const key = handleKey(store.docId, handle.name)
    if (key === rememberedKey) return
    handOver()
    const before = rememberedKey // not null only for this very handle: attach() forgets it when the handle changes
    rememberedKey = key
    softHandle(handleStore.put(key, handle))
    if (before !== null) softHandle(handleStore.delete(before))
  }

  /**
   * DECISIONS 58: the file on this computer is the main place, always. When it takes over from a storage, that storage
   * is not forgotten: it is the second place from now on. Both are written down before the first is let go, so a page
   * that is closed in between still knows the storage.
   */
  function handOver() {
    const kept = cloud.kept(store.docId)
    const heir = kept === null ? null : { ...kept, at: null }
    const written = heir === null || cloud.keepSecond(store.docId, heir)
    leaveCloud(false)
    if (!written) cloud.keepSecond(store.docId, heir) // the browser's storage is full: now there is room for it
    if (heir !== null) cloudWaits = null
    second.agree()
  }

  /** Does it hold a workspace in which nothing was made yet? */
  const isBlank = (data) => data.quarantine.length === 0 && data.records.every((rec) => rec.type === 'workspace' || rec.deleted === true)

  async function link(target) {
    refuseWrite()
    if (!isHandle(target)) throw new PlanfileError('E_VALIDATION', 'link() needs a file handle; pickAndLink() asks for one')
    await started
    if (!(await usable(target))) {
      // DECISIONS 58: the storage is not let go for a file that cannot be written.
      if (!target.server && isCloud(handle) && state !== 'needs-permission') throw new DOMException('the file may not be written', 'NotAllowedError')
      return enqueue(() => waitForLink(target)) // P2: not without a click
    }
    return linkNow(target)
  }

  /** `still`: asked when its turn comes; the file on this computer may have been connected meanwhile. */
  function linkNow(target, still) {
    return enqueue(async () => {
      if (still && !still()) return status()
      const read = await readFrom(target)
      const disk = examine(read.text)
      const theirs = disk.header.docId
      // DECISIONS 58: this workspace is only in a storage so far, and the file on this computer has none yet: it goes in.
      const empty = !target.server && cloud.kept(store.docId) !== null && theirs !== store.docId && isBlank(filled(disk))
      if (empty) await keepSnapshot('overwrite', disk.dataText, missing(theirs) ? null : theirs)
      else if (!disk.known) {
        // row 4: the same workspace in another state. Row 5: anything else.
        if (missing(theirs) || theirs !== store.docId) {
          throw new PlanfileError('E_DIFFERENT_DOC', 'the file holds another workspace; open() loads it', { file: missing(theirs) ? null : theirs, memory: store.docId })
        }
        await keepSnapshot('merge', serializeData(store.data())) // K4: before merging another file
        const baseline = base.data
        engine(() => mergeIn(filled(disk), 'link', baseline, 'merge'))
      }
      attach(target, read, disk)
      await locked(saveGuarded) // row 3: save if dirty. Row 4: save if the result differs from the file.
      remember()
      return status()
    })
  }

  async function pickAndLink() {
    refuseWrite()
    return link(await pickOpen())
  }

  /** P2: the remembered handle may be used now. P1: but only if the file still holds what this page booted with. */
  function linkRemembered(h, key) {
    return enqueue(async () => {
      const read = await readFrom(h)
      if (bootState === null || extractDataText(read.text) !== bootState.dataText) return false
      if (handle !== null && handle !== h) return true // another file was linked while this one was being read
      attach(h, read, { dataText: bootState.dataText, header: bootState.header, data: bootState.data, key: bootState.key })
      rememberedKey = key
      // spec 11: boot does not write. What migration or normalisation changed goes out with the first save.
      if (!settle()) scheduleSave(pace().save)
      return true
    })
  }

  // ---- a file on a WebDAV server (DECISIONS 43) ----

  /** Has this page still the workspace it was loaded with, and no file? Then its server's file may become its file. */
  const isFree = () => handle === null && tenancy === 0 && bootState !== null

  /**
   * Boot: when the server this page came from takes writes by WebDAV, the file at this address is the page's file,
   * and nothing has to be asked. Never rejects.
   */
  async function findServer() {
    try {
      const found = await dav.detect(false)
      offer = found === 'no' ? null : found
      if (offer === 'yes' && !dav.off && isFree()) {
        const h = dav.own()
        // the page is what the server holds (P1); a page out of a cache is older than that, and is merged
        if (!(await linkRemembered(h, null)) && isFree()) await linkNow(h)
      }
    } catch (err) {
      report(err)
    }
    if (offer !== null) emit('status', status()) // `file.server` has something to offer now
  }

  /**
   * Save to a server. Without `address`: into the file this page was loaded from. With one: into that file, with
   * `user` and `password` for this session only. `how`: 'link' (the file holds this workspace), 'open' (show
   * what it holds instead) or 'create' (write this workspace there; there must be no file yet).
   */
  async function connectServer(options) {
    refuseWrite()
    const { address = '', how = 'link' } = options || {}
    await started
    if (!address) {
      const found = await dav.detect(true)
      offer = found === 'no' ? null : found
      if (found === 'auth') throw new PlanfileError('E_SERVER_AUTH', 'the server wants a sign-in')
      if (found === 'no') throw new PlanfileError('E_SERVER_REFUSED', 'the server of this page does not take files by WebDAV')
    }
    const target = address ? dav.at({ ...options, create: how === 'create' }) : dav.own()
    if (how === 'create') await saveAs({ handle: target })
    else if (how === 'open') await open(target)
    else await link(target)
    if (handle === target) {
      if (target.server.own) dav.turn(true)
      else dav.keep(store.docId, target.server.address)
    }
    return status()
  }

  // ---- the second place (DECISIONS 57) ----

  const second = createSecond({
    store,
    clock,
    cloud,
    main: {
      // `waiting` is true for a file on disk that waits for a click: until then it is not known to be this page's (P1)
      stands: () => !readonly && state !== 'readonly-newer' && ((handle !== null && waiting !== true) || cloudWaits !== null),
      isAt: (service, id) => isMain(service, { id }),
      merge(incoming, baseline) {
        engine(() => mergeIn(incoming, 'second', baseline || base.data, 'external'))
        if (!settle()) {
          if (state === 'linked' && canSave() && !heldBack) scheduleSave(pace().save)
          else scheduleDraft()
        }
        announce()
      },
      render: (dataText, title) => canonical(dataText, title),
      snapshot: (reason, text) => (reason === 'migration' ? snapshotOnce(reason, text, store.docId) : keepSnapshot(reason, text)),
      lock: (name, task) => withLock(name, async () => task()),
      say: () => emit('status', status()),
    },
  })

  // ---- a file in Dropbox or Google Drive (DECISIONS 44) ----

  let cloudWaits = null // the error that kept this page from its file in the cloud at boot

  /** Boot: the file in the cloud this page was connected to when it was open last. Never rejects. */
  async function findCloud(kept) {
    const free = () => handle === null && tenancy === 0
    const h = cloud.at(kept.cloud, { file: kept })
    try {
      if (!free()) return
      if (!(await usable(h))) {
        if (free()) await enqueue(() => (free() ? waitForLink(h) : undefined))
        return
      }
      try {
        await linkNow(h, free)
      } catch (err) {
        // An empty page, or one that had opened another workspace: it goes back to that one, unless it holds work.
        if (err.code !== 'E_DIFFERENT_DOC' || !free() || pendingDraft !== null || !settle()) throw err
        await openNow(h, free)
      }
      cloudWaits = null
    } catch (err) {
      if (free() && isPermissionError(err)) await enqueue(() => (free() ? waitForLink(h) : undefined))
      else if (free()) cloudWaits = describe(err)
      report(err)
    }
    second.check()
    emit('status', status())
  }

  /**
   * Save into a file in the cloud. `how`: 'link' (`file` holds this workspace), 'open' (show what it holds instead)
   * or 'create' (a new file called `name`). `file` is an entry of cloud.list(). The sign-in comes before (cloud.begin).
   * `home`, with 'open': the file on this computer that is connected now, in which nothing was made yet, takes that
   * workspace in and stays the main place (DECISIONS 58).
   */
  async function connectCloud(options) {
    refuseWrite()
    const { service, file: chosen, name, how = 'link', anyway = false, home: stay = false } = options || {}
    await started
    const local = stay && how === 'open' && handle !== null && !handle.server && state === 'linked' && isBlank(store.data()) ? handle : null
    if (stay && local === null) throw new PlanfileError('E_STATE', 'only a connected file on this computer in which nothing was made yet can take a workspace in')
    if (anyway) cloud.risk(service)
    const target = cloud.at(service, how === 'create' ? { create: name } : { file: chosen })
    try {
      if (how === 'create') await saveAs({ handle: target })
      else if (how === 'open') await open(target)
      else await link(target)
    } catch (err) {
      // It was found out with a file in place, a new one too: to go on anyway is to go on in that file.
      if (err && err.code === 'E_SERVER_CARELESS') err.info = { file: { id: target.fileId, name: target.name } }
      throw err
    }
    if (handle === target && state === 'linked') {
      cloudWaits = null
      cloud.keep(home, target)
      cloud.keep(store.docId, target)
      if (local !== null) await link(local)
    }
    return status()
  }

  /** Is it the file this page saves into, or, while it has none, the one it is going to connect to? */
  const isMain = (service, { id }) => (handle === null ? isKept(service, id) : !!handle.server && handle.server.cloud === service && handle.fileId === id)
  const isKept = (service, id) => {
    const kept = cloud.kept(home)
    return kept !== null && kept.cloud === service && kept.id === id
  }
  const listCloud = async (service) => (await cloud.list(service)).map((f) => ({ ...f, used: isMain(service, f), second: second.isAt(service, f.id) }))

  /** What a file there holds, for a person who thinks of deleting it. Only reads. */
  async function lookCloud(service, chosen) {
    const { text, rev } = await cloud.read(service, chosen)
    const dataText = extractDataText(text)
    if (dataText === null) throw new PlanfileError('E_NOT_PLANFILE', 'the file has no Planfile data block')
    const data = parseDataText(dataText)
    const ws = data.records.find((r) => r && r.type === 'workspace')
    return { rev, name: (ws && typeof ws.name === 'string' && ws.name) || '', cards: data.records.filter((r) => r && COUNTED.includes(r.type) && r.deleted !== true).length, savedAt: typeof data.savedAt === 'string' ? data.savedAt : null, same: !missing(data.docId) && data.docId === store.docId }
  }

  /** Delete a file there: `chosen` is `{ id, rev }`, with the rev lookCloud() gave. Never the one this page uses. */
  async function removeCloud(service, chosen) {
    const { id, rev } = chosen || {}
    if (!id || !rev) throw new PlanfileError('E_VALIDATION', 'remove() needs the id of the file and the rev that look() gave')
    if (isMain(service, { id }) || isKept(service, id) || second.isAt(service, id)) throw new PlanfileError('E_STATE', 'this page saves into that file')
    await cloud.remove(service, { id, rev })
  }

  /** This workspace is no longer saved into the cloud: the next load does not connect. `all`: whatever this page is kept for. */
  function leaveCloud(all) {
    const mine = cloud.kept(store.docId)
    const kept = cloud.kept(home)
    cloud.keep(store.docId, null)
    if (all || (mine !== null && kept !== null && kept.id === mine.id)) cloud.keep(home, null)
  }

  /** Try again to reach the file findCloud() could not reach. */
  async function retryCloud() {
    const kept = cloud.kept(home)
    if (kept !== null && handle === null) await findCloud(kept)
    return status()
  }

  /** What an interface needs to know about servers: a new object on every read, like `status`. */
  function serverInfo() {
    return { waits: cloudWaits === null || handle !== null ? null : { ...cloudWaits, service: (cloud.kept(home) || {}).cloud || null }, at: handle !== null && handle.server ? { ...handle.server } : null, offer, host: dav.host, address: dav.address(store.docId) }
  }

  /** P2: a handle exists but the browser wants a click first. */
  function waitForClick(h, key) {
    handle = h
    waiting = true
    rememberedKey = key
    enter('needs-permission')
    announce()
  }

  /** P2: may `h` be written without asking? A handle that cannot say counts as usable (see isGranted). */
  async function usable(h) {
    try {
      return await isGranted(h)
    } catch (err) {
      return false
    }
  }

  /**
   * P2: link() was given a handle the browser wants a click for. Nothing is read or written through it before
   * that click: the tab waits in needs-permission, and reconnect() then links the file as link() does. A file
   * the tab was linked to until now is let go, as link() lets it go.
   */
  function waitForLink(h) {
    release()
    if (h !== handle) rememberedKey = null // DECISIONS 30: the file being left stays remembered for its own page
    handle = h
    waiting = 'link'
    blocked = null
    heldBack = false
    base = { text: null, stamp: null, dataText: base.dataText, header: base.header, data: base.data, key: base.key }
    enter('needs-permission')
    if (!settle()) scheduleDraft() // K1: nothing can be saved meanwhile
    announce()
    return status()
  }

  /** P2: the file that waited for its click cannot be linked after all. The tab is unlinked. */
  function stopWaiting() {
    handle = null
    waiting = false
    rememberedKey = null
    enter(idleState)
    announce()
  }

  async function reconnect() {
    if (handle === null || state !== 'needs-permission') throw new PlanfileError('E_STATE', 'there is no file waiting for permission')
    const h = handle
    const answer = typeof h.requestPermission === 'function' ? await h.requestPermission({ mode: 'readwrite' }) : 'granted'
    if (answer !== 'granted' || handle !== h) return status()
    if (waiting === 'link') {
      try {
        return await link(h) // 10.3, every row
      } catch (err) {
        if (handle === h && waiting === 'link') stopWaiting()
        throw err
      }
    }
    if (waiting) {
      const key = rememberedKey
      if (await linkRemembered(h, key)) return status()
      stopWaiting()
      throw new PlanfileError('E_DIFFERENT_DOC', 'the remembered file no longer holds what this page was opened with; link it again to merge')
    }
    enter('linked')
    watch()
    announce()
    await runSave()
    return status()
  }

  async function unlink() {
    await started
    return enqueue(() => {
      release()
      const key = rememberedKey
      if (handle !== null && handle.server && handle.server.own) dav.turn(false) // or the next load would connect again
      if (isCloud(handle) || (handle === null && cloudWaits !== null)) leaveCloud(true)
      second.stop() // there is no second place without a first
      cloudWaits = null
      handle = null
      waiting = false
      rememberedKey = null
      blocked = null
      heldBack = false
      base = { text: null, stamp: null, dataText: base.dataText, header: base.header, data: base.data, key: base.key }
      enter(readonly ? 'readonly-newer' : idleState)
      if (key !== null) softHandle(handleStore.delete(key))
      if (!settle()) scheduleDraft()
      announce()
      return status()
    })
  }

  // ---- 10.4: saving ----

  const canSave = () => handle !== null && !waiting && (state === 'linked' || state === 'error' || state === 'conflict')

  /** The store changed. Only timers are set here (T8). */
  function onChange() {
    announce()
    second.changed()
    if (applying > 0) return
    if (state === 'linked' && canSave() && !heldBack) scheduleSave(pace().save)
    else scheduleDraft()
  }

  /** S6: 400 ms after the last change, but no later than 2,000 ms after the first one still unsaved. */
  function scheduleSave(delay) {
    const t = Date.now()
    if (firstChangeAt === null) firstChangeAt = t
    const due = Math.min(t + delay, firstChangeAt + pace().max)
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => flush(true), Math.max(0, due - t))
  }

  /** `paced`: the save timer asks. Anyone else (saveNow, leaving the page) wants the save itself. */
  function flush(paced) {
    clearTimeout(saveTimer)
    saveTimer = null
    firstChangeAt = null
    return runSave(paced === true)
  }

  function runSave(paced) {
    const failed = retries // S8: a save that waited in the queue while another one failed leaves the next try to the retry timer
    // S6: a save the timer asked for gives way when another save ran while it waited in the queue (a poll's, or a
    // slow write's). What that one left unsaved goes out 250 ms after it finished: saveDone() has set that timer.
    const ran = saveRuns
    return enqueue(() => (canSave() && retries <= failed && !(paced && saveRuns !== ran) ? locked(saveGuarded) : undefined))
  }

  async function saveNow() {
    refuseWrite()
    await started
    if (!canSave()) {
      writeDraft() // nothing to save into: K1
      announce()
      return status()
    }
    await flush()
    second.wake(true)
    return status()
  }

  /** 7.7: before the first save of a session and at most once every 24 hours after. */
  function maintainIfDue() {
    const t = Date.now()
    if (maintainedAt !== null && t - maintainedAt < DAY_MS) return
    maintainedAt = t
    engine(() => store.maintain())
  }

  /** Linked saves splice into the text read from disk: the app code in the file is never rewritten (P3, 6.2). */
  const splice = (dataText, title) => spliceFile(base.text, dataText, title)
  /** The canonical render, for a file there is nothing to splice into (6.2). */
  const canonical = (dataText, title) => renderFile({ css: page.css, js: page.js, build: page.build, schema: page.schema, title, dataText })

  /** Everything one write needs, made from the store as it is now. */
  function planSave(render) {
    const data = store.data()
    // F13: one more than the larger of the rev in memory and on disk
    const bookkeeping = { rev: Math.max(num(data.rev), num(base.header.rev)) + 1, savedAt: isoNow(), savedBy: clock.client, hlc: clock.peek() }
    const out = Object.freeze({ ...data, ...bookkeeping })
    const dataText = serializeData(out)
    const text = render(dataText, titleOf(out))
    selfCheck(text, dataText) // S3
    if (dataText.length > WARN_CHARS && !sizeWarned) {
      sizeWarned = true
      console.warn(APP.name + ': the workspace is larger than 32 MB; saving still works but will be slow (F14)')
    }
    return { version: store.version, key: store.contentKey(), data: out, header: headerOf(out), bookkeeping, dataText, text, onto: base.text }
  }

  /**
   * The save task. It runs on the queue (S1) and inside the lock (W6). Returns 'clean' (S7: nothing to write),
   * 'written', 'held' (the file cannot be used right now) or 'busy' (other writers kept getting in the way).
   * `always` writes even when the content is clean and only stops once its own text is what the file holds.
   */
  async function saveTask(options) {
    const always = !!(options && options.always)
    const render = (options && options.render) || splice
    if (!always && settle()) return 'clean' // S7: an idle app does not even tidy up
    maintainIfDue()
    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (!always && settle()) return 'clean' // S7
      const plan = planSave(render)
      const seen = await pull() // S2: immediately before the write
      if (seen === 'blocked') return hold()
      if (seen !== 'same' || plan.onto !== base.text) continue // the base moved: plan again
      let landed
      try {
        landed = await write(plan)
      } catch (err) {
        if (!isMoved(err)) throw err
        continue // a server refused the write because somebody else had just saved: read, merge, plan again
      }
      if (landed === 'ours') return 'written'
      if (landed === 'blocked') return hold()
      // W6: another writer's text landed on top of ours and has been merged: go round again
    }
    return 'busy'
  }

  function hold() {
    heldBack = true
    scheduleDraft()
    return 'held'
  }

  /** S4 and S5. Returns 'ours', or what absorb() made of a text that is not ours. */
  async function write(plan) {
    saving = true
    announce()
    try {
      snapshotIfDue(plan)
      await replaceText(handle, plan.text) // S4
      return await written(plan)
    } finally {
      saving = false
    }
  }

  /**
   * S5: the written data becomes the base, with the stamp the file has now. The text is read back as well: without
   * the lock another tab's close can land between ours and this getFile(), and taking its stamp for ours would
   * leave both tabs clean on different content (W6).
   */
  async function written(plan) {
    let back = null
    try {
      back = await readFrom(handle)
    } catch (err) {
      back = null // the write itself succeeded; the next poll reads the file
    }
    const ours = back !== null && extractDataText(back.text) === plan.dataText
    if (handle.server && back !== null && !ours && back.text === plan.onto) {
      throw new PlanfileError('E_SERVER_REFUSED', 'the server accepted the file but did not store it')
    }
    unblock()
    base = { text: ours ? back.text : plan.text, stamp: ours ? stampOf(back.file) : null, dataText: plan.dataText, header: plan.header, data: plan.data, key: plan.key }
    store.setBookkeeping(plan.bookkeeping)
    if (store.version === plan.version) clean = { version: plan.version, key: plan.key }
    lastSavedAt = plan.bookkeeping.savedAt
    verifyLeft = VERIFY_POLLS
    quiet = 0
    heldBack = false
    rehomeDraft() // K1: this write may have given the file its docId
    if (back === null || ours) return 'ours'
    return absorb(back.text, stampOf(back.file))
  }

  async function saveGuarded() {
    try {
      saveDone(await saveTask())
    } catch (err) {
      saveFailed(err)
    }
  }

  function saveDone(outcome) {
    saveRuns++
    if (outcome === 'held') {
      announce() // W2: polling goes on and takes the save up again
      return
    }
    retries = 0
    clearTimeout(retryTimer)
    retryTimer = null
    if (state === 'error') enter('linked')
    const allSaved = settle()
    if (allSaved) dropOwnDraft() // K2
    remember() // P1: the docId may have been minted since linking
    if (!allSaved && state === 'linked') scheduleSave(pace().again) // S6: a change arrived during the write
    announce()
  }

  /** S8: the workspace stays dirty, the draft is kept, and the write is tried again later. */
  function saveFailed(err) {
    saveRuns++
    clearTimeout(retryTimer)
    retryTimer = null
    if (isPermissionError(err)) {
      enter('needs-permission', err) // no retries: file.reconnect() asks, from a click (P2)
    } else {
      enter('error', err)
      retryTimer = setTimeout(() => {
        retryTimer = null
        runSave()
      }, retries < RETRY_MS.length ? RETRY_MS[retries] : RETRY_STEADY_MS)
      retries++
    }
    report(err)
    writeDraft() // K1
    announce()
  }

  // ---- 10.5: outside changes ----

  const watching = () => handle !== null && !waiting && (state === 'linked' || state === 'conflict')

  /** W1: the next poll, one second after the last one finished. */
  function watch() {
    if (pollTimer !== null || handle === null || state === 'readonly-newer') return
    pollTimer = setTimeout(() => {
      pollTimer = null
      const done = document.visibilityState === 'visible' ? poll() : Promise.resolve()
      done.then(watch, watch)
    }, pace().poll)
  }

  function poll() {
    if (pollQueued || !watching()) return Promise.resolve()
    pollQueued = true
    return enqueue(() => {
      pollQueued = false
      return watching() ? locked(pollTask) : undefined
    })
  }

  async function pollTask() {
    let seen
    try {
      seen = await pull()
    } catch (err) {
      pollFailed(err)
      return
    }
    pollFailing = false
    if (seen === 'blocked') {
      announce()
      return
    }
    // W5: save only if the content in memory now differs from the file's (S7 decides inside the save task).
    // A save that was held back goes on, and so does one that nothing else is going to start.
    if (seen !== 'same' || heldBack || (saveTimer === null && !settle())) {
      heldBack = false
      await saveGuarded()
    } else {
      announce()
    }
  }

  function pollFailed(err) {
    if (isPermissionError(err)) {
      enter('needs-permission', err)
      report(err)
      scheduleDraft()
      announce()
    } else if (!pollFailing) {
      pollFailing = true // say it once; the next poll tries again
      report(err)
    }
  }

  /**
   * S2 and W1: has the file changed since the base was taken? If it has, deal with it (W2 to W5).
   * Returns 'same', 'rebased' (W3: a new base, memory untouched), 'merged' (W5) or 'blocked' (W2, W4, W7).
   */
  async function pull() {
    const file = await handle.getFile()
    const verify = verifyLeft > 0
    if (verify) verifyLeft--
    if (!verify && unmoved(base.stamp, file)) {
      settleDocId()
      return 'same'
    }
    if (blocked !== null && unmoved(blocked.stamp, file)) return stillBlocked()
    let text
    try {
      text = await file.text()
    } catch (err) {
      if (isPermissionError(err) || handle.server) throw err // a server that does not answer is not a damaged file
      return unreadable(null, err) // the file changed under the read: someone is writing it (W2)
    }
    return absorb(text, stampOf(file))
  }

  /** What to make of a file text that may not be the base's. */
  function absorb(text, stamp) {
    if (text === base.text) {
      base.stamp = stamp // only the timestamp moved
      unblock()
      return 'same'
    }
    quiet = 0
    let disk
    try {
      disk = examine(text)
    } catch (err) {
      if (err && err.code === 'E_NEWER_SCHEMA') return newerOnDisk(err) // W4
      if (err && (err.code === 'E_NOT_PLANFILE' || err.code === 'E_MIGRATION')) return unreadable(stamp, err) // W2
      throw err
    }
    if (isForeign(disk)) return wrongWorkspace(stamp, disk)
    unblock() // W7: a readable file ends the conflict
    const appChanged = !sameShell(base.text, text)
    let outcome = 'rebased'
    if (disk.key === base.key) {
      // W3: only the app code, the layout or the bookkeeping changed. The disk text is the new base.
      clock.observe(disk.header.hlc) // F13, R2: the next save must not write an hlc lower than the file had
      reportSkew() // R4: that hlc may lie more than a day ahead
      base = { text, stamp, dataText: disk.dataText, header: disk.header, data: base.data, key: base.key }
      rehomeDraft() // K1
    } else {
      mergeDisk(disk, text, stamp) // W5
      outcome = 'merged'
    }
    if (appChanged && !isRemote()) { // this page does not run the app of a remote file
      const parts = extractParts(text)
      emit('app-changed', { build: parts ? parts.build : null })
    }
    return outcome
  }

  /**
   * Another workspace in the linked file? Not while this workspace had no docId when it was loaded: then the two
   * tabs that opened the fresh file each minted their own, and the one in the file is the one that counts.
   */
  function isForeign(disk) {
    const theirs = disk.header.docId
    return !missing(theirs) && !missing(store.docId) && theirs !== store.docId && !docIdOpen
  }

  /**
   * That question is closed once the file has held this workspace's docId, untouched, for ten looks in a row:
   * whoever else started from the fresh file has taken the same docId by then.
   */
  function settleDocId() {
    if (!docIdOpen) return
    quiet++
    if (quiet >= DOCID_QUIET && !missing(base.header.docId) && base.header.docId === store.docId) docIdOpen = false
  }

  /** W5: merge the file into memory by G9 and take the disk data as the new base. */
  function mergeDisk(disk, text, stamp) {
    const hand = !disk.known && sameHeader(disk.header, base.header) // G9
    const before = base.data
    let incoming
    let next
    if (hand) {
      // Identical headers: a hand edit made on top of the base. G10 stamps what it changed with client 0ext,
      // newer than every stamp either side has, so it beats an unsaved local edit of the same field (G11).
      observeData(disk.normalised, clock)
      incoming = adoptExternal(before, disk.normalised, clock.tick(CLIENT_EXTERNAL))
      next = fillFromBase(before, disk.normalised, clock)
    } else {
      // Different headers: another Planfile writer saved and stamped its own changes. A plain merge: nothing
      // missing from disk is treated as deleted.
      incoming = filled(disk)
      next = incoming
    }
    engine(() => {
      const theirs = disk.header.docId
      if (!missing(theirs) && !missing(store.docId) && theirs !== store.docId) {
        second.moved(store.docId, theirs)
        store.setDocId(theirs) // see isForeign
      }
      mergeIn(incoming, 'disk', before, 'external')
    })
    base = { text, stamp, dataText: disk.dataText, header: disk.header, data: next, key: disk.key }
    settle()
    rehomeDraft() // K1: another tab may have given the file its docId
  }

  /** W2: no readable data block. Someone may be mid-write: every poll looks again, for ten seconds. */
  function unreadable(stamp, err) {
    if (blocked === null || blocked.kind !== 'broken') blocked = { kind: 'broken', since: Date.now(), stamp, error: err }
    else blocked.stamp = stamp
    return stillBlocked()
  }

  function stillBlocked() {
    if (blocked.kind === 'broken' && state !== 'conflict' && Date.now() - blocked.since >= BROKEN_MS) conflict(blocked.error)
    return 'blocked'
  }

  /** The linked file now holds a different workspace: never merge into it, never write over it unasked. */
  function wrongWorkspace(stamp, disk) {
    const err = new PlanfileError('E_DIFFERENT_DOC', 'the linked file now holds another workspace', { file: disk.header.docId, memory: store.docId })
    const news = blocked === null || blocked.kind !== 'foreign'
    blocked = { kind: 'foreign', since: Date.now(), stamp, error: err }
    if (news || state !== 'conflict') conflict(err)
    return 'blocked'
  }

  function conflict(err) {
    enter('conflict', err)
    report(err)
    scheduleDraft() // K1
    announce()
  }

  function unblock() {
    blocked = null
    if (state === 'conflict') enter('linked')
  }

  /** W4: the file's schema is now newer than this app. Stop saving, keep unsaved changes as a draft. */
  function newerOnDisk(err) {
    release()
    blocked = null
    heldBack = false
    enter('readonly-newer', err)
    writeDraft()
    emit('reload-required', { reason: 'newer-schema' })
    announce()
    return 'blocked'
  }

  /** W7: write the canonical file from the running app and the data in memory over whatever the file holds. */
  async function overwrite() {
    refuseWrite()
    await started
    if (handle === null || waiting || state === 'needs-permission') throw new PlanfileError('E_STATE', 'no file is linked')
    return enqueue(() =>
      locked(async () => {
        for (let round = 1; ; round++) {
          await keepUnreadable()
          try {
            await write(planSave(canonical))
            saveDone('written')
          } catch (err) {
            if (isMoved(err) && round < MAX_ROUNDS) continue // it changed once more: that text is kept as well
            saveFailed(err)
          }
          return status()
        }
      }),
    )
  }

  /** W7: a snapshot of the text that is about to be overwritten, if it can be read and storage allows. */
  async function keepUnreadable() {
    try {
      const read = await readFrom(handle)
      if (read.text === base.text) return
      const dataText = extractDataText(read.text)
      await keepSnapshot('overwrite', dataText === null || dataText === '' ? read.text : dataText)
    } catch (err) {
      // nothing to keep
    }
  }

  // ---- 10.6: drafts ----

  /**
   * K1 (DECISIONS 29): the draft's key follows the base, the file this page would boot from: its docId once it
   * holds one, `new:<location.href>` while it holds none. A file without a docId that was opened in this tab
   * does not live at this page's address: its draft goes under the docId minted for it, and nowhere before that.
   */
  function draftKeyNow() {
    if (!missing(base.header.docId)) return draftKey(base.header.docId, location.href)
    if (tenancy === 0) return draftKey(null, location.href)
    return missing(store.docId) ? null : draftKey(store.docId, location.href)
  }

  /**
   * K3 (DECISIONS 29): `mine` merged with a found draft. A draft from under the `new:` key comes from the same
   * fresh file, whatever docId each session minted for it: it is merged all the same, and the docId this
   * workspace has by now stays, because the file may already hold it.
   */
  function mergeDraft(mine, draft) {
    const merged = mergeData(mine, draft.data, { force: draft.fresh })
    if (!draft.fresh || missing(mine.docId) || merged.data.docId === mine.docId) return merged
    return { data: { ...merged.data, docId: mine.docId }, report: merged.report }
  }

  /**
   * `{ at, baseHash, text }` for the data in memory. A found draft nobody has decided about is kept inside it,
   * so no draft written later lacks its work. Throws when the two cannot be merged: then nothing is written.
   */
  function draftRecord() {
    let data = store.data()
    if (pendingDraft !== null) data = { ...mergeDraft(data, pendingDraft).data, rev: data.rev, savedAt: data.savedAt, savedBy: data.savedBy }
    return { at: isoNow(), baseHash: hashText(base.dataText), text: serializeData(data) }
  }

  /**
   * Store `draft` under the key the base asks for now and, once it is there, remove the one stored under the key
   * it asked for before (K1: the first save gives a fresh file its docId). Returns true when the draft went
   * into localStorage at once; otherwise a promise of whether IndexedDB took it. `then` runs once it is stored.
   */
  function putDraft(draft, then) {
    const key = draftKeyNow()
    if (key === null) return Promise.resolve(false)
    const whose = tenancy
    const stored = () => {
      if (whose !== tenancy) return true // another workspace took the tab meanwhile: this draft waits for the page of the file that was left
      const old = storedKey
      storedKey = key
      if (old !== null && old !== key) soft(drafts.remove(old))
      then()
      return true
    }
    if (drafts.writeSync(key, draft)) return stored()
    return soft(drafts.writeLarge(key, draft)).then((ok) => (ok ? stored() : false))
  }

  /**
   * K1: keep the unsaved data text. Synchronous when it fits in localStorage (S9), otherwise on its way to
   * IndexedDB. Returns true when nothing unsaved is left outside localStorage.
   */
  function writeDraft() {
    if (readonly || settle()) return true
    const version = store.version
    if (draftedVersion === version && storedKey === draftKeyNow()) return true
    let draft
    try {
      draft = draftRecord()
    } catch (err) {
      return false // K3: the stored draft is never replaced by one that lacks the found draft's work
    }
    draftedAt = Date.now()
    const done = putDraft(draft, () => {
      ownDraft = true
      if (draftedVersion < version) draftedVersion = version
    })
    return done === true
  }

  /**
   * K1: the base changed. When it asks for another key now (a docId reached the file), the stored draft is not
   * left under the old one: it is removed when everything is saved, and moves along while it is still needed.
   */
  function rehomeDraft() {
    if (storedKey === null || storedKey === draftKeyNow()) return
    if (pendingDraft === null && settle()) {
      dropOwnDraft()
      return
    }
    try {
      putDraft(draftRecord(), nothing)
    } catch (err) {
      // a found draft that cannot be merged stays where it was found
    }
  }

  /** K1: at most one draft write a second, and only while saving is not possible. */
  function scheduleDraft() {
    if (readonly || draftTimer !== null) return
    draftTimer = setTimeout(() => {
      draftTimer = null
      if (state === 'linked' && !heldBack) return
      if (settle()) dropOwnDraft() // changed back to what the base holds: the draft would only mislead
      else writeDraft()
      announce() // `dirty` may have turned false
    }, Math.max(0, draftedAt + DRAFT_MS - Date.now()))
  }

  /** K2: a successful save removes the draft this session wrote or restored. A found draft waits for its answer. */
  function dropOwnDraft() {
    if (!ownDraft || pendingDraft !== null) return
    ownDraft = false
    draftedVersion = -1
    const key = storedKey
    storedKey = null
    if (key !== null) soft(drafts.remove(key))
  }

  /** Would merging `draft` change the store? null when the two cannot be merged at all. */
  function addsNothing(draft) {
    const mine = store.data()
    let key
    try {
      key = contentKey(mergeDraft(mine, draft).data)
    } catch (err) {
      return null
    }
    if (key === store.contentKey()) return true
    // G6: a merge also sorts the quarantine. That alone is not something the draft brings.
    return key === contentKey(mergeData(mine, mine).data)
  }

  /** The draft stored under `key` with its data filled, or null. `own`: one that is not a workspace is removed. */
  async function readDraft(key, own) {
    const held = await soft(drafts.read(key))
    if (!held) return null
    try {
      return { key, held, data: fillData(readDataText(held.text, SCHEMA).normalised, clock) }
    } catch (err) {
      if (own && (!err || err.code !== 'E_NEWER_SCHEMA')) soft(drafts.remove(key)) // not a workspace: nothing to restore
      return null // a newer app wrote it: that app can read it
    }
  }

  /** K3: look for a draft. One that changes nothing is deleted silently; any other is announced, never restored. */
  async function findDraft() {
    pendingDraft = null
    storedKey = null
    const key = draftKeyNow()
    if (key === null) return
    const early = draftKey(null, location.href)
    let found = await readDraft(key, true)
    if (found === null && key !== early && tenancy === 0) {
      // K1: a draft written before this file was given its docId still waits under the `new:` key. Only one
      // whose data carries this docId is this file's: any other fresh file served here may have left one.
      found = await readDraft(early, false)
      if (found !== null && found.data.docId !== base.header.docId) found = null
    }
    if (found === null) return
    // K3: found under the `new:` key by a file without a docId: the same fresh file, so docIds are not compared
    const draft = { at: found.held.at, baseMatches: found.held.baseHash === hashText(base.dataText), data: found.data, fresh: key === early }
    const same = addsNothing(draft)
    if (same === null) return
    if (same) {
      soft(drafts.remove(found.key))
      return
    }
    storedKey = found.key
    if (found.key !== key && (drafts.writeSync(key, found.held) || (await soft(drafts.writeLarge(key, found.held))) === true)) {
      storedKey = key // K1: from now on it is kept where this page looks first
      soft(drafts.remove(found.key))
    }
    pendingDraft = draft
    emit('draft-found', { at: draft.at, baseMatches: draft.baseMatches })
  }

  /** K3: mergeData(current, draft), applied as one change. */
  async function restoreDraft() {
    refuseStore()
    if (pendingDraft === null) throw new PlanfileError('E_STATE', 'there is no draft to restore')
    const draft = pendingDraft
    pendingDraft = null
    let result
    try {
      result = applyMerge(mergeDraft(store.data(), draft), 'draft', base.data, 'merge')
    } catch (err) {
      pendingDraft = draft
      throw err
    }
    // the stored draft stays until a save succeeds (K2) or a newer draft replaces it
    ownDraft = true
    draftedVersion = -1
    if (state !== 'linked') scheduleDraft()
    announce()
    return result
  }

  async function discardDraft() {
    refuseStore() // a draft this app cannot read is left for the newer app that wrote it
    const key = storedKey === null ? draftKeyNow() : storedKey
    pendingDraft = null
    ownDraft = false
    draftedVersion = -1
    storedKey = null
    if (key !== null) await soft(drafts.remove(key))
    if (!readonly && state !== 'linked' && !settle()) scheduleDraft() // what is unsaved now still needs keeping
    announce()
  }

  /**
   * P4: before another workspace replaces this one, unsaved work is kept as a draft, under the key the page of
   * the file being left will look under (K1).
   */
  async function parkDraft() {
    if (settle()) return
    try {
      await putDraft(draftRecord(), nothing)
    } catch (err) {
      // a found draft that cannot be merged stays as it is
    }
  }

  // ---- K4: snapshots ----

  /**
   * Keep a data text. Resolves when it is stored, or when storing failed (K5). `owner`: the tenancy whose
   * workspace the text is of, when that is not the one in the tab now (open() reads before it loads).
   */
  function keepSnapshot(reason, text, docId, owner) {
    const id = docId === undefined ? store.docId : docId
    const at = isoNow()
    const whose = owner === undefined ? tenancy : owner
    snapshotChain = snapshotChain.then(() => soft(snapshots.add(id, text, reason, at))).then((kept) => noteSnapshot(kept, whose))
    return snapshotChain
  }

  /** K4: a snapshot kept under no docId is remembered, so that this page can still list it (see listSnapshots). */
  function noteSnapshot(kept, owner) {
    if (kept && kept.docId === null) earlySnapshots.push({ id: kept.id, owner })
    return kept
  }

  /** The same, but not twice in a row for one text (a poll reads an unchanged old file every second). */
  function snapshotOnce(reason, text, docId) {
    if (snapshotText === text) return
    snapshotText = text
    keepSnapshot(reason, text, docId)
  }

  /** K4: at the first save of a session, and at most once every ten minutes after that. */
  function snapshotIfDue(plan) {
    const t = Date.now()
    if (snapshotAt !== null && t - snapshotAt < SNAPSHOT_MS) return
    snapshotAt = t
    keepSnapshot('save', plan.dataText)
  }

  /**
   * K4: the snapshots of this workspace, newest first. Those kept before it had a docId are stored under none,
   * where every fresh file opened in this browser keeps its own (all pages opened from files share one origin):
   * of those only the ones this page kept for this workspace are listed, before and after the docId is minted.
   */
  async function listSnapshots() {
    await snapshotChain
    const own = earlySnapshots.filter((s) => s.owner === tenancy).map((s) => s.id)
    const early = own.length === 0 ? [] : ((await soft(snapshots.list(null))) || []).filter((s) => own.includes(s.id))
    if (missing(store.docId)) return early
    const listed = (await soft(snapshots.list(store.docId))) || []
    return listed.concat(early).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  }

  /** K4: make the store's live records equal the snapshot's, in one undoable transaction. */
  async function restoreSnapshot(id) {
    refuseStore()
    await snapshotChain
    const held = await soft(snapshots.get(id))
    if (!held) throw new PlanfileError('E_NOT_FOUND', 'there is no snapshot ' + String(id), { id })
    const read = readDataText(held.text, SCHEMA)
    const theirs = read.header.docId
    if (!missing(theirs) && !missing(store.docId) && theirs !== store.docId) {
      throw new PlanfileError('E_DIFFERENT_DOC', 'the snapshot belongs to another workspace', { snapshot: theirs, memory: store.docId })
    }
    return store.replaceLive(fillData(read.normalised, clock), 'Restore snapshot')
  }

  // ---- 10.7: new files, and browsers without pickers ----

  /** N1: the canonical file from the running app and the current data, as a download. Returns its text. */
  function downloadCopy(options) {
    refuseStore()
    // `app`: the text of a newer Planfile file. The copy then carries that app and this workspace.
    const app = options && options.app
    const render = app ? (dataText, title) => replaceApp(app, dataText, title, { currentBuild: page.build }) : canonical
    // S7 for a download: unchanged content goes out with the data text it came in with
    const unchanged = settle()
    const text = unchanged ? render(base.dataText, titleOf(store.data())) : planSave(render).text
    if (unchanged) selfCheck(text, base.dataText) // S3: planSave() has checked the other one
    startDownload(downloadName(titleOf(store.data())), text)
    return text
  }

  /**
   * A list or a report for another program, as a download: `name` with its ending, `text`, and what kind of text it is.
   * It is no copy of the workspace, so it changes nothing here and works in every state. Returns the name it was given.
   */
  function downloadText(name, text, type = 'text/plain') {
    const m = /^(.*)\.([a-z0-9]{1,8})$/i.exec(String(name))
    const said = downloadName(m ? m[1] : name).replace(/\.html$/, '') + '.' + (m ? m[2] : 'txt')
    startDownload(said, String(text), type + ';charset=utf-8')
    return said
  }

  /** N2: write the canonical file into another file and link to that one. `separate`: the copy gets a new docId. */
  async function saveAs(options) {
    refuseWrite()
    const separate = !!(options && options.separate)
    const target = options && options.handle ? options.handle : await pickSave(downloadName(titleOf(store.data())))
    if (!isHandle(target)) throw new PlanfileError('E_VALIDATION', 'saveAs() needs a file handle')
    await started
    return enqueue(async () => {
      const oldDocId = store.docId
      if (separate) engine(() => store.setDocId(makeId('w', now, rand)))
      let plan
      try {
        plan = planSave(canonical)
        await replaceText(target, plan.text) // S3 in planSave, S4 here
      } catch (err) {
        if (separate) engine(() => store.setDocId(oldDocId))
        throw err
      }
      release()
      if (target !== handle) rememberedKey = null // DECISIONS 30: the file being left stays remembered for its own page
      handle = target
      waiting = false
      enter('linked')
      if (separate) {
        // this tab now holds the copy: the original's text, draft and docId question are no longer its business
        bootState = null
        docIdOpen = false
        pendingDraft = null
        ownDraft = false
        draftedVersion = -1
        storedKey = null
        tenancy++
        base = { ...base, header: plan.header } // K1: a draft written from here on is the copy's; written() sets the rest
      }
      const landed = await written(plan) // S5
      watch()
      saveDone(landed === 'blocked' ? 'held' : 'written')
      return status()
    })
  }

  /** A workspace that holds nothing but its name, with a new docId, as data and as canonical file text. */
  function freshWorkspace(name) {
    const checked = normaliseValue(fieldDef('workspace', 'name'), missing(name) ? null : name)
    if (!checked.ok) throw new PlanfileError('E_VALIDATION', 'workspace.name: ' + checked.reason, { field: 'name' })
    const stamp = clock.tick()
    const ws = canonRecord({ id: 'ws', type: 'workspace', name: checked.value, c: SEED_STAMP, fu: checked.value === null ? {} : { name: stamp } })
    const data = { format: APP.family, schema: SCHEMA, docId: makeId('w', now, rand), rev: 1, savedAt: isoNow(), savedBy: clock.client, hlc: stamp, records: [ws], quarantine: [] }
    const dataText = serializeData(data)
    const text = canonical(dataText, titleOf(data))
    selfCheck(text, dataText) // S3
    return { data, dataText, text, header: headerOf(data), key: contentKey(data) }
  }

  /** N3: saveAs with an empty workspace and a new docId. With no picker it downloads instead. */
  async function newWorkspace(name, options) {
    refuseWrite()
    const fresh = freshWorkspace(name)
    const given = options && options.handle
    if (!given && typeof window.showSaveFilePicker !== 'function') {
      startDownload(downloadName(titleOf(fresh.data)), fresh.text)
      return fresh.text
    }
    const target = given || (await pickSave(downloadName(titleOf(fresh.data))))
    if (!isHandle(target)) throw new PlanfileError('E_VALIDATION', 'newWorkspace() needs a file handle')
    await started
    return enqueue(async () => {
      await replaceText(target, fresh.text) // S4
      const read = await readFrom(target)
      await switchTo(target, read, { dataText: fresh.dataText, header: fresh.header, data: fresh.data, key: fresh.key })
      return status()
    })
  }

  /** P4: replace the workspace in this tab with the file's, and link to the file. */
  async function open(target) {
    refuseWrite()
    const h = target || (await pickOpen())
    if (!isHandle(h)) throw new PlanfileError('E_VALIDATION', 'open() needs a file handle')
    await started
    return openNow(h)
  }

  function openNow(h, still) {
    return enqueue(async () => {
      if (still && !still()) return status()
      const read = await readFrom(h)
      const dataText = extractDataText(read.text)
      if (dataText === null) throw new PlanfileError('E_NOT_PLANFILE', 'the file has no Planfile data block')
      const loaded = readDataText(dataText, SCHEMA, { onOlder: (header) => keepSnapshot('migration', dataText, missing(header.docId) ? null : header.docId, tenancy + 1) })
      await switchTo(h, read, { dataText, header: loaded.header, data: fillData(loaded.normalised, clock), key: loaded.key })
      return status()
    })
  }

  /** Load another workspace into this tab (origin `load`, undo cleared) and link to its file. */
  async function switchTo(h, read, disk) {
    await parkDraft() // P4, K1
    const undoable = store.canUndo || store.canRedo
    const version = store.version
    engine(() => store.load(disk.data))
    // T6: the load cleared undo. A file that holds what the tab already had changes nothing else, so the store
    // says nothing: the usual event still goes out, for an interface to read canUndo and canRedo again.
    if (undoable && store.version === version) emit('change', Object.freeze({ origin: 'load', label: 'load', changes: Object.freeze([]) }))
    bootState = null
    docIdOpen = missing(disk.header.docId)
    pendingDraft = null
    ownDraft = false
    draftedVersion = -1
    storedKey = null // the draft just parked stays where the page of the file being left will look for it
    tenancy++
    attach(h, read, disk)
    reportSkew()
    await findDraft()
    if (await usable(h)) {
      await locked(saveGuarded) // what migration or normalisation changed
    } else {
      // P2: the file could be read but may not be written without a click. Said now, not by the first save.
      enter('needs-permission')
      if (!settle()) scheduleDraft()
      announce()
    }
    remember()
  }

  /** N4: merge another copy of this workspace (a file handle, a file text or a data text) into this one. */
  async function mergeFrom(source) {
    refuseStore()
    await started
    const text = typeof source === 'string' ? source : isHandle(source) ? (await enqueue(() => readFrom(source))).text : null
    if (text === null) throw new PlanfileError('E_VALIDATION', 'mergeFrom() needs a file handle or a text')
    const found = extractDataText(text)
    const read = readDataText(found === null ? text : found, SCHEMA)
    const theirs = read.header.docId
    if (!missing(theirs) && !missing(store.docId) && theirs !== store.docId) {
      throw new PlanfileError('E_DIFFERENT_DOC', 'the other file holds another workspace', { file: theirs, memory: store.docId })
    }
    await keepSnapshot('merge', serializeData(store.data())) // K4: before merging another file
    const result = mergeIn(fillData(read.normalised, clock), 'merge', null, 'merge')
    announce()
    return result
  }

  // ---- 12.3: replacing the app in the file ----

  async function updateApp(sourceText, options) {
    refuseWrite()
    const force = !!(options && options.force)
    await started
    if (!canSave() || state === 'conflict') throw new PlanfileError('E_STATE', 'updateApp() needs a linked, readable file')
    if (isRemote()) throw new PlanfileError('E_STATE', 'the file on the server is updated from its own address')
    // step 1: both code blocks, a build id, a schema at least as new as the data, and not an older build
    const parts = base.text === null ? null : extractParts(base.text)
    const currentBuild = parts ? parts.build : page.build
    const currentApp = parts ? parts.app : APP.app
    replaceApp(sourceText, serializeData(store.data()), titleOf(store.data()), { force, currentBuild, currentApp })
    return enqueue(() =>
      locked(async () => {
        await keepSnapshot('update-app', serializeData(store.data())) // step 2
        // step 3: the source's shell with this workspace's data text and title, through S1 to S5
        const render = (dataText, title) => replaceApp(sourceText, dataText, title, { force: true, currentApp })
        const outcome = await saveTask({ always: true, render })
        if (outcome !== 'written') throw new PlanfileError('E_STATE', 'the file could not be written right now: ' + outcome)
        saveDone('written')
        emit('reload-required', { reason: 'app-updated' }) // step 4
        return status()
      }),
    )
  }

  // ---- S9: leaving ----

  function onBeforeUnload(event) {
    if (settle() || writeDraft()) return // nothing unsaved, or it is in the draft now
    event.preventDefault()
    event.returnValue = ''
  }

  /** On pagehide and when the page becomes hidden: the draft synchronously if it fits, and flush the save. */
  function leaving() {
    if (settle()) {
      if (state !== 'linked') dropOwnDraft()
    } else {
      writeDraft()
      if (state === 'linked' && canSave()) flush()
    }
    second.leave()
  }

  function onVisibility() {
    if (document.visibilityState === 'hidden') leaving()
    else onFocus()
  }

  function onFocus() {
    poll() // W1
    second.wake(false)
  }

  // ---- boot step 6 ----

  /**
   * P1 and P2: use a remembered handle only for the very file this page was loaded from. `silent`: and only when the
   * browser lets it be written without a click.
   */
  async function findHandle(silent) {
    const name = pageFileName()
    const key = handleKey(missing(boot.header.docId) ? null : boot.header.docId, name)
    const h = await softHandle(handleStore.get(key))
    if (!isHandle(h) || h.name !== name) return // P1: the name must be the page's
    let granted = false
    try {
      granted = await isGranted(h)
    } catch (err) {
      granted = false
    }
    if (!granted) {
      if (!silent) waitForClick(h, key) // P2
      return
    }
    try {
      await linkRemembered(h, key) // P1: and the data text must be the page's
    } catch (err) {
      if (isPermissionError(err) && !silent) waitForClick(h, key)
    }
  }

  /**
   * DECISIONS 58: this page is remembered for a storage. Its file on this computer goes first all the same when the
   * browser knows it and lets it be written. When a click is wanted, it waits for that only if the storage was the
   * second place already (another tab, without the file, has connected to it since); else it goes on in the storage.
   */
  async function findHome(kept) {
    const beside = cloud.second(store.docId)
    await findHandle(beside === null || beside.cloud !== kept.cloud || beside.id !== kept.id)
    if (handle !== null) handOver()
  }

  /** The network is back: a save that failed for want of it does not wait for its retry. */
  function onOnline() {
    if (handle !== null && handle.server && state === 'error') runSave()
    else if (cloudWaits !== null) retryCloud()
    else poll()
    second.wake(true)
  }

  /** Boot step 6: look for a draft (K3), a remembered handle (P1) and a server (DECISIONS 43). Never rejects. */
  async function start() {
    try {
      if (!readonly) {
        if (boot.snapshot) snapshotChain = soft(boot.snapshot).then((kept) => noteSnapshot(kept, 0))
        reportSkew()
        try {
          window.localStorage.getItem(APP.family + ':probe') // K5: a localStorage that cannot even be read is unavailable storage, although drafts then go to IndexedDB (K1)
        } catch (err) {
          storageFailed(err)
        }
        await findDraft()
        const wait = () => new Promise((resolve) => setTimeout(resolve, SERVER_WAIT_MS))
        const kept = cloud.kept(home)
        if (kept !== null && !missing(store.docId)) await findHome(kept)
        if (kept === null) await findHandle()
        else if (handle === null) await Promise.race([findCloud(kept), wait()]) // it goes on in the background
        if (kept === null && handle === null) await Promise.race([findServer(), wait()])
      }
    } catch (err) {
      report(err)
    }
    ready()
  }

  if (!readonly) {
    settle()
    store.subscribe(onChange)
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', leaving)
    window.addEventListener('focus', onFocus)
    window.addEventListener('storage', () => second.agree())
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisibility)
  }

  const file = {
    get status() {
      return status()
    },
    get draft() {
      return pendingDraft === null ? null : { at: pendingDraft.at, baseMatches: pendingDraft.baseMatches }
    },
    get server() {
      return serverInfo()
    },
    link,
    pickAndLink,
    connectServer,
    connectCloud,
    retryCloud,
    /** The second place: null, or where it is and how it stands. */
    get second() {
      return second.info()
    },
    /** Was nothing made in this workspace yet? */
    get blank() {
      return isBlank(store.data())
    },
    async connectSecond(options) {
      refuseWrite()
      await started
      if (missing(store.docId) && handle !== null && state === 'linked') {
        // Nothing was ever saved into this file. Only a new file can be its second place, and both need one docId.
        if ((options || {}).how !== 'create') throw new PlanfileError('E_DIFFERENT_DOC', 'the file holds a workspace, and this page none yet', { file: null, memory: null })
        await enqueue(() => locked(async () => {
          engine(() => missing(store.docId) && store.setDocId(makeId('w', now, rand)))
          saveDone(await saveTask({ always: true }))
        }))
      }
      return second.take(options || {})
    },
    retrySecond: (options) => second.retry(options && options.old),
    leaveSecond: () => second.stop(),
    cloud: { services: cloud.services, info: cloud.info, begin: cloud.begin, visit: cloud.visit, list: listCloud, look: lookCloud, remove: removeCloud, signOut: cloud.signOut, forget: cloud.forget },
    reconnect,
    unlink,
    open,
    saveNow,
    saveAs,
    newWorkspace,
    downloadCopy,
    downloadText,
    mergeFrom,
    overwrite,
    updateApp,
    snapshots: listSnapshots,
    restoreSnapshot,
    restoreDraft,
    discardDraft,
  }
  return { file, start }
}
