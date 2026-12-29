// The form for a service (src/platform/services.js) on the page "Connections" of Settings: what to do at the service, its
// keys, and where they are kept. connections.js opens it and gives it its frame. The service is asked before anything is kept.
import { APP } from '../parts/app.js'
import { button, h } from './dom.js'

const fine = (text, test) => h('p', { class: 'pf-fm-fine', test }, text)

export function serviceStep(ctx, form, id) {
  const { services } = ctx
  const service = services.list.find((one) => one.id === id)
  const { ready, keys } = services.info(id)
  let busy = false
  const failed = h('p', { class: 'pf-fm-fine pf-fm-failed', test: 'fm-service-error', role: 'alert', hidden: true })
  const tell = (text) => {
    failed.hidden = !text
    failed.textContent = text
  }
  const placeholder = (field) => ((field.secret || service.signIn) && ready ? 'Leave empty to use the one kept here' : field.placeholder)
  const inputs = service.fields.map((field) => ({ field, input: field.options
    ? h('select', { class: 'pf-input', test: 'fm-service-' + field.id, onchange: () => tell('') }, field.options.map((one) => h('option', { value: one.id }, one.label)))
    : h('input', { type: field.secret ? 'password' : field.type || 'text', class: 'pf-input', test: 'fm-service-' + field.id, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: placeholder(field), value: field.secret ? '' : keys[field.id] || '', oninput: () => tell('') }) }))
  for (const { field, input } of inputs) if (field.options) input.value = keys[field.id] || field.options[0].id
  const label = service.signIn ? 'Sign in\u2026' : 'Connect'
  const go = h('button', { type: 'submit', class: 'pf-btn pf-primary', test: 'fm-service-go' }, label)

  /** Ask the service, with the button saying so. → what it said */
  async function asking(at, words, ask) {
    busy = at.disabled = true
    at.textContent = 'Asking ' + service.name + '\u2026'
    tell('')
    const said = await ask()
    busy = at.disabled = false
    at.textContent = words
    if (said.ok) return said
    tell(said.refused ? said.why : 'Nothing is kept yet: ' + said.why + '. Try again when there is a connection.')
    const wrong = inputs.find(({ field }) => field.id === said.field)
    if (wrong && el.isConnected) wrong.input.focus()
    return said
  }
  async function connect() {
    if (busy) return
    const typed = Object.fromEntries(inputs.map(({ field, input }) => [field.id, input.value]))
    const said = await asking(go, label, () => (service.signIn ? services.begin(id, typed) : services.connect(id, typed)))
    if (!said.ok) return
    if (service.signIn) return door(said)
    done()
  }
  function done() {
    for (const { field, input } of inputs) if (field.secret) input.value = ''
    if (el.isConnected) form.leave()
    form.say(service.name + ' is connected')
  }

  /** The second half of a sign-in: its page in another tab, and the address that stands there at the end. */
  function door(begun) {
    const pasted = h('input', { type: 'text', class: 'pf-input', test: 'fm-service-pasted', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'http://\u2026', oninput: () => tell('') })
    const show = button('Open the page of ' + service.name, { class: 'pf-btn', test: 'fm-service-show', icon: 'link', onclick: () => begun.show() })
    const words = 'Finish the sign-in'
    const last = h('button', { type: 'submit', class: 'pf-btn pf-primary', test: 'fm-service-finish' }, words)
    const second = h('form', { class: 'pf-fm-form', test: 'fm-service-door', novalidate: true, onsubmit: async (event) => {
      event.preventDefault()
      if (busy) return
      const said = await asking(last, words, () => begun.finish(pasted.value))
      if (said.ok) done()
      else if (el.isConnected) pasted.focus()
    } },
      h('ol', { class: 'pf-fs-lines pf-fm-steps' }, ['Open the page and sign in there. Allow what it asks for.', service.signIn.note, 'Paste the address here.'].map((line) => h('li', null, line))),
      h('div', { class: 'pf-fm-actions' }, show),
      h('label', { class: 'pf-fm-field' }, h('span', null, 'The address from the browser'), pasted),
      failed,
      h('div', { class: 'pf-fm-actions' }, last, button('Cancel', { class: 'pf-btn pf-quiet', test: 'fm-service-cancel', onclick: () => form.leave() })),
    )
    if (!el.isConnected) return
    first.replaceWith(second)
    show.focus()
  }

  const first = h(
    'form',
    { class: 'pf-fm-form', novalidate: true, onsubmit: (event) => {
      event.preventDefault()
      connect()
    } },
    h('ol', { class: 'pf-fs-lines pf-fm-steps', test: 'fm-service-steps' }, service.steps.map((line) => h('li', null, line))),
    inputs.map(({ field, input }) => h('label', { class: 'pf-fm-field' }, h('span', null, field.label), input, field.note && h('span', { class: 'pf-fm-fine' }, field.note))),
    service.reach && fine(service.reach),
    fine('This is kept in this browser only, never in the file. Other pages opened from this computer\u2019s disk could read it, so give ' + APP.name + ' a key that can do no more than it says here.', 'fm-service-kept'),
    failed,
    h('div', { class: 'pf-fm-actions' }, go, button('Cancel', { class: 'pf-btn pf-quiet', test: 'fm-service-cancel', onclick: () => form.leave() })),
  )
  const el = form.frame('service', service.name, [first])
  return { el, refresh: () => {}, focus: (inputs.find(({ input }) => !input.value) || inputs[0]).input, allowed: () => true }
}
