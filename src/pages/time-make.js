// The windows of Time: start a timer, add time, change an entry, and say when a forgotten timer should have stopped.
// They are opened by "New", by the buttons of the pages and by the timer itself: always the same ones, with what is known
// already filled in. (A part that other apps use unchanged: time-common.js says what that means.)
import { changeDay, changeLength, changeStart, continueTime, logTime, rebook, removeTime, repeatTime, running, startTimer, stopTimers, useNewRate } from '../parts/time-actions.js'
import { dayOf } from '../parts/time-count.js'
import { beenWords } from '../parts/time-days.js'
import { amount, clock, hours, readMoment } from '../parts/time-words.js'
import { h } from '../shell/dom.js'
import { openFields, openForm, openMessage } from '../shell/forms.js'
import { recordCheck, recordField } from '../shell/pieces.js'
import { pickButton } from '../shell/picker.js'
import { bookedAt, currencyOf, heldAt, lengthOf, lengthWords, longerThan, moneySmart, oddOnes, pastSmart, placeWords, projectOptions, projectWords, spentSmart, taskOptions, todayOf, viewOf, whereFields } from './time-common.js'

/** A moment that has passed. Its value is the instant. `since`: it lies after that. */
const momentSmart = (ctx, since = null) => ({
  placeholder: '9:00, 5:30pm\u2026',
  read(text) {
    const got = readMoment(text, ctx.now(), since)
    return got.ok ? { value: new Date(got.at).toISOString() } : { problem: 'Not a time that fits: ' + got.reason + '.' }
  },
  show: (iso) => (dayOf(Date.parse(iso)) === todayOf(ctx) ? '' : dayOf(Date.parse(iso)) + ' ') + clock(iso),
  said: (iso) => beenWords(dayOf(Date.parse(iso)), todayOf(ctx)) + ', ' + clock(iso),
})
/** What the timer that a new one ends had come to, for the toast. */
const before = (ctx) => running(ctx.store, null).map((entry) => viewOf(ctx, entry.id))
const stoppedWords = (all) => all.map((one) => '. ' + projectWords(one) + ' stopped after ' + hours(one.seconds) + ' h').join('')

/** Start at once, on what is known. `where`: { project, task } */
export function startOn(ctx, where) {
  ctx.act('Start timer', () => {
    const old = before(ctx)
    const id = startTimer(ctx.store, where, ctx.now())
    ctx.sayUndo('The timer runs for ' + placeWords(viewOf(ctx, id)) + stoppedWords(old), 'time')
  })
}
/** Go on with what an entry was about. */
export function goOn(ctx, id) {
  ctx.act('Start timer', () => {
    const old = before(ctx)
    const made = continueTime(ctx.store, id, ctx.now())
    ctx.sayUndo('The timer runs for ' + placeWords(viewOf(ctx, made)) + stoppedWords(old), 'time')
  })
}
/** `card`: the id of the card it is for, where an app has boards. */
const cardWords = (ctx, card) => (card ? 'On the card \u201c' + (ctx.store.value(ctx.store.get(card), 'title') || 'Untitled card') + '\u201d.' : undefined)
export function newTimer(ctx, about, task, card) {
  openForm(ctx, {
    test: 'start-timer', title: 'Start the timer', submit: 'Start', intro: cardWords(ctx, card),
    fields: [
      ...whereFields(ctx, { about, task }),
      { id: 'note', label: 'What are you doing?' },
      { id: 'at', label: 'Began at', kind: 'smart', more: true, ...momentSmart(ctx) },
    ],
    run(values) {
      const old = before(ctx)
      startTimer(ctx.store, { ...bookedAt(ctx, values), card, note: values.note, at: values.at ? Date.parse(values.at) : undefined }, ctx.now())
      ctx.sayUndo('The timer runs' + stoppedWords(old), 'time')
    },
  })
}

/** Stop a timer. One that was forgotten asks first when it should have stopped. */
export function stopIt(ctx, id) {
  const one = viewOf(ctx, id)
  if (!one) return
  if (longerThan(one, ctx)) return void stopAt(ctx, id)
  ctx.act('Stop timer', () => {
    stopTimers(ctx.store, [id], ctx.now())
    ctx.sayUndo('Stopped after ' + (one.seconds < 60 ? one.seconds + ' seconds' : hours(one.seconds) + ' h'), 'time')
  })
}
export function stopAt(ctx, id) {
  const one = viewOf(ctx, id)
  if (!one || !one.running) return
  openForm(ctx, {
    test: 'stop-at', title: 'When did it end?', submit: 'Stop it there',
    intro: placeWords(one) + ' has been running since ' + beenWords(dayOf(Date.parse(one.start)), todayOf(ctx)) + ', ' + clock(one.start) + '. That is ' + hours(one.seconds) + ' h.',
    fields: [{ id: 'at', label: 'It ended at', kind: 'smart', required: 'Say when, such as \u201c17:30\u201d or \u201c' + dayOf(Date.parse(one.start)) + ' 17:30\u201d.', ...momentSmart(ctx, Date.parse(one.start)) }],
    run({ at }) {
      stopTimers(ctx.store, [id], Date.parse(at))
      ctx.sayUndo('Stopped after ' + hours(viewOf(ctx, id).seconds) + ' h', 'time')
    },
  })
}

/** Time that was spent already. `day`, `length` (as somebody would type it), `task`, `card`: filled in when they are known. */
export function newTime(ctx, about, { day = null, length: spent = null, task = null, card } = {}) {
  openForm(ctx, {
    test: 'new-time', title: 'Add time', submit: 'Add time', intro: cardWords(ctx, card),
    fields: [
      { id: 'length', label: 'How long, or from when to when?', kind: 'smart', value: spent, required: 'Say how long, such as \u201c1:30\u201d or \u201c9-10:30\u201d.', ...spentSmart(ctx) },
      { id: 'day', label: 'Day', kind: 'smart', value: day || todayOf(ctx), required: 'Say which day it was.', ...pastSmart(ctx) },
      ...whereFields(ctx, { about, task }),
      { id: 'note', label: 'What was done?' },
      { id: 'free', label: 'Not billable', kind: 'check', more: true },
    ],
    run(values) {
      const { ok, reason, ...length } = lengthOf(values.length, values.day)
      if (!ok) throw new Error(reason)
      const id = logTime(ctx.store, { ...bookedAt(ctx, values), card, day: values.day, note: values.note, billable: values.free ? false : undefined, ...length })
      const one = viewOf(ctx, id)
      const odd = oddOnes(ctx, ctx.store.list('time', { where: { day: one.day } }).map((rec) => viewOf(ctx, rec.id))).get(id)
      ctx.sayUndo(hours(one.seconds) + ' h added to ' + projectWords(one) + ', ' + beenWords(one.day, todayOf(ctx)) + (odd ? '. ' + odd.word : ''), 'time')
    },
  })
}

/** An entry that is counted elsewhere is not changed here: say where it is. → whether it is one */
function saidHeld(ctx, id) {
  const [held, one] = [heldAt(ctx, id), viewOf(ctx, id)]
  if (!held || !held.firm || !one) return false
  openMessage(ctx, { test: 'time-held', title: 'Time entry', text: hours(one.seconds) + ' h on ' + placeWords(one) + (one.day ? ', ' + beenWords(one.day, todayOf(ctx)) : '') + '. ' + held.why, points: one.note ? [one.note] : [], action: { label: held.label, test: 'time-held-go', run: held.run } })
  return true
}
export function deleteTime(ctx, id) {
  if (saidHeld(ctx, id)) return
  ctx.act('Delete time', () => {
    removeTime(ctx.store, [id])
    ctx.sayUndo('Time deleted', 'time')
  })
}
export function onceMore(ctx, id) {
  ctx.act('Add time', () => {
    const one = viewOf(ctx, repeatTime(ctx.store, id, todayOf(ctx)))
    ctx.sayUndo(hours(one.seconds) + ' h added to ' + projectWords(one) + ', today', 'time')
  })
}

/** One entry, changed where it stands. */
export function openTime(ctx, id) {
  if (saidHeld(ctx, id)) return
  const { store } = ctx
  const one = () => viewOf(ctx, id)
  const only = (piece, when) => ({ el: piece.el, paint() {
    piece.paint()
    piece.el.hidden = !when(one())
  } })
  const move = (where) => ctx.act('Move time', () => rebook(store, [id], where))
  const project = pickButton(ctx, {
    test: 'time-project', label: 'Project', placeholder: 'Choose, or type a new name', none: 'No project', options: () => projectOptions(ctx), create: (text) => 'New project \u201c' + text + '\u201d',
    text: () => projectWords(one()),
    onPick: (value) => move(bookedAt(ctx, { project: value })),
  })
  const task = pickButton(ctx, {
    test: 'time-task', label: 'Task', placeholder: 'Choose, or type a new name', none: 'No task', options: () => taskOptions(ctx, one().project), create: (text) => 'New task \u201c' + text + '\u201d',
    text: () => one().taskName || 'No task',
    onPick: (value) => move(bookedAt(ctx, { project: { id: one().project }, task: value })),
  })
  const spent = spentSmart(ctx)
  const length = recordField(ctx, {
    id: () => id, field: 'length', label: 'How long, or from when to when', test: 'time-length', keep: true, ...spent,
    value: () => (one().start ? clock(one().start) + '-' + clock(one().end || one().start) : hours(one().seconds)),
    show: (text) => text, said: spent.show,
    save(text) {
      const { ok, reason, ...got } = lengthOf(text, one().day || todayOf(ctx))
      if (!ok) throw new Error(reason)
      changeLength(store, id, got)
    },
  })
  const start = recordField(ctx, { id: () => id, field: 'start', label: 'Began at', test: 'time-start', keep: true, ...momentSmart(ctx), value: () => one().start, save: (iso) => changeStart(store, id, Date.parse(iso), ctx.now()) })
  const day = recordField(ctx, { id: () => id, field: 'day', label: 'Day', test: 'time-day', keep: true, ...pastSmart(ctx), value: () => one().day, save: (value) => changeDay(store, id, value) })
  const about = h('p', { class: 'tm-dim', test: 'time-about' })
  const facts = { el: about, paint() {
    const now = one()
    const odd = oddOnes(ctx, store.list('time', { where: { day: now.day } }).map((rec) => viewOf(ctx, rec.id))).get(id)
    about.textContent = [now.running ? 'It is running' : lengthWords({ ok: true, minutes: now.seconds / 60 }), now.worth !== null && 'worth ' + amount(now.worth, currencyOf(ctx)), now.cardTitle && 'on the card \u201c' + now.cardTitle + '\u201d', odd && odd.word].filter(Boolean).join(' \u00b7 ')
  } }
  const pair = (...parts) => ({ el: h('div', { class: 'pf-pair' }, parts.map((part) => part.el)), paint: () => parts.forEach((part) => part.paint()) })
  const now = one()
  if (!now) return
  openFields(ctx, id, {
    test: 'time', title: 'Time entry',
    fields: [
      facts,
      pair(only(length, (at) => !at.running), only(start, (at) => at.running), only(day, (at) => !at.running)),
      pair(project, only(task, (at) => at.project !== null && !at.gone)),
      { field: 'note', label: 'What was done', long: true, test: 'time-note' },
      pair(recordField(ctx, { id: () => id, field: 'rate', label: 'Rate per hour', test: 'time-rate', ...moneySmart(ctx) }), recordCheck(ctx, { id: () => id, field: 'billable', label: 'Billable', test: 'time-billable' })),
    ],
    actions: [
      now.running ? { label: 'Stop', icon: 'stop', test: 'time-stop', run: () => stopIt(ctx, id) } : { label: 'Continue', icon: 'play', test: 'time-continue', run: () => goOn(ctx, id) },
      ...(now.running ? [] : [{ label: 'Same again today', icon: 'copy', test: 'time-again', run: () => onceMore(ctx, id) }]),
      ...(now.card && ctx.hooks.timeOpenCard ? [{ label: 'Open card', icon: 'board', test: 'time-open-card', run: () => ctx.hooks.timeOpenCard(now.card) }] : []),
      ...(now.project && !now.gone ? [{ label: 'Open project', icon: 'folder', test: 'time-open-project', run: () => ctx.go('project/' + now.project) }] : []),
    ],
    remove: () => deleteTime(ctx, id),
  })
}

/** Old time gets the new rate of its project, from a day on. */
export function giveNewRate(ctx, projectId, rateWords) {
  openForm(ctx, {
    test: 'new-rate', title: 'Use the new rate', submit: 'Change the time entered', intro: 'Time keeps the rate it was entered with. Here it gets the one of today, ' + rateWords + ', from a day of your choice on.',
    fields: [{ id: 'from', label: 'From', kind: 'smart', ...pastSmart(ctx), placeholder: 'The beginning' }],
    run({ from }) {
      const n = useNewRate(ctx.store, projectId, from, null, (entry) => (heldAt(ctx, entry) || {}).firm === true)
      if (n) ctx.sayUndo(n + (n === 1 ? ' entry has' : ' entries have') + ' the new rate', 'time')
      else ctx.layers.toast('No entry since then has another rate.')
    },
  })
}
