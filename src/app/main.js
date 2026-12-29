// Entry point of the bundle: the boot sequence of spec section 11 and the public surface of section 15.
// Boot never writes to the file. Whatever migration or normalisation changed makes the workspace dirty and
// reaches disk with the first save after linking.
import { APP } from '../parts/app.js'
import { createClock, randomClient } from '../core/clock.js'
import { realNow, realRand } from '../core/env.js'
import { extractDataText, parseDataText, renderFile, serializeData } from '../core/format.js'
import { adoptExternal, diffData, mergeData } from '../core/merge.js'
import { keyBetween } from '../core/order.js'
import { createStore } from '../core/store.js'
import { APP_VERSION, SCHEMA } from '../core/version.js'
import { fillData, readDataText } from '../platform/disk.js'
import { createCloud } from '../platform/cloud.js'
import { createDav } from '../platform/dav.js'
import { createUpdates } from '../platform/updates.js'
import { createDrafts } from '../platform/drafts.js'
import { createFile } from '../platform/file.js'
import { createFolders } from '../platform/folder.js'
import { createHandleStore } from '../platform/handles.js'
import { createPeers } from '../platform/peers.js'
import { createServices } from '../platform/services.js'
import { createSnapshots } from '../platform/snapshots.js'
import { SCREEN } from '../pages/index.js'
import { mountFrame } from '../shell/frame.js'

const nothing = () => undefined

/**
 * Step 1: the parts of the page that renderFile needs (6.2), read with textContent and from the two meta tags
 * before anything changes the page, and the data text the page booted with. The live DOM is never serialised.
 */
function capturePage() {
  const textOf = (id) => {
    const el = document.getElementById(id)
    return el ? el.textContent : ''
  }
  const metaOf = (name) => {
    const el = document.querySelector('meta[name="' + name + '"]')
    return el ? el.getAttribute('content') : null
  }
  const build = metaOf(APP.family + '-build')
  const schema = Number(metaOf(APP.family + '-schema'))
  const rawText = textOf(APP.family + '-data')
  return {
    css: textOf(APP.family + '-css'),
    js: textOf(APP.family + '-js'),
    build: build === null ? APP_VERSION : build,
    schema: Number.isInteger(schema) ? schema : SCHEMA,
    rawText,
    bootText: rawText.replace(/\r\n/g, '\n').trim(), // F3
  }
}

/** `on(event, fn)` returns an unsubscribe function. A listener that throws does not break the engine. */
function createEmitter() {
  const listeners = new Map()
  function on(event, fn) {
    if (typeof fn !== 'function') throw new TypeError('planfile.on(event, fn) needs a function')
    let set = listeners.get(event)
    if (!set) listeners.set(event, (set = new Set()))
    const entry = { fn }
    set.add(entry)
    return () => {
      set.delete(entry)
    }
  }
  function emit(event, payload) {
    const set = listeners.get(event)
    if (!set) return
    for (const entry of Array.from(set)) {
      try {
        entry.fn(payload)
      } catch (err) {
        console.warn(APP.name + ': a listener for "' + event + '" threw', err)
      }
    }
  }
  return { on, emit }
}

/** Step 2: the data block is not a Planfile data block. Say so, offer the raw text, and never write. */
function showBootError(root, page, events, err) {
  const message = (err && err.message) || String(err)
  const box = document.createElement('div')
  box.setAttribute('data-test', 'boot-error')
  const line = document.createElement('p')
  line.textContent = APP.name + ' cannot read the data in this file: ' + message + '. Nothing has been changed and nothing will be written.'
  const link = document.createElement('a')
  link.setAttribute('data-test', 'download-data')
  link.href = URL.createObjectURL(new Blob([page.rawText], { type: 'text/plain' }))
  link.download = APP.file + '-data.json'
  link.textContent = 'Download data'
  box.appendChild(line)
  box.appendChild(link)
  if (root) {
    root.textContent = ''
    root.appendChild(box)
  }
  window.planfile = {
    version: APP_VERSION,
    build: page.build,
    schema: SCHEMA,
    bootError: { code: (err && err.code) || 'E_NOT_PLANFILE', message },
    on: events.on,
    whenReady: Promise.resolve(),
  }
}

function boot() {
  const root = document.getElementById(APP.family + '-app')
  const page = capturePage() // step 1
  const events = createEmitter()
  const clock = createClock({ now: realNow, client: randomClient(realRand) }) // R3: a new client for each page load
  const snapshots = createSnapshots()

  // Steps 2 to 4: parse the header; a newer schema is read as far as this registry understands it (step 3);
  // an older one is snapshotted, if storage allows, and then migrated (step 4).
  let read
  let snapshot = null
  try {
    read = readDataText(page.bootText, SCHEMA, {
      allowNewer: true,
      onOlder: (header) => {
        snapshot = snapshots.add(header.docId === undefined ? null : header.docId, page.bootText, 'migration', new Date().toISOString())
        snapshot.catch(nothing) // the file engine reports a storage failure (K5)
      },
    })
  } catch (err) {
    showBootError(root, page, events, err) // step 2
    return
  }

  // Step 5: normalised and quarantined by readDataText; fill what hand-written records lack (R10), build the
  // store, which observes every stamp. With a newer schema the store is read-only (T9).
  const data = fillData(read.normalised, clock)
  const store = createStore({ data, clock, now: realNow, rand: realRand, readonly: read.newer })
  const journal = [] // G12: a plain live array, capped at 200 by the file engine
  // What step 6 has to say (draft-found, clock-skew, storage-unavailable, a status) is held back until the
  // interface exists, so that it is not said to an empty room.
  let held = []
  const emit = (event, payload) => (held === null ? events.emit(event, payload) : held.push([event, payload]))
  const handles = createHandleStore()
  const { file, start, near } = createFile({
    store,
    clock,
    page: { css: page.css, js: page.js, build: page.build, schema: page.schema },
    boot: { dataText: page.bootText, header: read.header, data, key: read.key, newer: read.newer, snapshot },
    emit,
    journal,
    handleStore: handles,
    drafts: createDrafts(),
    snapshots,
    dav: createDav(),
    cloud: createCloud(),
    now: realNow,
    rand: realRand,
  })
  const folders = createFolders({ docId: () => store.docId, handles, near })
  store.subscribe((event) => {
    folders.settle(event)
    events.emit('change', event)
  })

  let resolveReady = nothing
  const whenReady = new Promise((resolve) => {
    resolveReady = resolve
  })
  const planfile = {
    version: APP_VERSION,
    build: page.build,
    schema: SCHEMA,
    store,
    file,
    core: { mergeData, adoptExternal, diffData, keyBetween, parseDataText, serializeData, renderFile, extractDataText },
    journal,
    services: createServices(SCREEN.services || []),
    folder: folders.folder,
    peers: createPeers(APP.family + ':' + APP.app),
    updates: createUpdates({ current: APP_VERSION, changed: () => events.emit('update') }),
    on: events.on,
    whenReady,
  }
  window.planfile = planfile

  // Step 6 (a draft, a remembered handle), step 7 (`ready`), and only then the first render. The events of
  // step 6 follow at once, in their order, and `whenReady` resolves after them.
  start().then(() => {
    events.emit('ready', file.status)
    // Two screens (docs/PARTS.md): the app, and its diagnostics alone, which the tests of the engine
    // work on. The address is never used to choose: it is part of the draft key (K1)
    // and of the remembered-handle check (P1).
    try {
      if (window.__planfileView === 'workbench') SCREEN.diagnostics(planfile, root)
      else mountFrame(planfile, root, SCREEN)
    } catch (err) {
      console.error(APP.name + ': the interface failed to start', err)
    }
    const late = held
    held = null
    planfile.updates.start()
    for (const entry of late) events.emit(entry[0], entry[1])
    resolveReady()
  })
}

boot()
