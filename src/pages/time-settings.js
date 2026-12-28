// What Time adds to the page "Workspace" of Settings: workspaceTab(timeSettings) of settingspages.js. All of it is kept in
// the file. (A part that other apps use unchanged: time-common.js says what that means.)
import { FORGOTTEN } from '../parts/time-count.js'
import { h } from '../shell/dom.js'
import { act, field, quiet, show, typed } from '../shell/settingspages.js'
import { currencyOf, forgottenAfter, weekStartOf } from './time-common.js'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const USUAL = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF'] // before all others

/** Every currency this browser knows, by code: "USD, US Dollar". */
function currencies(now) {
  const all = Intl.supportedValuesOf ? Intl.supportedValuesOf('currency') : []
  const names = Intl.DisplayNames ? new Intl.DisplayNames('en', { type: 'currency' }) : null
  const nameOf = (code) => {
    try {
      return names && names.of(code) !== code ? code + ', ' + names.of(code) : code
    } catch {
      return code // a file may hold anything
    }
  }
  return Array.from(new Set([...USUAL, ...all, now]), (code) => [code, nameOf(code)])
}

export function timeSettings(ctx, tools) {
  const { store } = ctx
  const set = (label, name, value, words) => act(ctx, tools, label, () => {
    if (store.value(store.get('ws'), name) === value) return false
    store.tx(label, (t) => t.update('ws', { [name]: value }))
    return true
  }, () => words)
  const options = (list) => list.map(([value, label]) => h('option', { value: String(value) }, label))

  const currency = h('select', { class: 'pf-input', test: 'set-currency', onchange: () => set('Change currency', 'currency', currency.value, 'Amounts are in ' + currency.value + ' now. The numbers stay as they are') }, options(currencies(currencyOf(ctx))))
  const week = h('select', { class: 'pf-input', test: 'set-week', onchange: () => set('Change first day of the week', 'weekStart', Number(week.value), 'A week begins on ' + WEEKDAYS[week.value] + ' now') }, options(WEEKDAYS.map((name, i) => [i, name])))
  const limit = h('input', { type: 'text', class: 'pf-input', test: 'set-forgotten', inputmode: 'numeric', autocomplete: 'off', onkeydown: (event) => typed(event), onchange: () => {
    const n = Number(limit.value)
    if (Number.isInteger(n) && n > 0 && n <= 240) set('Change timer', 'timerHours', n, 'You are asked about a timer after ' + n + (n === 1 ? ' hour' : ' hours') + ' now')
    else {
      limit.value = String(forgottenAfter(ctx) / 3600)
      ctx.layers.toast('Write a number of hours from 1 to 240.')
    }
  } })
  const row = (kid, input, value) => ({ kid, draw() {
    input.disabled = ctx.frozen()
    show(input, value())
  } })
  return [
    row(field('Currency', currency), currency, () => currencyOf(ctx)),
    row(field('A week begins on', week), week, () => weekStartOf(ctx)),
    row([field('Ask about a timer after so many hours', limit), quiet('A timer that ran longer was probably forgotten. When you stop it, you are asked when it should have ended. Usually ' + FORGOTTEN / 3600 + ' hours.')], limit, () => forgottenAfter(ctx) / 3600),
  ]
}
