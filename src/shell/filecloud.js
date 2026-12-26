// The form that saves into Dropbox, Google Drive, Nextcloud or an S3 bucket (docs/DECISIONS.md 44 and 46). One page at
// a time:
//   keys       the keys of the app the person registered there, with what to do to get them
//   fields     Nextcloud and S3: where the files are, and the password or the key for them
//   code       the sign-in: Dropbox shows a code to paste here; Google wants the code shown here
//   files      the files Planfile may see: go on in one of them, or put this workspace there as a new file
//   discard    one of them, about to be deleted: what it holds, and the question
//   standing   the second place (docs/DECISIONS.md 57): how it stands, and what can be done about it
//
// connections.js opens it, on the page "Connections" of Settings, and gives it its frame. `file.cloud` is the engine's side (src/platform/cloud.js).
import { APP } from '../parts/app.js'
import { button, h } from './dom.js'
import { fileBar } from './filebar.js'
import { ago, closedName, countMine, errorWords, fileWords, isAtHome, leftBehind, placeName, secondName, secondWords, staleWords } from './filewords.js'
import { clip } from './text.js'

// `lines` are the directions. A line that is done on a page of its own is [what to do there, that page for cloud.visit(), the details].
const SETUP = {
  dropbox: {
    where: 'dropbox.com/developers/apps',
    lines: ['Choose \u201cCreate app\u201d, then \u201cScoped access\u201d and \u201cApp folder\u201d, and give it a name.', 'On the Permissions tab turn on files.metadata.read, files.content.read and files.content.write, and press Submit.', 'Copy the App key from the Settings tab. The App secret is not needed.'],
    key: 'App key',
    reach: APP.name + ' can then use one folder in your Dropbox: Apps, and in it the folder with the name of your app.',
  },
  drive: {
    where: 'console.cloud.google.com. Every step opens the page it is done on',
    lines: [
      ['Make a project', 'project', 'Any name will do. On the pages that follow, look at the top that this project is the one chosen.'],
      ['Turn on the Google Drive API', 'api', 'Press \u201cEnable\u201d.'],
      ['Set up the consent screen', 'consent', 'Press \u201cGet started\u201d. Give a name for the app and your e-mail address, choose \u201cExternal\u201d, and go on to \u201cCreate\u201d.'],
      ['Add the permission', 'scopes', 'Press \u201cAdd or remove scopes\u201d, tick the one that ends in /auth/drive.file, then \u201cUpdate\u201d and \u201cSave\u201d.'],
      ['Publish the app', 'audience', 'Press \u201cPublish app\u201d. Your files stay private. An app left in testing wants a new sign-in every 7 days, and lets in only the test users you add on that page.'],
      ['Make the client', 'clients', 'Press \u201cCreate client\u201d and choose the type \u201cTVs and Limited Input devices\u201d. Copy the client ID and the client secret right away: Google shows the whole secret only this once.'],
    ],
    again: ['Publish the app', 'audience', 'Does Google ask for this every 7 days? Then your app there is still in testing. Press \u201cPublish app\u201d on this page, then sign in here once more:'],
    key: 'Client ID',
    reach: APP.name + ' can then use the files it made in your Google Drive, and no others.',
  },
  nextcloud: {
    lines: ['Make an app password: in the settings of your Nextcloud, under Security.', 'Your Nextcloud has to let this page in (CORS). As a rule it does not: the README of ' + APP.name + ' has what to set.'],
    fields: [['address', 'Address of your Nextcloud, or of a folder in it', 'https://cloud.example'], ['key', 'User name', ''], ['secret', 'App password', '']],
  },
  s3: {
    lines: ['Make a bucket, and a key that may list, read and write in that bucket only, and delete if you want to remove files from here.', 'The bucket has to let this page in (CORS). The README of ' + APP.name + ' has the rule to paste.'],
    fields: [['address', 'Address of the storage', 'https://s3.eu-central-1.amazonaws.com'], ['bucket', 'Bucket, or bucket/folder', ''], ['region', 'Region', 'us-east-1'], ['key', 'Access key ID', ''], ['secret', 'Secret access key', '']],
  },
}

/** What becomes of a file that is deleted there. */
const FATE = {
  dropbox: 'Dropbox keeps deleted files for a while, as a rule 30 days.',
  drive: 'It goes to the trash of Google Drive, which keeps it for 30 days.',
  nextcloud: 'Nextcloud keeps it among its deleted files for a while, unless that is switched off there.',
  s3: 'It cannot be brought back, unless the bucket keeps older versions.',
}

/**
 * The form for the service `id`; `form` is what connections.js gives every form, and says what it wants back. `second`:
 * the file is to be the second place, beside the one the page saves into.
 */
export function cloudStep(ctx, form, id, second) {
  const file = ctx.planfile.file
  const isSecond = () => !!file.second && file.second.cloud === id
  // The file on this computer is the main place, always (docs/DECISIONS.md 58): a storage is only ever beside it.
  const home = () => isAtHome(fileBar(ctx).env())
  let beside = second || isSecond() || home()
  const fine = (text, test) => h('p', { class: 'pf-fm-fine', test }, text)
  const body = h('div', { class: 'pf-fm-form' })
  const service = file.cloud.services.find((s) => s.id === id)
  const el = form.frame('cloud', beside && !home() ? service.name + ', the second place' : service.name, [body])
  let alone = false // the person goes on without a file on this computer
  let turn = null // ends whatever the page before this one was still waiting for
  let shows = '' // what the page `standing` says now; '' while another page is up

  /** Where the caret goes: the first page of the directions, the first field that is still empty, else the first control. */
  const start = () => body.querySelector('.pf-fm-steps button') || [...body.querySelectorAll('.pf-input')].find((el) => !el.value) || body.querySelector('input:not([data-test="fm-cloud-name"]), button') // a name that is filled in does not call up the keyboard

  /** Put a page up. The page before it stops waiting. */
  function page(...kids) {
    if (turn) turn.abort()
    turn = new AbortController()
    shows = ''
    body.replaceChildren(...kids.filter(Boolean))
    if (el.isConnected) {
      const first = start()
      if (first) first.focus()
    }
    return turn.signal
  }

  const failure = () => h('p', { class: 'pf-fm-fine pf-fm-failed', test: 'fm-cloud-error', role: 'alert', hidden: true })
  function tell(failed, err) {
    failed.textContent = err ? errorWords(err, 'cloud') || (err.message ? String(err.message) : 'That did not work.') : ''
    failed.hidden = !err
  }
  const visit = (words, to) => button(words, { class: 'pf-dlg-link', test: 'fm-cloud-visit', id: to, onclick: () => file.cloud.visit(to) })
  const steps = (lines) => h('ol', { class: 'pf-fs-lines pf-fm-steps', test: 'fm-cloud-steps' }, lines.map((line) => h('li', null, Array.isArray(line) ? [visit(line[0], line[1]), h('div', null, line[2])] : line)))
  const field = (label, input) => h('label', { class: 'pf-fm-field' }, h('span', null, label), input)
  const actions = (...kids) => h('div', { class: 'pf-fm-actions' }, kids.filter(Boolean))

  // ---- the file on this computer comes first ----

  /** Is there a file on this computer that this browser could save into, and does not yet? */
  function comesFirst() {
    const now = fileBar(ctx).env()
    return !alone && now.canPick && !now.server.at && (now.state === 'unlinked' || now.state === 'needs-permission')
  }

  function first() {
    const failed = failure()
    const paused = file.status.state === 'needs-permission'
    const go = button(paused ? 'Allow saving' : 'Connect file', { class: 'pf-btn pf-primary', test: 'fm-first-go', onclick: async () => {
      if (go.disabled) return
      go.disabled = true
      tell(failed, null)
      try {
        const st = paused ? await file.reconnect() : await file.pickAndLink()
        if (signal.aborted) return
        if (st.state === 'linked' || st.state === 'error') return enter()
        tell(failed, { message: 'The browser was not given permission to save into the file.' })
      } catch (error) {
        if (signal.aborted) return
        const said = errorWords(error, paused ? 'allow' : 'connect')
        if (said !== null) tell(failed, { message: said || String(error.message) }) // null: the picker was closed
      }
      go.disabled = false
    } })
    const signal = page(
      fine(paused ? 'The browser wants your OK to save into the file on this computer. That comes first: ' + service.name + ' is then kept in step with it.' : 'Connect this page to its file on this computer first: choose the file you opened. Every change goes into it, with or without a network, and ' + service.name + ' is kept in step with it.', 'fm-first'),
      failed,
      actions(go, button('Go on without it', { class: 'pf-btn', test: 'fm-first-skip', onclick: () => {
        alone = true
        enter()
      } })),
    )
  }

  // ---- the keys ----

  function keys(err) {
    if (service.direct) return fields(err)
    const words = SETUP[id]
    const ready = file.cloud.info(id).ready && !(err && err.info && err.info.keys) // keys the service does not take are as good as none
    const secret = service.fields.includes('secret')
    const key = h('input', { type: 'text', class: 'pf-input', test: 'fm-cloud-key', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: ready ? 'Leave empty to use the one kept here' : '' })
    const hidden = h('input', { type: 'password', class: 'pf-input', test: 'fm-cloud-secret', autocomplete: 'off', placeholder: ready ? 'Leave empty to use the one kept here' : '' })
    const failed = failure()
    const go = h('button', { type: 'submit', class: 'pf-btn pf-primary', test: 'fm-cloud-begin' }, 'Sign in to ' + service.name)
    const start = async () => {
      if (go.disabled) return
      go.disabled = true
      tell(failed, null)
      try {
        const begun = await file.cloud.begin(id, { key: key.value, secret: hidden.value })
        if (el.isConnected && go.isConnected) code(begun)
      } catch (error) {
        tell(failed, error)
      }
      go.disabled = false
    }
    page(
      h('form', { class: 'pf-fm-form', novalidate: true, onsubmit: (event) => {
        event.preventDefault()
        start()
      } },
      ready ? null : fine(service.name + ' wants an app of your own for this. You make it once, at ' + words.where + ':'),
      ready ? fine('The keys of your app are still kept here: leave ' + (secret ? 'both fields' : 'the field') + ' empty and sign in.') : steps(words.lines),
      ready && words.again ? h('div', { class: 'pf-fm-fine' }, words.again[2], h('div', null, visit(words.again[0], words.again[1]))) : null,
      field(words.key, key),
      secret ? field('Client secret', hidden) : null,
      fine(words.reach + ' The keys and the sign-in are kept in this browser, where other pages opened from this computer\u2019s disk could read them. They are never written into the file.'),
      failed,
      actions(go)),
    )
    if (err) {
      tell(failed, err)
      failed.scrollIntoView({ block: 'nearest' }) // the directions above it can be longer than the screen
    }
  }

  // ---- where the files are ----

  function fields(err) {
    const { app, ready } = file.cloud.info(id)
    const words = SETUP[id]
    const inputs = words.fields.map(([name, label, hint]) => {
      const input = h('input', { type: name === 'secret' ? 'password' : 'text', class: 'pf-input', test: 'fm-cloud-' + name, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: hint, value: app[name] || '' })
      return { name, label, input }
    })
    const keep = h('input', { type: 'checkbox', test: 'fm-cloud-keep' })
    const failed = failure()
    const go = h('button', { type: 'submit', class: 'pf-btn pf-primary', test: 'fm-cloud-begin' }, 'Connect')
    const connect = async () => {
      if (go.disabled) return
      go.disabled = true
      tell(failed, null)
      try {
        const given = Object.fromEntries(inputs.map(({ name, input }) => [name, input.value]))
        const begun = await file.cloud.begin(id, { ...given, keep: keep.checked })
        await begun.finish('', signal)
        if (!signal.aborted) await arrived()
      } catch (error) {
        if (!signal.aborted) tell(failed, error && error.code === 'E_SERVER_DOWN' ? { message: service.name + ' could not be reached. Check the address. If it is right, it does not let this page in yet: that is its CORS setting.' } : error)
      }
      go.disabled = false
    }
    const signal = page(
      h('form', { class: 'pf-fm-form', novalidate: true, onsubmit: (event) => {
        event.preventDefault()
        connect()
      } },
      ready ? null : steps(words.lines),
      inputs.map(({ label, input }) => field(label, input)),
      h('label', { class: 'pf-check' }, keep, h('span', null, 'Keep the ' + (id === 's3' ? 'secret key' : 'password') + ' in this browser')),
      fine('Kept, this page connects by itself the next time, but other pages opened from this computer\u2019s disk could read it. Otherwise you are asked again after a reload. It is never written into the file.'),
      failed,
      actions(go)),
    )
    if (err) tell(failed, err)
  }

  // ---- the code ----

  function code(begun) {
    const failed = failure()
    const show = button('Open the ' + (id === 'drive' ? 'Google' : 'Dropbox') + ' page', { class: 'pf-btn pf-primary', test: 'fm-cloud-show', onclick: () => begun.show() })
    const back = button('Start again', { class: 'pf-btn', test: 'fm-cloud-again', onclick: () => keys() })
    if (begun.code) {
      const signal = page(
        fine('Open the page, enter this code there and allow the access. This page notices by itself.'),
        h('p', { class: 'pf-fm-code', test: 'fm-cloud-code' }, begun.code),
        fine('Google\u2019s page is google.com/device. Waiting for your answer there\u2026'),
        actions(show, back),
      )
      begun.finish('', signal).then(() => arrived(), (err) => {
        if (!signal.aborted) keys(err)
      })
      return
    }
    const pasted = h('input', { type: 'text', class: 'pf-input', test: 'fm-cloud-paste', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' })
    const go = h('button', { type: 'submit', class: 'pf-btn', test: 'fm-cloud-finish' }, 'Finish')
    const finish = async () => {
      if (go.disabled || !pasted.value.trim()) return
      go.disabled = true
      tell(failed, null)
      try {
        await begun.finish(pasted.value, signal)
        await arrived()
      } catch (err) {
        if (!signal.aborted) tell(failed, err)
      }
      go.disabled = false
    }
    const signal = page(
      h('form', { class: 'pf-fm-form', novalidate: true, onsubmit: (event) => {
        event.preventDefault()
        finish()
      } },
      fine('Open the page and allow the access. Dropbox then shows a code: paste it here.'),
      actions(show),
      field('Code from Dropbox', pasted),
      failed,
      actions(go, back)),
    )
  }

  /** Signed in. A file that was waiting for it goes on; else the person picks one. */
  async function arrived() {
    if (isSecond()) {
      await file.retrySecond()
      return file.second.state === 'saved' ? doneSecond() : standing()
    }
    const { at } = file.server
    if (!at || at.cloud !== id || file.status.state !== 'needs-permission') return files()
    try {
      await file.reconnect()
    } catch (err) {
      if (!err || err.code !== 'E_DIFFERENT_DOC') return files(err)
      await file.retryCloud() // an empty page that goes back to the workspace it had opened
    }
    if (file.status.state === 'linked') done('Every change is now saved into ')
    else files(file.status.error)
  }

  function done(words, more) {
    if (el.isConnected) form.leave()
    form.say(words + fileWords(placeName(file.status.fileName, file.server)) + (more || ''))
  }

  function doneSecond() {
    if (el.isConnected) form.leave()
    form.say('Every change is now also saved into ' + fileWords(secondName(file.second)))
  }

  // ---- the second place ----

  const why = (error) => (error.code === 'E_STALE' ? { message: staleWords(error.info) } : error)
  const OLD = { merge: ['fm-second-merge', 'Bring them back'], delete: ['fm-second-delete', 'Delete them'] }
  const oldFate = '\u201cBring them back\u201d puts them on the ' + APP.place + ' again. \u201cDelete them\u201d removes them from the file and from every device that saves into it. Either way everything else in the file is merged, and what it holds now is kept under History, in the snapshots.'

  /** It is connected already: how it stands. Drawn again when that changes, and only then: a button keeps its focus. */
  function standing() {
    const now = file.second
    const failed = failure()
    const stale = !!now.error && now.error.code === 'E_STALE'
    let working = false
    const again = async (old) => {
      if (working) return
      working = true
      await file.retrySecond({ old })
      if (signal.aborted || !isSecond()) return
      if (file.second.state === 'saved') doneSecond()
      else standing()
    }
    const signal = page(
      fine(fileWords(secondName(now)) + ': ' + secondWords(now, ctx.now()) + '.', 'fm-second-state'),
      failed,
      stale ? fine(oldFate) : null,
      actions(
        stale ? Object.keys(OLD).map((old) => button(OLD[old][1], { class: 'pf-btn', test: OLD[old][0], onclick: () => again(old) })) : button(now.error ? 'Try again' : 'Save there now', { class: 'pf-btn pf-primary', test: 'fm-second-again', onclick: () => again() }),
        button('Use another file\u2026', { class: 'pf-btn', test: 'fm-second-other', onclick: () => files() }),
      ),
    )
    shows = now.state + (now.error ? now.error.code : '')
    if (now.error) tell(failed, why(now.error))
  }

  // ---- the files ----

  async function files(err) {
    const failed = failure()
    const list = h('ul', { class: 'pf-fs-list', test: 'fm-cloud-files', hidden: true })
    const what = fine('Looking for ' + APP.name + ' files\u2026')
    const name = h('input', { class: 'pf-input', type: 'text', test: 'fm-cloud-name', maxlength: '90', autocomplete: 'off', spellcheck: 'false', value: baseName(), onkeydown: (e) => {
      if (e.key === 'Enter' && !e.isComposing) connect({ how: 'create' })
    } })
    const named = field('Name for a new file', name)
    const make = button(beside ? 'Also save into a new file there' : 'Put this workspace there as a new file', { class: 'pf-btn pf-primary', test: 'fm-cloud-create', onclick: () => connect({ how: 'create' }) })
    const out = button('Sign out', { class: 'pf-btn', test: 'fm-cloud-signout', onclick: () => {
      file.cloud.signOut(id)
      form.leave()
    } })
    const left = fine('', 'fm-left-behind')
    left.hidden = true
    const takesIn = () => home() && file.blank && !(file.server.at && file.server.at.own) // nothing was made in the file on this computer yet: it can take that workspace in
    const other = button('', { class: 'pf-btn', test: 'fm-cloud-open', hidden: true, onclick: () => connect({ how: 'open', file: chosen.file }) })
    const risk = fine(APP.name + ' can still use it: it reads the file before and after every save, and merges what another device saved. A change can still be lost: when two devices save in the same moment, and the page whose save was overwritten is closed or left in the background before it looks again, a few seconds later.', 'fm-cloud-risk')
    risk.hidden = true
    const anyway = button('Use it anyway', { class: 'pf-btn', test: 'fm-cloud-anyway', hidden: true, onclick: () => connect({ ...chosen, anyway: true }) })
    /** The one question that is open while the storage turned out to be careless: use it anyway? Nothing else is offered. */
    function ask(on) {
      if (anyway.hidden !== on) return
      anyway.hidden = risk.hidden = !on
      what.hidden = make.hidden = named.hidden = on
      list.hidden = on || !list.firstChild
      ;(on ? anyway : make).focus()
    }
    const stale = fine(oldFate)
    const olds = Object.keys(OLD).map((old) => button(OLD[old][1], { class: 'pf-btn', test: OLD[old][0], hidden: true, onclick: () => connect({ ...chosen, old }) }))
    stale.hidden = true
    let chosen = null // what was tried last, for the buttons that try it in another way
    let working = false

    async function connect({ how, file: picked, anyway: sure, old }) {
      if (working) return
      working = true
      chosen = { how, file: picked }
      other.hidden = left.hidden = stale.hidden = true
      olds.forEach((el) => (el.hidden = true))
      tell(failed, null)
      try {
        if (how === 'open') form.saveFirst()
        const wanted = how === 'create' ? await newName() : ''
        if (wanted === null) {
          working = false
          return name.focus()
        }
        if (beside && how !== 'open') {
          await file.connectSecond({ service: id, how, file: picked, name: wanted, anyway: sure, old })
          return doneSecond()
        }
        const st = await file.connectCloud({ service: id, how, file: picked, name: wanted, anyway: sure, home: how === 'open' && takesIn() })
        if (st.state === 'linked' && isSecond()) done('Opened the workspace. Every change is saved into ', ' first, and then into ' + service.name)
        else if (st.state === 'linked') done(how === 'open' ? 'Opened ' : 'Every change is now saved into ', how === 'open' ? '. This page now shows what it holds.' : '')
        else {
          ask(false)
          tell(failed, st.error || { message: 'The file was not taken.' })
        }
      } catch (error) {
        if (error && error.code === 'E_DIFFERENT_DOC' && (!beside || home())) {
          other.textContent = takesIn() ? 'Open that workspace in ' + fileWords(file.status.fileName) : 'Open that workspace instead'
          left.textContent = leftBehind(fileBar(ctx).env())
          left.hidden = !left.textContent
          other.hidden = false
        }
        const careless = !!error && error.code === 'E_SERVER_CARELESS'
        if (careless) chosen = { how: how === 'create' ? 'link' : how, file: error.info.file } // the new file is there already
        ask(careless)
        if (error && error.code === 'E_STALE') {
          stale.hidden = false
          olds.forEach((el) => (el.hidden = false))
          tell(failed, why(error))
        } else tell(failed, error)
      }
      working = false
    }
    /** The name that was typed, as a file name, or null after saying why it cannot be: Dropbox would refuse a second file of one name, and in Drive two could not be told apart. */
    async function newName() {
      const typed = plainName(name.value)
      if (!typed) {
        tell(failed, { message: 'Give the new file a name.' })
        return null
      }
      if (!(await file.cloud.list(id)).some((f) => f.name.toLowerCase() === typed.toLowerCase() + '.html')) return typed + '.html'
      tell(failed, { message: 'There is a file called \u201c' + typed + '.html\u201d there already. Give the new one another name, or use that file from the list.' })
      return null
    }

    const signal = page(what, list, named, failed, left, risk, stale, actions(anyway, olds, make, other, out))
    if (err) tell(failed, err)
    try {
      const found = await file.cloud.list(id)
      if (signal.aborted) return
      const mine = found.find((f) => (beside ? f.second : f.used))
      const here = mine && (beside || file.status.state === 'linked') ? mine : null
      if (name.value === baseName()) name.value = freeName(found)
      what.textContent = beside ? 'Choose the file of this workspace there, or make a new one. Every change still goes into ' + fileWords(placeName(file.status.fileName, file.server)) + ' first, and a little later into this one too.' + (file.second && !isSecond() ? ' ' + file.second.host + ' is no longer kept in step then: it is one storage at a time.' : '') : here ? 'This page saves into \u201c' + clip(closedName(here.name), 120) + '\u201d. Under another name this workspace becomes a second file, and the page saves into that one from then on; the first stays as it is.' : found.length ? 'Choose the file this page should save into, or make a new one.' : 'There is no file of ' + APP.name + ' in your ' + (id === 's3' ? 'bucket' : service.name) + ' yet.'
      list.hidden = found.length === 0
      list.replaceChildren(...found.map((f) => {
        const title = clip(closedName(f.name), 120)
        return h(
          'li',
          { class: 'pf-fs-item' },
          h('div', { class: 'pf-fs-item-main' }, h('div', { class: 'pf-fs-item-title' }, title), h('div', { class: 'pf-fs-item-sub' }, f === here ? 'This page saves into it' + (beside ? ' as well' : '') : f.modified ? 'Changed ' + ago(new Date(f.modified).toISOString(), ctx.now()) : '')),
          h(
            'div',
            { class: 'pf-set-buttons' },
            f !== here && !(beside && f.used) && button('Use', { class: 'pf-btn', test: 'fm-cloud-use', label: 'Use ' + title, onclick: () => connect({ how: 'link', file: { id: f.id, name: f.name } }) }),
            !f.used && !f.second && button('', { class: 'pf-icon-btn', test: 'fm-cloud-delete', icon: 'trash', label: 'Delete ' + title + '\u2026', onclick: () => working || discard(f) }),
          ),
        )
      }))
    } catch (error) {
      if (signal.aborted) return
      if (error && error.code === 'E_SERVER_AUTH') return keys(error)
      what.textContent = 'The files could not be listed.'
      tell(failed, error)
    }
  }

  /** What the new file is called unless the person says otherwise: the name of the workspace, with a number when that is taken. */
  const plainName = (text) => String(text).replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').replace(/\.html?\s*$/i, '').replace(/\s+/g, ' ').replace(/^[ .]+/, '').slice(0, 80).trim()
  const baseName = () => plainName(ctx.store.get('ws').name || '') || APP.file
  function freeName(found) {
    const taken = new Set(found.map((f) => f.name.toLowerCase()))
    for (let n = 1; ; n++) {
      const free = baseName() + (n > 1 ? ' ' + n : '')
      if (!taken.has(free.toLowerCase() + '.html')) return free
    }
  }

  // ---- deleting one ----

  async function discard(f) {
    const title = '\u201c' + clip(closedName(f.name), 120) + '\u201d'
    const what = fine('Looking into ' + title + '\u2026', 'fm-cloud-holds')
    const fate = fine(FATE[id] + ' A device that still saves into it is told that the file is gone.')
    const failed = failure()
    let rev = ''
    const keep = button('Keep it', { class: 'pf-btn', test: 'fm-cloud-spare', onclick: () => files() })
    const go = button('Delete this file', { class: 'pf-btn pf-fm-danger', test: 'fm-cloud-delete-go', hidden: true, onclick: async () => {
      go.disabled = true
      tell(failed, null)
      try {
        await file.cloud.remove(id, { id: f.id, rev })
        form.say('Deleted ' + title)
        if (!signal.aborted) files()
      } catch (error) {
        if (signal.aborted) return
        go.disabled = false
        go.hidden = true // what was shown may no longer be so: look again first
        keep.focus()
        tell(failed, error && error.code === 'E_SERVER_MOVED' ? { message: 'The file was changed in the meantime, so it was not deleted.' } : error)
      }
    } })
    fate.hidden = true
    const signal = page(what, fate, failed, actions(keep, go))
    try {
      const held = await file.cloud.look(id, { id: f.id })
      if (signal.aborted) return
      rev = held.rev
      what.textContent = title + ' holds ' + (held.same ? 'the workspace that this page shows' : held.name ? 'the workspace \u201c' + clip(held.name, 120) + '\u201d' : 'a workspace without a name') + ', with ' + countMine(held.cards) + (held.savedAt ? ', saved ' + ago(held.savedAt, ctx.now()) : '') + '. Delete it?'
      go.hidden = fate.hidden = false
    } catch (error) {
      if (signal.aborted) return
      what.textContent = title + ' was not deleted.'
      tell(failed, error)
    }
  }

  function enter() {
    beside = second || isSecond() || home()
    if (comesFirst()) first()
    else if (!file.cloud.info(id).signedIn) keys()
    else if (!isSecond()) files()
    else if (file.second.state === 'signin') keys(file.second.error)
    else standing()
  }
  enter()
  function refresh() {
    const now = file.second
    if (shows && now && now.state !== 'saving' && shows !== now.state + (now.error ? now.error.code : '')) standing()
  }
  return { el, refresh, focus: start(), allowed: (now) => !now.frozen && now.state !== 'readonly-newer', leave: () => turn.abort() }
}
