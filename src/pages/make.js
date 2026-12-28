// The windows of Time for what time is booked on: a new project, and a customer, who has no page of their own.
import { addProject } from '../parts/time-actions.js'
import { TYPE_WORDS } from '../core/registry.js'
import { recordCheck } from '../shell/pieces.js'
import { openFields, openForm } from '../shell/forms.js'
import { budgetSmart, customerOptions, customerWord, moneySmart } from './time-common.js'

const nameOf = (ctx, id) => ctx.store.value(ctx.store.get(id), 'name') || 'No name'

/** → the address of the new project, where its work begins. */
export function newProject(ctx, about) {
  const here = about && about.type === 'customer' && ctx.store.get(about.id) ? { id: about.id, label: nameOf(ctx, about.id) } : null
  openForm(ctx, {
    test: 'new-project', title: 'New project', submit: 'Add project',
    fields: [
      { id: 'name', label: 'Name', required: 'What is it called?' },
      { id: 'customer', label: customerWord(), kind: 'pick', value: here, placeholder: 'Choose, or type a new name', none: 'No ' + TYPE_WORDS.customer.one, options: () => customerOptions(ctx), create: (text) => 'New ' + TYPE_WORDS.customer.one + ' \u201c' + text + '\u201d' },
      { id: 'billing', label: 'Billed', kind: 'choice', value: 'hourly', options: [{ id: 'hourly', label: 'By the hour' }, { id: 'fixed', label: 'Fixed price' }] },
      { id: 'rate', label: 'Rate per hour', kind: 'smart', when: (now) => now.billing === 'hourly', ...moneySmart(ctx) },
      { id: 'price', label: 'Price', kind: 'smart', when: (now) => now.billing === 'fixed', ...moneySmart(ctx) },
      { id: 'budget', label: 'Time it may take', kind: 'smart', more: true, ...budgetSmart(ctx) },
    ],
    run({ name, customer, billing, rate, price, budget }) {
      const amounts = billing === 'fixed' ? { price: price ?? null } : { rate: rate ?? null }
      const id = addProject(ctx.store, { name, customer: !customer ? null : customer.create ? { name: customer.create } : customer.id, budget: budget ?? null, ...amounts })
      ctx.sayUndo('Project added', 'project')
      return 'project/' + id
    },
  })
}
export function newCustomer(ctx) {
  openForm(ctx, {
    test: 'new-customer', title: 'New ' + TYPE_WORDS.customer.one, submit: 'Add ' + TYPE_WORDS.customer.one,
    fields: [{ id: 'name', label: 'Name', required: 'What are they called?' }],
    run({ name }) {
      ctx.store.tx('Add customer', (t) => t.create('customer', { name }))
      ctx.sayUndo(customerWord() + ' added', 'customer')
      return 'projects/customers'
    },
  })
}
export function openCustomer(ctx, id) {
  const { store } = ctx
  openFields(ctx, id, {
    test: 'customer', title: customerWord(),
    fields: [{ field: 'name', label: 'Name', keep: true, test: 'customer-name' }, recordCheck(ctx, { id: () => id, field: 'archived', label: 'No longer offered for new projects', test: 'customer-archived', what: 'customer' })],
    actions: [{ label: 'New project', icon: 'plus', test: 'customer-project', run: () => newProject(ctx, { type: 'customer', id }) }],
    remove() {
      store.tx('Delete customer', (t) => t.remove(id))
      ctx.sayUndo(customerWord() + ' deleted. Their projects and the time spent stay', 'customer')
    },
  })
}
