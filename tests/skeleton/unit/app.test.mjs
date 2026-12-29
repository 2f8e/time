// What has to be true of every app on the skeleton (docs/PARTS.md), read from what the app says of itself.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from '../../lib/assert.mjs'
import { sampleFile, tool } from '../../lib/app.mjs'
import { N, audit, source } from '../../lib/source-audit.mjs'
import { CALLBACKS, SAMPLE } from '../../app/sample.mjs'
import { buildHtml } from '../../../tools/build.mjs'
import { compare, compareParts } from '../../../tools/skeleton.mjs'
import { COMMANDS, HELP } from '../../../src/commands/index.js'
import { extractDataText, extractParts, locateDataBlock, parseDataText } from '../../../src/core/format.js'
import { GUIDE } from '../../../src/core/guide.js'
import { fieldDef, FIELD_WORDS, TYPES, TYPE_ORDER, TYPE_WORDS } from '../../../src/core/registry.js'
import { APP_VERSION } from '../../../src/core/version.js'
import { checkServices } from '../../../src/platform/services.js'
import { SCREEN } from '../../../src/pages/index.js'
import { APP } from '../../../src/parts/app.js'

const t = suite('app')
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const { html } = await buildHtml()

// ---- who it is ----
t.ok(typeof APP.name === 'string' && APP.name.trim() !== '', 'the app has a name')
t.ok(/^[a-z][a-z0-9]{2,31}$/.test(APP.family), 'the family is one word in small letters: it becomes part of ids and of keys in the browser', APP.family)
t.ok(APP.app === null || /^[a-z][a-z0-9-]{1,31}$/.test(APP.app), 'the app within the family is null or one word', APP.app)
t.ok(/^[a-z][a-z0-9-]*$/.test(APP.file), 'the file name is plain', APP.file)
t.ok(APP.repo === null || /^[\w.-]+\/[\w.-]+$/.test(APP.repo), 'the place of the releases is null or <owner>/<name>', APP.repo)
const pack = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
t.eq(pack.version, APP_VERSION, 'package.json and src/core/version.js name the same version')
t.eq([pack.dependencies, pack.devDependencies], [undefined, undefined], 'there are no dependencies')
t.eq(extractParts(html).app, APP.app, 'a built file says which app it holds')

// ---- the copy of the skeleton ----
const copy = compare(ROOT)
t.eq(copy && [copy.changed, copy.missing, copy.added], copy && [[], [], []], 'the files of the skeleton are as it gave them (tools/skeleton.mjs check)')
t.eq(compareParts(ROOT), [], 'and so are the parts taken from other apps')

// ---- the record types ----
const kinds = TYPE_ORDER.filter((type) => type !== 'workspace')
t.ok(kinds.length > 0, 'there are record types')
t.eq(kinds.filter((type) => !TYPE_WORDS[type]), [], 'every type has its words')
t.eq(kinds.flatMap((type) => Object.keys(TYPES[type].fields).filter((name) => { const def = fieldDef(type, name); return def.kind === 'ref' && !TYPES[def.of] }).map((name) => type + '.' + name)), [], 'every reference is to a type there is')
t.ok(Object.values(FIELD_WORDS).every((word) => typeof word === 'string' && word !== ''), 'the words of the fields are words')

// ---- the note at the top of a file ----
t.ok(/^[\x20-\x7e\n]*$/.test(GUIDE), 'the note is plain ASCII')
t.ok(GUIDE.length < 4096 && GUIDE.split('\n').every((line) => line.length <= 120), 'it is under 4 KB, with no line over 120 characters', GUIDE.length)
t.eq([' id="', '<title', '<meta', '<style', '<script', '</script', '<!', '--' + '>', '--!', '"format":"', '"records":['].filter((mark) => GUIDE.toLowerCase().includes(mark)), [], 'it spells no marker of the file')
t.eq(kinds.filter((type) => !new RegExp('\\b' + type + '\\b').test(GUIDE)), [], 'it names every type of record')
t.ok(html.indexOf(GUIDE) > 0 && html.indexOf(GUIDE) < locateDataBlock(html).start, 'it stands in the file, before the data')
{
  // The records it shows are read by the app as they stand, with nothing set aside.
  const shown = GUIDE.split('\n').map((line) => line.trim().replace(/,$/, '')).filter((line) => /^\{"id":.*\}$/.test(line)).map((line) => JSON.parse(line))
  const files = { app: html }
  tool(files, ['new', 'w', '--name', 'Note', '--from', 'app'])
  const text = extractDataText(files.w)
  files.w = files.w.replace(text, text.replace('"records":[', () => '"records":[' + shown.map((rec) => '\n' + JSON.stringify(rec) + ',').join('')))
  const { code, out } = tool(files, ['validate', 'w'])
  t.ok(shown.length > 0 && code === 0, 'the ' + shown.length + ' records it shows can be written into a file by hand, and are valid there', out)
}

// ---- the sample, and the tool ----
const file = sampleFile(html)
const records = parseDataText(extractDataText(file)).records
t.eq(SAMPLE.filter((op) => op.op === 'create' && !records.some((rec) => rec.id === op.id)), [], 'every record of the sample is in the file')
t.eq(tool({ w: file }, ['validate', 'w']).code, 0, 'and valid')
{
  const outline = tool({ w: file }, ['export', 'w', '--md'])
  t.ok(outline.code === 0 && outline.out.startsWith('# Sample'), 'the outline begins with the name of the workspace', outline.out)
  const files = { a: file, b: file }
  tool(files, ['name', 'a', 'Renamed'])
  t.eq(tool(files, ['merge', 'b', 'a']).code, 0, 'two copies of a file can be joined')
  t.eq([tool(files, ['name', 'b']).out, tool(files, ['validate', 'b']).code], ['Renamed', 0], 'and the change of one is in both')
}
t.eq(Object.entries(COMMANDS).filter(([name, spec]) => !spec.usage.startsWith(name) || typeof spec.run !== 'function' || !HELP.includes('\n  ' + name)).map(([name]) => name), [], 'every command of the app has a usage that begins with its name, and a place in the help')

// ---- the pages ----
t.ok(SCREEN.pages.length > 0 && SCREEN.pages.every((page) => /^[a-z][a-z-]*$/.test(page.id) && page.label && page.icon && (page.views ? page.views.length > 0 && page.views.every((view) => /^[a-z][a-z-]*$/.test(view.id) && view.label && typeof view.mount === 'function') : typeof page.mount === 'function')), 'every page has an id, a label, an icon, and mount() or views')
t.eq(Object.keys(SCREEN.records || {}).filter((type) => !TYPES[type] || typeof SCREEN.records[type].mount !== 'function' || !(typeof SCREEN.records[type].page === 'function' || SCREEN.pages.some((page) => page.id === SCREEN.records[type].page))), [], 'every record with a page of its own is of a type there is, and belongs to a page')
t.eq(Object.entries(SCREEN.find || {}).filter(([type, spec]) => !TYPES[type] || spec.fields.some((field) => !fieldDef(type, field)) || (!spec.path && !(SCREEN.records || {})[type])).map(([type]) => type), [], 'every type that is searched has the fields that are, and somewhere to go')
t.eq((SCREEN.make || []).filter((one) => !one.id || !one.label || !one.icon || typeof one.run !== 'function'), [], 'everything New offers has a name, an icon and something it does')
t.eq(new Set(SCREEN.pages.map((page) => page.id)).size, SCREEN.pages.length, 'no two pages have the same id')
t.ok(typeof SCREEN.diagnostics === 'function' && ['general', 'connections', 'about', 'trouble', 'workspace', 'history'].every((id) => SCREEN.tabs.some((tab) => tab.id === id)), 'the diagnostics and the pages of Settings that every app needs are there')

const files = []
const read = (dir) => {
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (entry.isDirectory()) read(dir + '/' + entry.name)
    else if (entry.name.endsWith('.js')) files.push(source(dir + '/' + entry.name, readFileSync(join(ROOT, dir, entry.name), 'utf8')))
  }
}
read('src/pages')
const found = audit(files, CALLBACKS)
for (const rule of Object.values(N)) t.eq(found[rule], [], 'src/pages: ' + rule)
// A service only says what is asked and what an answer means. The network and the keys are the business of src/platform/services.js.
files.length = 0
if (existsSync(join(ROOT, 'src/services'))) read('src/services')
const foundThere = audit(files, {})
for (const rule of Object.values(N)) t.eq(foundThere[rule], [], 'src/services: ' + rule)
t.eq(files.filter((file) => /\b(localStorage|sessionStorage|indexedDB|document|window|navigator)\b/.test(file.code)).map((file) => file.rel), [], 'src/services: nothing there reaches into the browser')
t.eq(checkServices(SCREEN.services || []).filter((one) => !Array.isArray(one.steps) || !one.steps.length || !one.reach || one.fields.some((field) => field.secret && !field.required)).map((one) => one.id), [], 'every service says how to connect it and what passes through it')
t.eq((SCREEN.services || []).filter((one) => ['dropbox', 'drive', 'nextcloud', 's3', 'webdav'].includes(one.id)).map((one) => one.id), [], 'and none has the id of a storage')

// ---- the styles ----
{
  // Two files that mean different things by one class draw both wrong. `.pf-app` has its colours in one and its layout in another.
  const by = new Map()
  const names = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? names(dir + '/' + entry.name) : entry.name.endsWith('.css') ? [dir + '/' + entry.name] : []))
  for (const name of names('src/css')) {
    let depth = 0
    for (const [, before, mark] of readFileSync(join(ROOT, name), 'utf8').replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{};]*)([{};])/g)) {
      const one = before.trim()
      if (mark === '{' && depth === 0 && /^\.[\w-]+$/.test(one) && one !== '.pf-app') by.set(one, (by.get(one) || new Set()).add(name))
      depth += mark === '{' ? 1 : mark === '}' ? -1 : 0
    }
  }
  t.ok(by.size > 50, 'the styles were read', by.size)
  // Nor may a class that a part of the app has as its own get looks from the skeleton, with an attribute or on a small screen: it is another thing.
  const looks = (part) => {
    const all = new Map()
    for (const name of names('src/css').filter((one) => one.startsWith('src/css/parts/') === part && one !== 'src/css/app.css')) {
      for (const [, heads] of readFileSync(join(ROOT, name), 'utf8').replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{};]*)\{/g)) {
        for (const head of heads.split(',')) {
          const found = head.trim().match(part ? /^\.([\w-]+)$/ : /^\.([\w-]+)(?:\[[^\]]*\]|::?[\w-]+(?:\([^)]*\))?)*$/)
          if (found) all.set(found[1], name)
        }
      }
    }
    return all
  }
  const [theirs, own] = [looks(false), looks(true)]
  t.eq([...own].filter(([one]) => one !== 'pf-app' && theirs.has(one)).map(([one, name]) => one + ': ' + name + ', ' + theirs.get(one)), [], 'and none of the skeleton gives looks to a class of a part')
  t.eq([...by].filter(([, files]) => files.size > 1).map(([one, files]) => one + ': ' + [...files].join(', ')), [], 'no two files of styles declare the same class')
}

// ---- what the app must have written ----
t.eq(['README.md', 'LICENSE', 'package.json'].filter((name) => !existsSync(join(ROOT, name))), [], 'the files a repository needs are there')

t.done()
