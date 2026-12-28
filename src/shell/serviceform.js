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
  const inputs = service.fields.map((field) => ({ field, input: h('input', { type: field.secret ? 'password' : field.type || 'text', class: 'pf-input', test: 'fm-service-' + field.id, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: field.secret && ready ? 'Leave empty to use the one kept here' : field.placeholder, value: field.secret ? '' : keys[field.id] || '', oninput: () => tell('') }) }))
  const go = h('button', { type: 'submit', class: 'pf-btn pf-primary', test: 'fm-service-go' }, 'Connect')

  async function connect() {
    if (busy) return
    busy = go.disabled = true
    go.textContent = 'Asking ' + service.name + '\u2026'
    tell('')
    const said = await services.connect(id, Object.fromEntries(inputs.map(({ field, input }) => [field.id, input.value])))
    busy = go.disabled = false
    go.textContent = 'Connect'
    if (!said.ok) {
      tell(said.refused ? said.why : 'Nothing is kept yet: ' + said.why + '. Try again when there is a connection.')
      const wrong = inputs.find(({ field }) => field.id === said.field)
      if (wrong && el.isConnected) wrong.input.focus()
      return
    }
    for (const { field, input } of inputs) if (field.secret) input.value = ''
    if (el.isConnected) form.leave()
    form.say(service.name + ' is connected')
  }

  const el = form.frame('service', service.name, [h(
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
  )])
  return { el, refresh: () => {}, focus: (inputs.find(({ input }) => !input.value) || inputs[0]).input, allowed: () => true }
}
