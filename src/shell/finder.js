// "New" and "Search" in the bar (docs/PARTS.md, "Places"). An app says what can be made and what can be found; where
// the two stand, how they look and which keys lead there is the same in every app.
//
//   make: [{ id, label, icon, can(ctx), run(ctx, about) }]
//       what "New" offers. `about` is the record whose page is on show, { type, id }, or null: a new thing that can belong
//       to it does. can(), optional: whether it is offered
//   find: { <type>: { fields: ['name', …], title(ctx, rec), line(ctx, rec), path(ctx, rec), open(ctx, rec), all(ctx), mark(ctx, rec) } }
//       which records are searched, by which fields. title() (default: the first field) and line() are what is shown,
//       path() is where it leads (default: the page of the record), open(), optional, is done when it
//       is there (a record without a page has a window), and more(ctx, rec), optional, is more text to look
//       in. mark(), optional, is { text, colour } as tile() of pieces.js takes it, or null. Pages, views and the pages of
//       Settings are found by their names, and by the words in their `words`
import { TYPE_WORDS } from '../core/registry.js'
import { button, fill, h, icon } from './dom.js'
import { tile } from './pieces.js'
import { menuItem } from './popover.js'

const EACH = 8 // so many of a kind are shown until somebody asks for more

/** Text as it is compared: without accents and capitals. */
export const plain = (text) => String(text === null || text === undefined ? '' : text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** How well `text` answers the words of a search: 3 it begins with them, 2 a word of it does, 1 it holds them all, 0. */
export function rank(words, text) {
  const all = plain(text)
  if (!words.length || !words.every((word) => all.includes(word))) return 0
  const whole = words.join(' ')
  if (all.startsWith(whole)) return 3
  return words.every((word) => all.startsWith(word) || all.includes(' ' + word)) ? 2 : 1
}
export const wordsOf = (text) => plain(text).split(/\s+/).filter(Boolean)

export function mountFinder(ctx, app) {
  const { store, layers } = ctx
  const kinds = app.make || []
  const find = app.find || null
  const make = kinds.length ? button('New', { class: 'pf-new', test: 'new', icon: 'plus', 'aria-haspopup': 'menu', onclick: () => openMake() }) : null
  const search = find ? h('button', { type: 'button', class: 'pf-search', test: 'search', 'aria-label': 'Search', title: 'Search (/)', onclick: () => openSearch() }, icon('search'), h('span', null, 'Search'), h('kbd', { class: 'pf-kbd' }, '/')) : null

  const about = () => {
    const at = ctx.where()
    return at && at.type && store.get(at.id) ? { type: at.type, id: at.id } : null
  }
  function openMake() {
    if (ctx.frozen()) return
    layers.open(
      make,
      (box, close) => {
        for (const one of kinds) {
          if (one.can && !one.can(ctx)) continue
          box.append(menuItem(one.label, () => {
            close(true)
            one.run(ctx, about())
          }, { test: 'make-' + one.id, icon: one.icon }))
        }
      },
      { test: 'make-menu', align: 'end' },
    )
  }

  /** The pages and views of the app that answer to `words`. */
  function placesFor(words) {
    const out = []
    for (const page of app.pages) {
      for (const one of page.views ? [page, ...page.views] : [page]) {
        const got = Math.max(rank(words, one.label), rank(words, one.words) && 1)
        if (got) out.push({ rank: got, title: one === page ? page.label : page.label + ' \u203a ' + one.label, line: '', path: one === page ? page.id : page.id + '/' + one.id, icon: page.icon })
      }
    }
    return out.sort((a, b) => b.rank - a.rank)
  }
  /** The pages of Settings that answer to `words`. They open over the page that is on show. */
  function settingsFor(words) {
    const out = []
    for (const tab of ctx.tabs || []) {
      const got = Math.max(rank(words, tab.label), rank(words, tab.words) && 1)
      if (got) out.push({ rank: got, id: tab.id, title: tab.label, line: tab.group, icon: tab.icon, open: () => ctx.hooks.openSettings(tab.id) })
    }
    return out.sort((a, b) => b.rank - a.rank)
  }
  function recordsFor(type, words) {
    const spec = find[type]
    const out = []
    for (const rec of spec.all ? spec.all(ctx) : store.list(type)) {
      const title = spec.title ? spec.title(ctx, rec) : store.value(rec, spec.fields[0])
      const text = [title, ...spec.fields.map((field) => store.value(rec, field)), spec.more ? spec.more(ctx, rec) : ''].filter(Boolean).join(' ')
      const got = Math.max(rank(words, title), rank(words, text) && 1)
      if (got) out.push({ rank: got, id: rec.id, title: title || 'No name', line: spec.line ? spec.line(ctx, rec) : '', path: spec.path ? spec.path(ctx, rec) : type + '/' + rec.id, open: spec.open && (() => spec.open(ctx, rec)), mark: spec.mark ? spec.mark(ctx, rec) : null })
    }
    return out.sort((a, b) => b.rank - a.rank)
  }

  function openSearch() {
    if (layers.modalOpen()) return
    const more = new Set() // the kinds that are shown whole
    const list = h('div', { class: 'pf-find-list', test: 'find-list' })
    const input = h('input', { type: 'search', class: 'pf-input', test: 'find-input', 'aria-label': 'Search', placeholder: 'Search\u2026', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'go', oninput: () => {
      more.clear()
      draw()
    }, onkeydown: (event) => {
      const top = list.querySelector('[data-test="find-row"]')
      if (event.isComposing || !top || (event.key !== 'ArrowDown' && event.key !== 'Enter')) return
      event.preventDefault()
      if (event.key === 'Enter') top.click()
      else top.focus()
    } })
    let shut = () => {}
    const markOf = (one) => {
      const made = tile('small')
      made.paint(one.mark)
      return made.el
    }
    const row = (one, glyph) =>
      h('button', { type: 'button', class: 'pf-find-row', test: 'find-row', id: one.id, onclick: () => {
        shut()
        if (one.path) ctx.go(one.path)
        if (one.open) one.open()
      }, onkeydown: (event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault()
        const all = Array.from(list.querySelectorAll('[data-test="find-row"]'))
        const next = all.indexOf(event.currentTarget) + (event.key === 'ArrowDown' ? 1 : -1)
        ;(next < 0 ? input : all[Math.min(next, all.length - 1)]).focus()
      } }, one.mark ? markOf(one) : glyph && icon(glyph), h('span', { class: 'pf-find-title' }, one.title), h('span', { class: 'pf-find-line' }, one.line))
    const group = (id, name, all, glyph) => {
      if (!all.length) return null
      const some = more.has(id) ? all : all.slice(0, EACH)
      return h('section', { test: 'find-group', 'data-kind': id }, h('h3', null, name), some.map((one) => row(one, glyph || one.icon)), all.length > some.length && button('Show all ' + all.length, { class: 'pf-btn pf-quiet', test: 'find-more', onclick: () => {
        more.add(id)
        draw()
        const rows = list.querySelectorAll('[data-kind="' + id + '"] [data-test="find-row"]')
        if (rows[some.length]) rows[some.length].focus()
      } }))
    }
    function draw() {
      const words = wordsOf(input.value)
      if (!words.length) return void fill(list, h('p', { class: 'pf-find-hint', test: 'find-hint' }, 'Searches ' + Object.keys(find).map((type) => TYPE_WORDS[type].many).join(', ') + ', the pages of the app and its settings.'))
      const groups = [...Object.keys(find).map((type) => group(type, TYPE_WORDS[type].many, recordsFor(type, words), find[type].icon)), group('pages', 'pages', placesFor(words)), group('settings', 'settings', settingsFor(words))].filter(Boolean)
      fill(list, groups.length ? groups : h('p', { class: 'pf-find-hint', test: 'find-none', role: 'status' }, 'Nothing has \u201c' + input.value.trim() + '\u201d in it.'))
    }
    layers.sheet(
      (body, close) => {
        shut = close
        body.classList.add('pf-find')
        fill(body, h('div', { class: 'pf-find-head' }, input, button('', { class: 'pf-icon-btn', test: 'find-close', icon: 'x', label: 'Close', onclick: () => close() })), list)
        draw()
      },
      { test: 'find', label: 'Search', focus: '[data-test="find-input"]' },
    )
  }

  if (search) {
    ctx.hooks.openSearch = openSearch
    ctx.keys.push({ id: 'search', group: 'This app', text: 'Search', keys: ['/'], run: openSearch })
  }
  if (make) {
    ctx.hooks.openMake = openMake
    ctx.keys.push({ id: 'new', group: 'This app', text: 'New\u2026', keys: ['n'], run: openMake, can: () => !ctx.frozen() })
  }
  return {
    make,
    search,
    paint() {
      if (make) make.hidden = ctx.frozen()
    },
  }
}
