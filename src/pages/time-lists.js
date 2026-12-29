// The views "Entries" and "Report" of Time: the same time, once line by line and once added up, for the days, the customer
// and the project that are chosen above the table. (A part that other apps use unchanged: time-common.js says what that
// means.)
import { colourOf } from '../parts/time-colour.js'
import { addDays, beenWords, monthOf, pastWords, pieceWords, roughOf, roughSpan, roughWords, spanWords, weekOf } from '../parts/time-days.js'
import { addUp, csvOf, doneWords, entriesOf, overTime, standing } from '../parts/time-report.js'
import { amount, hours } from '../parts/time-words.js'
import { columnChart, figureRow } from '../shell/charts.js'
import { h } from '../shell/dom.js'
import { openForm } from '../shell/forms.js'
import { listPage } from '../shell/listpage.js'
import { pickButton } from '../shell/picker.js'
import { cap, count, currencyOf, customerOf, customerOptions, customerWord, heldAt, longerThan, monthSmart, oddOnes, pastSmart, projectMark, projectWords, sumFigures, todayOf, weekStartOf, whenWords } from './time-common.js'
import { deleteTime, goOn, newTime, newTimer, onceMore, openTime, stopIt } from './time-make.js'

/**
 * The row of an entry, the same wherever entries are listed. `odd`: what oddOnes() found. `place`: say which project.
 * `dated`: say which day. `table`: the list has the columns of ENTRY_COLUMNS.
 */
export function entryRow(ctx, one, odd, { place = true, dated = false, table = false } = {}) {
  const what = [one.taskName, doneWords(one)].filter(Boolean).join(' \u2013 ')
  const held = heldAt(ctx, one.id)
  const firm = !!held && held.firm
  const day = dated && !one.running && one.day && beenWords(one.day, todayOf(ctx))
  return {
    id: one.id,
    title: place ? projectWords(one) : what || 'Time',
    mark: place ? projectMark(ctx, one.project, one.projectName) : null,
    line: table ? one.customerName : place ? what : '',
    ...(table ? {
      cells: { what, when: [day, whenWords(ctx, one)].filter(Boolean).join(', '), worth: [one.worth > 0 && amount(one.worth, currencyOf(ctx)), !one.billable && 'not billable', held && held.mark].filter(Boolean).join(' \u00b7 ') },
      by: { when: one.start || one.day, worth: one.worth || null, amount: one.running ? null : one.seconds },
    } : {}),
    facts: [day, whenWords(ctx, one), !one.billable && 'not billable', held && held.mark],
    amount: one.running ? '' : hours(one.seconds),
    state: odd.get(one.id) || (one.running ? { word: 'Running', tone: 'good' } : null),
    open: () => openTime(ctx, one.id),
    act: one.running ? { label: longerThan(one, ctx) ? 'Stop at\u2026' : 'Stop', run: () => stopIt(ctx, one.id) } : null,
    menu: () => [
      one.running ? null : { label: 'Continue', icon: 'play', test: 'entry-continue', run: () => goOn(ctx, one.id) },
      firm ? { label: held.label, icon: 'text', test: 'entry-held', run: held.run } : { label: 'Change', icon: 'pen', test: 'entry-edit', run: () => openTime(ctx, one.id) },
      one.running ? null : { label: 'Same again today', icon: 'copy', test: 'entry-again', run: () => onceMore(ctx, one.id) },
      firm ? null : { label: 'Delete', icon: 'trash', danger: true, test: 'entry-delete', run: () => deleteTime(ctx, one.id) },
    ],
  }
}
const ENTRY_COLUMNS = [{ id: 'title', label: 'Project' }, { id: 'what', label: 'What' }, { id: 'when', label: 'When', down: true }, { id: 'worth', label: 'Worth', end: true, down: true }, { id: 'state', label: 'Look at' }, { id: 'amount', label: 'Time', down: true }]
/** Those that run, as a group of a list. Two at once can only come from two devices. */
export const runningGroup = (ctx, list, odd, how) => ({ id: 'running', title: list.length > 1 ? list.length + ' timers run at the same time' : 'Running', rows: list.map((one) => entryRow(ctx, one, odd, how)) })
export const sumOf = (list) => list.reduce((sum, one) => sum + (one.running ? 0 : one.seconds), 0)

const PERIODS = [
  ['week', 'This week', (today, first) => [weekOf(today, first)[0], weekOf(today, first)[6]]],
  ['lastweek', 'Last week', (today, first) => [weekOf(addDays(today, -7), first)[0], weekOf(addDays(today, -7), first)[6]]],
  ['month', 'This month', (today) => monthOf(today)],
  ['lastmonth', 'Last month', (today) => monthOf(today, -1)],
  ['year', 'This year', (today) => [today.slice(0, 4) + '-01-01', today.slice(0, 4) + '-12-31']],
  ['all', 'All time', () => [null, null]],
]

/** What is looked at: days, customer, project, billable or not. Remembered in this browser, for each page by itself. */
function timeFilter(ctx, name, usual) {
  const { store, state } = ctx
  const key = 'time:' + name
  const now = () => ({ period: usual, first: null, last: null, customer: null, project: null, billable: null, ...(state.get(key) || {}) })
  const set = (patch) => state.set({ [key]: { ...now(), ...patch } })
  const known = (id) => (id && store.get(id) ? id : null) // one that was deleted since filters nothing
  const nameOf = (id) => (store.value(store.get(id), 'name') || 'No name')
  function range() {
    const { period, first, last } = now()
    if (period === 'days') return [first, last]
    return (PERIODS.find(([id]) => id === period) || PERIODS[0])[2](todayOf(ctx), weekStartOf(ctx))
  }
  const span = () => {
    const [first, last] = range()
    const whole = now().period === 'days' && roughOf(first, last)
    if (whole) return roughWords(whole, todayOf(ctx))
    if (first && last) return spanWords(first, last, todayOf(ctx))
    return first ? 'since ' + pastWords(first, todayOf(ctx)) : last ? 'until ' + pastWords(last, todayOf(ctx)) : 'All time'
  }
  const choose = (options) => () => options().map(([id, label]) => ({ id, label }))
  const custom = () => openForm(ctx, {
    test: 'days', title: 'Which days?', submit: 'Show them',
    fields: [
      { id: 'first', label: 'From', kind: 'smart', value: range()[0], ...pastSmart(ctx), placeholder: 'The beginning' },
      { id: 'last', label: 'To, that day included', kind: 'smart', value: range()[1], ...pastSmart(ctx), placeholder: 'The end' },
    ],
    run({ first, last }) {
      if (first && last && first > last) throw new Error('the first day comes after the last')
      set({ period: 'days', first, last })
    },
  })
  const month = () => openForm(ctx, {
    test: 'month', title: 'Which month or year?', submit: 'Show it',
    fields: [{ id: 'when', label: 'Month or year', kind: 'smart', value: roughOf(...range()), required: 'Say which month, or which year.', ...monthSmart(ctx) }],
    run({ when }) {
      const [first, last] = roughSpan(when)
      set({ period: 'days', first, last })
    },
  })
  const all = [
    pickButton(ctx, { always: true, test: name + '-period', label: 'Days', placeholder: 'Choose', text: () => (now().period === 'days' ? span() : (PERIODS.find(([id]) => id === now().period) || PERIODS[0])[1]), options: choose(() => [...PERIODS, ['whole', 'A month or a year\u2026'], ['days', 'Other days\u2026']]), onPick: (value) => value && (value.id === 'days' ? custom() : value.id === 'whole' ? month() : set({ period: value.id })) }),
    pickButton(ctx, { always: true, test: name + '-customer', label: customerWord(), placeholder: 'Search', none: 'All', text: () => (known(now().customer) ? nameOf(now().customer) : 'All'), options: () => customerOptions(ctx), onPick: (value) => set({ customer: value && value.id, project: null }) }),
    pickButton(ctx, { always: true, test: name + '-project', label: 'Project', placeholder: 'Search', none: 'All', text: () => (known(now().project) ? nameOf(now().project) : 'All'), options: () => store.list('project').filter((rec) => !known(now().customer) || store.value(rec, 'customer') === now().customer).map((rec) => ({ id: rec.id, label: store.value(rec, 'name') || 'No name', line: customerOf(store, rec) ? store.value(customerOf(store, rec), 'name') || '' : '' })), onPick: (value) => set({ project: value && value.id }) }),
    pickButton(ctx, { always: true, test: name + '-billable', label: 'Billable', placeholder: 'Choose', text: () => (now().billable === null ? 'All' : now().billable ? 'Only billable' : 'Not billable'), options: choose(() => [['all', 'All'], ['yes', 'Only billable'], ['no', 'Not billable']]), onPick: (value) => value && set({ billable: value.id === 'all' ? null : value.id === 'yes' }) }),
  ]
  return {
    el: h('div', { class: 'tm-filter pf-no-print', test: name + '-filter' }, all.map((one) => one.el)),
    paint() {
      this.el.hidden = isNone(ctx)
      all.forEach((one) => one.paint())
    },
    range,
    entries() {
      const [first, last] = range()
      return entriesOf(store, { first, last, customer: known(now().customer), project: known(now().project), billable: now().billable }, ctx.now())
    },
    /** What is shown, in words: they stand under the title, and on paper. */
    words: () => [span(), known(now().customer) && nameOf(now().customer), known(now().project) && nameOf(now().project), now().billable !== null && (now().billable ? 'only billable' : 'not billable')].filter(Boolean).join(' \u00b7 '),
    isAll: () => now().period === 'all' && !known(now().customer) && !known(now().project) && now().billable === null,
    showAll: () => set({ period: 'all', customer: null, project: null, billable: null }),
  }
}
/** Whether there is no time at all, and what a page says then. */
export const isNone = (ctx) => ctx.store.list('time').length === 0
export const noTime = (ctx) => ({ title: 'No time yet', text: 'Start the timer when you begin to work, or add time afterwards.', actions: [{ label: 'Start timer', icon: 'play', test: 'none-start', run: () => newTimer(ctx) }, { label: 'Add time', test: 'none-add', run: () => newTime(ctx) }] })
/** What an empty list says: that there is no time at all, or none of the kind that is chosen. */
const nothing = (ctx, filter) => (isNone(ctx)
  ? noTime(ctx)
  : { title: 'No time here', text: 'There is none for ' + filter.words() + '.', actions: [{ label: 'Show all time', test: 'none-all', run: filter.showAll }] })

export function mountEntries(ctx) {
  const filter = timeFilter(ctx, 'entries', 'month')
  let list = []
  return listPage(ctx, {
    test: 'entries', title: 'Entries', columns: ENTRY_COLUMNS, search: 'Search entries',
    lead: () => (isNone(ctx) ? '' : filter.words()),
    action: { label: 'Add time', key: 'a', test: 'entries-add', run: () => newTime(ctx) },
    others: [{ label: 'Start timer', key: 's', icon: 'play', test: 'entries-start', run: () => newTimer(ctx) }],
    above: filter.el, paintAbove: () => filter.paint(),
    read(picked, sorted) {
      const how = { table: true, dated: !!sorted } // sorted, no day stands above them any more
      list = filter.entries()
      const live = entriesOf(ctx.store, {}, ctx.now()).filter((one) => one.running).reverse() // whatever is chosen: "+1" leads here
      const done = list.filter((one) => !one.running).reverse()
      const odd = oddOnes(ctx, [...list, ...live.filter((one) => !list.some((other) => other.id === one.id))])
      const days = new Map()
      for (const one of done) {
        const day = one.day || ''
        if (!days.has(day)) days.set(day, [])
        days.get(day).push(one)
      }
      return {
        groups: [runningGroup(ctx, live, odd, how), ...Array.from(days, ([day, all]) => ({ id: day || 'none', title: day ? pastWords(day, todayOf(ctx)) : 'Without a day', sum: hours(sumOf(all)) + ' h', rows: all.map((one) => entryRow(ctx, one, odd, how)) }))],
        foot: done.length ? 'Total ' + hours(sumOf(done)) + ' h' : live.length ? 'Nothing else for ' + filter.words() : '',
      }
    },
    empty: () => nothing(ctx, filter),
  })
}

/** What a project at a fixed price comes to so far: "$2,500 fixed, $833 an hour so far". */
function fixedWords(ctx, id) {
  const project = id && ctx.store.get(id)
  if (!project) return ''
  const is = standing(ctx.store, project, ctx.now())
  const cash = (cents) => amount(cents, currencyOf(ctx))
  return !is.fixed ? '' : is.price === null ? 'fixed price' : cash(is.price) + ' fixed' + (is.hourly === null ? '' : ', ' + cash(is.hourly) + ' an hour so far')
}

export function mountReport(ctx) {
  const { store, planfile } = ctx
  const filter = timeFilter(ctx, 'report', 'month')
  const cash = (cents) => amount(cents, currencyOf(ctx))
  const figures = figureRow('report-figures')
  const chart = columnChart({ test: 'report-chart', label: 'Hours, piece by piece', tick: (value) => Math.round(value * 10) / 10 + ' h' })
  const drawing = h('section', { class: 'pf-card tm-drawn pf-no-print', test: 'report-drawn' }, h('header', { class: 'tm-card-head' }, h('h2', null, 'How it went')), chart.el)
  const above = h('div', { class: 'tm-above' }, filter.el, figures.el, drawing)
  let left = 0
  /** What is chosen, as figures and as a drawing. The table below has the same numbers. */
  function paintAbove() {
    filter.paint()
    const entries = filter.entries()
    const { total } = addUp(entries, 'project')
    const days = new Set(entries.filter((one) => !one.running && one.day).map((one) => one.day)).size
    figures.el.hidden = total.count === 0
    figures.paint(total.count ? sumFigures(ctx, total, days === 1 ? 'on one day' : 'on ' + days + ' days') : [])
    const { unit, marks } = overTime(entries, ...filter.range(), weekStartOf(ctx))
    drawing.hidden = marks.length < 2 || total.count === 0
    if (drawing.hidden) return
    const both = total.billable < total.seconds
    chart.paint({
      sets: [{ name: 'Billable', colour: 0 }, ...(both ? [{ name: 'Not billable', colour: 'gray' }] : [])],
      marks: marks.map((mark) => {
        const words = pieceWords(unit, mark.first, mark.last, todayOf(ctx))
        const parts = [mark.billable, ...(both ? [mark.seconds - mark.billable] : [])]
        return { id: mark.first, name: words.name, short: marks.length <= 7 || unit === 'quarter' || unit === 'year' ? words.short : unit === 'day' ? String(Number(mark.first.slice(8))) : words.short.slice(0, 1), values: parts.map((seconds) => seconds / 3600), words: parts.map((seconds) => hours(seconds) + ' h'), ...(unit === 'day' || unit === 'week' ? { run: () => ctx.go('time/week/' + mark.first) } : {}) }
      }),
      rest: (marks.filter((mark) => mark.seconds > 0).pop() || marks[0]).first,
    })
  }
  function save() {
    const [first, last] = filter.range()
    const name = planfile.file.downloadText('Time ' + [first, last].filter(Boolean).join(' to ') + '.csv', csvOf(filter.entries(), currencyOf(ctx)), 'text/csv')
    ctx.layers.toast('\u201c' + name + '\u201d was downloaded, with ' + count(filter.entries().filter((one) => !one.running).length, 'entry', 'entries') + '.', { key: 'csv' })
  }
  const page = listPage(ctx, {
    test: 'report', title: 'Report',
    lead: () => (isNone(ctx) ? '' : filter.words()) + (left ? '. ' + cap(count(left, 'timer that still runs is', 'timers that still run are')) + ' left out.' : ''),
    others: [
      { label: 'Print', icon: 'print', test: 'report-print', always: true, when: (rows) => rows.length > 0, run: () => ctx.print() },
      { label: 'Spreadsheet (CSV)', icon: 'download', test: 'report-csv', always: true, when: (rows) => rows.length > 0, run: () => ctx.act('Download the time', save) },
    ],
    above, paintAbove,
    columns: [{ id: 'title', label: 'What' }, { id: 'share', label: 'Part', bar: true, down: true }, { id: 'billable', label: 'Billable', end: true, down: true, before: 'billable:' }, { id: 'worth', label: 'Worth', end: true, down: true }, { id: 'amount', label: 'Time', down: true }],
    filters: [{ id: 'by', label: 'Added up by', usual: 'project', options: [{ id: 'project', label: 'By project' }, { id: 'task', label: 'By task' }, { id: 'day', label: 'By day' }] }],
    read({ by }) {
      const entries = filter.entries()
      const sum = addUp(entries, by)
      left = sum.running
      const { total } = sum
      const rows = sum.groups.map((one) => {
        const project = one.project ? store.get(one.project) : undefined
        const customer = project ? customerOf(store, project) : null
        return {
          id: 'sum ' + one.key,
          title: by === 'day' ? (one.key ? pastWords(one.key, todayOf(ctx)) : 'Without a day') : (one.name || 'No project') + (one.gone ? ' (deleted)' : ''),
          mark: by === 'day' ? null : projectMark(ctx, one.project, one.name),
          line: [customer && store.value(customer, 'name'), by === 'project' && fixedWords(ctx, one.project)].filter(Boolean).join(' \u00b7 '),
          cells: {
            share: { text: total.seconds ? Math.round((one.seconds / total.seconds) * 100) + '%' : '', part: total.seconds ? one.seconds / total.seconds : undefined, colour: project ? colourOf(store, project) : by === 'day' ? 0 : 'gray' },
            billable: one.billable ? hours(one.billable) : 'none', worth: one.worth > 0 ? cash(one.worth) : '',
          },
          by: { title: by === 'day' ? one.key : one.name.toLowerCase(), share: one.seconds, billable: one.billable, worth: one.worth || null, amount: one.seconds },
          amount: hours(one.seconds),
          path: by === 'day' ? (one.key ? 'time/week/' + one.key : 'time/entries') : project ? 'project/' + project.id : 'time/entries',
        }
      })
      return { groups: [{ id: 'all', rows }], foot: total.count ? ['Total ' + hours(total.seconds) + ' h', total.billable < total.seconds && hours(total.billable) + ' h billable', total.worth > 0 && cash(total.worth)].filter(Boolean).join(' \u00b7 ') : '' }
    },
    empty: () => nothing(ctx, filter),
  })
  return { ...page, paint() {
    left = filter.entries().filter((one) => one.running).length
    page.paint()
  } }
}
