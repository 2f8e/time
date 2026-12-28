// The page of one record (docs/PARTS.md, "Pieces"): where it belongs, its name, what is most worth knowing, what to do
// next, and its tabs. On a phone the tabs are rows, and each opens as a page of its own with the way back at the top.
import { button, fill, h, icon } from './dom.js'
import { factLine, openMenu } from './listpage.js'
import { notice, recordField, stateMark } from './pieces.js'

const NARROW = '(max-width: 760px)' // as in the style sheet
const BROAD = '(min-width: 1100px)'

/**
 * `spec`:
 *   test, what         what the record is, "project"
 *   name               the field with its name
 *   up(rec)            → { label, path }: what it belongs to
 *   state(rec)         → { word, tone } or null
 *   facts(rec)         → [{ icon, text }]
 *   next(rec)          → { text, tone, actions: [{ label, test, run, quiet }] } or null: what to do now
 *   tabs               [{ id, label, state(rec), mount(ctx, id) → { el, paint() }, aside }]. `aside` stands beside the others
 *                      where there is room, and is a tab where there is not
 *   first(rec)         the tab that is open when none was asked for, where they stand side by side
 *   menu(rec)          → rows of the "⋯" menu
 */
export function recordPage(ctx, at, spec) {
  const { store } = ctx
  const { id, type } = at
  const base = type + '/' + id
  const narrow = window.matchMedia(NARROW)
  const broad = window.matchMedia(BROAD)
  const made = new Map() // tab id → { el, paint }
  const rec = () => store.get(id)

  const upWords = h('span')
  const up = h('button', { type: 'button', class: 'pf-up', test: 'record-up', onclick: () => ctx.go(upTo) }, icon('left'), upWords)
  let upTo = ''
  const heading = h('h1', { class: 'pf-page-title pf-quiet-title', tabindex: '-1', test: 'record-heading' })
  const name = recordField(ctx, { id: () => id, field: spec.name, label: 'Name', what: 'name', quiet: true, long: true, oneLine: true, keep: true, test: 'record-name', placeholder: 'Name' })
  name.el.classList.add('pf-name')
  const state = stateMark('record-state')
  const facts = h('div', { class: 'pf-facts', test: 'record-facts' })
  const more = button('', { class: 'pf-icon-btn', test: 'record-more', icon: 'more', label: 'More', 'aria-haspopup': 'menu', onclick: () => openMenu(ctx, more, spec.menu(rec())) })
  const next = notice('record-next')
  const tabs = spec.tabs.map((tab) => {
    const mark = stateMark('tab-state-' + tab.id)
    const el = h('button', { type: 'button', class: 'pf-step', test: 'tab-' + tab.id, onclick: () => ctx.go(base + '/' + tab.id) }, h('span', { class: 'pf-step-name' }, tab.label), mark.el, icon('right'))
    return { tab, el, mark }
  })
  const steps = h('nav', { class: 'pf-steps-bar', test: 'record-tabs', 'aria-label': 'Parts of this ' + spec.what }, tabs.map((one) => one.el))
  const body = h('div', { class: 'pf-tab', test: 'record-tab' })
  const side = h('aside', { class: 'pf-aside', test: 'record-aside' })
  const el = h('div', { class: 'pf-page', test: spec.test }, h('div', { class: 'pf-page-in pf-record' }, h('header', { class: 'pf-record-head' }, up, heading, h('div', { class: 'pf-record-name' }, name.el, more), h('div', { class: 'pf-record-line' }, state.el, facts)), next.el, h('div', { class: 'pf-record-body' }, h('div', { class: 'pf-record-main' }, steps, body), side)))

  let shownTab = null
  let drawnFacts = ''
  const partOf = (tab) => {
    if (!made.has(tab.id)) made.set(tab.id, tab.mount(ctx, id))
    return made.get(tab.id)
  }
  function paint(place) {
    const one = rec()
    const small = narrow.matches
    const wide = broad.matches
    const asked = spec.tabs.find((tab) => tab.id === place.tab) || null
    const aside = wide ? spec.tabs.find((tab) => tab.aside) || null : null
    const tab = (asked && asked !== aside ? asked : null) || (small ? null : spec.tabs.find((entry) => entry.id === spec.first(one)) || spec.tabs[0])
    const inside = small && !!tab // on a phone, with a tab open: a page of its own

    const above = inside ? { label: store.value(one, spec.name) || 'Back', path: base } : spec.up(one)
    upTo = above.path
    if (upWords.textContent !== above.label) upWords.textContent = above.label
    const title = inside ? tab.label : store.value(one, spec.name) || 'No name'
    if (heading.textContent !== title) heading.textContent = title
    heading.classList.toggle('pf-quiet-title', !inside)
    name.el.parentNode.hidden = inside
    name.paint()
    state.paint(inside ? (tab.state ? tab.state(one) : null) : spec.state(one))
    const known = inside ? [] : spec.facts(one)
    const key = JSON.stringify(known)
    if (key !== drawnFacts) {
      drawnFacts = key
      fill(facts, factLine(known))
    }
    more.hidden = ctx.frozen()
    next.paint(inside || ctx.frozen() ? null : spec.next(one))

    steps.hidden = inside || tabs.filter((entry) => entry.tab !== aside).length < 2 // one tab is nothing to choose from
    for (const entry of tabs) {
      entry.el.hidden = entry.tab === aside
      entry.mark.paint(entry.tab.state ? entry.tab.state(one) : null)
      if (entry.tab === tab) entry.el.setAttribute('aria-current', 'true')
      else entry.el.removeAttribute('aria-current')
    }
    side.hidden = !aside
    if (aside) {
      const part = partOf(aside)
      if (side.firstChild !== part.el) fill(side, part.el)
      part.paint()
    }
    body.hidden = !tab
    if (tab) {
      const part = partOf(tab)
      if (body.firstChild !== part.el) fill(body, part.el)
      part.paint()
    }
    const now = tab ? tab.id : ''
    if (shownTab !== null && shownTab !== now && small) {
      // the row that was pressed is gone, or it is back: the keyboard goes along
      const row = now === '' ? tabs.find((entry) => entry.tab.id === shownTab) : null
      el.scrollTop = 0
      ;(row ? row.el : heading).focus({ preventScroll: true })
    }
    shownTab = now
  }

  const again = () => ctx.schedule()
  narrow.addEventListener('change', again)
  broad.addEventListener('change', again)
  return {
    el,
    paint,
    title: () => {
      const one = rec()
      return (one && store.value(one, spec.name)) || 'No name'
    },
    leave() {
      narrow.removeEventListener('change', again)
      broad.removeEventListener('change', again)
    },
  }
}
