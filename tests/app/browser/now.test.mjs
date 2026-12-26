// The page "Now", as far as it goes: what is in the file, and what is not shown.
import { suite } from '../../lib/assert.mjs'
import { launchApp, q, settled } from '../../lib/app.mjs'

const t = suite('now')
const b = await launchApp()
const page = await b.open()
const T = (name) => page.locator(q(name))
t.eq([await T('now-said').textContent(), await T('now-also').textContent()], ['2 time entries in this file.', 'This file also holds 1 board of Planfile. It is kept.'], 'it says what is in the file, the boards of Planfile too')
const change = (ops) => page.evaluate((list) => window.planfile.store.tx('Change', (tx) => list.forEach((id) => tx.remove(id))), ops)
await change(['h_1', 'b_1'])
await settled(page)
t.eq([await T('now-said').textContent(), await T('now-also').isVisible()], ['1 time entry in this file.', false], 'and follows what changes')
await change(['h_2'])
await settled(page)
t.eq(await T('now-said').textContent(), 'No time has been entered yet.', 'down to nothing')
t.eq(page.errors, [], 'no error in the console')
await b.close()
t.done()
