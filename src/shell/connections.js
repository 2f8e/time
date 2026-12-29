// The page "Connections" of Settings (settingstabs.js): every place this page can save its file to, with what is kept
// for it. The form for one of them takes the place of the list, on the same page: Dropbox, Google Drive, Nextcloud and
// S3 have theirs in filecloud.js, a WebDAV server has it here. Below them stand the services of the app (services.js), by
// what they are for, with their form in serviceform.js. Everything that asks for a sign-in leads here
// (ctx.hooks.openStore), so there is one form for each.
//
// A form is { el, refresh(env), focus, allowed(env), leave() }: allowed() says whether it still applies in a new state
// of the file, leave() (optional) ends what it waits for. It gets `form`:
//   frame(name, title, kids)   its frame, with the way back
//   leave()                    back to the list
//   say(text)                  a toast
//   saveFirst()                before another workspace takes the tab: save what can be saved
import { APP } from '../parts/app.js'
import { button, fill, h } from './dom.js'
import { fileBar } from './filebar.js'
import { cloudStep } from './filecloud.js'
import { serviceStep } from './serviceform.js'
import { errorWords, fileWords, isAtHome, leftBehind, placeName, secondName, secondWords, unsavedFate } from './filewords.js'

const fine = (text, test) => h('p', { class: 'pf-fm-fine', test }, text)

function serverStep(ctx, form) {
  const file = ctx.planfile.file
  const bar = fileBar(ctx)
  let busy = false
  let more = '' // what else can be done after a refusal: 'open' or 'create'
  const edited = () => told('', '') // what was said was about what stood here before
  const info = file.server
  const address = h('input', { type: 'url', class: 'pf-input', test: 'fm-server-address', placeholder: 'https://cloud.example/plans/' + APP.file + '.html', autocomplete: 'off', spellcheck: 'false', value: (info.at && !info.at.own && info.at.address) || info.address, oninput: edited })
  const user = h('input', { type: 'text', class: 'pf-input', test: 'fm-server-user', autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false', oninput: edited })
  const password = h('input', { type: 'password', class: 'pf-input', test: 'fm-server-password', autocomplete: 'current-password', oninput: edited })
  const labelled = (label, input) => h('label', { class: 'pf-fm-field' }, h('span', null, label), input)
  const failed = h('p', { class: 'pf-fm-fine pf-fm-failed', test: 'fm-server-error', role: 'alert', hidden: true })
  const left = fine('', 'fm-left-behind')
  const go = h('button', { type: 'submit', class: 'pf-btn pf-primary', test: 'fm-server-go' }, 'Connect')
  const other = button('Open that workspace instead', { class: 'pf-btn', test: 'fm-server-open', onclick: () => connect('open') })
  const make = button('Put this workspace there', { class: 'pf-btn', test: 'fm-server-create', onclick: () => connect('create') })
  const own = h(
    'div',
    { class: 'pf-fm-own', test: 'fm-server-own' },
    fine('This page came from ' + info.host + ', which can store it. Every change then goes into the file there.'),
    button('Save to ' + info.host, { class: 'pf-btn pf-primary', test: 'fm-server-own-go', onclick: () => {
      form.leave()
      bar.run('server')
    } }),
  )

  function told(text, next) {
    more = next
    failed.hidden = !text
    failed.textContent = text
    show(bar.env())
  }
  function show(now) {
    own.hidden = !now.server.offer || !!(now.server.at && now.server.at.own)
    other.hidden = more !== 'open'
    make.hidden = more !== 'create'
    const behind = more === 'open' ? leftBehind(now) : ''
    left.hidden = !behind
    if (left.textContent !== behind) left.textContent = behind
    for (const el of [go, other, make]) el.disabled = busy
    go.textContent = busy ? 'Connecting\u2026' : 'Connect'
  }

  async function connect(how) {
    if (busy) return
    busy = true
    told('', '')
    try {
      if (how === 'open') form.saveFirst()
      const st = await file.connectServer({ address: address.value, user: user.value, password: password.value, how })
      busy = false
      password.value = ''
      if (st.state !== 'linked') return told(errorWords(st.error, 'server') || 'The server did not take the file.', '')
      if (el.isConnected) form.leave()
      form.say((how === 'open' ? 'Opened ' : 'Every change is now saved into ') + fileWords(placeName(st.fileName, file.server)) + (how === 'open' ? '. This page now shows what it holds.' : ''))
    } catch (err) {
      busy = false
      told(errorWords(err, 'server') || (err && err.message) || 'That did not work.', err && err.code === 'E_DIFFERENT_DOC' ? 'open' : err && err.code === 'E_SERVER_GONE' && how === 'link' ? 'create' : '')
    }
  }

  const fields = h(
    'form',
    {
      class: 'pf-fm-form',
      novalidate: true,
      onsubmit: (event) => {
        event.preventDefault()
        connect('link')
      },
    },
    fine('Give the address of a ' + APP.name + ' file on a WebDAV server. The user name and the password are used until this page is closed and are not kept anywhere.'),
    labelled('Address of the file', address),
    labelled('User name, if the server asks for one', user),
    labelled('Password', password),
    failed,
    left,
    h('div', { class: 'pf-fm-actions' }, go, other, make),
  )
  const el = form.frame('server', 'WebDAV server', [own, fields])
  return { el, refresh: show, focus: info.offer && !info.at ? own.querySelector('button') : address, allowed: (now) => !now.frozen && now.state !== 'readonly-newer' }
}

export function connectionsPage(ctx, tools) {
  const { file } = ctx.planfile
  const bar = fileBar(ctx)
  const list = h('ul', { class: 'pf-fs-list', test: 'set-services' })
  const note = h('p', { class: 'pf-fs-text pf-fs-dim pf-set-note' }, '\u201cForget\u201d takes the keys and the sign-in out of this browser. Files in the storage stay as they are.')
  const { services } = ctx
  const groups = Array.from(new Set(services.list.map((one) => one.group))).map((name) => {
    const own = services.list.filter((one) => one.group === name)
    const rows = h('ul', { class: 'pf-fs-list' })
    return { own, rows, el: h('section', { test: 'set-group', 'data-group': name }, h('h3', { class: 'pf-set-head' }, name), h('p', { class: 'pf-fs-text pf-fs-dim pf-set-note' }, own[0].purpose), rows) }
  })
  const all = h('div', null, h('p', { class: 'pf-fs-text pf-fs-dim pf-set-note' }, 'Where this page can save its file, so that your other devices see the same work.'), list, note, groups.map((one) => one.el))
  const box = h('div', { test: 'connections-page' }, all)
  let forgetting = '' // the service whose "Forget" was pressed once
  let step = null // the form that is open
  let stepId = ''
  let offEscape = null

  function row({ id, name }) {
    const { at } = file.server
    const cloud = id !== 'webdav'
    const used = !!at && (cloud ? at.cloud === id : !at.cloud)
    const two = file.second
    const beside = !!two && two.cloud === id // the page saves there as well
    const { state } = file.status
    const free = cloud && !two && !used && !isAtHome(bar.env()) && (state === 'linked' || state === 'error') // it could be the second place; beside the file on this computer every storage is
    const { known, signedIn } = cloud ? file.cloud.info(id) : {}
    const sub = beside ? secondWords(two, ctx.now()) : used ? 'This page saves there now' + (cloud ? '' : ': ' + at.host) + (two ? ', before the second place' : '') : signedIn ? 'Signed in' : known ? 'Its keys are kept, without a sign-in' : 'Not connected'
    const sure = forgetting === id
    const go = used || beside ? 'Manage\u2026' : signedIn ? 'Choose file\u2026' : 'Connect\u2026'
    return h(
      'li',
      { class: 'pf-fs-item', id },
      h('div', { class: 'pf-fs-item-main' }, h('div', { class: 'pf-fs-item-title' }, name), h('div', { class: 'pf-fs-item-sub', test: 'set-service-state' }, sub)),
      h('div', { class: 'pf-set-buttons' }, known && !used && !beside && button(sure ? 'Forget for good' : 'Forget', { class: sure ? 'pf-btn pf-fm-danger' : 'pf-btn', test: 'set-forget', label: (sure ? 'Forget for good: ' : 'Forget ') + name, onclick: () => {
        if (sure) file.cloud.forget(id)
        forgetting = sure ? '' : id
        tools.redraw()
      } }), beside && button('Stop', { class: 'pf-btn', test: 'set-second-stop', label: 'Stop saving into ' + secondName(two) + ' as well', onclick: () => {
        file.leaveSecond()
        form.say('No longer saved into ' + fileWords(secondName(two)) + '. The file there stays as it is')
        tools.redraw()
      } }), free && button('Also save here\u2026', { class: 'pf-btn', test: 'set-second', label: 'Also save into ' + name + '\u2026', onclick: () => enter(id, true) }), button(go, { class: 'pf-btn', test: 'set-connect', label: go + ' ' + name, disabled: ctx.frozen() || file.status.state === 'readonly-newer', onclick: () => enter(id) })),
    )
  }

  function serviceRow({ id, name, group, about, says }) {
    const { ready, keys } = services.info(id)
    const sure = forgetting === id
    const go = ready ? 'Change\u2026' : 'Connect\u2026'
    const other = ready && services.of(group).id !== id && services.of(group) // of several, one is used
    return h(
      'li',
      { class: 'pf-fs-item', id },
      h('div', { class: 'pf-fs-item-main' }, h('div', { class: 'pf-fs-item-title' }, name), h('div', { class: 'pf-fs-item-sub', test: 'set-service-state' }, other ? 'Connected, but ' + other.name + ' is used' : ready ? (says ? says(keys) : 'Connected') : about)),
      h('div', { class: 'pf-set-buttons' }, other && button('Use this one', { class: 'pf-btn', test: 'set-use', label: 'Use ' + name, onclick: () => {
        services.use(id)
        form.say(name + ' is used from now on')
        tools.redraw()
      } }), ready && button(sure ? 'Forget for good' : 'Forget', { class: sure ? 'pf-btn pf-fm-danger' : 'pf-btn', test: 'set-forget', label: (sure ? 'Forget for good: ' : 'Forget ') + name, onclick: () => {
        forgetting = sure ? '' : id
        if (sure) services.forget(id)
        tools.redraw()
      } }), button(go, { class: 'pf-btn', test: 'set-connect', label: go + ' ' + name, onclick: () => enter(id) })),
    )
  }

  const form = {
    frame: (name, title, kids) => h('div', { class: 'pf-fm-step pf-set-step', test: 'fm-step', 'data-step': name }, h('div', { class: 'pf-fm-step-head' }, button('', { class: 'pf-icon-btn', test: 'fm-back', icon: 'left', label: 'Back to all connections', onclick: () => leave() }), h('h4', { class: 'pf-fm-step-title' }, title)), kids),
    leave: () => leave(),
    say: (text) => ctx.layers.toast(text, { key: 'file-done' }),
    saveFirst() {
      if (unsavedFate(bar.env()) === 'save') file.saveNow().catch(() => {})
    },
  }

  /** Only the services of one group, to choose among them. A page that needs one leads here. */
  function groupStep(name) {
    const { own } = groups.find((one) => one.el.dataset.group === name)
    const rows = h('ul', { class: 'pf-fs-list' })
    const el = form.frame('group', name, [h('p', { class: 'pf-fs-text pf-fs-dim pf-set-note' }, own[0].purpose), rows])
    return { el, refresh: () => fill(rows, own.map(serviceRow)), get focus() {
      return rows.querySelector('[data-test="set-connect"]')
    }, allowed: () => true }
  }

  /** Put the form for one storage or service, or the choice among a group (by its name), in the place of the list. */
  function enter(id, second) {
    drop()
    forgetting = ''
    stepId = id
    step = groups.some((one) => one.el.dataset.group === id) ? groupStep(id) : services.list.some((one) => one.id === id) ? serviceStep(ctx, form, id) : id === 'webdav' ? serverStep(ctx, form) : cloudStep(ctx, form, id, second === true)
    offEscape = ctx.layers.onEscape(() => leave()) // Escape leaves the form; the next one closes the window
    all.hidden = true
    box.append(step.el)
    step.refresh(bar.env())
    step.focus.focus()
  }

  /** Take the form away, and end what it waited for. */
  function drop() {
    if (!step) return
    offEscape()
    if (step.leave) step.leave()
    step.el.remove()
    step = null
    all.hidden = false
  }

  /** Back to the list, at the storage whose form it was. */
  function leave() {
    drop()
    tools.redraw()
    const back = all.querySelector('[data-id="' + stepId + '"] [data-test="set-connect"]')
    if (back && !back.disabled) back.focus()
    else tools.home()
  }

  return {
    kids: box,
    draw() {
      const now = bar.env()
      if (step && step.allowed(now)) return step.refresh(now)
      drop() // the state of the file changed under the form: it no longer applies
      fill(list, [...file.cloud.services, { id: 'webdav', name: 'WebDAV server' }].map(row))
      for (const one of groups) fill(one.rows, one.own.map(serviceRow))
    },
    hide: drop,
    go: enter,
  }
}
