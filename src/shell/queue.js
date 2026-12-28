// What waits, one thing at a time (docs/PARTS.md, "Pieces"): the first as a card with the button that does it, the others
// below it. The app says what waits, as plain data drawn anew at every paint.
import { button, fill, h, icon } from './dom.js'
import { openMenu } from './listpage.js'
import { emptyBox, stateMark, tile } from './pieces.js'
import { keepPlace } from './rows.js'

const put = (el, text) => {
  if (el.textContent !== text) el.textContent = text
}
const EACH = 6 // so many of the others are shown until somebody asks for more

/**
 * `spec`:
 *   test      names it
 *   title     what stands above
 *   read()    → what waits, the most urgent first: [{ id, title (what it is), text (what to know about it), name and line (what it is
 *             about), mark: { text, colour } as tile() takes it, state: { word, tone }, amount, path or open() (where it is),
 *             act: { label, icon, run }, menu() → rows of a menu }]
 *   empty()   → what emptyBox takes: said when nothing waits
 *   chosen(id)  optional: told which one is on the card, or null, whenever that changes
 * → { el, paint(), pick(id) (put it on the card, and the keyboard on its button), now() → the id on the card or null }
 * "Later" puts it behind the others until the page is opened anew. It stays in the list: nothing that waits is ever hidden.
 */
export function createQueue(ctx, spec) {
  let items = []
  let now = null // what is on the card
  let picked = null
  let later = [] // ids, the last one put off last
  let all = false // whether all the others are shown
  let told

  const heading = h('h2', null, spec.title)
  const many = h('span', { class: 'pf-queue-count', test: spec.test + '-count' })
  const mark = tile()
  const name = h('b', { test: 'queue-name' })
  const line = h('span', { test: 'queue-line' })
  const amount = h('span', { class: 'pf-queue-amount', test: 'queue-amount' })
  const about = h('button', { type: 'button', class: 'pf-queue-about', test: 'queue-open', onclick: () => (now.open ? now.open() : ctx.go(now.path)) }, mark.el, h('span', { class: 'pf-queue-who' }, name, line), amount, icon('right'))
  const title = h('h3', { test: 'queue-title' })
  const text = h('p', { test: 'queue-text' })
  const state = stateMark('queue-state')
  const actIcon = h('span', { class: 'pf-queue-icon' })
  const actWords = h('span')
  // One press does one thing: what is held down or pressed twice must not do the next one as well, which stands there by then
  const act = h('button', { type: 'button', class: 'pf-btn pf-primary', test: 'queue-act', onclick: (event) => {
    if (event.detail < 2) now.act.run()
  }, onkeydown: (event) => {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
  } }, actIcon, actWords)
  const wait = button('Later', { class: 'pf-btn pf-quiet', test: 'queue-later', onclick: () => {
    later = [...later.filter((id) => id !== now.id), now.id]
    picked = null
    paint()
  } })
  const more = button('', { class: 'pf-icon-btn', test: 'queue-more', icon: 'more', label: 'More', 'aria-haspopup': 'menu', onclick: () => openMenu(ctx, more, now.menu()) })
  const card = h('article', { class: 'pf-queue-card', test: 'queue-card' }, about, title, text, state.el, h('div', { class: 'pf-queue-acts' }, act, wait, more))
  const others = h('ul', { class: 'pf-queue-others', test: 'queue-others' })
  const rest = button('', { class: 'pf-btn pf-quiet', test: 'queue-rest', onclick: () => {
    all = true
    paint()
    const row = others.children[EACH]
    if (row) row.querySelector('button').focus()
  } })
  const restWords = h('span')
  rest.append(restWords)
  const none = h('div', { test: spec.test + '-none' })
  const stack = h('div', { class: 'pf-queue-stack' }, card)
  const el = h('section', { class: 'pf-card pf-queue', test: spec.test }, h('header', { class: 'pf-queue-head' }, heading, many), stack, others, rest, none)
  const settle = keepPlace(ctx, el, '.pf-queue-row')
  const rows = new Map()

  function rowOf(item) {
    if (!rows.has(item.id)) {
      let one = item
      const parts = { mark: tile('small'), title: h('span', { class: 'pf-queue-what' }), amount: h('b') }
      const btn = h('button', { type: 'button', test: 'queue-pick', onclick: () => pick(one.id) }, parts.mark.el, parts.title, parts.amount)
      rows.set(item.id, { el: h('li', { class: 'pf-queue-row', test: 'queue-row' }, btn), paint(next) {
        one = next
        btn.setAttribute('data-id', one.id)
        parts.mark.paint(one.mark)
        put(parts.title, [one.title, one.name].filter(Boolean).join(' \u00b7 '))
        put(parts.amount, one.amount || '')
      } })
    }
    rows.get(item.id).paint(item)
    return rows.get(item.id).el
  }
  function pick(id) {
    picked = id
    paint()
    const next = [act, about].find((one) => !one.hidden)
    if (now && now.id === id) next.focus()
  }

  let shownId = null
  let turn = 0
  let drawnNone = ''
  let saidNone = null
  let drawnIcon = ''
  function paint() {
    const got = spec.read()
    later = later.filter((id) => got.some((one) => one.id === id))
    items = [...got.filter((one) => !later.includes(one.id)), ...later.map((id) => got.find((one) => one.id === id))]
    now = items.find((one) => one.id === picked) || items[0] || null
    if (!now) picked = null
    stack.hidden = !now
    put(many, now ? String(items.length) : '')
    many.hidden = !now
    if (now) {
      if (shownId !== now.id) card.setAttribute('data-turn', String((turn += 1) % 2)) // the style sheet lets it come in anew
      card.setAttribute('data-id', now.id)
      stack.setAttribute('data-behind', String(Math.min(2, items.length - 1)))
      mark.paint(now.mark)
      put(name, now.name || '')
      put(line, now.line || '')
      line.hidden = !now.line
      put(amount, now.amount || '')
      about.hidden = !now.name
      put(title, now.title)
      put(text, now.text || '')
      text.hidden = !now.text
      state.paint(now.state || null)
      act.hidden = !now.act || ctx.frozen()
      if (now.act) {
        put(actWords, now.act.label)
        if (drawnIcon !== (now.act.icon || '')) fill(actIcon, now.act.icon && icon((drawnIcon = now.act.icon)))
        if (!now.act.icon) drawnIcon = ''
      }
      wait.hidden = items.length < 2
      more.hidden = !now.menu || ctx.frozen()
    }
    shownId = now ? now.id : null
    const below = items.filter((one) => one !== now)
    const seen = (all ? below : below.slice(0, EACH)).map(rowOf)
    for (const kid of Array.from(others.children)) if (!seen.includes(kid)) kid.remove()
    seen.forEach((row, i) => {
      if (others.children[i] !== row) others.insertBefore(row, others.children[i] || null)
    })
    for (const id of rows.keys()) if (!items.some((one) => one.id === id)) rows.delete(id)
    others.hidden = !seen.length
    rest.hidden = below.length <= seen.length
    put(restWords, 'Show all ' + items.length)
    saidNone = now ? null : spec.empty()
    none.hidden = !!now
    const key = saidNone ? JSON.stringify([saidNone.title, saidNone.text, (saidNone.actions || []).map((one) => one.label), ctx.frozen()]) : ''
    if (key !== drawnNone) {
      drawnNone = key
      fill(none, saidNone && emptyBox({ ...saidNone, actions: ctx.frozen() ? [] : (saidNone.actions || []).map((one, i) => ({ ...one, run: () => saidNone.actions[i].run() })) }))
    }
    settle()
    if (spec.chosen && told !== shownId) spec.chosen((told = shownId))
  }
  return { el, paint, pick, now: () => shownId }
}
