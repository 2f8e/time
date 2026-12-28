// A list: the same everywhere, whatever it is a list of (docs/PARTS.md, "Pieces"). The app says what is in it, as plain
// data drawn anew at every paint; the rows, the groups, the filters, "Show more" and the keyboard are done here.
import { button, fill, h, icon } from './dom.js'
import { emptyBox, stateMark } from './pieces.js'
import { menuItem } from './popover.js'
import { keepPlace } from './rows.js'

const EACH = 100 // so many rows of a group are shown until somebody asks for more

const put = (el, text) => {
  if (el.textContent !== text) el.textContent = text
}

/** The rows of a "⋯" menu: [{ label, icon, test, run, danger }]. */
export function openMenu(ctx, anchor, items) {
  ctx.layers.open(
    anchor,
    (box, close) => {
      for (const one of items.filter(Boolean)) {
        const row = menuItem(one.label, () => {
          close(true)
          one.run()
        }, { test: one.test, icon: one.icon })
        if (one.danger) row.classList.add('pf-menu-danger')
        box.append(row)
      }
    },
    { test: 'row-menu', align: 'end' },
  )
}

/** One row. What it shows and does is asked of `now`, which is the row as it was read last. */
function makeRow(ctx) {
  let now = null
  const title = h('span', { class: 'pf-item-title', test: 'row-title' })
  const line = h('span', { class: 'pf-item-line', test: 'row-line' })
  const main = h('button', { type: 'button', class: 'pf-item-main', test: 'row-open', onclick: () => {
    if (now.open) now.open()
    else ctx.go(now.path)
  } }, title, line)
  const facts = h('span', { class: 'pf-item-facts', test: 'row-facts' })
  const state = stateMark('row-state')
  const amount = h('span', { class: 'pf-item-amount', test: 'row-amount' })
  const act = button('', { class: 'pf-btn pf-item-act', test: 'row-act', onclick: () => now.act.run() })
  const label = h('span')
  act.append(label)
  const more = button('', { class: 'pf-icon-btn', test: 'row-more', icon: 'more', label: 'More', 'aria-haspopup': 'menu', onclick: () => openMenu(ctx, more, now.menu()) })
  const el = h('li', { class: 'pf-item', test: 'row' }, main, facts, state.el, amount, act, more)
  return {
    el,
    paint(row) {
      now = row
      el.setAttribute('data-id', row.id)
      put(title, row.title || 'No name')
      put(line, row.line || '')
      line.hidden = !row.line
      const said = (row.facts || []).filter(Boolean).join(' · ')
      put(facts, said)
      facts.hidden = !said
      state.paint(row.state || null)
      put(amount, row.amount || '')
      amount.hidden = !row.amount
      act.hidden = !row.act || ctx.frozen()
      if (row.act) {
        put(label, row.act.label)
        act.setAttribute('aria-label', row.act.label + ': ' + (row.title || 'No name'))
      }
      more.hidden = !row.menu || ctx.frozen()
      el.setAttribute('data-done', row.done ? 'true' : 'false')
    },
  }
}

/**
 * `spec`:
 *   test       names the list, also for what is remembered of its filters
 *   filters    optional: [{ id, label, usual, options: [{ id, label }] }], all in sight
 *   read(picked)  → { groups: [{ id, title, sum, rows }], foot }. `picked` is { <filter id>: <option id> }. A row is
 *              { id, title, line, facts: [words], state: { word, tone }, amount, done, path or open(), act: { label, run },
 *              menu() → rows of a menu }. A group without a title has none; one without rows is left out
 *   empty(picked) → what emptyBox takes: said when there are no rows
 * → { el, paint(), rows() }. `rows()`: all it showed at the last paint, in their order
 */
export function createList(ctx, spec) {
  const { state } = ctx
  const key = (filter) => 'list:' + spec.test + ':' + filter.id
  const filters = spec.filters || []
  const valueOf = (filter) => {
    const now = state.get(key(filter))
    return filter.options.some((one) => one.id === now) ? now : filter.usual || filter.options[0].id
  }
  const bar = h('div', { class: 'pf-filters', hidden: !filters.length }, filters.map((filter) =>
    h('div', { class: 'pf-seg', role: 'group', 'aria-label': filter.label, test: spec.test + '-' + filter.id }, filter.options.map((one) => h('button', { type: 'button', class: 'pf-seg-btn', test: spec.test + '-' + filter.id + '-' + one.id, 'data-filter': filter.id, 'data-option': one.id, onclick: () => state.set({ [key(filter)]: one.id }) }, one.label)))))
  const groups = h('div', { class: 'pf-groups' })
  const none = h('div')
  const foot = h('div', { class: 'pf-list-foot', test: spec.test + '-foot', hidden: true })
  const el = h('div', { class: 'pf-list', test: spec.test, onkeydown: (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (!step || !event.target.matches('.pf-item-main')) return
    const all = Array.from(groups.querySelectorAll('.pf-item-main'))
    const next = all[all.indexOf(event.target) + step]
    if (!next) return
    event.preventDefault()
    next.focus()
  } }, bar, groups, none, foot)
  const settle = keepPlace(ctx, el, '[data-id]')
  const boxes = new Map() // group id → { el, title, sum, list, more, shown, rows: Map }

  function boxOf(group) {
    if (!boxes.has(group.id)) {
      const one = { title: h('h2', { test: 'group-title' }), sum: h('span', { class: 'pf-group-sum', test: 'group-sum' }), list: h('ul', { class: 'pf-items' }), shown: EACH, rows: new Map() }
      one.head = h('header', { class: 'pf-group-head' }, one.title, one.sum)
      one.more = button('', { class: 'pf-btn pf-quiet', test: 'group-more', onclick: () => {
        const at = one.shown
        one.shown += EACH
        paint()
        const row = one.list.children[at]
        if (row) row.querySelector('.pf-item-main').focus()
      } })
      one.moreWords = h('span')
      one.more.append(one.moreWords)
      one.el = h('section', { class: 'pf-list-group', test: 'group', 'data-group': group.id }, one.head, one.list, one.more)
      boxes.set(group.id, one)
    }
    return boxes.get(group.id)
  }
  function arrange(parent, kids) {
    for (const kid of Array.from(parent.children)) if (!kids.includes(kid)) kid.remove()
    kids.forEach((kid, i) => {
      if (parent.children[i] !== kid) parent.insertBefore(kid, parent.children[i] || null)
    })
  }

  let drawnNone = ''
  let said = null // what an empty list says now
  let shown = []
  function paint() {
    const picked = Object.fromEntries(filters.map((filter) => [filter.id, valueOf(filter)]))
    for (const btn of bar.querySelectorAll('[data-filter]')) btn.setAttribute('aria-pressed', String(picked[btn.getAttribute('data-filter')] === btn.getAttribute('data-option')))
    const got = spec.read(picked)
    const full = got.groups.filter((group) => group.rows.length > 0)
    shown = full.flatMap((group) => group.rows)
    arrange(groups, full.map((group) => {
      const box = boxOf(group)
      put(box.title, group.title || '')
      put(box.sum, group.sum || '')
      box.head.hidden = !group.title && !group.sum
      const seen = new Set()
      const kids = group.rows.slice(0, ctx.printing() ? group.rows.length : box.shown).map((row) => {
        seen.add(row.id)
        if (!box.rows.has(row.id)) box.rows.set(row.id, makeRow(ctx))
        const made = box.rows.get(row.id)
        made.paint(row)
        return made.el
      })
      for (const id of box.rows.keys()) if (!seen.has(id)) box.rows.delete(id)
      arrange(box.list, kids)
      box.more.hidden = group.rows.length <= box.shown || ctx.printing()
      put(box.moreWords, 'Show more (' + (group.rows.length - box.shown) + ')')
      return box.el
    }))
    const what = full.length ? null : spec.empty(picked)
    said = what
    none.hidden = !what
    const key = what ? JSON.stringify([what.title, what.text, (what.actions || []).map((one) => one.label), ctx.frozen()]) : ''
    if (key !== drawnNone) {
      drawnNone = key
      fill(none, what && emptyBox({ ...what, actions: ctx.frozen() ? [] : (what.actions || []).map((one, i) => ({ ...one, run: () => said.actions[i].run() })) }))
    }
    foot.hidden = !got.foot
    put(foot, got.foot || '')
    settle()
  }
  return { el, paint, rows: () => shown }
}

/**
 * The head of a page: its title, a sentence and its main action, { label, icon, test, run, key }; `key`: its shortcut, which the
 * button then names when somebody points at it. `others`, optional: more
 * actions of that kind, beside it and quieter. `always: true` in one that changes nothing, such as Print: it is there in
 * a read-only workspace too. `when()`, optional: only there while that is so.
 * On a listPage both `run` and `when` are given the rows the list shows now, those under "Show more" too: what is handed
 * over is what is on show. → { el, paint(lead, rows) }
 */
const keyWords = (one) => (one.key ? one.label + ' (' + one.key + ')' : null)
export function pageHead(ctx, { title, action, others = [], test = 'page' }) {
  const heading = h('h1', { class: 'pf-page-title', tabindex: '-1', test: test + '-title' }, title)
  const lead = h('p', { class: 'pf-page-lead', test: test + '-lead', hidden: true })
  const go = action && button(action.label, { class: 'pf-btn pf-primary', test: action.test, title: keyWords(action), icon: action.icon || 'plus', onclick: () => action.run() })
  const more = others.map((one) => ({ one, el: button(one.label, { class: 'pf-btn', test: one.test, title: keyWords(one), icon: one.icon, onclick: () => one.run(shown) }) }))
  let shown = []
  return {
    el: h('header', { class: 'pf-page-head' }, h('div', { class: 'pf-page-names' }, heading, lead), (go || more.length > 0) && h('div', { class: 'pf-page-actions' }, more.map((each) => each.el), go)),
    paint(words, rows = []) {
      shown = rows
      lead.hidden = !words
      put(lead, words || '')
      if (go) go.hidden = ctx.frozen() && !action.always
      for (const { one, el } of more) el.hidden = (ctx.frozen() && !one.always) || !!(one.when && !one.when(rows))
    },
  }
}

/** A whole page that is a list: `spec` as for createList, and title, action, others and lead() → a sentence, optional. */
export function listPage(ctx, spec) {
  const head = pageHead(ctx, spec)
  const list = createList(ctx, spec)
  return {
    el: h('div', { class: 'pf-page', test: spec.test + '-page' }, h('div', { class: 'pf-page-in' }, head.el, spec.above, list.el)),
    paint() {
      if (spec.paintAbove) spec.paintAbove()
      list.paint()
      head.paint(spec.lead ? spec.lead() : '', list.rows())
    },
  }
}

/** A line of facts with an icon each, for the head of a record: [{ icon, text }] */
export function factLine(facts) {
  return facts.filter((one) => one && one.text).map((one) => h('span', { class: 'pf-fact' }, one.icon && icon(one.icon), h('span', null, one.text)))
}
