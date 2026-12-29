// A file of this app in the browser, from the first change to the next version: connected, saved, opened again,
// changed from outside, and what must never happen to it (a file of another family or another workspace written over,
// another app put in place of this one). It holds for every app: it changes the name of the workspace and nothing else.
import { suite } from '../../lib/assert.mjs'
import { launchApp, rename, sampleFile, tool } from '../../lib/app.mjs'
import { distText, toSettings } from '../../lib/browser.mjs'
import { extractDataText, extractParts, parseDataText, renderFile, titleOf } from '../../../src/core/format.js'
import { APP } from '../../../src/parts/app.js'

const t = suite('file')
const b = await launchApp()
const FILE = APP.file + '.html'
const nameIn = (text) => titleOf(parseDataText(extractDataText(text)))
const recordsOf = (text) => parseDataText(extractDataText(text)).records.length
const code = (page, run, arg) => page.evaluate(async ([src, x]) => {
  try {
    await (0, eval)('(' + src + ')')(x)
    return null
  } catch (err) {
    return err.code || String(err)
  }
}, [String(run), arg])

const saves = async () => {
  const start = sampleFile(distText())
  const page = await b.open({ text: start, name: 'saves.html' })
  await page.evaluate(([name, text]) => window.__t.seed(name, text), [FILE, start])
  await page.evaluate((name) => window.__t.link(name), FILE)
  await rename(page, 'Saved')
  await page.evaluate(() => window.__t.saved())
  const text = await page.evaluate((name) => window.__t.read(name), FILE)
  t.eq([nameIn(text), recordsOf(text), text.includes('<title>Saved</title>')], ['Saved', recordsOf(start), true], 'a change is written into the file, with everything else that was in it')
  t.eq(extractParts(text).build, extractParts(start).build, 'and the app in it is the same')
  t.eq(tool({ w: text }, ['validate', 'w']).code, 0, 'the file is valid')

  // Ctrl+S, from within a text field
  await page.evaluate(() => {
    const { file } = window.planfile
    const save = file.saveNow
    window.__saves = 0
    file.saveNow = (...args) => { window.__saves++; return save.apply(file, args) }
    const hold = Event.prototype.preventDefault // the frame stops the event, so it is seen where it is held back
    Event.prototype.preventDefault = function () { if (this.type === 'keydown') window.__held = this.key; return hold.call(this) }
  })
  await toSettings(page, 'workspace')
  await page.locator('[data-test="set-workspace"] input:not([type="checkbox"])').first().click()
  await page.keyboard.press('Control+s')
  t.eq(await page.evaluate(() => [window.__saves, window.__held]), [1, 's'], 'Ctrl+S saves into the file, also from a text field, and the browser does not save the page')
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.__t.saved())

  // somebody else changes the file: the tool here, another device in life
  const files = { w: text }
  tool(files, ['name', 'w', 'From outside'])
  await page.evaluate(([name, words]) => window.__t.write(name, words), [FILE, files.w])
  await page.evaluate(() => window.planfile.file.checkExternal && window.planfile.file.checkExternal())
  await page.evaluate(() => window.__t.until(() => window.planfile.store.value(window.planfile.store.get('ws'), 'name') === 'From outside', 15000))
  t.ok(true, 'a change made to the file elsewhere arrives in the open page')

  b.server.put('/again.html', files.w)
  const again = await b.open({ text: files.w, name: 'again.html' })
  t.eq(await again.evaluate(() => document.title.endsWith('From outside')), true, 'the file opens with what was saved')
  t.eq([...page.errors, ...again.errors], [], 'no error in the console')
}

const refuses = async () => {
  const start = sampleFile(distText())
  const page = await b.open({ text: start, name: 'refuses.html' })
  const strange = start.split(APP.family + '-').join('strange-').replace('"format":"' + APP.family + '"', '"format":"strange"')
  const plain = '<!DOCTYPE html><title>A page</title><p>Somebody\u2019s page'
  for (const [what, text] of [['a file of another family', strange], ['a page that is no file of this kind', plain]]) {
    await page.evaluate(([name, words]) => window.__t.seed(name, words), ['other.html', text])
    t.ok((await code(page, (name) => window.__t.link(name), 'other.html')) !== null || (await page.evaluate(() => window.planfile.file.status.state)) !== 'linked', what + ' cannot be connected')
    await rename(page, 'Try ' + what)
    await page.waitForTimeout(400)
    t.ok((await page.evaluate((name) => window.__t.read(name), 'other.html')) === text, 'and is left exactly as it was')
  }
  page.errors.length = 0
}

const updates = async () => {
  const start = sampleFile(distText())
  const parts = extractParts(start)
  const shell = (app) => renderFile({ ...parts, app, dataText: extractDataText(start) })
  const files = { w: start, other: shell('someotherapp'), same: shell(APP.app) }
  t.ok(files.same === start, 'fixture: the file is what its parts give')
  const refused = tool(files, ['update-app', 'w', '--from', 'other', '--force'])
  t.ok(refused.code === 1 && refused.out.includes('E_OTHER_APP') && files.w === start, 'another app is never put in place of this one, not by force either', refused.out)
  const page = await b.open({ text: start, name: 'updates.html' })
  await page.evaluate(([name, text]) => window.__t.seed(name, text), [FILE, start])
  await page.evaluate((name) => window.__t.link(name), FILE)
  t.eq(await code(page, (html) => window.planfile.file.updateApp(html), files.other), 'E_OTHER_APP', 'nor by the page itself')
  t.ok((await page.evaluate((name) => window.__t.read(name), FILE)) === start, 'the file is as it was')
  page.errors.length = 0
}

/** What another file of this app found out about its releases is in the storage they share. An app that names no place for its own has no use for it. */
const releases = async () => {
  const page = await b.open({ name: 'releases.html' })
  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ at: Date.now(), version: '9999.1.1' })), APP.family + ':' + (APP.app === null ? '' : APP.app + ':') + 'update')
  await page.reload()
  await page.evaluate(() => window.planfile.whenReady)
  await toSettings(page, 'about')
  const there = (name) => page.locator('[data-test="' + name + '"]:visible').count()
  await page.locator('[data-test="upd-latest"]').waitFor()
  const has = APP.repo === null ? 0 : 1
  t.eq([await page.evaluate(() => window.planfile.updates.info.newer), await there('upd-get'), await there('upd-check'), await there('upd-auto')], [has === 1, has, has, has], has ? 'a version that was found is offered' : 'without a place for releases none is offered, and nothing asks for one')
  t.eq(await there('upd-file'), 1, 'and a newer app can be taken out of a file')
  page.errors.length = 0
}

await Promise.all([saves, refuses, updates, releases].map((run) => run().catch((err) => t.ok(false, run.name + ': ran to the end', String(err.stack || err)))))
await b.close()
t.done()
