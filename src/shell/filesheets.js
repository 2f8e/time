// What the file menu and Settings show of the file (docs/PARTS.md): the
// sheet that merges another file, and two pages of Settings: the history (the conflict journal and the snapshots) and
// the update of the app. Each says in plain words what the engine will do before it is asked to, and what it did
// afterwards (docs/API.md 5.5, 5.7, 5.8). The store and the file can change underneath: everything here listens and
// redraws, and survives what it shows going away.
import { APP } from '../parts/app.js'
import { bringBack, canPutBack, holdsValue, putBack } from './actions-file.js'
import { button, fill, h, icon } from './dom.js'
import { ago, buildWords, closedName, compareBuilds, count, countMine, errorWords, fileWords, journalWords, mergeWords, moment, saveFailure, sizeWords, snapshotWords, timeWords, updateNeeds, updateNeedsWords, whyNoUpdate } from './filewords.js'
import { extractParts } from '../core/format.js'

/** The head of a sheet (its title and a close button) and the element its contents go into. */
export function sheetFrame(body, close, title) {
  const main = h('div', { class: 'pf-fs-main' })
  body.classList.add('pf-fs')
  fill(body, h('header', { class: 'pf-fs-head' }, h('h2', { class: 'pf-fs-title' }, title), button('', { class: 'pf-icon-btn', test: 'fs-close', icon: 'x', label: 'Close', onclick: () => close() })), main)
  return main
}

/**
 * A control that lets the person choose one file to read: a real file input, dressed as a button, so that it
 * works in every browser and by keyboard. `opts`: `{ test, accept, icon, quiet, onFile(file) }`.
 */
export function filePick(label, opts) {
  const input = h('input', { type: 'file', class: 'pf-fs-file', test: opts.test, accept: opts.accept, 'aria-label': label })
  input.addEventListener('change', () => {
    const picked = input.files && input.files[0]
    input.value = '' // the same file can be chosen again
    if (picked) opts.onFile(picked)
  })
  return h('label', { class: 'pf-btn pf-fs-pick' + (opts.quiet ? '' : ' pf-primary') }, icon(opts.icon || 'folder'), h('span', null, label), input)
}

/**
 * The text of a chosen file, whatever its size: it loads or it does not (DECISIONS 64). A browser that cannot hold a
 * text that long may hand back an empty one and no error, so an empty text of a file that is not empty is told as
 * what it is. Rejects with an error whose message is for the person.
 */
export async function readFileText(picked) {
  const text = await picked.text()
  if (text === '' && picked.size > 0) throw new Error('it is ' + sizeWords(picked.size) + ', more than this browser could load')
  return text
}

/**
 * Redraw something inside `root` and keep the focus where it was: on the same control of the same item (found by
 * data-test, inside the element with the same data-id), or on `root` when that control is gone.
 */
export function keepFocus(root, redraw) {
  const active = document.activeElement
  const inside = active && active !== root && root.contains(active) ? active : null
  const test = inside ? inside.getAttribute('data-test') : null
  const item = inside ? inside.closest('[data-id]') : null
  const id = item && root.contains(item) ? item.getAttribute('data-id') : null
  redraw()
  if (!inside || inside.isConnected || root.contains(document.activeElement)) return // still there, or the redraw saw to it itself
  const scope = id === null ? root : Array.from(root.querySelectorAll('[data-id]')).find((el) => el.getAttribute('data-id') === id)
  const next = scope && test ? scope.querySelector('[data-test="' + test + '"]') : null
  if (next) next.focus()
  else root.focus()
}

const para = (text, test) => h('p', { class: 'pf-fs-text', test }, text)
/** A time (what timeWords answers) as the page shows it: in words, with the exact moment for the pointer that rests on it. */
const timeEl = (at, text) => h('time', { datetime: at.datetime, title: at.exact }, text || at.text)
const failure = (err, op, what) => errorWords(err, op) || 'Could not ' + what + (err && err.message ? ': ' + err.message + '.' : '.')

/**
 * For the board `ctx`; `bar` is its file bar (src/shell/filebar.js).
 * → { merge(), which opens its sheet; updater(tools) and historyPage(tools), pages of Settings (settingstabs.js) }
 */
export function mountSheets(ctx, bar) {
  const { planfile, store, layers } = ctx
  const file = planfile.file

  // ---- snapshots ----

  function snapshotsPart(tools) {
    let offs = []
    let open = false // whether it is on screen
    let list = null // null: still being read
    let sig = ''
    let picked = null // the id of the snapshot whose "Restore" was pressed
    let failed = ''
    let busy = false
    const alertEl = h('p', { class: 'pf-fs-alert', test: 'snap-error', role: 'alert', hidden: true })
    const listEl = h('ul', { class: 'pf-fs-list', test: 'snap-list', hidden: true })
    const emptyEl = h('p', { class: 'pf-fs-empty', test: 'snap-empty' })
    const noteEl = para('This page can only show this workspace, so a copy cannot be restored here.', 'snap-note')
    let lastSaved = file.status.lastSavedAt

    function restored(n, when) {
      if (n) ctx.sayUndo('The copy from ' + when + ' was restored: ' + count(n, 'item') + ' changed', 'file-restore')
      else layers.toast('Nothing had to change: the workspace already is what it was then', { kind: 'note', key: 'file-restore' })
    }

    async function go(snap, when) {
      if (busy) return
      busy = true
      try {
        const n = await file.restoreSnapshot(snap.id)
        restored(n, when)
        picked = null
        await load(true)
        const again = Array.from(listEl.querySelectorAll('[data-test="snap-item"]')).find((el) => el.getAttribute('data-id') === String(snap.id))
        if (open && again) again.querySelector('[data-test="snap-pick"]').focus()
      } catch (err) {
        failed = failure(err, 'snapshot', 'restore that copy')
        picked = null
        await load(true)
      } finally {
        busy = false
      }
    }

    function itemEl(snap, frozen) {
      const w = snapshotWords(snap, ctx.now())
      const asked = picked === snap.id
      return h(
        'li',
        { class: 'pf-fs-item', test: 'snap-item', id: snap.id, 'data-reason': snap.reason },
        h('div', { class: 'pf-fs-item-main' }, h('div', { class: 'pf-fs-item-title' }, h('strong', { test: 'snap-when' }, w.when), h('span', { class: 'pf-fs-dim' }, w.ago)), h('div', { class: 'pf-fs-item-sub' }, h('span', { test: 'snap-why' }, w.why), h('span', { test: 'snap-size' }, w.size))),
        !frozen &&
          !asked &&
          button('Restore\u2026', {
            class: 'pf-btn',
            test: 'snap-pick',
            label: 'Restore the copy from ' + w.when + '\u2026',
            title: null,
            onclick: () => {
              picked = snap.id
              failed = ''
              tools.redraw()
              const goBtn = listEl.querySelector('[data-test="snap-go"]')
              if (goBtn) goBtn.focus()
            },
          }),
        asked &&
          h(
            'div',
            { class: 'pf-fs-confirm', test: 'snap-confirm' },
            para('Restoring turns the whole workspace back into what it was then (' + w.when + '). Everything made since is deleted, and what was deleted since comes back. What you have now is not lost: restoring is one step, and Undo takes it back.'),
            h(
              'div',
              { class: 'pf-fs-actions' },
              button('Restore this copy', { class: 'pf-btn pf-primary', test: 'snap-go', onclick: () => go(snap, w.when) }),
              button('Cancel', {
                class: 'pf-btn pf-quiet',
                test: 'snap-cancel',
                onclick: () => {
                  picked = null
                  tools.redraw()
                  const again = Array.from(listEl.querySelectorAll('[data-test="snap-item"]')).find((el) => el.getAttribute('data-id') === String(snap.id))
                  const pick = again && again.querySelector('[data-test="snap-pick"]')
                  if (pick) pick.focus()
                },
              }),
            ),
          ),
      )
    }

    function draw() {
      const frozen = ctx.frozen()
      noteEl.hidden = !frozen
      alertEl.hidden = !failed
      alertEl.textContent = failed
      emptyEl.hidden = list !== null && list.length > 0
      emptyEl.textContent = list === null ? 'Looking for snapshots\u2026' : frozen ? 'No snapshots of this workspace are kept in this browser.' : bar.env().storageOff ? 'No snapshots. This browser is refusing ' + APP.name + ' some of its storage, so it may not be able to keep any.' : 'No snapshots yet. The first one is kept when ' + APP.name + ' first saves into the file.'
      listEl.hidden = list === null || list.length === 0
      fill(listEl, (list || []).map((snap) => itemEl(snap, frozen)))
    }

    /** Read the list again; redraw when it changed (or when `force`). */
    async function load(force) {
      let next = []
      try {
        next = await file.snapshots()
      } catch (err) {
        next = []
      }
      if (!open) return
      const nextSig = JSON.stringify(next)
      const changed = list === null || nextSig !== sig
      list = next
      sig = nextSig
      if (picked !== null && !list.some((snap) => snap.id === picked)) picked = null
      if (changed || force) tools.redraw()
    }

    return {
      el: h('section', { test: 'history-snapshots' }, h('h4', { class: 'pf-set-head' }, 'Snapshots'), para(APP.name + ' keeps copies of this workspace in this browser while you work: when it saves (one every ten minutes at most), and just before a merge, an app update or an overwrite. The newest 20 are kept. They are in this browser, not in the file.', 'snap-intro'), noteEl, alertEl, listEl, emptyEl),
      draw,
      show() {
        open = true
        offs = [
          planfile.on('status', (st) => {
            if (st.lastSavedAt === lastSaved) return
            lastSaved = st.lastSavedAt
            load(false)
          }),
          planfile.on('change', () => void load(false)),
        ]
        load(true)
      },
      hide() {
        open = false
        for (const off of offs) off()
      },
    }
  }

  // ---- the conflict journal ----

  function journalPart(tools) {
    let offs = []
    const keys = new WeakMap() // journal entry → the data-id of its row
    const shown = new WeakSet() // entries whose lost value is shown in full
    let nextKey = 1
    let pending = false
    const listEl = h('ul', { class: 'pf-fs-list', test: 'jr-list', hidden: true })
    const emptyEl = h('p', { class: 'pf-fs-empty', test: 'jr-empty' }, 'Nothing of yours has been replaced since this page was opened.')

    function selectAll(node) {
      const range = document.createRange()
      range.selectNodeContents(node)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    }

    async function copy(entry, text) {
      try {
        await navigator.clipboard.writeText(text)
        layers.toast('Copied', { key: 'file-copy' })
      } catch (err) {
        // the browser does not let the page write to the clipboard: show the whole value, selected, to be copied by hand
        shown.add(entry)
        tools.redraw()
        const row = Array.from(listEl.children).find((el) => el.getAttribute('data-id') === keys.get(entry))
        const block = row && row.querySelector('[data-test="jr-mine"]')
        if (block) selectAll(block)
        layers.toast('The browser did not allow copying. The text is selected: press Ctrl+C.', { kind: 'note', key: 'file-copy' })
      }
    }

    function itemEl(entry, frozen) {
      if (!keys.has(entry)) keys.set(entry, 'e' + nextKey++)
      const w = journalWords(store, entry)
      const at = timeWords('instant', entry.at) // when it happened
      const valued = entry.field !== 'deleted' && entry.field !== 'pos'
      const inPlace = valued && holdsValue(store, entry)
      const long = w.mine.length > 60 || w.mine.indexOf('\n') >= 0
      let state = ''
      if (inPlace) state = 'Your version is in place again.'
      else if (valued && w.gone) state = 'This ' + w.noun + ' is deleted now.'
      return h(
        'li',
        { class: 'pf-fs-item pf-fs-stack', test: 'jr-item', id: keys.get(entry), 'data-field': entry.field, 'data-source': entry.source },
        h(
          'div',
          { class: 'pf-fs-item-main' },
          h('p', { class: 'pf-fs-text', test: 'jr-text' }, w.parts.map((part) => (typeof part === 'string' ? part : timeEl(part)))),
          w.mine !== '' && (long || shown.has(entry)) && h('div', { class: 'pf-fs-value', test: 'jr-mine', role: 'group', 'aria-label': 'Your version', tabindex: 0 }, w.mineAt ? timeEl(w.mineAt) : w.mine),
          h('div', { class: 'pf-fs-item-sub' }, h('span', { test: 'jr-when' }, at ? timeEl(at, moment(entry.at, ctx.now())) : ''), state && h('span', { test: 'jr-state' }, state)),
        ),
        h(
          'div',
          { class: 'pf-fs-actions' },
          !frozen && !inPlace && canPutBack(store, entry) && button('Put it back', { class: 'pf-btn', test: 'jr-put', onclick: () => ctx.act('Put back ' + w.field, () => void putBack(store, entry, w.field), (err) => errorWords(err, 'bring') || undefined) }),
          !frozen && w.restorable && button('Bring it back', { class: 'pf-btn', test: 'jr-bring', onclick: () => ctx.act('Bring back ' + w.noun, () => void bringBack(store, entry.id, w.noun), (err) => errorWords(err, 'bring') || undefined) }),
          w.mine !== '' && button('Copy my version', { class: 'pf-btn pf-quiet', test: 'jr-copy', onclick: () => copy(entry, w.mine) }),
        ),
      )
    }

    function draw() {
      const entries = planfile.journal.slice().reverse()
      const frozen = ctx.frozen()
      emptyEl.hidden = entries.length > 0
      listEl.hidden = entries.length === 0
      fill(listEl, entries.map((entry) => itemEl(entry, frozen)))
    }

    /** The entries of one merge arrive one by one, just before its change event: they are drawn together. */
    function soon() {
      if (pending) return
      pending = true
      Promise.resolve().then(() => {
        pending = false
        if (offs.length) tools.redraw()
      })
    }

    return {
      el: h('section', { test: 'history-journal' }, h('h4', { class: 'pf-set-head' }, 'Conflict journal'), para('When two copies of this workspace are joined and both changed the same thing, the later change wins. What lost is listed here, newest first, so that you can get it back. The list lasts until this page is reloaded.', 'jr-intro'), listEl, emptyEl),
      draw,
      show() {
        offs = [planfile.on('conflict', soon)]
        bar.journalShown(true)
      },
      hide() {
        for (const off of offs) off()
        offs = []
        bar.journalShown(false)
      },
    }
  }

  /** The page "History" of Settings (settingstabs.js): the journal, which is short or empty, above the snapshots. */
  function historyPage(tools) {
    const parts = [journalPart(tools), snapshotsPart(tools)]
    const each = (what) => () => parts.forEach((part) => part[what]())
    return { kids: parts.map((part) => part.el), draw: each('draw'), show: each('show'), hide: each('hide') }
  }

  // ---- merging another file ----

  function merge() {
    let phase = 'pick' // 'pick', 'busy' or 'done'
    let failed = ''
    let other = null // a file that was picked and holds another workspace, when the app can bring one in
    let done = null // { name, words, changes }
    let root = null
    let main = null

    async function onFile(picked) {
      if (phase === 'busy') return
      failed = ''
      other = null
      phase = 'busy'
      draw()
      const events = []
      const off = planfile.on('change', (event) => {
        if (event.origin === 'merge' || event.origin === 'maintenance') events.push(event)
      })
      try {
        const result = await file.mergeFrom(await readFileText(picked))
        done = { name: picked.name, words: mergeWords(events, result), changes: (result && result.changes) || 0 }
        phase = 'done'
      } catch (err) {
        failed = failure(err, 'merge', 'merge that file')
        if (err && err.code === 'E_DIFFERENT_DOC' && ctx.hooks.bringIn) other = picked
        phase = 'pick'
      } finally {
        off()
      }
      draw()
      if (sheet.isOpen()) root.focus()
    }

    function pickView() {
      const now = bar.env()
      return [
        para('Pick another copy of this workspace: the conflict copy a sync tool left behind, a backup, a download. ' + APP.name + ' brings in everything that copy has and this one lacks. Where both changed the same thing, the later change wins, and what lost is listed in the conflict journal.', 'merge-intro'),
        para(now.storageOff ? 'The merge happens as soon as you pick the file, and it cannot be taken back with Undo. ' + APP.name + ' keeps a snapshot first when it can, but this browser is refusing it some of its storage: download a copy first to be safe.' : 'The merge happens as soon as you pick the file. It cannot be taken back with Undo, so ' + APP.name + ' keeps a snapshot of the workspace as it is now first.', 'merge-warning'),
        failed && !other && h('p', { class: 'pf-fs-alert', test: 'merge-error', role: 'alert' }, failed),
        // Not a dead end where the app has a way: people try "Merge" first.
        other &&
          h(
            'div',
            { class: 'pf-fs-callout', test: 'merge-other', role: 'alert' },
            para('\u201c' + closedName(other.name) + '\u201d is not a copy of this workspace but another one, so there is nothing to merge. You can bring what is in it into this workspace instead.'),
            button('Bring it in\u2026', {
              class: 'pf-btn pf-primary',
              test: 'merge-bring-in',
              onclick: () => {
                const picked = other
                sheet.close()
                ctx.hooks.bringIn(picked)
              },
            }),
          ),
        phase === 'busy' ? h('p', { class: 'pf-fs-empty', test: 'merge-busy', role: 'status' }, 'Merging\u2026') : h('div', { class: 'pf-fs-actions' }, filePick(failed ? 'Choose another file\u2026' : 'Choose the file to merge\u2026', { test: 'merge-file', accept: '.html,.htm,.json,text/html,application/json', icon: 'merge', quiet: !!other, onFile })),
      ]
    }

    function doneView() {
      const w = done.words
      const lines = w.lines.slice()
      if (!lines.length && done.changes > 0) lines.push(count(done.changes, 'item') + ' changed.')
      if (w.renumbered > 0) lines.push(countMine(w.renumbered) + ' got a new number, because both copies had given out the same one.')
      return [
        h('h3', { class: 'pf-fs-sub', test: 'merge-done' }, 'Merged \u201c' + closedName(done.name) + '\u201d'),
        w.nothing && !lines.length ? para('Nothing changed: this workspace already had everything that file holds.', 'merge-nothing') : h('ul', { class: 'pf-fs-lines', test: 'merge-lines' }, lines.map((line) => h('li', { test: 'merge-line' }, line))),
        w.conflicts > 0 &&
          h(
            'div',
            { class: 'pf-fs-callout', test: 'merge-conflicts' },
            para(count(w.conflicts, 'value') + ' this page held ' + (w.conflicts === 1 ? 'was' : 'were') + ' replaced by ' + (w.conflicts === 1 ? 'a later one' : 'later ones') + ' from the merged file. The conflict journal lists ' + (w.conflicts === 1 ? 'it' : 'them') + ', and lets you get ' + (w.conflicts === 1 ? 'it' : 'them') + ' back.'),
            button('Open the conflict journal', { class: 'pf-btn', test: 'merge-journal', icon: 'text', onclick: () => ctx.hooks.openSettings('history') }),
          ),
        !(w.nothing && !lines.length) &&
          h(
            'div',
            { class: 'pf-fs-callout', test: 'merge-undo-note' },
            para(bar.env().storageOff ? 'A merge cannot be taken back with Undo. The workspace as it was just before should be among the snapshots, but this browser may have refused to keep it.' : 'A merge cannot be taken back with Undo. The workspace as it was just before is kept as a snapshot: restoring that is the way back.'),
            button('Open the snapshots', { class: 'pf-btn', test: 'merge-snapshots', icon: 'history', onclick: () => ctx.hooks.openSettings('history') }),
          ),
        h(
          'div',
          { class: 'pf-fs-actions' },
          button('Done', { class: 'pf-btn pf-primary', test: 'merge-close', onclick: () => sheet.close() }),
          button('Merge another file', {
            class: 'pf-btn pf-quiet',
            test: 'merge-again',
            onclick: () => {
              phase = 'pick'
              done = null
              draw()
              root.focus()
            },
          }),
        ),
      ]
    }

    function draw() {
      if (!main || !sheet.isOpen()) return
      fill(main, phase === 'done' ? doneView() : pickView())
    }

    const sheet = layers.sheet(
      (body, close) => {
        root = body
        main = sheetFrame(body, close, 'Merge another file')
      },
      { test: 'merge-sheet', label: 'Merge another file' },
    )
    draw()
    return sheet
  }

  // ---- updating the app ----

  /**
   * The part of Settings that updates the app (settingstabs.js): what this page runs, whether there is a newer
   * version, and the way to get it, from GitHub or out of a file. `tools` is what every page of Settings gets.
   * → { kids, draw }
   */
  function updater(tools) {
    const updates = planfile.updates
    let picked = null // { name, text, build }
    let failed = ''
    let busy = false

    const auto = h('input', { type: 'checkbox', test: 'upd-auto', onchange: () => updates.setAuto(auto.checked) })
    const state = h('div', null)
    const choose = h('div', { class: 'pf-fs-actions' })
    const from = h(
      'div',
      { test: 'upd-from' },
      h('h4', { class: 'pf-set-head' }, 'From a file you have'),
      para('The ' + APP.name + ' app lives inside each file. Pick one that has the newer version. Only the app is taken from it: your work stays exactly as it is, and a snapshot is kept first.', 'upd-intro'),
      choose,
    )

    /** Something that takes a while and may fail: what it says goes under the facts. */
    async function wait(op, what, fn) {
      if (busy) return
      busy = true
      failed = ''
      tools.redraw()
      try {
        await fn()
      } catch (err) {
        if (!err || err.name !== 'AbortError') failed = failure(err, op, what) // a picker that was closed is no failure
      }
      busy = false
      tools.redraw()
    }
    const onFile = (chosen) =>
      wait('update', 'read that file', async () => {
        picked = null
        const text = await readFileText(chosen)
        const parts = extractParts(text)
        if (!parts) failed = errorWords({ code: 'E_NOT_PLANFILE' }, 'update')
        else picked = { name: chosen.name, text, build: parts.build }
      })
    const ask = () => wait('release', 'look for a new version', () => updates.check())
    const load = () =>
      wait('release', 'fetch the new version', async () => {
        const got = await updates.load()
        picked = { name: APP.name + ' ' + got.version, text: got.text, build: got.build }
      })
    const copy = () =>
      wait('update', 'make the copy', async () => {
        file.downloadCopy({ app: picked.text })
        layers.toast('A copy with the newer app and everything in this workspace was downloaded. Open that file from now on, in place of this one.', { key: 'file-update' })
      })
    const go = async () => {
      await wait('update', 'update the app', async () => {
        await file.updateApp(picked.text)
        bar.appInFile(picked.build)
        picked = null
      })
      const reload = state.querySelector('[data-test="upd-reload"]')
      if (reload && tools.isOpen()) reload.focus()
    }

    /** The page is not connected to its file on this computer: that first, in the same click, then the app goes into it. */
    const goHome = async (needs) => {
      let there = false
      await wait(needs, needs === 'allow' ? 'save into the file' : 'connect the file', async () => {
        const st = needs === 'allow' ? await file.reconnect() : await file.pickAndLink()
        there = st.state === 'linked'
        if (!there) failed = st.state === 'needs-permission' ? 'The browser was not given permission to save into the file, so nothing was changed.' : saveFailure(st.error) || 'The file could not be written.'
      })
      if (there) await go()
    }

    function draw() {
      const now = bar.env()
      const { info } = updates
      const other = now.fileBuild && now.fileBuild !== now.build ? now.fileBuild : null
      const refName = other ? 'the one this file carries' : 'the one this page runs'
      const verdict = picked ? compareBuilds(picked.build, other || now.build) : ''
      const words = {
        newer: 'That is newer than ' + refName + '.',
        same: 'That is the very build ' + (other ? 'this file carries' : 'this page runs') + '. Updating would write the file again and change nothing you can see.',
        rebuilt: 'That is the same version as ' + refName + ', built at another time.',
        older: 'That is older than ' + refName + '. ' + APP.name + ' does not put an older app into a file.',
      }
      const best = 'pf-btn' + (verdict === 'newer' ? ' pf-primary' : '')
      const why = whyNoUpdate(now)
      const needs = updateNeeds(now)
      const written = !!(other && now.reload && !picked) // the file has the new app already: a reload runs it
      const shut = now.state === 'readonly-newer' // nor can a copy be made then: the reload, or another page, comes first
      auto.checked = info.auto
      from.hidden = shut
      fill(
        state,
        h(
          'dl',
          { class: 'pf-fs-facts' },
          h('dt', null, 'This page runs'),
          h('dd', { test: 'upd-current' }, buildWords(now.build)),
          other && h('dt', null, 'This file now carries'),
          other && h('dd', { test: 'upd-in-file' }, buildWords(other)),
          picked && h('dt', null, '\u201c' + closedName(picked.name) + '\u201d carries'),
          picked && h('dd', { test: 'upd-picked' }, buildWords(picked.build)),
        ),
        h('p', { class: 'pf-fs-text', test: 'upd-latest', role: 'status' }, busy ? 'One moment\u2026' : info.none && !written ? 'New versions of ' + APP.name + ' come as a file.' : written ? 'The app in ' + fileWords(now.fileName) + ' is now ' + buildWords(other) + '. Reload this page to start using it.' : info.newer ? APP.name + ' ' + info.version + ' is available.' : !info.at ? APP.name + ' has not looked for a new version yet.' : info.version === null ? 'No version has been released yet.' : 'This page runs the newest version (looked ' + ago(new Date(info.at).toISOString(), ctx.now()) + ').'),
        picked && h('p', { class: 'pf-fs-verdict', test: 'upd-verdict', 'data-verdict': verdict, role: 'status' }, words[verdict]),
        failed && h('p', { class: 'pf-fs-alert', test: 'upd-error', role: 'alert' }, failed),
        h(
          'div',
          { class: 'pf-fs-actions' },
          written && button('Reload this page', { class: 'pf-btn pf-primary', test: 'upd-reload', icon: 'sync', disabled: busy, onclick: () => bar.run('reload') }),
          info.newer && !picked && !shut && !written && button('Get version ' + info.version, { class: 'pf-btn pf-primary', test: 'upd-get', icon: 'download', disabled: busy, onclick: load }),
          picked && needs && button(needs === 'allow' ? 'Allow saving and update the app' : 'Choose your file and update the app in it', { class: best, test: 'upd-home', disabled: busy || verdict === 'older', onclick: () => goHome(needs) }),
          picked && why && button('Download a copy with this app', { class: needs ? 'pf-btn' : best, test: 'upd-copy', icon: 'download', disabled: busy || shut || verdict === 'older', onclick: copy }),
          picked && !why && button('Update the app in ' + closedName(now.fileName || 'the file'), { class: best, test: 'upd-go', disabled: busy, onclick: go }),
          !info.none && button('Check now', { class: 'pf-btn', test: 'upd-check', icon: 'sync', disabled: busy, onclick: ask }),
        ),
        (why || picked) && h('p', { class: 'pf-fs-text pf-fs-dim pf-set-note', test: 'upd-after' }, !why ? 'Afterwards this page asks to be reloaded: the new app starts with the reload.' : needs && (picked || now.state === 'linked') ? updateNeedsWords(now) : shut ? why : why + ' A downloaded copy can carry the newer app and this workspace: use it in place of the old file.'),
      )
      fill(choose, filePick(picked ? 'Choose another file\u2026' : 'Choose a ' + APP.name + ' file\u2026', { test: 'upd-file', accept: '.html,.htm,text/html', icon: 'folder', quiet: true, onFile }))
    }

    return { kids: [state, !updates.info.none && h('label', { class: 'pf-check pf-set-check' }, auto, h('span', null, 'Look for a new version twice a day. This asks github.com and sends nothing about your work.')), from], draw }
  }

  return { merge, updater, historyPage }
}
