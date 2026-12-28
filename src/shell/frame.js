// The screen of an app (docs/PARTS.md): the top bar with the workspace, the pages and the state of the file, the "⋯"
// menu, undo and redo, the theme, the way to the diagnostics, and one repaint per animation frame. What stands on
// the pages is the app's.
//
// The store is the only source of truth: nothing here remembers records. What is on screen is drawn from the store on
// every paint.
import { APP } from '../parts/app.js'
import { TYPE_WORDS } from '../core/registry.js'
import { accentColours } from './accents.js'
import { button, fill, h, icon, isTextField, keepPresses, tint } from './dom.js'
import { mountFilebar } from './filebar.js'
import { mountFileMenu } from './filemenu.js'
import { mountFinder } from './finder.js'
import { mountKeys } from './keys.js'
import { openLooks } from './looks.js'
import { checkPlaces, hasViews, placeOf, samePlace } from './places.js'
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
 *   pages        its pages, at least one: { id, label, icon, mount(ctx, at) → { el, paint(at), leave() } }. A page is
 *                made when it is first shown. paint() brings it up to date and is called for the page on show only;
 *                leave(), optional, is called when another page takes its place. `at` is where somebody is
 *                (places.js). In place of mount a page may have `views`, a list of { id, label, mount }: the pages
 *                then stand at the side with their views below them, and on a phone the views are a row above the page.
 *                `count(ctx)`, optional, of a page or a view: how much there needs somebody, a number beside its name
 *   records      optional: { <type>: { page, mount(ctx, at) } }: records with a page of their own, at the address
 *                `<type>/<id>`. `page` is the page they belong to, or (ctx, id) → its id. What mount() gives may have title(), for the tab of
 *                the browser. It is made anew for each record, and only while the record is there
 *   start        optional: the page a file opens on. Without it, the one that was on show last
 *   make, find   optional: what "New" offers and what "Search" looks through (finder.js)
 *   tabs         the pages of the Settings window (settingspages.js)
 *   features     optional: functions (ctx) called once before the first paint, for what belongs to no page
 *   services     optional: what the app connects to over the network, src/services/ (docs/PARTS.md, "Services")
 *   state        optional: { usual, never }, the app's own keys of the interface state (state.js)
 *   diagnostics  (planfile, el) puts the plain view of everything in the file into `el`
 *
 * → the context `ctx`, which every page and module is handed:
 *   planfile, store      the engine surface and its store
 *   services             what the app connects to (src/platform/services.js)
 *   peers                the same app in other tabs of this browser (src/platform/peers.js)
 *   state                the interface state (state.js). `page` is the address of the page on show
 *   layers               popovers, sheets, toasts and the Escape stack (popover.js)
 *   root                 the app element; `data-theme` on it is 'light' or 'dark'
 *   tabs                 the pages of the Settings window
 *   slot                 an element in the top bar, left of the file chip, for controls an app adds
 *   hooks                what modules offer each other: openFileMenu, openSettings, openAbout, openShortcuts, saveNow, …
 *                        An app may add titleMark(): a word before the title of the tab, while something runs, or ''.
 *                        An app may add bringIn(file): it can take in another workspace. "Merge another file" then
 *                        leads there with the File that was picked, instead of only refusing it
 *   menu                 an array of functions `(close) => element` whose rows go into the "⋯" menu
 *   keys                 an array of shortcuts (keys.js); an app adds its own
 *   open(id)             go to a page, or to any address
 *   go(path, opts)       go to an address: 'projects/leads', 'project/p_1/quote'. `{ instead: true }` puts it in the place
 *                        of the page on show, for Back as well. → whether there is such a place
 *   back(path)           back to the page before, or to `path` when this one was the first
 *   where()              the place on show: { path, page, view, type, id, tab, rest }
 *   workspace()          the name of the workspace, or of the app for one that has none
 *   now()                the time in milliseconds
 *   frozen()             whether the workspace is read-only (its schema is newer than this app)
 *   act(label, fn, explain)  run a user action. `fn` may be async. A failure becomes a toast (`explain(err)` may
 *                        give the words) and the promise resolves to false; otherwise it resolves to what `fn` gave
 *   sayUndo(text, key)   say what was just done, in a toast that offers Undo for as long as Undo still means that
 *                        action: the toast goes at the next change made here. → { close() }
 *   print()              print the page on show. On paper there is no bar and no button, and lists are whole
 *   printing()           whether the page is being drawn for paper
 *   schedule()           ask for a repaint at the next animation frame
 *   onPaint(fn)          call `fn()` after every paint
 *   showDiagnostics(on, back)  swap between the pages and the diagnostics screen. With back(), which opens Settings
 *                        again, the way out of that screen says so and calls it
 */
export function mountFrame(planfile, root, app) {
  const { store } = planfile
  const { usual = {}, never = [] } = app.state || {}
  const state = createState(browserStorage(), { usual: { page: '', ...usual }, never })
  const layers = createLayers({ bar: () => top })
  const painters = []
  checkPlaces(app)
  const sided = hasViews(app)
  const entries = new Map() // address of a page or a view → { id, mount }
  const made = new Map() // the id of an entry → what its mount() gave
  const lastView = new Map() // page id → the view of it that was looked at last
  const marks = new Map() // how deep in the history → where the page there was scrolled to, and what had the focus
  let frame = 0
  let at = null // the place on show (places.js)
  let shown = null // its entry
  let depth = 0 // how many places of this app lie behind this one in the history of the browser
  let arriving = null // 'new' or 'back', until the place has been drawn
  let bouncing = false // a step back that only closed a window is being taken back
  let diagMounted = false
  let diagOpen = false
  let diagBack = null // where the diagnostics screen was opened from, when that was Settings
  let unsay = () => {} // closes the Undo toast that is on show, if any
  let onPaper = false

  const ctx = {
    planfile,
    store,
    services: planfile.services,
    peers: planfile.peers,
    state,
    layers,
    root,
    tabs: app.tabs,
    slot: h('div', { class: 'pf-slot' }),
    hooks: {},
    menu: [],
    keys: [],
    open: (id) => go(id),
    go: (path, opts) => go(path, opts),
    back(path) {
      if (depth > 0) window.history.back()
      else go(path || home, { instead: true })
    },
    where: () => at,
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
    print: () => window.print(),
    printing: () => onPaper,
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
  const looksBtn = button('', { class: 'pf-icon-btn pf-looks-btn', test: 'looks-btn', icon: 'palette', label: 'Colours', 'aria-haspopup': 'dialog', onclick: () => openLooks(ctx, looksBtn) })
  const menuBtn = button('', { class: 'pf-icon-btn', test: 'app-menu', icon: 'more', label: 'More', 'aria-haspopup': 'menu', onclick: openMenu })
  /** What Undo, or Redo, would do: "Undo: Move card" when there is a step to name, else the bare word. */
  const stepWords = (verb, can, what) => (can && what ? verb + ': ' + what : verb)
  // On a phone the two leave the bar (src/css/shell.css) and are the first rows of the "⋯" menu: see openMenu.
  const stepsBox = h('div', { class: 'pf-group pf-steps' }, undoBtn, redoBtn)
  let stepRows = null // those two rows, while that menu is open: { box, undo, redo }
  const filebar = mountFilebar(ctx)
  // The pages: beside the name of the workspace, and on a phone at the lower edge, where a thumb reaches. One page
  // needs no way to choose.
  //
  // An app whose pages have views has them all at the side, with their views, so that nothing has to be opened to be
  // seen. On a phone the pages are at the lower edge there too, and the views of the one on show stand above it.
  const badges = [] // { el, of }: the numbers beside the names
  // Where the views of a page are out of sight, on a phone, the page's own button has the sum of their numbers.
  const badge = (one) => {
    const parts = !one.count && one.views ? one.views.filter((view) => view.count) : []
    if (!one.count && !parts.length) return null
    const el = h('span', { class: 'pf-count', 'data-sum': !one.count, hidden: true })
    badges.push({ el, of: parts.length ? { label: one.label, count: (own) => parts.reduce((n, view) => n + (view.count(own) || 0), 0) } : one })
    return el
  }
  const pageBtns = app.pages.map((page) =>
    h('button', { type: 'button', class: 'pf-page-btn', test: 'page-' + page.id, onclick: () => go(page.id) }, icon(page.icon), h('span', null, page.label), badge(page)),
  )
  const viewBtns = [] // { el, page, view }: each view twice, at the side and above the page
  const viewBtn = (page, view, name) => {
    const el = h('button', { type: 'button', class: 'pf-view-btn', test: name + '-' + page.id + '-' + view.id, onclick: () => go(page.id + '/' + view.id) }, name === 'view' && view.icon && icon(view.icon), h('span', null, view.label), badge(view))
    viewBtns.push({ el, page, view })
    return el
  }
  const nav = sided
    ? h('nav', { class: 'pf-side', test: 'pages', 'aria-label': 'Pages' }, app.pages.map((page, i) => h('div', { class: 'pf-side-part' }, pageBtns[i], page.views && h('div', { class: 'pf-side-views' }, page.views.map((view) => viewBtn(page, view, 'view'))))))
    : h('nav', { class: 'pf-pages', test: 'pages', 'aria-label': 'Pages', hidden: app.pages.length < 2 }, pageBtns)
  const viewRows = app.pages.filter((page) => page.views).map((page) => ({ page, el: h('nav', { class: 'pf-views', test: 'views-' + page.id, 'aria-label': page.label, hidden: true }, page.views.map((view) => viewBtn(page, view, 'viewtab'))) }))
  const finder = mountFinder(ctx, app)
  const brand = h('div', { class: 'pf-brand' }, h('span', { class: 'pf-mark', 'aria-hidden': 'true' }, icon(app.pages[0].icon)), wsBtn)
  const grow = h('span', { class: 'pf-grow' })
  const top = sided
    ? h('header', { class: 'pf-top' }, brand, finder.search, grow, ctx.slot, filebar.chip, stepsBox, looksBtn, menuBtn, finder.make)
    : h('header', { class: 'pf-top' }, brand, nav, grow, finder.search, ctx.slot, finder.make, filebar.chip, stepsBox, looksBtn, menuBtn)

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
        if (getComputedStyle(looksBtn).display === 'none') box.append(row('Colours\u2026', 'menu-looks', 'palette', () => openLooks(ctx, menuBtn))) // where the bar has no room for its button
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
  keepPresses(document)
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
  const screen = sided
    ? h('div', { class: 'pf-screen pf-sided', test: 'app-screen' }, top, filebar.banners, h('div', { class: 'pf-body' }, nav, h('div', { class: 'pf-column' }, viewRows.map((row) => row.el), main)))
    : h('div', { class: 'pf-screen', test: 'app-screen' }, top, filebar.banners, main)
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

  // ---- places, and the history of the browser ----
  //
  // Where somebody is stands in the address, after the "#", so Back, a reload and a bookmark lead there. The address is
  // left alone until somebody goes somewhere. A browser that refuses to change it loses Back and nothing else.

  const read = (text) => placeOf(app, text, (id) => lastView.get(id), ctx)
  const first = () => read(app.start) || read(state.get('page')) || read(app.pages[0].id)

  /** Put `state`, and an address with it, into the history: in place of the entry on show, or after it. */
  function write(how, deep, path) {
    try {
      const to = path === undefined ? undefined : '#/' + path // always a place in this page, never another address
      if (how === 'after') window.history.pushState({ pf: deep }, '', to)
      else window.history.replaceState({ pf: deep }, '', to)
    } catch (err) {
      // no history here: the place is kept in memory
    }
  }

  /** Remember how the page on show was left, for when somebody comes back to it. */
  function leaveMark() {
    const page = shown && made.get(shown.id)
    if (!page) return
    const held = document.activeElement
    const row = main.contains(held) ? held.closest('[data-id]') : null
    marks.set(depth, { path: at.path, top: page.el.scrollTop, test: main.contains(held) ? held.getAttribute('data-test') : null, id: row && row.getAttribute('data-id') })
  }

  function arrive(next, how) {
    if (!samePlace(at, next)) arriving = how
    at = next
    if (next.view) lastView.set(next.page.id, next.view.id)
    state.set({ page: next.path })
    ctx.schedule()
  }

  function go(path, { instead = false } = {}) {
    const next = read(path)
    if (!next) return false
    if (diagOpen) showDiagnostics(false)
    layers.close(false)
    if (next.path === at.path) return true
    leaveMark()
    write(instead ? 'instead' : 'after', instead ? depth : ++depth, next.path)
    arrive(next, 'new')
    return true
  }

  window.addEventListener('popstate', (event) => {
    if (bouncing) return void (bouncing = false)
    const to = event.state && Number.isInteger(event.state.pf) ? event.state.pf : null
    if (to !== null && to < depth && (layers.modalOpen() || layers.isOpen())) {
      // Back closes what lies above the page first, as Escape does, and the page stays.
      bouncing = true
      window.history.go(depth - to)
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      return
    }
    leaveMark()
    if (to === null) write('instead', ++depth) // somebody typed an address
    else depth = to
    if (diagOpen) showDiagnostics(false)
    arrive(read(window.location.hash) || read(home), 'back')
  })

  at = read(window.location.hash) || first()
  const home = at.type ? first().path : at.path
  if (window.history.state && Number.isInteger(window.history.state.pf)) depth = window.history.state.pf
  write('instead', depth)

  /** The entry for a place: always the same object for the same page, and one at a time for records. */
  let single = null
  function entryOf(place) {
    if (place.type) {
      const rec = store.get(place.id)
      const there = !!rec && rec.type === place.type
      const id = (there ? '' : 'gone ') + place.type + '/' + place.id
      if (!single || single.id !== id) single = { id, single: true, mount: there ? app.records[place.type].mount : mountGone }
      return single
    }
    const id = place.view ? place.page.id + '/' + place.view.id : place.page.id
    if (!entries.has(id)) entries.set(id, { id, label: (place.view || place.page).label, mount: (place.view || place.page).mount })
    return entries.get(id)
  }

  /** The page of a record that is not there: it was deleted, or the address is one of another workspace. */
  function mountGone(own, place) {
    const what = (TYPE_WORDS[place.type] || { one: 'entry' }).one
    const words = h('p')
    const again = button('Bring it back', { class: 'pf-btn pf-primary', test: 'gone-restore', onclick: () => ctx.act('Bring back', () => store.tx('Bring back ' + what, (t) => t.restore(place.id))) })
    const away = button('Go to ' + (place.page || app.pages[0]).label, { class: 'pf-btn', test: 'gone-home', onclick: () => go((place.page || app.pages[0]).id, { instead: true }) })
    return {
      el: h('div', { class: 'pf-page', test: 'gone' }, h('div', { class: 'pf-none' }, h('h1', { class: 'pf-page-title', tabindex: '-1' }, 'Not here'), words, h('div', { class: 'pf-none-actions' }, again, away))),
      title: () => 'Not here',
      paint() {
        const rec = store.get(place.id, { deleted: true })
        const mine = !!rec && rec.type === place.type
        words.textContent = mine ? 'This ' + what + ' was deleted.' : 'There is no such ' + what + ' in this workspace.'
        again.hidden = !mine || ctx.frozen()
      },
    }
  }

  // ---- themes ----

  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)')

  function paintTheme() {
    const choice = state.get('theme')
    const dark = !onPaper && (choice === 'system' ? prefersDark.matches : choice === 'dark')
    root.setAttribute('data-theme', dark ? 'dark' : 'light')
    root.setAttribute('data-theme-choice', choice)
    const { accent, hover, soft, sun, bright } = accentColours(state.get('accent'), dark)
    for (const [name, colour] of [['accent', accent], ['accent-hover', hover], ['accent-soft', soft], ['sun', sun], ['bright', bright]]) tint(root, name, colour)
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
      if (page === at.page) pageBtns[i].setAttribute('aria-current', 'page')
      else pageBtns[i].removeAttribute('aria-current')
    })
    for (const { el, page, view } of viewBtns) {
      if (page === at.page && view === at.view) el.setAttribute('aria-current', 'true')
      else el.removeAttribute('aria-current')
    }
    for (const row of viewRows) row.el.hidden = row.page !== at.page || !at.view
    for (const { el, of } of badges) {
      let n = 0
      try {
        n = of.count(ctx) || 0
      } catch (err) {
        console.error(APP.name + ': the number beside "' + of.label + '" failed', err)
      }
      put(el, n > 0 ? String(n) : '')
      el.hidden = !(n > 0)
    }
    finder.paint()
  }

  /** The name of the tab of the browser. The file's own title is the engine's business (the workspace name, written
      on save); nothing reads this one back. */
  function paintTitle() {
    const ws = ctx.workspace()
    const page = made.get(shown.id)
    const own = page && page.title ? page.title() : shown.label
    const mark = ctx.hooks.titleMark ? ctx.hooks.titleMark() : ''
    const title = (mark ? mark + ' · ' : '') + (own && (app.pages.length > 1 || shown.single) ? own + ' · ' + ws : ws)
    if (document.title !== title) document.title = title
  }

  function paint() {
    // This paint draws all there is to draw: a frame that is still waiting would draw the same again.
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    state.use(store.docId) // the workspace gets its id with its first change
    const before = shown
    shown = entryOf(at)
    // The bar and the state of the file come first, and a page that fails takes nothing with it: whatever happens on
    // a page, the work can still be saved, undone and got out of here.
    paintTop()
    filebar.paint()
    if (before && before !== shown) {
      if (made.has(before.id)) guarded(before, (page) => page.leave && page.leave())
      if (before.single) made.delete(before.id) // the page of a record is made anew
      if (!arriving) arriving = 'back' // the record under the page was deleted, or came back
    }
    const held = main.contains(document.activeElement) ? document.activeElement : null
    guarded(shown, (page) => {
      if (main.firstChild !== page.el) fill(main, page.el)
      page.paint(at)
    })
    paintTitle()
    if (arriving) settle(arriving)
    else if (held) rescue(held)
    arriving = null
    for (const fn of painters) fn()
  }

  /** After another place was drawn: somebody who comes back finds it as they left it, anybody else begins at its top. */
  function settle(how) {
    const page = made.get(shown.id)
    if (!page) return
    const mark = how === 'back' ? marks.get(depth) : null
    const same = mark && mark.path === at.path ? mark : null
    page.el.scrollTop = same ? same.top : 0
    if (layers.modalOpen() || layers.isOpen()) return
    const inside = same && same.test ? main.querySelector((same.id ? '[data-id="' + same.id + '"] ' : '') + '[data-test="' + same.test + '"]') || (same.id && main.querySelector('[data-id="' + same.id + '"] button')) : null
    const target = inside || main.querySelector('h1[tabindex="-1"]')
    if (target) target.focus({ preventScroll: true })
  }

  /** What had the focus went away with what it did: the keyboard goes to the heading of the page, and not nowhere. */
  function rescue(held) {
    const now = document.activeElement
    if ((now !== held && now !== document.body) || (held.isConnected && held.getClientRects().length > 0)) return
    const target = main.querySelector('h1[tabindex="-1"]')
    if (target) target.focus({ preventScroll: true })
  }

  /** Do something with a page, making it first if need be. One that throws is replaced by a line that says so. */
  function guarded(entry, run) {
    try {
      if (!made.has(entry.id)) made.set(entry.id, entry.mount(ctx, at))
      run(made.get(entry.id))
    } catch (err) {
      console.error(APP.name + ': the page "' + entry.id + '" failed', err)
      if (entry !== shown) return
      const why = (err && err.message) || String(err)
      fill(main, h('div', { class: 'pf-page-failed', test: 'page-failed', role: 'alert' }, h('p', null, 'This page cannot be shown: ' + why + '. Your work is safe: it can be saved and downloaded as always, with “File…” in the “More” menu.')))
    }
  }

  planfile.on('change', (event) => {
    if (event.origin === 'load' && at.type) go(home, { instead: true }) // another workspace: the record on show was one of the last
    if (event.origin === 'undo' || event.origin === 'redo') layers.toast((event.origin === 'undo' ? 'Undone: ' : 'Redone: ') + event.label, { key: 'undo' })
    ctx.schedule()
  })
  planfile.on('ready', ctx.schedule)
  state.subscribe(() => {
    paintTheme()
    ctx.schedule()
  })
  prefersDark.addEventListener('change', paintTheme)
  // Also when somebody prints with the browser's own menu: the page is drawn for paper before it is printed.
  for (const [name, on] of [['beforeprint', true], ['afterprint', false]]) {
    window.addEventListener(name, () => {
      onPaper = on
      paintTheme()
      paint()
    })
  }
  // Pages say "today" and "3 days late". One that is left open is drawn again when the day changes, and when somebody
  // comes back to it, since a computer that slept through midnight has missed it.
  const nextDay = () => {
    const now = new Date(ctx.now())
    setTimeout(() => {
      ctx.schedule()
      nextDay()
    }, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 1000)
  }
  nextDay()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') ctx.schedule()
  })

  root.classList.add('pf-app')
  fill(root, screen, diag, layers.el)
  state.use(store.docId)
  paintTheme()
  for (const mount of [mountFileMenu, mountSettings, mountKeys, ...(app.features || [])]) mount(ctx)
  paint()
  return ctx
}
