// The work on one project: how it is billed, its tasks with the time they took, and its entries. An app puts these on its
// own page of a project. (A part that other apps use unchanged: time-common.js says what that means.)
import { colourOf } from '../parts/time-colour.js'
import { addTask, finishTask, removeTask, running, setBilling } from '../parts/time-actions.js'
import { entriesOf, spent, standing } from '../parts/time-report.js'
import { amount, hours } from '../parts/time-words.js'
import { colourButton, openColours } from '../shell/colourpick.js'
import { button, h } from '../shell/dom.js'
import { openFields } from '../shell/forms.js'
import { createList } from '../shell/listpage.js'
import { initials, notice, recordCheck, recordField } from '../shell/pieces.js'
import { budgetSmart, currencyOf, heldAt, moneySmart, oddOnes } from './time-common.js'
import { entryRow, runningGroup, sumOf } from './time-lists.js'
import { giveNewRate, newTime, newTimer, startOn } from './time-make.js'

/** How a project is billed: "$90 an hour", "$2,500 fixed", or nothing when no amount was agreed. */
export function billingWords(ctx, project) {
  const { store } = ctx
  const fixed = store.value(project, 'billing') === 'fixed'
  const cents = store.value(project, fixed ? 'price' : 'rate')
  return cents === null ? '' : amount(cents, currencyOf(ctx)) + (fixed ? ' fixed' : ' an hour')
}
/** "3:00 of 40:00 h", or nothing before there is either. */
export function spentWords(ctx, project) {
  const { seconds, budget } = standing(ctx.store, project, ctx.now())
  return seconds === 0 && budget === null ? '' : hours(seconds) + (budget === null ? ' h' : ' of ' + hours(budget) + ' h')
}
/** The same as a state: a colour once most of it is used, and another when it is more. */
export function budgetState(ctx, project) {
  const { seconds, budget } = standing(ctx.store, project, ctx.now())
  if (!budget || seconds < budget * 0.8) return null
  return seconds > budget ? { word: hours(seconds - budget) + ' h over', tone: 'bad' } : { word: hours(budget - seconds) + ' h left', tone: 'warn' }
}

const colours = (ctx, id) => ({
  test: 'project-colour', label: 'Colour of this project',
  now: () => (ctx.store.get(id) || {}).color || null, // as it is in the record: value() would call one without it grey
  usual: () => colourOf(ctx.store, { id }),
  onPick: (color) => ctx.act('Change colour', () => ctx.store.tx('Change colour', (t) => t.update(id, { color }))),
})
/** The mark of a project beside its name; a press on it chooses the colour. For recordPage(). */
export const projectMark = (ctx, project) => ({ text: initials(ctx.store.value(project, 'name')), colour: colourOf(ctx.store, project), label: 'Change its colour', run: (mark) => openColours(ctx, mark, colours(ctx, project.id)) })
/** The same as a field, which says that there is a colour to choose. \u2192 { el, paint() } */
export const colourField = (ctx, projectId) => colourButton(ctx, colours(ctx, projectId))

/** By the hour or at a fixed price, the amount, and the time it may take. \u2192 { el, paint() } */
export function billingFields(ctx, projectId) {
  const { store } = ctx
  const id = () => projectId
  const options = [['hourly', 'By the hour'], ['fixed', 'Fixed price']]
  const buttons = options.map(([one, label]) => h('button', { type: 'button', class: 'pf-seg-btn', test: 'project-' + one, onclick: () => ctx.act('Edit project', () => setBilling(store, projectId, one)) }, label))
  const rate = recordField(ctx, { id, field: 'rate', label: 'Rate per hour', test: 'project-rate', ...moneySmart(ctx) })
  const price = recordField(ctx, { id, field: 'price', label: 'Price', test: 'project-price', ...moneySmart(ctx) })
  const budget = recordField(ctx, { id, field: 'budget', label: 'Time budget', test: 'project-budget', ...budgetSmart(ctx) })
  const old = notice('project-old-rate')
  const fields = [rate, price, budget]
  return {
    el: h('div', { class: 'pf-stack' }, h('div', { class: 'pf-field' }, h('span', { class: 'pf-field-label' }, 'Billed'), h('div', { class: 'pf-seg', role: 'group', 'aria-label': 'Billed' }, buttons)), h('div', { class: 'pf-pair' }, fields.map((one) => one.el)), old.el),
    paint() {
      const project = store.get(projectId)
      const way = store.value(project, 'billing')
      buttons.forEach((el, i) => {
        el.setAttribute('aria-pressed', String(options[i][0] === way))
        el.disabled = ctx.frozen()
      })
      fields.forEach((one) => one.paint())
      rate.el.hidden = way === 'fixed'
      price.el.hidden = way !== 'fixed'
      const now = store.value(project, 'rate')
      const others = way === 'fixed' || now === null ? [] : entriesOf(store, { project: projectId, billable: true }, ctx.now()).filter((one) => one.rate !== now && !(heldAt(ctx, one.id) || {}).firm)
      const words = now === null ? '' : amount(now, currencyOf(ctx)) + ' an hour'
      old.paint(!others.length || ctx.frozen() ? null : { text: hours(others.reduce((sum, one) => sum + one.seconds, 0)) + ' h were entered at another rate than ' + words + ', and keep it.', actions: [{ label: 'Use the new rate\u2026', test: 'project-new-rate', quiet: true, run: () => giveNewRate(ctx, projectId, words) }] })
    },
  }
}

function openTask(ctx, id) {
  const { store } = ctx
  const project = store.value(store.get(id), 'project')
  openFields(ctx, id, {
    test: 'task', title: 'Task',
    fields: [
      { field: 'name', label: 'Name', keep: true, test: 'task-name' },
      { field: 'estimate', label: 'Time it may take', test: 'task-estimate', ...budgetSmart(ctx) },
      recordCheck(ctx, { id: () => id, field: 'billable', label: 'Billable', test: 'task-billable' }),
      recordCheck(ctx, { id: () => id, field: 'archived', label: 'Done', test: 'task-done', what: 'task' }),
    ],
    actions: [
      { label: 'Start timer', icon: 'play', test: 'task-start', run: () => startOn(ctx, { project, task: id }) },
      { label: 'Add time', icon: 'plus', test: 'task-add-time', run: () => newTime(ctx, null, { task: id }) },
    ],
    remove() {
      removeTask(store, id)
      ctx.sayUndo('Task deleted. The time spent on it stays', 'task')
    },
  })
}

/** The tasks of a project, with a line to write the next one. \u2192 { el, paint() } */
export function mountTasks(ctx, projectId) {
  const { store } = ctx
  const sum = h('span', { class: 'pf-group-sum', test: 'tasks-done' })
  const input = h('input', { type: 'text', class: 'pf-input', test: 'task-new', 'aria-label': 'New task', placeholder: 'New task', autocomplete: 'off' })
  const form = h('form', { class: 'tm-new-task', test: 'task-form', onsubmit: (event) => {
    event.preventDefault()
    const name = input.value.trim()
    if (!name) return void input.focus()
    ctx.act('Add task', () => {
      addTask(store, projectId, { name })
      input.value = ''
      input.focus()
    })
  } }, input, h('button', { type: 'submit', class: 'pf-btn', test: 'task-add' }, 'Add'))
  const finish = (id) => ctx.act('Finish task', () => {
    finishTask(store, id, true)
    ctx.sayUndo('Task done', 'task')
  })
  const again = (id) => ctx.act('Open task again', () => finishTask(store, id, false))
  const row = (rec) => {
    const seconds = spent(store).get(rec.id) || 0
    const estimate = store.value(rec, 'estimate')
    const done = store.value(rec, 'archived') === true
    return {
      id: rec.id,
      title: store.value(rec, 'name') || 'No name',
      line: store.value(rec, 'billable') === true ? '' : 'Not billable',
      cells: { used: estimate ? { text: hours(seconds) + ' of ' + hours(estimate * 60) + ' h', part: seconds / (estimate * 60), late: seconds > estimate * 60, colour: colourOf(store, store.get(projectId)) } : seconds ? hours(seconds) + ' h' : '' },
      tick: { on: done, run: () => (done ? again(rec.id) : finish(rec.id)) },
      state: estimate !== null && seconds > estimate * 60 ? { word: hours(seconds - estimate * 60) + ' h over', tone: 'bad' } : null,
      done,
      open: () => openTask(ctx, rec.id),
      act: done || running(store).some((entry) => entry.task === rec.id) ? null : { label: 'Start', run: () => startOn(ctx, { project: projectId, task: rec.id }) },
      menu: () => [
        done ? { label: 'Open again', icon: 'restore', test: 'task-again', run: () => again(rec.id) } : { label: 'Done', icon: 'check', test: 'task-row-done', run: () => finish(rec.id) },
        { label: 'Add time', icon: 'plus', test: 'task-row-add', run: () => newTime(ctx, null, { task: rec.id }) },
        { label: 'Change', icon: 'pen', test: 'task-row-edit', run: () => openTask(ctx, rec.id) },
        { label: 'Delete task', icon: 'trash', danger: true, test: 'task-row-delete', run: () => ctx.act('Delete task', () => {
          removeTask(store, rec.id)
          ctx.sayUndo('Task deleted. The time spent on it stays', 'task')
        }) },
      ],
    }
  }
  const list = createList(ctx, {
    test: 'tasks',
    columns: [{ id: 'title', label: 'Task', sorts: false }, { id: 'used', label: 'Time used', bar: true, sorts: false }, { id: 'state', label: 'State', sorts: false }],
    read() {
      const all = store.children(projectId, 'task').map(row)
      return { groups: [{ id: 'open', rows: all.filter((one) => !one.done) }, { id: 'done', title: 'Done', rows: all.filter((one) => one.done) }] }
    },
    empty: () => ({ text: 'Tasks split the work into parts, each with the time it took. They are not needed to track time.' }),
  })
  return {
    el: h('section', { class: 'tm-part', test: 'project-tasks' }, h('header', { class: 'pf-group-head' }, h('h2', null, 'Tasks'), sum), form, list.el),
    paint() {
      const all = store.children(projectId, 'task')
      const words = all.length ? all.filter((rec) => store.value(rec, 'archived') === true).length + ' of ' + all.length + ' done' : ''
      if (sum.textContent !== words) sum.textContent = words
      form.hidden = ctx.frozen()
      list.paint()
    },
  }
}

const HERE = { place: false, dated: true } // the page says which project it is
/** The time spent on a project, the latest first. \u2192 { el, paint() } */
export function mountProjectTime(ctx, projectId) {
  const { store } = ctx
  const total = h('span', { class: 'pf-group-sum', test: 'project-spent' })
  const about = { type: 'project', id: projectId }
  const start = button('Start timer', { class: 'pf-btn', test: 'project-start', icon: 'play', onclick: () => newTimer(ctx, about) })
  const add = button('Add time', { class: 'pf-btn', test: 'project-add-time', icon: 'plus', onclick: () => newTime(ctx, about) })
  const actions = h('div', { class: 'tm-actions' }, start, add)
  const list = createList(ctx, {
    test: 'project-time',
    read() {
      const all = entriesOf(store, { project: projectId }, ctx.now())
      const odd = oddOnes(ctx, all)
      const done = all.filter((one) => !one.running).reverse()
      return { groups: [runningGroup(ctx, all.filter((one) => one.running), odd, HERE), { id: 'done', rows: done.map((one) => entryRow(ctx, one, odd, HERE)) }] }
    },
    empty: () => ({ text: 'No time on this project yet.' }),
  })
  return {
    el: h('section', { class: 'tm-part', test: 'project-hours' }, h('header', { class: 'pf-group-head' }, h('h2', null, 'Time spent'), total), actions, list.el),
    paint() {
      total.textContent = spentWords(ctx, store.get(projectId))
      actions.hidden = ctx.frozen()
      start.hidden = running(store).some((entry) => entry.project === projectId)
      list.paint()
    },
  }
}
