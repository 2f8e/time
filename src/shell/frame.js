// The screen of an app (docs/PARTS.md): the top bar with the workspace, the pages and the state of the file, the "⋯"
// menu, undo and redo, the theme, the way to the diagnostics, and one repaint per animation frame. What stands on
// the pages is the app's.
//
// The store is the only source of truth: nothing here remembers records. What is on screen is drawn from the store on
// every paint.
import { APP } from '../parts/app.js'
import { button, fill, h, icon, isTextField } from './dom.js'
import { mountFilebar } from './filebar.js'
import { mountFileMenu } from './filemenu.js'
import { mountKeys } from './keys.js'
import { createLayers, menuItem } from './popover.js'
import { mountSettings } from './settings.js'
import { browserStorage, createState } from './state.js'

/** What a failed action says in its toast. A picker that was closed without a choice is no failure: null. */
function failure(label, err, explain) {
  if (err && err.name === 'AbortError') return null
  const own = explain && explain(err)
  if (own) return own
  if (err && err.code === 'E_READONLY') return 'This workspace is read-only here, so nothing was changed.'
  const what = label.charAt(0).toLowerCase() + label.slice(1)
  return 'Could not ' + what + (err && err.message ? ': ' + err.message : '.')
}

const put = (el, text) => {
  if (el.textContent !== text) el.textContent = text
}

/**
 * Mount an app into `root` for the engine surface `planfile`. Call it once, after the engine has started.
 *
 * `app` is what the app hands over:
 *   pages        its pages, at least one: { id, label, icon, mount(ctx) → { el, paint(), leave() } }. A page is made
 *                when it is first shown. paint() brings it up to date and is called for the page on show only; leave(),
 *                optional, is called when another page takes its place
 *   tabs         the pages of the Settings window (settingspages.js)
 *   features     optional: functions (ctx) called once before the first paint, for what belongs to no page
 *   state        optional: { usual, never }, the app's own keys of the interface state (state.js)
 *   diagnostics  (planfile, el) puts the plain view of everything in the file into `el`
 *
 * → the context `ctx`, which every page and module is handed:
 *   planfile, store      the engine surface and its store
 *   state                the interface state (state.js). `page` is the id of the page on show
 *   layers               popovers, sheets, toasts and the Escape stack (popover.js)
 *   root                 the app element; `data-theme` on it is 'light' or 'dark'
 *   tabs                 the pages of the Settings window
 *   slot                 an element in the top bar, left of the file chip, for controls an app adds
 *   hooks                what modules offer each other: openFileMenu, openSettings, openAbout, openShortcuts, saveNow, …
 *   menu                 an array of functions `(close) => element` whose rows go into the "⋯" menu
 *   keys                 an array of shortcuts (keys.js); an app adds its own
 *   open(id)             go to a page
 *   workspace()          the name of the workspace, or of the app for one that has none
 *   now()                the time in milliseconds
 *   frozen()             whether the workspace is read-only (its schema is newer than this app)
 *   act(label, fn, explain)  run a user action. `fn` may be async. A failure becomes a toast (`explain(err)` may
 *                        give the words) and the promise resolves to false; otherwise it resolves to what `fn` gave
 *   sayUndo(text, key)   say what was just done, in a toast that offers Undo for as long as Undo still means that
 *                        action: the toast goes at the next change made here. → { close() }
 *   schedule()           ask for a repaint at the next animation frame
 *   onPaint(fn)          call `fn()` after every paint
 *   showDiagnostics(on, back)  swap between the pages and the diagnostics screen. With back(), which opens Settings
 *                        again, the way out of that screen says so and calls it
 */
export function mountFrame(planfile, root, app) {
  const { store } = planfile
  const { usual = {}, never = [] } = app.state || {}
  const state = createState(browserStorage(), { usual: { page: app.pages[0].id, ...usual }, never })
  const layers = createLayers({ bar: () => top })
  const painters = []
  const made = new Map() // page id → what its mount() gave
  let frame = 0
  let shown = null // the entry of `app.pages` on show
  let diagMounted = false
  let diagOpen = false
  let diagBack = null // where the diagnostics screen was opened from, when that was Settings
  let unsay = () => {} // closes the Undo toast that is on show, if any

  const ctx = {
    planfile,
    store,
    state,
    layers,
    root,
    tabs: app.tabs,
    slot: h('div', { class: 'pf-slot' }),
    hooks: {},
    menu: [],
    keys: [],
    open: (id) => state.set({ page: id }),
    workspace() {
      const ws = store.get('ws')
      return (ws && store.value(ws, 'name')) || APP.name
    },
    now: () => Date.now(),
    frozen: () => store.readonly === true,
    act(label, fn, explain) {
      const fail = (err) => {
        const text = failure(label, err, explain)
        if (text) layers.toast(text, { kind: 'error' })
        return false
      }
      try {
        return Promise.resolve(fn()).catch(fail)
      } catch (err) {
        return Promise.resolve(fail(err))
      }
    },
    sayUndo(text, key) {
      // One Undo toast at a time: an earlier one would take back the very same step, so the later words stand for both.
      unsay()
      let off = () => {}
      const toast = layers.toast(text, {
        key,
        action: 'Undo',
        onAction() {
          off()
          undo() // as the Undo button does it: it says so when the step was changed again since, and could not be taken back
        },
      })
      // The change that is being announced has been told already; the next one made here (an action, an undo, a
      // redo) is another step, and Undo would take back that one instead.
      off = planfile.on('change', (event) => {
        if (event.origin !== 'local' && event.origin !== 'undo' && event.origin !== 'redo') return
        off()
        toast.close()
      })
      unsay = () => {
        unsay = () => {}
        off()
        toast.close()
      }
      return toast
    },
    schedule() {
      if (!frame) frame = requestAnimationFrame(paint)
    },
    onPaint(fn) {
      painters.push(fn)
    },
    showDiagnostics,
  }

  // ---- the top bar ----

  const wsBtn = h('button', { type: 'button', class: 'pf-ws', test: 'workspace-name', title: 'Name of this workspace', onclick: () => ctx.hooks.openSettings('workspace') })
  const undoBtn = button('', { class: 'pf-icon-btn', test: 'undo', icon: 'undo', label: 'Undo (Ctrl+Z)', onclick: () => undo() })
  const redoBtn = button('', { class: 'pf-icon-btn', test: 'redo', icon: 'redo', label: 'Redo (Ctrl+Shift+Z)', onclick: () => redo() })
  const menuBtn = button('', { class: 'pf-icon-btn', test: 'app-menu', icon: 'more', label: 'More', 'aria-haspopup': 'menu', onclick: openMenu })
  /** What Undo, or Redo, would do: "Undo: Move card" when there is a step to name, else the bare word. */
  const stepWords = (verb, can, what) => (can && what ? verb + ': ' + what : verb)
  // On a phone the two leave the bar (src/css/shell.css) and are the first rows of the "⋯" menu: see openMenu.
  const stepsBox = h('div', { class: 'pf-group pf-steps' }, undoBtn, redoBtn)
  let stepRows = null // those two rows, while that menu is open: { box, undo, redo }
  const filebar = mountFilebar(ctx)
  // The pages: beside the name of the workspace, and on a phone at the lower edge, where a thumb reaches. One page
  // needs no way to choose.
  const pageBtns = app.pages.map((page) =>
    h('button', { type: 'button', class: 'pf-page-btn', test: 'page-' + page.id, onclick: () => ctx.open(page.id) }, icon(page.icon), h('span', null, page.label)),
  )
  const nav = h('nav', { class: 'pf-pages', test: 'pages', 'aria-label': 'Pages', hidden: app.pages.length < 2 }, pageBtns)
  const top = h('header', { class: 'pf-top' }, h('span', { class: 'pf-mark', 'aria-hidden': 'true' }, icon(app.pages[0].icon)), wsBtn, nav, h('span', { class: 'pf-grow' }), ctx.slot, filebar.chip, stepsBox, menuBtn)

  /**
   * The "⋯" menu: what is done while working. What is set once is in Settings, its last row. The rows of other
   * modules (ctx.menu) are read when the menu opens.
   */
  function openMenu() {
    layers.open(
      menuBtn,
      (box, close) => {
        // The menu is closed first, with the focus back on its button: that is the anchor of what opens next, and
        // where the focus returns when that is closed.
        const row = (label, test, glyph, run) =>
          menuItem(
            label,
            () => {
              close(true)
              run()
            },
            { test, icon: glyph },
          )
        box.classList.add('pf-app-menu')
        // Where the bar has no room for Undo and Redo (the style sheet takes them out of it), they are the first
        // two rows here, and say what they would take back. A read-only workspace has neither.
        stepRows = null
        if (!ctx.frozen() && getComputedStyle(stepsBox).display === 'none') {
          stepRows = { box, undo: row('', 'menu-undo', 'undo', undo), redo: row('', 'menu-redo', 'redo', redo) }
          paintSteps()
          box.append(stepRows.undo, stepRows.redo, h('hr', { class: 'pf-menu-rule' }))
        }
        const keysRow = row('Keyboard shortcuts', 'menu-shortcuts', 'keyboard', () => ctx.hooks.openShortcuts())
        if (state.get('singleKeys') !== false) keysRow.append(h('kbd', { class: 'pf-kbd' }, '?')) // no hint of a key that is switched off
        for (const build of ctx.menu) {
          const own = build(close)
          if (own) box.append(own)
        }
        box.append(
          row('File\u2026', 'menu-file', 'file', () => ctx.hooks.openFileMenu(menuBtn)),
          keysRow,
          row('Settings\u2026', 'menu-settings', 'gear', () => ctx.hooks.openSettings()),
          h('div', { class: 'pf-menu-foot', test: 'app-version' }, APP.name + ' ' + planfile.version + ' · build ' + String(planfile.build).split('+').pop()),
        )
      },
      { test: 'app-menu-list', align: 'end' },
    )
  }

  // ---- undo and redo ----

  function step(label, run) {
    if (ctx.frozen()) return
    ctx.act(label, () => {
      const result = run()
      if (result.skipped && !result.applied) layers.toast('Nothing to ' + label.toLowerCase() + ' there: it was changed again since.', { key: 'undo' })
      else if (result.skipped) layers.toast('Part of it was changed again since, and was left as it is.', { key: 'undo-part' })
    })
  }
  const undo = () => step('Undo', () => store.undo())
  const redo = () => step('Redo', () => store.redo())

  /**
   * The two rows of the "⋯" menu, while it is open: "Undo: Move card", and switched off with nothing to take back.
   * A row that is switched off under the keyboard hands the focus to its neighbour, as the buttons in the bar do.
   */
  function paintSteps() {
    if (!stepRows) return
    if (!stepRows.box.isConnected) return void (stepRows = null)
    const held = document.activeElement
    for (const [row, verb, can, what] of [[stepRows.undo, 'Undo', store.canUndo, store.undoLabel], [stepRows.redo, 'Redo', store.canRedo, store.redoLabel]]) {
      put(row.querySelector('.pf-menu-label'), stepWords(verb, can, what))
      row.disabled = !can
    }
    if ((held === stepRows.undo || held === stepRows.redo) && held.disabled) (stepRows.box.querySelector('button:not(:disabled)') || menuBtn).focus()
  }

  // Capture phase, and the event stops here: the diagnostics screen may listen for the same keys on the document and
  // would undo a second time.
  document.addEventListener(
    'keydown',
    (event) => {
      if (diagOpen || event.altKey || !(event.ctrlKey || event.metaKey)) return
      const key = event.key.toLowerCase()
      if (key !== 'z' && key !== 'y' && key !== 's') return
      event.stopPropagation()
      if (key === 's') {
        event.preventDefault() // the browser's own "save page" would write a stale copy
        ctx.hooks.saveNow() // the file bar's: it says why when nothing can be saved
        return
      }
      if (isTextField(event.target)) return // the field undoes its own typing
      event.preventDefault()
      if (key === 'y' || event.shiftKey) redo()
      else undo()
    },
    true,
  )

  // ---- the two screens ----

  const main = h('main', { class: 'pf-main', test: 'page' })
  const screen = h('div', { class: 'pf-screen', test: 'app-screen' }, top, filebar.banners, main)
  const diagBody = h('div', { class: 'pf-diag-body' })
  const backBtn = button('Back', { class: 'pf-btn pf-quiet', test: 'diag-back', icon: 'back', onclick: () => {
    const back = diagBack
    showDiagnostics(false)
    if (back) back()
  } })
  const diag = h('div', { class: 'pf-diag', test: 'diag-screen', hidden: true }, h('header', { class: 'pf-diag-bar' }, backBtn, h('h1', null, 'Diagnostics'), h('p', null, 'The plain view of everything in this file, for looking into problems.')), diagBody)

  function showDiagnostics(on, back) {
    if (on === diagOpen) return
    diagBack = back || null
    backBtn.querySelector('span').textContent = back ? 'Back to Settings' : 'Back'
    layers.close(false)
    if (on && !diagMounted) {
      diagMounted = true
      try {
        app.diagnostics(planfile, diagBody)
      } catch (err) {
        layers.toast(failure('Open diagnostics', err), { kind: 'error' })
      }
    }
    diagOpen = on
    screen.hidden = on
    diag.hidden = !on
    if (on) backBtn.focus()
    else {
      menuBtn.focus()
      ctx.schedule()
    }
  }

  // ---- themes ----

  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)')

  function paintTheme() {
    const choice = state.get('theme')
    root.setAttribute('data-theme', choice === 'system' ? (prefersDark.matches ? 'dark' : 'light') : choice)
    root.setAttribute('data-theme-choice', choice)
  }

  // ---- painting ----

  function paintTop() {
    const frozen = ctx.frozen()
    const ws = ctx.workspace()
    put(wsBtn, ws)
    // A button that is switched off while it has the focus would drop the focus on the page: its neighbour takes it.
    const held = document.activeElement === undoBtn || document.activeElement === redoBtn ? document.activeElement : null
    undoBtn.disabled = frozen || !store.canUndo
    redoBtn.disabled = frozen || !store.canRedo
    // What the pointer is told says which step it would be: "Undo: Move card (Ctrl+Z)". The name of each button stays
    // the plain one.
    for (const [btn, verb, keys, what] of [[undoBtn, 'Undo', 'Ctrl+Z', store.undoLabel], [redoBtn, 'Redo', 'Ctrl+Shift+Z', store.redoLabel]]) {
      const title = stepWords(verb, !btn.disabled, what) + ' (' + keys + ')'
      if (btn.title !== title) btn.title = title
    }
    if (held && held.disabled) (!undoBtn.disabled ? undoBtn : !redoBtn.disabled ? redoBtn : menuBtn).focus()
    paintSteps()
    app.pages.forEach((page, i) => {
      if (page === shown) pageBtns[i].setAttribute('aria-current', 'page')
      else pageBtns[i].removeAttribute('aria-current')
    })
    // The page title is the tab's. The file's own title is the engine's business (the workspace name, written on
    // save); nothing reads this one back.
    const title = app.pages.length > 1 ? shown.label + ' · ' + ws : ws
    if (document.title !== title) document.title = title
  }

  function paint() {
    // This paint draws all there is to draw: a frame that is still waiting would draw the same again.
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    state.use(store.docId) // the workspace gets its id with its first change
    const next = app.pages.find((page) => page.id === state.get('page')) || app.pages[0]
    const before = next === shown ? null : shown
    shown = next
    // The bar and the state of the file come first, and a page that fails takes nothing with it: whatever happens on
    // a page, the work can still be saved, undone and got out of here.
    paintTop()
    filebar.paint()
    if (before) guarded(before, (page) => page.leave && page.leave())
    guarded(next, (page) => {
      if (main.firstChild !== page.el) fill(main, page.el)
      page.paint()
    })
    for (const fn of painters) fn()
  }

  /** Do something with a page, making it first if need be. One that throws is replaced by a line that says so. */
  function guarded(entry, run) {
    try {
      if (!made.has(entry.id)) made.set(entry.id, entry.mount(ctx))
      run(made.get(entry.id))
    } catch (err) {
      console.error(APP.name + ': the page "' + entry.id + '" failed', err)
      if (entry !== shown) return
      const why = (err && err.message) || String(err)
      fill(main, h('div', { class: 'pf-page-failed', test: 'page-failed', role: 'alert' }, h('p', null, 'This page cannot be shown: ' + why + '. Your work is safe: it can be saved and downloaded as always, with “File…” in the “More” menu.')))
    }
  }

  planfile.on('change', (event) => {
    if (event.origin === 'undo' || event.origin === 'redo') layers.toast((event.origin === 'undo' ? 'Undone: ' : 'Redone: ') + event.label, { key: 'undo' })
    ctx.schedule()
  })
  planfile.on('ready', ctx.schedule)
  state.subscribe(() => {
    paintTheme()
    ctx.schedule()
  })
  prefersDark.addEventListener('change', paintTheme)

  root.classList.add('pf-app')
  fill(root, screen, diag, layers.el)
  state.use(store.docId)
  paintTheme()
  for (const mount of [mountFileMenu, mountSettings, mountKeys, ...(app.features || [])]) mount(ctx)
  paint()
  return ctx
}
