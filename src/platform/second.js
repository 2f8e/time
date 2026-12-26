// The second place a page saves into (docs/DECISIONS.md 57): a file in a storage of cloud.js, beside the place that
// file.js looks after. To file.js this is one more outside writer: what is read here is merged into the store, and goes
// into the main place by the ordinary way. Nothing here touches the main place, waits for it or holds it up.
//
//   place    where it is: { cloud, id, name, at }, remembered for the workspace; `at` is when the two were last equal
//   base     what that file held when it was last read or written, as in file.js. It is this file's own: a hand edit is
//            told by the header of the same file (G9), so the base of the main place would not do
//   turn     goes up whenever the place changes or is let go. Whatever was under way for an earlier turn stops at its
//            next step, before it can merge a file into a workspace that is not its own any more
//
// It keeps to the rules of the main place: look right before a write (S2), write only what differs (S7), read back (S5),
// never write over a file that is not this workspace, that cannot be read or that a newer app saved.
import { APP } from '../parts/app.js'
import { CLIENT_EXTERNAL, DAY_MS, isStamp, stampTime } from '../core/clock.js'
import { PlanfileError } from '../core/errors.js'
import { extractDataText, headerOf, sameHeader, serializeData, spliceFile, titleOf } from '../core/format.js'
import { adoptExternal } from '../core/merge.js'
import { canonRecord, stampOf as fieldStamp } from '../core/record.js'
import { COUNTED } from '../core/registry.js'
import { settingsOf } from '../core/store.js'
import { SCHEMA } from '../core/version.js'
import { describe, isMoved, isPermissionError, readFrom, replaceText, selfCheck, stampOf, unmoved } from './access.js'
import { fillData, fillFromBase, observeData, readDataText } from './disk.js'

/** Slower than the main place: a change goes out `save` ms after the last one, no later than `max`; `look` lies between two looks. */
const PACE = { save: 10000, max: 60000, look: 30000, verify: 4000 }
const VERIFY_LOOKS = 2 // early looks after a write: a storage that cannot refuse a write may have had this one covered
const RETRY_MS = [15000, 30000, 60000, 120000]
const STEADY_MS = 300000 // after those, and where only a person can help
const MAX_ROUNDS = 6
/** What only a person can put right. The file is left as it is, and looked at again now and then. */
const PAUSES = ['E_DIFFERENT_DOC', 'E_NOT_PLANFILE', 'E_MIGRATION', 'E_NEWER_SCHEMA', 'E_SERVER_GONE', 'E_SERVER_CARELESS', 'E_STALE']

const missing = (x) => x === undefined || x === null
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : 0)
const fail = (code, message, info) => new PlanfileError(code, message, info)

/**
 * `main` is what file.js lends:
 *   stands()                 is there a main place, or one that is only out of reach?
 *   isAt(service, id)        is the main place that file?
 *   merge(data, baseline)    merge data into the store, and let the main place save what that changed
 *   render(dataText, title)  the text of a new file
 *   snapshot(reason, text)   keep a data text first
 *   lock(name, task)         run a task under a Web Lock
 *   say()                    something info() tells has changed
 */
export function createSecond({ store, clock, cloud, main }) {
  let docId = null // the workspace all of this belongs to; null while there is no main place
  let place = null
  let handle = null // made by the first run: without the keys of its service there may be none
  let base = null
  let clean = { version: -1, key: null } // the store version whose content was found equal to the base
  let problem = null // { code, message, info }
  let answer = null // 'merge' or 'delete': what the person said to E_STALE, for the next look
  let turn = 0
  let running = null // the one task there is at a time
  let again = false
  let saveTimer = null
  let firstChangeAt = null
  let lookTimer = null
  let lookedAt = 0
  let retries = 0
  let verify = 0
  let said = 'null'
  let noted = true // false: the browser keeps nothing, so what it has says nothing about this place

  const isBehind = () => base === null || store.version !== clean.version || clean.key !== base.key

  /** → null, or { cloud, host, id, name, state, savedAt, error }. `state`: saved, saving, behind, signin, paused, error. */
  function info() {
    if (place === null) return null
    const state = problem !== null ? (isPermissionError(problem) ? 'signin' : PAUSES.includes(problem.code) ? 'paused' : 'error') : !isBehind() ? 'saved' : running !== null ? 'saving' : 'behind'
    return { cloud: place.cloud, host: hostOf(place.cloud), id: place.id, name: place.name, state, savedAt: place.at, error: problem && { ...problem } }
  }

  const hostOf = (id) => (cloud.services.find((service) => service.id === id) || { name: id }).name

  function say() {
    const text = JSON.stringify(info())
    if (text === said) return
    said = text
    main.say()
  }

  // ---- which file it is ----

  /** Let go of the file, without forgetting it. */
  function rest() {
    turn++
    clearTimeout(saveTimer)
    clearTimeout(lookTimer)
    saveTimer = lookTimer = firstChangeAt = null
    place = handle = base = problem = answer = null
    clean = { version: -1, key: null }
    retries = verify = 0
    again = false
    noted = true
  }

  function hold(kept) {
    place = kept
    lookIn(0)
  }

  /**
   * What is remembered for this workspace. Not the file that is this tab's main place: another tab, whose main place is
   * the file on this computer, may save there as its second one. That is not this tab's to use, nor to forget.
   */
  function wanted() {
    const kept = docId === null ? null : cloud.second(docId)
    return kept !== null && main.isAt(kept.cloud, kept.id) ? null : kept
  }

  /**
   * Called whenever the status of the main place may have changed; costs nothing when nothing did. A second place needs
   * a main one: a copy of a file that somebody only looks at does not connect to anything.
   */
  function check() {
    const now = main.stands() && !missing(store.docId) ? store.docId : null
    if (now !== docId) {
      rest()
      docId = now
      const kept = wanted()
      if (kept !== null) hold(kept)
      say()
    }
    if (place !== null && main.isAt(place.cloud, place.id)) stop() // the main place has moved into this very file
  }

  /** Another tab of this browser may have chosen a second place meanwhile, or let it go: all of them do as the last one said. */
  function agree() {
    if (!noted || docId === null || (running !== null && place === null)) return // take() is at it
    const kept = wanted()
    if (kept === null ? place === null : isAt(kept.cloud, kept.id)) return
    rest()
    if (kept !== null) hold(kept)
    say()
  }

  /** The workspace took another docId: two tabs had opened one fresh file (isForeign in file.js). */
  function moved(from, to) {
    if (docId !== from || place === null) return
    cloud.keepSecond(from, null)
    cloud.keepSecond(to, place)
    docId = to
  }

  /** Save there no longer, now and after a reload. The file stays as it is. */
  function stop() {
    if (docId !== null) cloud.keepSecond(docId, null)
    rest()
    say()
  }

  // ---- when ----

  /** The store changed. Only timers are set here. */
  function changed() {
    if (place === null || problem !== null) return // after a failure the next try has its time
    const t = Date.now()
    if (firstChangeAt === null) firstChangeAt = t
    clearTimeout(saveTimer)
    saveTimer = setTimeout(run, Math.max(0, Math.min(t + PACE.save, firstChangeAt + PACE.max) - t))
  }

  function lookIn(ms) {
    clearTimeout(lookTimer)
    lookTimer = setTimeout(() => {
      if (document.visibilityState === 'visible' || (place !== null && isBehind())) run()
      else lookIn(PACE.look)
    }, ms)
  }

  /** The page is looked at again, or the network is back. */
  function wake(online) {
    agree()
    if (place === null || (problem !== null && !online)) return
    if (online || Date.now() - lookedAt > PACE.save) run()
  }

  /** The page may be closed: what is not there yet goes out now, if it can. */
  function leave() {
    if (place !== null && problem === null && isBehind()) run()
  }

  /** Bring the two together now. Resolves when that is done, or has failed; never rejects. */
  function run() {
    if (running !== null) {
      again = true
      return running
    }
    agree()
    if (place === null) return Promise.resolve()
    const mine = turn
    const job = main.lock(APP.family + ':' + docId + ':second', () => (mine === turn ? sync(mine) : undefined))
    return begin(job.then(() => done(mine), (err) => failed(mine, err)))
  }

  function begin(job) {
    clearTimeout(saveTimer)
    clearTimeout(lookTimer)
    saveTimer = lookTimer = firstChangeAt = null
    running = job.then(() => {
      running = null
      if (!again) return say()
      again = false
      return run()
    })
    say()
    return running
  }

  function done(mine) {
    if (mine !== turn) return
    if (place.at !== null) agree() // before it is written down again
    if (mine !== turn) return
    problem = null
    retries = 0
    lookedAt = Date.now()
    // The time is kept to the minute: it is only ever compared with days, and read by people.
    if (place.at === null || lookedAt - Date.parse(place.at) >= 60000 || verify === VERIFY_LOOKS) {
      place = { ...place, at: new Date(lookedAt).toISOString() }
      noted = cloud.keepSecond(docId, place)
    }
    lookIn(verify > 0 ? PACE.verify : PACE.look)
    if (verify > 0) verify--
    if (isBehind() && firstChangeAt === null) changed() // it changed while it was being written
  }

  function failed(mine, err) {
    if (mine !== turn) return
    problem = { ...describe(err), info: (err && err.info) || null }
    answer = null
    lookedAt = Date.now()
    const steady = isPermissionError(problem) || PAUSES.includes(problem.code) || retries >= RETRY_MS.length
    lookIn(steady ? STEADY_MS : RETRY_MS[retries++])
  }

  // ---- how ----

  function settled() {
    if (base === null) return false
    if (isBehind() && store.contentKey() === base.key) clean = { version: store.version, key: base.key }
    return !isBehind()
  }

  /** Read, merge, write, until the file holds what the store holds. Runs as the only task. */
  async function sync(mine) {
    if (handle === null) {
      if (!cloud.info(place.cloud).signedIn) throw fail('E_SERVER_AUTH', 'not signed in to ' + hostOf(place.cloud))
      handle = cloud.at(place.cloud, { file: place })
    }
    if ((await handle.queryPermission({ mode: 'readwrite' })) !== 'granted') throw fail('E_SERVER_AUTH', 'not signed in to ' + handle.server.host)
    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (mine !== turn) return
      const seen = await look(mine) // S2: right before the write
      if (seen === 'over') return
      if (seen !== 'same') continue
      if (settled()) return // S7
      if (mine !== turn || store.docId !== docId) return // never this workspace into the file of another
      if (await write(mine, plan((dataText, title) => spliceFile(base.text, dataText, title)))) return
    }
    throw fail('E_SERVER_MOVED', 'other devices kept saving into the file')
  }

  async function look(mine) {
    const file = await handle.getFile()
    if (mine !== turn) return 'over'
    if (base !== null && unmoved(base.stamp, file)) return 'same'
    const text = await file.text()
    if (answer !== null) {
      // K4: before old entries come in, or go. This is waited for, like every snapshot that something depends on.
      await main.snapshot('merge', serializeData(store.data()))
      const theirs = extractDataText(text)
      if (theirs !== null) await main.snapshot('merge', theirs)
    }
    if (mine !== turn || store.docId !== docId) return 'over'
    return absorb(text, stampOf(file))
  }

  /** What to make of a text that is not the base's: W3, W5 and G9 of the specification. Nothing here waits. */
  function absorb(text, stamp) {
    if (base !== null && text === base.text) {
      base.stamp = stamp
      return 'same'
    }
    const dataText = extractDataText(text)
    if (dataText === null) throw fail('E_NOT_PLANFILE', 'the file has no Planfile data block')
    const read = readDataText(dataText, SCHEMA, { onOlder: () => main.snapshot('migration', dataText) })
    const theirs = read.header.docId
    if (missing(theirs) || (theirs !== docId && !(base !== null && theirs === base.header.docId))) throw fail('E_DIFFERENT_DOC', 'the file holds another workspace', { file: missing(theirs) ? null : theirs, memory: docId })
    const next = { text, stamp, dataText, header: read.header, key: read.key }
    const hand = base !== null && dataText !== base.dataText && sameHeader(read.header, base.header)
    let incoming
    if (hand) {
      observeData(read.normalised, clock)
      incoming = adoptExternal(base.data, read.normalised, clock.tick(CLIENT_EXTERNAL))
      next.data = fillFromBase(base.data, read.normalised, clock)
    } else {
      incoming = next.data = fillData(read.normalised, clock)
    }
    if (read.key !== store.contentKey()) {
      const { old, records } = sift(incoming.records)
      if (old.length > 0 && !hand && isLongAgo(read.header) && answer === null) {
        throw fail('E_STALE', 'the file holds entries that may have been deleted for good since', { entries: old.length, cards: old.filter((rec) => COUNTED.includes(rec.type)).length, since: place !== null ? place.at : read.header.savedAt || null })
      }
      // Deleted now, rather than left out: so every other device that still has them learns of it.
      const gone = answer === 'delete' ? new Set(old) : new Set()
      const stamp = gone.size > 0 ? clock.tick() : null
      const taken = records.map((rec) => (gone.has(rec) ? canonRecord({ ...rec, deleted: true, fu: { ...rec.fu, deleted: stamp } }) : rec))
      main.merge({ ...incoming, docId, records: taken }, base === null ? null : base.data)
    }
    answer = null
    base = next
    return 'moved'
  }

  const purgeAge = () => settingsOf(store.get('ws')).purgeDays * DAY_MS

  /** Have the two been apart for so long that what was deleted here meanwhile is no longer known here (R12)? */
  function isLongAgo(header) {
    const then = Date.parse(place !== null && place.at !== null ? place.at : header.savedAt)
    return !(Date.now() - then <= purgeAge()) // a file that does not say when it was saved may be old
  }

  /**
   * `records`: without the tombstones whose time is over and which this workspace dropped already; taken in, they would
   * only be dropped again. `old`: live records from before that time which are not here: new to this workspace, or
   * deleted here so long ago that nothing says so any more.
   */
  function sift(all) {
    const limit = Date.now() - purgeAge()
    const before = (stamp) => isStamp(stamp) && stampTime(stamp) < limit
    const unknown = (rec) => !store.get(rec.id, { deleted: true })
    return {
      old: all.filter((rec) => rec.deleted !== true && before(rec.c) && unknown(rec)),
      records: all.filter((rec) => !(rec.deleted === true && before(fieldStamp(rec, 'deleted')) && unknown(rec))),
    }
  }

  /** Everything one write needs. The bookkeeping is this file's own; the store's stays the main place's. */
  function plan(render) {
    const data = store.data()
    const out = Object.freeze({ ...data, rev: Math.max(num(data.rev), base === null ? 0 : num(base.header.rev)) + 1, savedAt: new Date().toISOString(), savedBy: clock.client, hlc: clock.peek() })
    const dataText = serializeData(out)
    const text = render(dataText, titleOf(out))
    selfCheck(text, dataText) // S3
    return { text, dataText, header: headerOf(out), data: out, key: store.contentKey(), version: store.version }
  }

  /** S4 and S5. Resolves with true when the file holds what was written, or when this turn is over. */
  async function write(mine, planned) {
    try {
      await replaceText(handle, planned.text)
    } catch (err) {
      if (isMoved(err)) return false // somebody saved in between: look, merge, write again
      throw err
    }
    let back = null
    try {
      back = await readFrom(handle)
    } catch (err) {
      back = null // it was written; the next look reads it
    }
    if (mine !== turn) return true
    const ours = back !== null && extractDataText(back.text) === planned.dataText
    if (back !== null && !ours && base !== null && back.text === base.text) throw fail('E_SERVER_REFUSED', 'the server accepted the file but did not store it')
    base = { text: ours ? back.text : planned.text, stamp: ours ? stampOf(back.file) : null, dataText: planned.dataText, header: planned.header, data: planned.data, key: planned.key }
    if (store.version === planned.version) clean = { version: planned.version, key: planned.key }
    verify = VERIFY_LOOKS
    return ours || back === null
  }

  // ---- what a person asks for ----

  /**
   * Save into this file too. `how`: 'link' (`file` out of the list, which holds this workspace) or 'create' (a new one
   * called `name`). `old`: 'merge' or 'delete', the answer to E_STALE. Rejects, with the place there was before, when
   * the file cannot be taken.
   */
  async function take({ service, how = 'link', file, name, anyway = false, old = null }) {
    check()
    if (docId === null) throw fail('E_STATE', 'a second place needs a first one: connect this page to its file')
    if (how !== 'create' && main.isAt(service, file.id)) throw fail('E_STATE', 'this page saves into that file already')
    if (!cloud.info(service).signedIn) throw fail('E_SERVER_AUTH', 'not signed in to ' + hostOf(service))
    if (anyway) cloud.risk(service)
    const before = cloud.second(docId)
    rest()
    const mine = turn
    while (running !== null) await running
    if (mine !== turn) throw fail('E_STATE', 'another workspace is open now')
    let target = null
    answer = old
    let error = null
    const job = async () => {
      try {
        target = handle = cloud.at(service, how === 'create' ? { create: name } : { file })
        if (how === 'create') {
          if (!(await write(mine, plan(main.render)))) throw fail('E_SERVER_MOVED', 'there is a file of that name already')
        } else {
          await main.snapshot('merge', serializeData(store.data())) // K4: before merging another file
          await main.lock(APP.family + ':' + docId + ':second', () => (mine === turn ? sync(mine) : undefined))
        }
        if (mine !== turn) throw fail('E_STATE', 'another workspace is open now')
        place = { cloud: service, id: target.fileId, name: target.name, at: null }
        done(mine)
      } catch (err) {
        error = err
        if (err && err.code === 'E_SERVER_CARELESS') err.info = { file: { id: target.fileId, name: target.name } }
        if (mine !== turn) return
        rest()
        if (before !== null) hold(before)
      }
    }
    await begin(job())
    if (error !== null) throw error
    return info()
  }

  /** Try again now. `old` answers E_STALE: 'merge' takes the old entries in, 'delete' deletes them there and everywhere. */
  async function retry(old) {
    if (place === null) throw fail('E_STATE', 'there is no second place')
    const mine = turn
    while (running !== null) await running
    if (mine !== turn) return info()
    answer = old === 'merge' || old === 'delete' ? old : null
    await run()
    return info()
  }

  function isAt(service, id) {
    return place !== null && place.cloud === service && place.id === id
  }

  /** The main place calls these while it saves, reads or closes. Whatever goes wrong here must not reach it. */
  const apart = (fn) => (...args) => {
    try {
      fn(...args)
    } catch (err) {
      rest() // it stays remembered, and is tried again when the page is loaded again
    }
  }

  return { check: apart(check), changed: apart(changed), wake: apart(wake), agree: apart(agree), leave: apart(leave), moved: apart(moved), stop, take, retry, info, isAt }
}
