// The file bar (docs/PARTS.md): a chip in the top bar that always says
// whether the work is in the file and opens the file menu, and banners under the top bar when something about the
// file needs a decision. It shows what the engine says (planfile.file.status, planfile.file.draft, the events) and
// calls the file methods from inside the click, as pickers and permission requests demand. It never touches the
// file itself. Every sentence comes from src/shell/filewords.js.
//
// The engine's events are listened to from the moment the bar is mounted, which is before the engine hands out the
// events it raised while booting (docs/DECISIONS.md 20): a clock that is off, storage that is switched off and a
// draft that was found are all still told.
import { APP } from '../parts/app.js'
import { button, fill, h, icon } from './dom.js'
import { asToast, chipWords, count, errorWords, fileWords, fitNotices, notices, placeName, saveFailure, saveKeyDoes, saveKeyWords } from './filewords.js'
import { stampTime } from '../core/clock.js'

/** At most this many banners are stacked under the top bar; the rest wait in the file menu. */
const MAX_BANNERS = 2

const BARS = new WeakMap() // board context → what its file bar offers the file menu

/**
 * The file bar of the board `ctx`, for the file menu (src/shell/filemenu.js):
 * { env(), run(key, name), watch(fn), buttons, openers }
 *   env()           the file state as src/shell/filewords.js takes it
 *   run(key, name)  do what the banner button `key` does (connect, allow, retry, download, restore, discard,
 *                   reload, details, dismiss; `name` is the notice a dismiss puts away)
 *   watch(fn)       call fn() whenever anything a notice or the menu shows may have changed
 *   buttons         key → the label of that button
 *   openers         { journal, update }: set by the file menu: a toast of the bar can open the journal, and
 *                   the notice of a new version the page that updates
 *   journalShown(on) the conflict journal opened or closed: while it is open no toast points at it
 *   appInFile(b)    remember that the app in the file is now the build `b`
 */
export function fileBar(ctx) {
  return BARS.get(ctx) || null
}

/**
 * The file bar of one page. `ctx` is the board context of src/shell/frame.js.
 * → { chip, banners, paint() }: `chip` goes into the top bar, `banners` under it; `paint()` redraws both from the
 * engine (it is called on every status, change and file event; a banner that has not changed keeps its elements).
 */
export function mountFilebar(ctx) {
  const { planfile, store } = ctx
  const file = planfile.file
  const drawn = new Map() // banner name → { el, sig }
  const put = new Set() // the notices put away for this visit
  const watchers = []
  const openers = { journal: null, update: null }
  let reload = null // why a reload is asked for: 'app-updated', 'newer-schema' or 'app-changed'
  let storageOff = false
  let skew = null // { stamp, at, time } of the last clock-skew event
  let fileBuild = null // the build the file is known to carry, when it is not this page's
  let countedAt = -1
  let bad = 0
  let lost = 0
  let replaced = 0 // journal entries since the last toast about them
  let replacedTimer = 0
  let journalOpen = false // the conflict journal is on screen: no toast points at it
  let journalToast = null

  const openMenu = () => {
    if (ctx.hooks.openFileMenu) ctx.hooks.openFileMenu(chip)
  }
  const chipIcon = h('span', { class: 'pf-file-icon' })
  const chipText = h('span', { class: 'pf-file-text', test: 'file-status' })
  const chipName = h('span', { class: 'pf-file-name', test: 'file-name' })
  const chip = h('button', { type: 'button', class: 'pf-file', test: 'file-chip', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: openMenu }, chipIcon, chipText, chipName, h('span', { class: 'pf-file-caret' }, icon('down')))
  const banners = h('div', { class: 'pf-banners', test: 'banners' })

  function env() {
    const st = file.status
    const server = file.server
    if (store.version !== countedAt) {
      countedAt = store.version
      bad = store.problems.length
      lost = store.orphans().length
    }
    const dismissed = Array.from(put)
    const update = planfile.updates ? planfile.updates.info : null
    if (update && update.put) dismissed.push('update')
    if (bad + lost > 0 && ctx.state.get('fileProblemsSeen') === bad + lost) dismissed.push('problems')
    return {
      state: st.state,
      dirty: st.dirty,
      saving: st.saving,
      fileName: placeName(st.fileName, server),
      server,
      second: file.second,
      lastSavedAt: st.lastSavedAt,
      error: st.error,
      frozen: store.readonly === true,
      draft: file.draft,
      canPick: typeof window.showOpenFilePicker === 'function',
      canSavePick: typeof window.showSaveFilePicker === 'function',
      reload,
      update,
      storageOff,
      skew,
      problems: bad,
      orphans: lost,
      journal: planfile.journal.length,
      dismissed,
      now: ctx.now(),
      build: planfile.build,
      fileBuild,
    }
  }

  const explain = (op) => (err) => errorWords(err, op) || undefined

  /** After a click that asked the engine to save: a save that failed again is said, since nothing else changes. */
  function afterSave(st) {
    if (!st || st.state !== 'error') return
    const why = saveFailure(st.error, file.server) || (st.error && st.error.message) || ''
    ctx.layers.toast(asToast('That did not work either' + (why ? ': ' + why : '.') + (storageOff ? '' : ' Your changes are still kept in this browser.')), { kind: 'error', key: 'file-save' })
  }

  /** The file on this computer took over from the storage `was`. */
  function atHome(st, was) {
    if (st.state === 'linked' && !file.server.at) ctx.layers.toast('Every change is now saved into ' + fileWords(st.fileName) + (!was ? '' : file.second && file.second.cloud === was.cloud ? ' first, and then into ' + was.host : '. It is no longer saved into ' + was.host), { key: 'file-done' })
  }

  const RUN = {
    connect: () => ctx.act('Connect file', () => file.pickAndLink(), explain('connect')),
    // The storage the page saved into until now becomes the second place by itself (DECISIONS 58).
    local: () =>
      ctx.act('Save into a file on this computer', async () => {
        const was = file.server.at
        atHome(await file.pickAndLink(), was)
      }, explain('connect')),
    'local-new': () =>
      ctx.act('Save into a new file on this computer', async () => {
        const was = file.server.at
        atHome(await file.saveAs(), was)
      }, explain('saveAs')),
    // The browser asks for the sign-in of the server this page came from. For another server this page asks, in Settings.
    signin: () => {
      const { at } = file.server
      if (at && at.cloud) return ctx.hooks.openStore(at.cloud)
      if (at && !at.own) return ctx.hooks.openStore('webdav')
      return ctx.act(
        'Sign in',
        async () => {
          const st = await file.reconnect()
          if (st && st.state === 'needs-permission') ctx.layers.toast('The server still wants a sign-in. Your changes are kept in this browser: reload this page to sign in, and ' + APP.name + ' offers them again.', { kind: 'error', key: 'file-allow' })
        },
        explain('signin'),
      )
    },
    again: () =>
      ctx.act('Reach the file in the cloud', async () => {
        const st = await file.retryCloud()
        const { waits } = file.server
        if (waits) ctx.layers.toast(asToast('That did not work either: ' + (errorWords(waits, 'cloud') || waits.message)), { kind: 'error', key: 'file-save' })
        else if (st.state === 'linked') ctx.layers.toast('Every change is now saved into ' + fileWords(placeName(st.fileName, file.server)), { key: 'file-done' })
      }),
    server: () =>
      ctx.act(
        'Save to the server',
        async () => {
          const st = await file.connectServer()
          if (st.state === 'linked') ctx.layers.toast('Every change is now saved into ' + fileWords(placeName(st.fileName, file.server)), { key: 'file-done' })
        },
        explain('signin'),
      ),
    allow: () =>
      file.server.at ? RUN.signin() : ctx.act(
        'Allow saving',
        async () => {
          const st = await file.reconnect()
          // The browser said no without an error: the engine answers with the unchanged status.
          if (st && st.state === 'needs-permission') ctx.layers.toast('Saving is still paused: the browser was not given permission. Choose \u201cAllow saving\u201d again and answer Allow.', { kind: 'error', key: 'file-allow' })
        },
        explain('allow'),
      ),
    retry: () => ctx.act('Save', async () => afterSave(await file.saveNow()), explain('save')),
    download: () => ctx.act('Download a copy', () => void file.downloadCopy(), explain('download')),
    restore: () =>
      ctx.act(
        'Restore unsaved changes',
        async () => {
          const done = await file.restoreDraft()
          const n = (done && done.changes) || 0
          const lostNow = (done && done.conflicts) || 0
          const lost = lostNow ? ' ' + count(lostNow, 'value') + ' here ' + (lostNow === 1 ? 'was' : 'were') + ' replaced; the conflict journal in Settings, under History, lists ' + (lostNow === 1 ? 'it' : 'them') + '.' : ''
          // Nothing came back and nothing was replaced: a note says why the workspace looks as it did.
          if (n) ctx.layers.toast(asToast('Unsaved changes restored: ' + count(n, 'item') + ' changed.' + lost), { key: 'draft' })
          else ctx.layers.toast(asToast('The unsaved changes held nothing that is not here already.' + lost), { kind: lostNow ? 'info' : 'note', key: 'draft' })
        },
        explain('draft'),
      ),
    discard: () => ctx.act('Discard unsaved changes', () => file.discardDraft(), explain('draft')),
    reload: () => window.location.reload(),
    update: () => {
      if (openers.update) openers.update()
    },
    options: openMenu,
    second: () => {
      const { second } = file
      if (second) ctx.hooks.openStore(second.cloud)
    },
    details: () => {
      ctx.showDiagnostics(true)
    },
    dismiss: (name) => {
      if (name === 'update') planfile.updates.putAway()
      else if (name === 'problems') ctx.state.set({ fileProblemsSeen: bad + lost })
      else put.add(name)
      paint()
    },
  }

  /** The buttons of a banner: key → [data-test, label]. */
  const BUTTONS = {
    connect: ['file-connect', 'Connect file'],
    local: ['file-local', 'Choose the file\u2026'],
    'local-new': ['file-local-new', 'New file\u2026'],
    allow: ['file-allow', 'Allow saving'],
    signin: ['file-signin', 'Sign in\u2026'],
    server: ['file-server', 'Save to the server'],
    again: ['file-again', 'Try again'],
    retry: ['file-retry', 'Try again'],
    download: ['file-download', 'Download a copy'],
    restore: ['draft-restore', 'Restore'],
    discard: ['draft-discard', 'Discard'],
    reload: ['reload-now', 'Reload'],
    update: ['file-update', 'Update\u2026'],
    options: ['banner-options', 'Other ways out'],
    second: ['second-open', 'Connections\u2026'],
    details: ['banner-details', 'Show details'],
    dismiss: ['banner-dismiss', 'Got it'],
  }

  function bannerEl(notice, left) {
    const actions = notice.actions.map((key, i) => button(BUTTONS[key][1], { class: 'pf-btn ' + (i === 0 && key !== 'dismiss' ? 'pf-primary' : 'pf-quiet'), test: BUTTONS[key][0], onclick: () => RUN[key](notice.name) }))
    if (left > 0) actions.push(button(left + ' more', { class: 'pf-btn pf-quiet', test: 'banner-more', title: count(left, 'more notice') + ' about this file. Open the file menu to read ' + (left === 1 ? 'it' : 'them') + '.', onclick: openMenu }))
    return h(
      'div',
      { class: 'pf-banner', test: 'banner-' + notice.name, 'data-kind': notice.kind, role: notice.kind === 'warn' ? 'alert' : 'status' },
      h('div', { class: 'pf-banner-main' }, icon(notice.icon), h('p', { class: 'pf-banner-text' }, h('strong', null, notice.title), ' ', notice.text)),
      actions.length > 0 && h('div', { class: 'pf-banner-actions' }, actions),
    )
  }

  function paint() {
    const now = env()
    const [glyph, label, tip] = chipWords(now, now.now)
    const save = now.state !== 'linked' ? '' : now.saving ? 'saving' : now.dirty ? 'dirty' : 'saved'
    if (chip.getAttribute('data-icon') !== glyph) {
      chip.setAttribute('data-icon', glyph)
      fill(chipIcon, icon(glyph))
    }
    chip.setAttribute('data-state', now.state)
    chip.setAttribute('data-save', save)
    chip.setAttribute('title', tip + '. Click for everything about the file.')
    chip.setAttribute('aria-label', label + '. ' + tip + '. File menu.')
    if (chipText.textContent !== label) chipText.textContent = label
    const shownName = now.state === 'linked' || now.state === 'error' || now.state === 'needs-permission' ? now.fileName || '' : ''
    if (chipName.textContent !== shownName) chipName.textContent = shownName

    const { shown, left } = fitNotices(notices(now), MAX_BANNERS)
    const held = banners.contains(document.activeElement) // the keyboard is on a button of a banner
    const names = new Set(shown.map((n) => n.name))
    for (const [name, entry] of drawn) {
      if (names.has(name)) continue
      entry.el.remove()
      drawn.delete(name)
    }
    shown.forEach((notice, at) => {
      const more = at === shown.length - 1 ? left : 0
      const sig = JSON.stringify([notice, more])
      let entry = drawn.get(notice.name)
      if (!entry || entry.sig !== sig) {
        const el = bannerEl(notice, more)
        if (entry) entry.el.replaceWith(el)
        entry = { el, sig }
        drawn.set(notice.name, entry)
      }
      if (banners.children[at] !== entry.el) banners.insertBefore(entry.el, banners.children[at] || null)
    })
    // The banner it was on has left or was drawn again: the focus goes to the next banner, else to the file chip.
    if (held && !banners.contains(document.activeElement)) (banners.querySelector('button') || chip).focus()
    for (const fn of watchers) fn()
  }

  planfile.on('status', paint)
  planfile.on('update', paint)
  planfile.on('draft-found', paint)
  planfile.on('reload-required', (e) => {
    reload = (e && e.reason) || 'newer-schema'
    paint()
  })
  planfile.on('app-changed', (e) => {
    if (!reload) reload = 'app-changed'
    if (e && typeof e.build === 'string') fileBuild = e.build
    paint()
  })
  // A failed write is told by the state it leaves behind (a banner). What no banner tells goes into a toast.
  planfile.on('error', (e) => {
    const state = file.status.state
    if (state === 'error' || state === 'conflict' || state === 'needs-permission' || state === 'readonly-newer') return paint()
    return ctx.layers.toast(asToast('The file could not be checked: ' + (errorWords(e, 'watch') || (e && e.message) || 'unknown error')), { kind: 'error', key: 'file-error' })
  })
  planfile.on('storage-unavailable', () => {
    storageOff = true
    paint()
  })
  planfile.on('clock-skew', (e) => {
    const stamp = e && typeof e.stamp === 'string' ? e.stamp : ''
    const time = stamp ? stampTime(stamp) : NaN
    skew = { stamp, at: (e && e.at) || '', time: Number.isFinite(time) ? time : 0 }
    put.delete('skew')
    paint()
  })
  // A merge with the file replaced something this page held: said once per merge, with the way to the journal.
  // (A merge the person asked for from the file menu, and a restored draft, report their own losses.)
  planfile.on('conflict', (entry) => {
    if (!entry || entry.source === 'merge' || entry.source === 'draft') return
    if (journalOpen) return // the open journal shows the new entry itself
    replaced++
    clearTimeout(replacedTimer)
    replacedTimer = setTimeout(() => {
      const n = replaced
      replaced = 0
      if (journalOpen || n === 0) return
      journalToast = ctx.layers.toast(count(n, 'change') + ' of yours ' + (n === 1 ? 'was' : 'were') + ' replaced by ' + (n === 1 ? 'a later one' : 'later ones') + ' from the file', { key: 'file-journal', action: openers.journal ? 'Show' : undefined, onAction: () => openers.journal && openers.journal() })
    }, 50)
  })
  planfile.on('change', (event) => {
    // A workspace that was replaced (another file was opened) starts with a clean slate of notices.
    if (event && event.origin === 'load') {
      put.clear()
      fileBuild = null
    }
    countedAt = -1
  })

  // Ctrl+S (render.js takes the key and calls this hook) does the one step that is missing, exactly as its button
  // does: "Save now" for a connected file (with its words when the save fails again), "Connect file" where there is
  // no file yet, "Allow saving" where the browser wants its OK (a key press is a gesture of the user, so the browser
  // lets the page ask). In every other state a key can do nothing, and a note says what to do.
  ctx.hooks.saveNow = () => {
    const e = env()
    const does = saveKeyDoes(e)
    if (does) return RUN[does]()
    ctx.layers.toast(saveKeyWords(e), { kind: 'note', key: 'save-hint' })
    return Promise.resolve(false)
  }

  BARS.set(ctx, {
    env,
    run: (key, name) => RUN[key](name),
    watch: (fn) => void watchers.push(fn),
    buttons: Object.fromEntries(Object.keys(BUTTONS).map((key) => [key, BUTTONS[key][1]])),
    openers,
    journalShown(on) {
      journalOpen = !!on
      if (on && journalToast) journalToast.close()
      if (on) journalToast = null
    },
    appInFile(build) {
      fileBuild = build
    },
  })

  return { chip, banners, paint }
}
