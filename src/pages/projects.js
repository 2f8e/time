// The views of "Projects": those that are worked on, those that are done, and whom they are for.
import { archiveProject } from '../parts/time-actions.js'
import { TYPE_WORDS } from '../core/registry.js'
import { listPage } from '../shell/listpage.js'
import { count, customerOf, customerWord } from './time-common.js'
import { newTimer } from './time-make.js'
import { billingWords, budgetState, spentWords } from './time-work.js'
import { newCustomer, newProject, openCustomer } from './make.js'

const nameOf = (store, rec) => store.value(rec, 'name') || 'No name'
const byName = (store) => (a, b) => nameOf(store, a).toLowerCase().localeCompare(nameOf(store, b).toLowerCase())
const isDone = (store, rec) => store.value(rec, 'archived') === true

function projectRow(ctx, rec) {
  const { store } = ctx
  const customer = customerOf(store, rec)
  const done = isDone(store, rec)
  return {
    id: rec.id, title: nameOf(store, rec), line: customer ? nameOf(store, customer) : '', facts: [billingWords(ctx, rec)], amount: spentWords(ctx, rec), state: done ? null : budgetState(ctx, rec), done, path: 'project/' + rec.id,
    act: done ? { label: 'Open again', run: () => ctx.act('Open project again', () => {
      archiveProject(store, rec.id, false)
      ctx.sayUndo('The project is open again', 'project')
    }) } : { label: 'Start timer', run: () => newTimer(ctx, { type: 'project', id: rec.id }) },
  }
}

export function mountOpen(ctx) {
  const { store } = ctx
  return listPage(ctx, {
    test: 'projects', title: 'Projects',
    action: { label: 'New project', test: 'projects-new', run: () => newProject(ctx) },
    read: () => ({ groups: [{ id: 'all', rows: store.list('project').filter((rec) => !isDone(store, rec)).sort(byName(store)).map((rec) => projectRow(ctx, rec)) }] }),
    empty: () => ({ title: 'No projects', text: 'A project is what time is booked on. It has a rate or a fixed price, and tasks if you like.', actions: [{ label: 'New project', icon: 'plus', test: 'projects-first', run: () => newProject(ctx) }] }),
  })
}
export function mountDone(ctx) {
  const { store } = ctx
  return listPage(ctx, {
    test: 'done', title: 'Done',
    read: () => ({ groups: [{ id: 'all', rows: store.list('project').filter((rec) => isDone(store, rec)).sort(byName(store)).map((rec) => projectRow(ctx, rec)) }] }),
    empty: () => ({ title: 'Nothing is done yet', text: 'A project that is done stands here with its time. It is no longer offered when you add time.', actions: [{ label: 'See the projects', test: 'done-open', run: () => ctx.go('projects/open') }] }),
  })
}
export function mountCustomers(ctx) {
  const { store } = ctx
  const { one, many } = TYPE_WORDS.customer
  return listPage(ctx, {
    test: 'customers', title: customerWord() + 's',
    action: { label: 'New ' + one, test: 'customers-new', run: () => newCustomer(ctx) },
    read() {
      const theirs = (id) => store.list('project', { where: { customer: id } }).filter((rec) => !isDone(store, rec)).length
      return { groups: [{ id: 'all', rows: store.list('customer').sort(byName(store)).map((rec) => ({ id: rec.id, title: nameOf(store, rec), facts: [theirs(rec.id) > 0 && count(theirs(rec.id), 'open project', 'open projects')], done: isDone(store, rec), open: () => openCustomer(ctx, rec.id), act: { label: 'New project', run: () => newProject(ctx, { type: 'customer', id: rec.id }) } })) }] }
    },
    empty: () => ({ title: 'No ' + many, text: 'Projects can be for a ' + one + ', and time can then be added up for each of them.', actions: [{ label: 'New ' + one, icon: 'plus', test: 'customers-first', run: () => newCustomer(ctx) }] }),
  })
}
