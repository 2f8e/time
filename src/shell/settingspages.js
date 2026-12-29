// The pages of the Settings window that every app has (settings.js). A page is one entry of the list an app hands over
// as `ctx.tabs`, in the order of its tabs:
//   id, label, icon   the tab. The page is found by tests as `set-<id>`, its tab as `set-tab-<id>`
//   group             where what is set there lives. Tabs of one group stand together
//   note              the line under the title
//   badge(env)        optional: a short text beside the name, '' for none. `env` is what filewords.js describes
//   page(ctx, tools)  called when the page is first shown → { kids, draw, show, hide, go }: what stands on the page, and
//                     draw(), which brings it up to date: called when the page is shown and whenever anything changes.
//                     show() and hide(), both optional: the page comes on screen, and leaves it (another tab, or the
//                     window closes). go(what), optional: openSettings(tab, what) wants this part of the page
//   tools             redraw(); isOpen(); home(), to put the focus on the tab; leave(fn), to go on in another window
// A setting shown here may have another place in the interface as well: both read and write the same thing.
import { APP } from '../parts/app.js'
import { renameWorkspace } from './actions-file.js'
import { connectionsPage } from './connections.js'
import { button, fill, h } from './dom.js'
import { fileBar } from './filebar.js'
import { accentPicker, THEME_WORDS } from './looks.js'

const BROWSER = 'This browser'
export const WORKSPACE = 'This workspace'
export const IN_FILE = 'Kept in the file, so it is the same for everybody who uses it.'

export const quiet = (words, test) => h('p', { class: 'pf-fs-text pf-fs-dim pf-set-note', test }, words)
export const field = (label, control) => h('label', { class: 'pf-set-row' }, h('span', { class: 'pf-set-label' }, label), control)
const check = (box, words) => h('label', { class: 'pf-check pf-set-check' }, box, h('span', null, words))
/** Enter keeps what was typed, as leaving the field does. */
export const typed = (event) => {
  if (event.key === 'Enter' && !event.isComposing) event.target.dispatchEvent(new Event('change'))
}
/** Give a control the value in force, unless somebody is typing into it. */
export const show = (input, value) => {
  if (input !== document.activeElement && input.value !== String(value)) input.value = String(value)
}
/**
 * One change to the workspace, with "Undo" in a toast. Not once the window is closed: a field that is taken out of the
 * page while somebody types in it says "change" too, and Escape is there to drop what was typed.
 */
export const act = (ctx, tools, label, fn, done) => {
  if (ctx.frozen() || !tools.isOpen()) return
  ctx.act(label, () => {
    if (fn()) ctx.sayUndo(done(), 'settings')
  })
  tools.redraw()
}

function general({ state }) {
  const theme = h('select', { class: 'pf-input', test: 'set-theme', onchange: () => state.set({ theme: theme.value }) }, THEME_WORDS.map(([value, label]) => h('option', { value }, label)))
  const accents = accentPicker(state, 'set-accent')
  const single = h('input', { type: 'checkbox', test: 'set-single', onchange: () => state.set({ singleKeys: single.checked }) })
  return {
    kids: [field('Theme', theme), h('div', { class: 'pf-set-row' }, h('span', { class: 'pf-set-label' }, 'Accent'), accents.el), check(single, 'Shortcuts of a single key, such as \u201ce\u201d or \u201c/\u201d. Turn them off if you dictate text or press keys by accident.')],
    draw() {
      theme.value = state.get('theme')
      accents.draw()
      single.checked = state.get('singleKeys') !== false
    },
  }
}

/** The page about the workspace: its name, and the rows an app adds, `more(ctx, tools)` → [{ kid, draw }]. */
const workspace = (more) => (ctx, tools) => {
  const { store } = ctx
  const rows = more ? more(ctx, tools) : []
  const name = h('input', { type: 'text', class: 'pf-input', test: 'set-name', placeholder: APP.name, autocomplete: 'off', onkeydown: typed, onchange: () => act(ctx, tools, 'Rename workspace', () => renameWorkspace(store, name.value), () => 'The workspace is now called \u201c' + ctx.workspace() + '\u201d') })
  return {
    kids: [field('Name', name), rows.map((row) => row.kid)],
    draw() {
      const ws = store.get('ws')
      name.disabled = ctx.frozen()
      show(name, (ws && store.value(ws, 'name')) || '')
      for (const row of rows) row.draw()
    },
  }
}

function about(ctx, tools) {
  const { updates } = ctx.planfile
  const page = (words, what) => button(words, { class: 'pf-btn', test: 'set-page-' + what, onclick: () => updates.show(what) })
  const { kids, draw } = ctx.hooks.updater(tools)
  return {
    kids: [kids, !updates.info.none && h('h4', { class: 'pf-set-head' }, 'On github.com'), !updates.info.none && h('div', { class: 'pf-fs-actions' }, page('What is new', 'notes'), page('Project page', 'home'), page('Report a problem', 'report')), quiet('Typeface: Geist, copyright 2024 The Geist Project Authors, under the SIL Open Font License 1.1.', 'set-typeface')],
    draw,
  }
}

const misfits = (env) => (env.problems || 0) + (env.orphans || 0)

function trouble(ctx, tools) {
  const facts = h('dl', { class: 'pf-fs-facts' })
  return {
    kids: [facts, h('div', { class: 'pf-fs-actions' }, button('Open diagnostics', { class: 'pf-btn', test: 'set-diagnostics', icon: 'pulse', onclick: () => tools.leave(() => ctx.showDiagnostics(true, () => ctx.hooks.openSettings('trouble'))) })), quiet('Diagnostics is the plain view of everything in this file, record by record.')],
    draw() {
      const now = fileBar(ctx).env()
      const n = misfits(now)
      fill(
        facts,
        h('dt', null, 'Problems in this file'),
        h('dd', { test: 'set-problems' }, n ? (n === 1 ? '1 entry does' : n + ' entries do') + ' not show on a ' + APP.place + '. Nothing is lost: diagnostics lists ' + (n === 1 ? 'it.' : 'them.') : 'None'),
        h('dt', null, 'Storage of this browser'),
        h('dd', { test: 'set-storage' }, now.storageOff ? 'This browser refuses ' + APP.name + ' some of its storage' : 'Works'),
      )
    },
  }
}

/** The tabs of this browser come first, */
export const FIRST_TABS = [
  { id: 'general', group: BROWSER, label: 'General', icon: 'screen', words: 'theme dark light colours colors accent shortcuts keys', note: 'Kept in this browser only.', page: general },
  { id: 'connections', group: BROWSER, label: 'Connections', icon: 'cloud', words: 'cloud storage sync dropbox google drive nextcloud s3 webdav keys sign in', note: 'What this page reaches over the network. The keys for it stay in this browser.', page: connectionsPage },
]
/** then those of the workspace: its name with the rows the app adds (`words`: what else Search finds it by), whatever else the app has, its history, */
export const workspaceTab = (more, words = '') => ({ id: 'workspace', group: WORKSPACE, label: 'Workspace', icon: 'board', words: ('name rename ' + words).trim(), note: IN_FILE, page: workspace(more) })
export const HISTORY_TAB = { id: 'history', group: WORKSPACE, label: 'History', icon: 'history', words: 'snapshots backup restore earlier copies conflicts journal', note: 'Earlier copies of this workspace, and what was replaced when two copies were joined.', badge: (env) => (env.journal ? String(env.journal) : ''), page: (ctx, tools) => ctx.hooks.historyPage(tools) }
/** and those about the app. */
export const LAST_TABS = [
  { id: 'about', group: APP.name, label: 'About and updates', icon: 'info', words: 'version new release license font', note: APP.name + ' is one HTML file that holds the app and your work.', badge: (env) => (env.update && env.update.newer ? env.update.version : ''), page: about },
  { id: 'trouble', group: APP.name, label: 'Troubleshooting', icon: 'pulse', words: 'diagnostics problems help broken repair', note: 'For when something looks wrong.', badge: (env) => (misfits(env) ? String(misfits(env)) : ''), page: trouble },
]
