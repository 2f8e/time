// Not part of the test run: Time's records in the hands of released versions of Planfile, as they are (docs/app/RELEASED.md).
//
//   node tests/app/released.mjs <folder of the Planfile repository> [version…]
//
// A file with boards, projects and time is put into each version, opened in its page and changed there: a card is
// added, one with time on it is deleted, another goes with the cleaning of the archive. It is saved, and joined with a
// copy that Time changed meanwhile, both ways round. Every record of Time has to come out as it went in.
import { spawnSync } from 'node:child_process'
import { at, tool, workspace } from './lib.mjs'
import { suite } from '../lib/assert.mjs'
import { launch, openApp } from '../lib/browser.mjs'
import { extractDataText, extractParts, parseDataText, spliceFile } from '../../src/core/format.js'

const [repo, ...wanted] = process.argv.slice(2)
if (!repo) throw new Error('usage: node tests/app/released.mjs <folder of the Planfile repository> [version…]')
const git = (...args) => {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 })
  if (r.status !== 0) throw new Error(r.stderr)
  return r.stdout
}
const versions = wanted.length ? wanted : git('tag', '-l', 'v20*').trim().split('\n').map((tag) => tag.slice(1))

const t = suite('released')
const now = Date.now()
const old = '2026-01-05T10:00:00.000Z'
const files = workspace(now - 86400000, [
  ['apply', '--ops', JSON.stringify([
    { op: 'update', id: 'ws', fields: { currency: 'EUR', settings: { archiveDays: 30 } } },
    { op: 'create', type: 'board', id: 'b_1', fields: { name: 'Board' } },
    { op: 'create', type: 'list', id: 'l_1', fields: { board: 'b_1', name: 'To do' } },
    { op: 'create', type: 'card', id: 'c_gone', fields: { list: 'l_1', title: 'To be deleted' } },
    { op: 'create', type: 'card', id: 'c_old', fields: { list: 'l_1', title: 'Long in the archive', archived: true, archivedAt: old } },
  ])],
  ['projects', '--add', 'Website', '--customer', 'Smith', '--rate', '90', '--budget', '40', '--task', 'Writing'],
  ['projects', '--add', 'Relaunch', '--fixed', '2500'],
  ['log', 'Website', '9-10:30', '--day', '-3d', '--task', 'Writing', '--note', 'Größe \u2013 "x" <b>'],
  ['log', 'Relaunch', '45m', '--day', '-2d'],
  ['start', 'Website'],
])
tool(files, now - 86000000)('apply', 'w', '--ops', JSON.stringify(['c_gone', 'c_old'].map((card) => ({ op: 'create', type: 'time', id: 'h_' + card, fields: { card, cardTitle: 'Kept', day: '2027-01-15', minutes: 30, billable: true } }))))

const MINE = ['customer', 'project', 'task', 'time']
const mine = (text) => extractDataText(text).split('\n').map((line) => line.replace(/,$/, '')).filter((line) => MINE.some((type) => line.startsWith('{"id":') && line.includes('"type":"' + type + '"')))
const dataText = extractDataText(files.w)
const before = mine(files.w)
t.eq(before.length, 9, 'fixture: nine records of Time')

const b = await launch()
await Promise.all(versions.map(async (version) => {
  const shell = git('show', 'v' + version + ':planfile.html')
  const start = spliceFile(shell, dataText, 'Work')
  b.server.put('/' + version + '.html', start)
  const page = await openApp(await b.newContext(), '/' + version + '.html', { view: 'board' })
  await page.evaluate(async (text) => {
    await window.__t.seed('w.html', text)
    await window.__t.link('w.html')
    const { store } = window.planfile
    store.tx('Add card', (tx) => tx.create('card', { list: 'l_1', title: 'Added there' }))
    store.tx('Delete card', (tx) => tx.remove('c_gone'))
    store.maintain()
    await window.__t.saved()
  }, start)
  const after = await page.evaluate(() => window.__t.read('w.html'))
  const recs = parseDataText(extractDataText(after)).records
  const has = (id) => recs.some((rec) => rec.id === id && !rec.deleted)
  t.eq([extractParts(after).build.split('+')[0], recs.some((rec) => rec.title === 'Added there'), has('c_gone'), has('c_old')], [version, true, false, false], version + ': its page added a card, deleted one and cleaned the archive')
  t.eq(mine(after), before, version + ': every record of Time is as it was, to the letter')
  t.eq([recs.find((rec) => rec.id === 'ws').currency, parseDataText(extractDataText(after)).quarantine.length, page.errors], ['EUR', 0, []], version + ': the currency too; nothing is set aside, and no error')

  // meanwhile Time wrote into its own copy
  const two = { there: after, here: files.w, app: files.app }
  const run = tool(two, now)
  run('stop', 'here')
  run('log', 'here', 'Website', '1h')
  const wanted2 = mine(two.here)
  const kept = two.here
  t.eq([run('merge', 'here', 'there').code, (two.x = kept, run('merge', 'there', 'x').code)], [0, 0], version + ': joined with a copy that Time changed')
  t.eq([mine(two.here), mine(two.there)], [wanted2, wanted2], version + ': both ways round, all time is there')
  t.eq([run('validate', 'here').code, extractParts(two.there).app, extractParts(two.here).app], [0, null, 'time'], version + ': valid, and each file still holds its own app')
}))
await b.close()
t.done()
