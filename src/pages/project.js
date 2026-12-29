// The page of a project: its tasks and the time spent on it, and how it is billed.
import { archiveProject, removeProject } from '../parts/time-actions.js'
import { TYPE_WORDS } from '../core/registry.js'
import { button, h } from '../shell/dom.js'
import { pickButton } from '../shell/picker.js'
import { recordPage } from '../shell/recordpage.js'
import { customerOf, customerOptions, customerWord } from './time-common.js'
import { newTime, newTimer } from './time-make.js'
import { mountBudget } from './time-budget.js'
import { billingFields, billingWords, budgetState, colourField, mountProjectTime, mountTasks, projectMark, spentWords } from './time-work.js'

export function mountProject(ctx, at) {
  const { store } = ctx
  const about = { type: 'project', id: at.id }
  const nameOf = (rec) => store.value(rec, 'name') || 'No name'
  const isDone = (rec) => store.value(rec, 'archived') === true
  const archive = (on) => ctx.act(on ? 'Finish project' : 'Open project again', () => {
    archiveProject(store, at.id, on)
    ctx.sayUndo(on ? 'The project is done' : 'The project is open again', 'project')
  })
  const remove = () => ctx.act('Delete project', () => {
    removeProject(store, at.id)
    ctx.go('projects/open')
    ctx.sayUndo('Project deleted. The time spent stays', 'project')
  })

  function mountDetails() {
    const customer = pickButton(ctx, {
      test: 'project-customer', label: customerWord(), placeholder: 'Choose, or type a new name', none: 'No ' + TYPE_WORDS.customer.one, options: () => customerOptions(ctx), create: (text) => 'New ' + TYPE_WORDS.customer.one + ' \u201c' + text + '\u201d',
      text: () => (customerOf(store, store.get(at.id)) ? nameOf(customerOf(store, store.get(at.id))) : 'No ' + TYPE_WORDS.customer.one),
      onPick: (value) => ctx.act('Change customer', () => store.tx('Change customer', (t) => t.update(at.id, { customer: !value ? null : value.create ? t.create('customer', { name: value.create }) : value.id }))),
    })
    const billing = billingFields(ctx, at.id)
    const colour = colourField(ctx, at.id)
    const done = button('Project is done', { class: 'pf-btn pf-quiet', test: 'project-archive', icon: 'check', onclick: () => archive(true) })
    const gone = button('Delete project', { class: 'pf-btn pf-quiet', test: 'project-delete', icon: 'trash', onclick: remove })
    const end = h('div', { class: 'tm-end' }, done, gone)
    return { el: h('div', { class: 'pf-card pf-stack' }, customer.el, billing.el, colour.el, end), paint() {
      customer.paint()
      colour.paint()
      billing.paint()
      end.hidden = ctx.frozen()
      done.hidden = isDone(store.get(at.id))
    } }
  }
  function mountWork() {
    const parts = [mountBudget(ctx, at.id), mountTasks(ctx, at.id), mountProjectTime(ctx, at.id)]
    return { el: h('div', { class: 'pf-stack' }, parts.map((part) => part.el)), paint: () => parts.forEach((part) => part.paint()) }
  }

  return recordPage(ctx, at, {
    test: 'project-page', what: 'project', name: 'name',
    up: (rec) => (isDone(rec) ? { label: 'Done', path: 'projects/done' } : { label: 'Projects', path: 'projects/open' }),
    mark: (rec) => projectMark(ctx, rec),
    state: (rec) => (isDone(rec) ? { word: 'Done', tone: 'plain' } : budgetState(ctx, rec)),
    facts: (rec) => [{ icon: 'user', text: customerOf(store, rec) ? nameOf(customerOf(store, rec)) : '' }, { icon: 'tag', text: billingWords(ctx, rec) }, { icon: 'clock', text: spentWords(ctx, rec) }],
    next: (rec) => (isDone(rec) ? { text: 'This project is done. It is no longer offered when you add time.', actions: [{ label: 'Open again', test: 'project-again', quiet: true, run: () => archive(false) }] } : null),
    tabs: [
      { id: 'work', label: 'Tasks and time', state: (rec) => (spentWords(ctx, rec) ? { word: spentWords(ctx, rec) } : null), mount: mountWork },
      { id: 'details', label: 'Details', aside: true, state: (rec) => (billingWords(ctx, rec) ? { word: billingWords(ctx, rec) } : null), mount: mountDetails },
    ],
    first: () => 'work',
    menu: (rec) => [
      { label: 'Start timer', icon: 'play', test: 'menu-start', run: () => newTimer(ctx, about) },
      { label: 'Add time', icon: 'plus', test: 'menu-add', run: () => newTime(ctx, about) },
      isDone(rec) ? { label: 'Open again', icon: 'restore', test: 'menu-again', run: () => archive(false) } : { label: 'Project is done', icon: 'check', test: 'menu-done', run: () => archive(true) },
      { label: 'Delete project', icon: 'trash', danger: true, test: 'menu-delete', run: remove },
    ],
  })
}
