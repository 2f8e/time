// Time and Planfile share a file format. A file of Planfile, here one that names no app, as Planfile writes it, is
// opened, changed and joined by Time without a loss, and neither app is ever put in place of the other.
import { suite } from '../../lib/assert.mjs'
import { sampleFile, tool } from '../../lib/app.mjs'
import { buildHtml } from '../../../tools/build.mjs'
import { extractDataText, extractParts, parseDataText, renderFile } from '../../../src/core/format.js'
import { TYPE_ORDER } from '../../../src/core/registry.js'

const t = suite('family')
const { html } = await buildHtml()
const mine = sampleFile(html)
const asPlanfile = (text) => renderFile({ ...extractParts(text), app: null, dataText: extractDataText(text) })
const records = (text) => parseDataText(extractDataText(text)).records
const get = (text, id) => records(text).find((rec) => rec.id === id)

t.eq(TYPE_ORDER.slice(-4), ['customer', 'project', 'task', 'time'], 'the types of Time come last, by name: where an app that does not know them writes them')
t.eq([extractParts(mine).app, extractParts(asPlanfile(mine)).app], ['time', null], 'a file says which app it holds')

const files = { time: mine, board: asPlanfile(mine), app: html }
t.eq(tool(files, ['name', 'board', 'Changed by Time']).code, 0, 'the tool of Time changes a file of Planfile')
t.eq([extractParts(files.board).app, records(files.board).length], [null, records(mine).length], 'and leaves the app in it, and every record, alone')

tool(files, ['apply', 'board', '--ops', '[{"op":"update","id":"c_1","fields":{"title":"Changed there"}}]'])
tool(files, ['apply', 'time', '--ops', '[{"op":"update","id":"h_1","fields":{"minutes":60}}]'])
const [one, two] = [{ ...files }, { ...files }]
t.eq([tool(one, ['merge', 'time', 'board']).code, tool(two, ['merge', 'board', 'time']).code], [0, 0], 'the two files are joined, either way round')
t.eq([one.time, two.board].map((text) => [get(text, 'c_1').title, get(text, 'h_1').minutes, extractParts(text).app]), [['Changed there', 60, 'time'], ['Changed there', 60, null]], 'both changes are in both, and each file still holds its own app')

const before = { ...files }
for (const args of [['update-app', 'board', '--from', 'app'], ['update-app', 'board', '--from', 'app', '--force'], ['update-app', 'time', '--from', 'board', '--force']]) {
  const { code, out } = tool(files, args)
  t.ok(code === 1 && out.includes('E_OTHER_APP') && files.board === before.board && files.time === before.time, args.join(' ') + ': refused, and nothing is written', out)
}

{
  // an entry stands by itself
  const f = { w: mine }
  tool(f, ['apply', 'w', '--ops', '[{"op":"remove","id":"p_1"},{"op":"remove","id":"c_1"}]'])
  t.eq([get(f.w, 'a_1').deleted, get(f.w, 'h_1').deleted, get(f.w, 'h_1').project, get(f.w, 'h_1').projectName], [true, undefined, 'p_1', 'Website'], 'a deleted project takes its tasks with it. The time spent on it stays, and still says on what')
  t.eq(tool(f, ['validate', 'w']).code, 0, 'and the file is valid')
}
t.done()
