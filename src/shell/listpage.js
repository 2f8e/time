// A list: the same everywhere, whatever it is a list of (docs/PARTS.md, "Pieces"). The app says what is in it, as plain
// data drawn anew at every paint; the rows, the groups, the filters, "Show more" and the keyboard are done here.
import { button, fill, h, icon, tint } from './dom.js'
import { plain, wordsOf } from './finder.js'
import { emptyBox, stateMark, tile } from './pieces.js'
import { menuItem } from './popover.js'
import { keepPlace } from './rows.js'

const EACH = 100 // so many rows of a group are shown until somebody asks for more
const FEW = 5 // a list with no more rows than that is seen at a glance: it has no field to search
const TONES = ['good', 'warn', 'bad']

const put = (el, text) => {
  if (el.textContent !== text) el.textContent = text
}

const searches = new WeakMap() // ctx → the words looked for in each list
const remembered = (ctx) => {
  if (!searches.has(ctx)) searches.set(ctx, new Map())
  return searches.get(ctx)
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

/** Columns that every row has a place for already: its name, its state and its amount. */
const OWN = ['title', 'state', 'amount']

/** What a table says about a row under one heading. A cell is words, or { text, tone, part, late }; `part`: 0 to 1, drawn as a bar. */
function makeCell(column, at) {
  const words = h('span', { class: 'pf-tcell-words' })
  const bar = column.bar && h('i')
  const track = bar && h('span', { class: 'pf-bar', 'aria-hidden': 'true' }, bar)
  const el = h('span', { class: 'pf-tcell', test: 'row-cell', 'data-col': column.id, 'data-at': at, 'data-wide': column.wide ? 'true' : null, 'data-end': column.end ? 'true' : null }, h('span', { class: 'pf-tcell-name', 'data-kept': column.before ? 'true' : null }, (column.before || column.label) + ' '), words, track)
  return { el, paint(cell) {
    const now = cell && typeof cell === 'object' ? cell : { text: cell || '' }
    put(words, now.text || '')
    el.setAttribute('data-empty', String(!now.text))
    el.setAttribute('data-tone', TONES.includes(now.tone) ? now.tone : 'plain')
    if (!bar) return
    track.hidden = !Number.isFinite(now.part)
    if (track.hidden) return
    bar.style.width = Math.max(0, Math.min(100, now.part * 100)) + '%'
    bar.setAttribute('data-late', now.late ? 'true' : 'false')
    tint(bar, 'ink', now.colour)
  } }
}

/** One row. What it shows and does is asked of `now`, which is the row as it was read last. `columns`: of a table, else none. */
function makeRow(ctx, columns) {
  let now = null
  const mark = tile('small')
  const tick = button('', { class: 'pf-rowtick', test: 'row-tick', icon: 'check', 'aria-pressed': 'false', onclick: () => now.tick.run() })
  const cells = columns.filter((column) => !OWN.includes(column.id)).map((column, i) => ({ column, made: makeCell(column, i + 1) }))
  const title = h('span', { class: 'pf-item-title', test: 'row-title' })
  const line = h('span', { class: 'pf-item-line', test: 'row-line' })
  const main = h('button', { type: 'button', class: 'pf-item-main', test: 'row-open', onclick: () => {
    if (now.open) now.open()
    else ctx.go(now.path)
  } }, title, line)
  const below = columns.length > 0 && h('span', { class: 'pf-tcell pf-tcell-line', 'data-col': 'line' }) // on a small screen the line stands among the cells
  const facts = h('span', { class: 'pf-item-facts', test: 'row-facts' }, below, cells.map((one) => one.made.el))
  const state = stateMark('row-state')
  const amount = h('span', { class: 'pf-item-amount', test: 'row-amount' })
  const act = button('', { class: 'pf-btn pf-item-act', test: 'row-act', onclick: () => now.act.run() })
  const label = h('span')
  act.append(label)
  const more = button('', { class: 'pf-icon-btn', test: 'row-more', icon: 'more', label: 'More', 'aria-haspopup': 'menu', onclick: () => openMenu(ctx, more, now.menu()) })
  const el = h('li', { class: 'pf-item', test: 'row' }, mark.el, tick, main, facts, state.el, amount, act, more)
  return {
    el,
    paint(row) {
      now = row
      el.setAttribute('data-id', row.id)
      put(title, row.title || 'No name')
      put(line, row.line || '')
      line.hidden = !row.line
      mark.paint(row.tick ? null : row.mark || null)
      tick.hidden = !row.tick
      tick.disabled = ctx.frozen()
      if (row.tick) {
        tick.setAttribute('aria-pressed', String(!!row.tick.on))
        tick.setAttribute('aria-label', (row.tick.label || 'Done') + ': ' + (row.title || 'No name'))
      }
      if (columns.length) {
        put(below, row.line || '')
        below.setAttribute('data-empty', String(!row.line))
        for (const { column, made } of cells) made.paint((row.cells || {})[column.id])
        facts.hidden = false
      } else {
        const said = (row.facts || []).filter(Boolean).join(' · ')
        put(facts, said)
        facts.hidden = !said
      }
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
 *   search     optional: the words of a field that finds rows, "Search invoices". It is there once there are a few of them
 *   columns    optional: the list is a table, [{ id, label, end, down, bar, before, wide }], six beside its own at most. 'title',
 *              'state' and 'amount' are those of every row; what is under another stands in `cells` of a row, as { <column id>:
 *              words, or { text, tone, part, late, colour } }. `end`: it is a number, to the right. `bar`: `part` (0 to 1) is
 *              drawn below it. A press on a heading sorts by it: by `by[<column id>]` of a row (a number or a text; what has none
 *              stands last), else by its words; `down`: the greatest first. `before`: a word that goes with it on a small screen,
 *              where there are no headings, "due". `wide`: it is only there where there is much room. `sorts: false`: it is no
 *              heading to press. While the list is sorted its groups are one: what is greatest of all stands first
 *   read(picked, sorted)  → { groups: [{ id, title, sum, rows }], foot, counts: { <filter id>: { <option id>: number } } }. `picked` is { <filter id>: <option id> }, `sorted` the id
 *              of the column it is sorted by, or null: what the title of a group said has to stand in the row then. A row is
 *              { id, title, mark: { text, colour } (tile of pieces.js), line, facts: [words] or cells, by, words (also found), state: { word, tone }, amount, done, path or open(), act: { label, run },
 *              tick: { on, label, run } (ticked off where it stands, in the place of the mark),
 *              menu() → rows of a menu }. A group without a title has none; one without rows is left out
 *   empty(picked) → what emptyBox takes: said when there are no rows
 * → { el, paint(), rows(), look(words) }. `rows()`: all it showed at the last paint, in their order; `look`: puts words into the search
 */
export function createList(ctx, spec) {
  const { state } = ctx
  const key = (filter) => 'list:' + spec.test + ':' + filter.id
  const filters = spec.filters || []
  const valueOf = (filter) => {
    const now = state.get(key(filter))
    return filter.options.some((one) => one.id === now) ? now : filter.usual || filter.options[0].id
  }
  const columns = spec.columns || []
  const sorted = 'sort:' + spec.test // kept as the id of a column, with a minus when it is the greatest first
  const sortNow = () => {
    const now = String(state.get(sorted) || '')
    const column = columns.find((one) => one.id === now.replace(/^-/, '') && one.sorts !== false)
    return column ? { column, down: now.startsWith('-') } : null
  }
  /** Pressed once it sorts by that column, twice the other way round, and then the list is as it was. */
  function sortBy(column) {
    const now = sortNow()
    const first = column.down ? '-' + column.id : column.id
    const other = column.down ? column.id : '-' + column.id
    const is = now && now.column === column ? (now.down ? '-' : '') + column.id : ''
    state.set({ [sorted]: is === first ? other : is === other ? null : first })
  }
  const heads = columns.map((column) => {
    const at = columns.filter((one) => !OWN.includes(one.id)).indexOf(column) + 1
    const does = column.sorts !== false
    const el = h('button', { type: 'button', class: 'pf-table-name', test: spec.test + '-by-' + column.id, 'data-col': column.id, 'data-at': at || null, 'data-wide': column.wide ? 'true' : null, 'data-end': column.end || column.id === 'amount' ? 'true' : null, 'data-still': does ? null : 'true', tabindex: does ? null : '-1', 'aria-disabled': does ? null : 'true', onclick: () => {
      if (does) sortBy(column)
    } }, h('span', null, column.label), icon('down'))
    return { column, el }
  })
  const head = h('div', { class: 'pf-table-head', role: 'group', 'aria-label': 'Sort by' }, heads.map((one) => one.el))
  const sortWords = h('span')
  const sorter = button('', { class: 'pf-btn pf-list-sort', test: spec.test + '-sort', icon: 'sort', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => ctx.layers.open(sorter, (box, close) => {
    const now = sortNow()
    const row = (label, value, checked) => box.append(menuItem(label, () => {
      close(true)
      state.set({ [sorted]: value })
    }, { test: spec.test + '-sort-by', checked }))
    row('As usual', null, !now)
    for (const column of columns.filter((one) => one.sorts !== false)) for (const down of column.down ? [true, false] : [false, true]) row(column.label + (down ? ', downwards' : ', upwards'), (down ? '-' : '') + column.id, !!now && now.column === column && now.down === down)
  }, { test: spec.test + '-sorts' }) })
  sorter.append(sortWords)
  const memory = remembered(ctx) // what is looked for, as long as the page of the browser is open
  const find = spec.search && h('input', { class: 'pf-input', type: 'search', test: spec.test + '-search', 'aria-label': spec.search, placeholder: spec.search, autocomplete: 'off', spellcheck: 'false', oninput: () => {
    memory.set(spec.test, find.value)
    paint()
  }, onkeydown: (event) => {
    if (event.key !== 'Escape' || !find.value) return
    event.stopPropagation()
    clear()
  } })
  const finder = h('label', { class: 'pf-list-find' }, icon('search'), find)
  function clear() {
    find.value = ''
    memory.delete(spec.test)
    paint()
    find.focus()
  }
  const bar = h('div', { class: 'pf-filters' }, filters.map((filter) =>
    h('div', { class: 'pf-seg', role: 'group', 'aria-label': filter.label, test: spec.test + '-' + filter.id }, filter.options.map((one) => h('button', { type: 'button', class: 'pf-seg-btn', test: spec.test + '-' + filter.id + '-' + one.id, 'data-filter': filter.id, 'data-option': one.id, onclick: () => state.set({ [key(filter)]: one.id }) }, one.label, h('span', { class: 'pf-seg-count', 'data-count': '', hidden: true }))))), h('div', { class: 'pf-list-ways' }, find && finder, columns.length > 0 && sorter))
  const groups = h('div', { class: 'pf-groups' })
  const none = h('div')
  const foot = h('div', { class: 'pf-list-foot', test: spec.test + '-foot', hidden: true })
  if (find) find.value = memory.get(spec.test) || ''
  const el = h('div', { class: 'pf-list', test: spec.test, 'data-cols': columns.length ? String(columns.filter((one) => !OWN.includes(one.id)).length) : null, onkeydown: (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (!step || !event.target.matches('.pf-item-main')) return
    const all = Array.from(groups.querySelectorAll('.pf-item-main'))
    const next = all[all.indexOf(event.target) + step]
    if (!next) return
    event.preventDefault()
    next.focus()
  } }, bar, groups, none, foot)
  // a row that was ticked off goes to another group, and the keyboard with it: the same key takes it back
  const settle = keepPlace(ctx, el, '[data-id]', (target, row) => row && target.matches('.pf-rowtick') && Array.from(groups.querySelectorAll('.pf-rowtick')).find((one) => one.closest('[data-id]').getAttribute('data-id') === row.getAttribute('data-id')))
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

  /** The rows that have every word that is looked for, in the order that was chosen. */
  function chosen(rows) {
    const words = find ? wordsOf(find.value) : []
    const has = (row) => {
      const all = plain([row.title, row.line, ...(row.facts || []), ...Object.values(row.cells || {}).map((cell) => (cell && typeof cell === 'object' ? cell.text : cell)), row.state && row.state.word, row.amount, row.words].filter(Boolean).join(' '))
      return words.every((word) => all.includes(word))
    }
    const found = words.length ? rows.filter(has) : rows
    const now = sortNow()
    if (!now) return found
    const { id } = now.column
    const worth = (row) => {
      if (row.by && row.by[id] !== undefined) return row.by[id]
      const cell = id === 'title' ? row.title : id === 'amount' ? row.amount : id === 'state' ? row.state && row.state.word : (row.cells || {})[id]
      return (cell && typeof cell === 'object' ? cell.text : cell) || null
    }
    return found.map((row, i) => ({ row, i, worth: worth(row) })).sort((a, b) => {
      if (a.worth === null || b.worth === null) return a.worth === b.worth ? a.i - b.i : a.worth === null ? 1 : -1
      const step = typeof a.worth === 'number' && typeof b.worth === 'number' ? a.worth - b.worth : String(a.worth).localeCompare(String(b.worth), undefined, { sensitivity: 'base', numeric: true })
      return (now.down ? -step : step) || a.i - b.i
    }).map((one) => one.row)
  }

  let drawnNone = ''
  let said = null // what an empty list says now
  let shown = []
  function paint() {
    const picked = Object.fromEntries(filters.map((filter) => [filter.id, valueOf(filter)]))
    for (const btn of bar.querySelectorAll('[data-filter]')) btn.setAttribute('aria-pressed', String(picked[btn.getAttribute('data-filter')] === btn.getAttribute('data-option')))
    const by = sortNow()
    const got = spec.read(picked, by && by.column.id)
    const many = got.groups.reduce((sum, group) => sum + group.rows.length, 0)
    const looks = !!find && find.value.trim() !== ''
    for (const at of bar.querySelectorAll('[data-count]')) {
      const btn = at.parentElement
      const number = ((got.counts || {})[btn.getAttribute('data-filter')] || {})[btn.getAttribute('data-option')]
      at.hidden = number === undefined
      put(at, number === undefined ? '' : ' ' + number)
    }
    finder.hidden = many <= FEW && !looks
    sorter.hidden = many < 2 || !columns.some((one) => one.sorts !== false)
    bar.hidden = !filters.length && finder.hidden && (!columns.length || sorter.hidden)
    const now = sortNow()
    put(sortWords, now ? now.column.label : 'Sort')
    sorter.setAttribute('aria-label', now ? 'Sorted by ' + now.column.label : 'Sort')
    for (const { column, el } of heads) {
      const on = !!now && now.column === column
      el.setAttribute('data-sorted', on ? (now.down ? 'down' : 'up') : 'no')
      if (column.sorts !== false) el.setAttribute('aria-label', column.label + (on ? (now.down ? ', sorted downwards' : ', sorted upwards') : ''))
    }
    const parts = now ? [{ id: 'sorted', rows: got.groups.flatMap((group) => group.rows) }] : got.groups
    const full = parts.map((group) => ({ ...group, rows: chosen(group.rows) })).filter((group) => group.rows.length > 0)
    shown = full.flatMap((group) => group.rows)
    arrange(groups, [...(columns.length && full.length ? [head] : []), ...full.map((group) => {
      const box = boxOf(group)
      put(box.title, group.title || '')
      put(box.sum, group.sum || '')
      box.head.hidden = !group.title && !group.sum
      const seen = new Set()
      const kids = group.rows.slice(0, ctx.printing() ? group.rows.length : box.shown).map((row) => {
        seen.add(row.id)
        if (!box.rows.has(row.id)) box.rows.set(row.id, makeRow(ctx, columns))
        const made = box.rows.get(row.id)
        made.paint(row)
        return made.el
      })
      for (const id of box.rows.keys()) if (!seen.has(id)) box.rows.delete(id)
      arrange(box.list, kids)
      box.more.hidden = group.rows.length <= box.shown || ctx.printing()
      put(box.moreWords, 'Show more (' + (group.rows.length - box.shown) + ')')
      return box.el
    })])
    const what = full.length ? null : looks && many ? { title: 'Nothing found', text: 'None of these has \u201c' + find.value.trim() + '\u201d in it.', actions: [{ label: 'Show all of them', test: spec.test + '-search-clear', always: true, run: clear }] } : spec.empty(picked)
    said = what
    none.hidden = !what
    const key = what ? JSON.stringify([what.title, what.text, (what.actions || []).map((one) => one.label), ctx.frozen()]) : ''
    if (key !== drawnNone) {
      drawnNone = key
      fill(none, what && emptyBox({ ...what, actions: (what.actions || []).map((one, i) => ({ ...one, run: () => said.actions[i].run() })).filter((one) => one.always || !ctx.frozen()) }))
    }
    const words = looks && full.length ? shown.length + ' of ' + many : got.foot || '' // a sum of all of them would be wrong below some
    foot.hidden = !words
    put(foot, words)
    settle()
  }
  /** Look for these words, as if somebody had typed them. */
  function look(text) {
    if (!find) return
    find.value = text
    if (text) memory.set(spec.test, text)
    else memory.delete(spec.test)
    paint()
  }
  return { el, paint, rows: () => shown, look }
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
    look: list.look,
  }
}

/** A line of facts with an icon each, for the head of a record: [{ icon, text }] */
export function factLine(facts) {
  return facts.filter((one) => one && one.text).map((one) => h('span', { class: 'pf-fact' }, one.icon && icon(one.icon), h('span', null, one.text)))
}
