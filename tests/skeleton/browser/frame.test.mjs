// The frame of an app in the browser (src/shell): the bar, the "⋯" menu, undo and redo, toasts, menus, Settings, the
// diagnostics and the way from page to page. It holds for every app: it changes the name of the workspace and nothing
// else, and asks the app which pages it has.
import { suite } from '../../lib/assert.mjs'
import { launchApp, q, rename, sampleFile, settled } from '../../lib/app.mjs'
import { distText, toSettings } from '../../lib/browser.mjs'
import { SCHEMA } from '../../../src/core/version.js'
import { SCREEN } from '../../../src/pages/index.js'
import { APP } from '../../../src/parts/app.js'

const t = suite('frame')
const b = await launchApp()
const pages = []
const open = async (opts) => {
  const page = await b.open(opts)
  pages.push(page)
  return page
}
const T = (page, name) => page.locator(q(name))
const focus = (page) => page.evaluate(() => { const el = document.activeElement; return el === document.body ? 'body' : el.getAttribute('data-test') || el.localName })
/** Neighbours in the bar that lie over each other. */
const overlaps = (page) => page.evaluate(() => {
  const all = Array.from(document.querySelector('.pf-top').children).filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).position !== 'fixed' && !el.matches('.pf-grow'))
  const name = (el) => el.getAttribute('data-test') || el.getAttribute('class')
  return all.slice(1).filter((el, i) => el.getBoundingClientRect().left < all[i].getBoundingClientRect().right - 0.5).map((el) => name(el) + ' lies over what is before it')
})
const wsName = (page) => page.evaluate(() => window.planfile.store.value(window.planfile.store.get('ws'), 'name'))
const toasts = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-test="toast"] [data-test="toast-text"]'), (el) => el.textContent))
/** What sticks out of the window, or is too small to be pressed with a finger (`least` px high). */
const misfits = (page, scope, least) => page.evaluate(async ([sel, min]) => {
  await Promise.all(document.getAnimations().map((one) => one.finished.catch(() => {}))) // a menu opens a little smaller than it is
  const out = []
  const seen = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  if (document.scrollingElement.scrollWidth > window.innerWidth) out.push('the page scrolls sideways')
  for (const root of document.querySelectorAll(sel)) {
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (!seen(el)) continue
      const box = el.getBoundingClientRect()
      const name = el.getAttribute('data-test') || el.localName + '.' + (el.getAttribute('class') || '')
      let clip = el.parentElement
      while (clip && !/auto|scroll|hidden/.test(getComputedStyle(clip).overflowX)) clip = clip.parentElement
      const inside = clip && clip !== document.body && clip !== document.documentElement && root.contains(clip)
      if (box.width > 1 && !inside && (box.left < -0.5 || box.right > window.innerWidth + 0.5)) out.push(name + ' is outside the window')
      if (min && el.matches('button, select, summary, input:not([type="checkbox"]):not([type="radio"]):not([type="file"])') && box.height > 1 && box.height < min - 0.5) out.push(name + ' is ' + Math.round(box.height) + ' px high')
    }
  }
  return Array.from(new Set(out))
}, [scope, least || 0])

const scenario = async (name, run) => {
  try {
    await run()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err))
  }
}
const many = SCREEN.pages.length > 1

const scenarios = {
  'the bar': async () => {
    const page = await open()
    t.eq(await T(page, 'workspace-name').textContent(), 'Sample', 'the bar has the name of the workspace')
    t.eq(await page.title(), many ? SCREEN.pages[0].label + ' · Sample' : 'Sample', 'and so has the tab of the browser')
    t.eq(await T(page, 'pages').isVisible(), many, 'the pages are offered when there are several')
    for (const entry of many ? SCREEN.pages : []) {
      await T(page, 'page-' + entry.id).click()
      await settled(page)
      t.eq([await page.title(), await T(page, 'page-' + entry.id).getAttribute('aria-current'), await page.locator('[aria-current="page"]').count(), await T(page, 'page').evaluate((el) => el.children.length)], [entry.label + ' · Sample', 'page', 1, 1], 'the page "' + entry.id + '" opens')
    }
    if (many) {
      const last = SCREEN.pages[SCREEN.pages.length - 1]
      await page.reload()
      await page.waitForSelector(q('app-screen'))
      t.eq(await T(page, 'page-' + last.id).getAttribute('aria-current'), 'page', 'the page on show is remembered over a reload')
    }
    await T(page, 'workspace-name').click()
    t.eq(await T(page, 'set-tab-workspace').getAttribute('aria-selected'), 'true', 'the name of the workspace leads to where it is changed')
  },

  'undo and redo': async () => {
    const page = await open()
    t.eq([await T(page, 'undo').isDisabled(), await T(page, 'redo').isDisabled(), await T(page, 'undo').getAttribute('title')], [true, true, 'Undo (Ctrl+Z)'], 'with nothing changed there is nothing to undo')
    await rename(page, 'One')
    t.eq([await T(page, 'undo').isDisabled(), await T(page, 'undo').getAttribute('title'), await T(page, 'undo').getAttribute('aria-label')], [false, 'Undo: Rename workspace (Ctrl+Z)', 'Undo (Ctrl+Z)'], 'after a change the button says what it would take back, and keeps its name')
    await T(page, 'undo').focus()
    await page.keyboard.press('Enter')
    await settled(page)
    t.eq([await wsName(page), await focus(page), await T(page, 'redo').getAttribute('title')], ['Sample', 'redo', 'Redo: Rename workspace (Ctrl+Shift+Z)'], 'Undo is switched off by its last step and hands the keyboard to Redo')
    t.eq(await toasts(page), ['Undone: Rename workspace'], 'a toast says what was undone')
    await page.keyboard.press('Enter')
    await settled(page)
    t.eq([await wsName(page), await focus(page), await toasts(page)], ['One', 'undo', ['Redone: Rename workspace']], 'and back again; the toast takes the place of the one before')
    await page.keyboard.press('Control+z')
    t.eq(await wsName(page), 'Sample', 'Ctrl+Z undoes')
    await page.keyboard.press('Control+y')
    t.eq(await wsName(page), 'One', 'Ctrl+Y redoes')
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+Shift+z')
    t.eq(await wsName(page), 'One', 'and so does Ctrl+Shift+Z')
    // in a text field the keys are the field's
    await toSettings(page, 'workspace')
    const field = page.locator(q('set-workspace') + ' input:not([type="checkbox"])').first()
    await field.click()
    await page.keyboard.type('xyz')
    await page.keyboard.press('Control+z')
    t.eq(await wsName(page), 'One', 'in a text field Ctrl+Z is left to the field')
  },

  'the toast that offers Undo': async () => {
    const page = await open()
    await rename(page, 'One')
    await page.evaluate(() => void window.__ctx.sayUndo('Renamed', 'one'))
    await T(page, 'toast-action').click()
    await settled(page)
    t.eq(await wsName(page), 'Sample', 'Undo in the toast takes the change back')
    await rename(page, 'Two')
    await page.evaluate(() => void window.__ctx.sayUndo('Renamed', 'one'))
    await rename(page, 'Three')
    t.eq(await T(page, 'toast-action').count(), 0, 'the toast goes at the next change: its Undo would take back another step')
    await page.evaluate(() => { window.__ctx.sayUndo('First', 'a'); window.__ctx.sayUndo('Second', 'b') })
    t.eq((await toasts(page)).filter((text) => text === 'First' || text === 'Second'), ['Second'], 'there is one such toast at a time')
  },

  'toasts': async () => {
    const page = await open()
    const say = (text, kind) => page.evaluate(([words, opts]) => void window.__ctx.layers.toast(words, opts), [text, kind ? { kind } : {}])
    await say('First', 'error')
    for (const text of ['Second', 'Third', 'Fourth']) await say(text)
    t.eq(await toasts(page), ['First', 'Third', 'Fourth'], 'at most three are up, and the error stays')
    const box = await T(page, 'toast').last().boundingBox()
    t.ok(box.x > 0 && box.x + box.width < 1280 && Math.abs(box.x + box.width / 2 - 640) < 2 && box.y + box.height <= 800, 'they sit in the middle, inside the window', JSON.stringify(box))
    await T(page, 'toast').first().locator(q('toast-close')).click()
    t.eq(await toasts(page), ['Third', 'Fourth'], 'an error goes when it is closed')
    const wrong = await page.evaluate(async () => {
      const got = await window.__ctx.act('Move the thing', () => { throw new Error('it is stuck') })
      const quiet = await window.__ctx.act('Pick', () => Promise.reject(new DOMException('closed', 'AbortError')))
      return [got, quiet]
    })
    t.eq([wrong, (await toasts(page)).filter((text) => text.startsWith('Could not'))], [[false, false], ['Could not move the thing: it is stuck']], 'an action that fails says so; a picker that was closed says nothing')
  },

  'on a phone': async () => {
    const page = await open({ width: 480, touch: true })
    t.eq([await T(page, 'undo').isVisible(), await T(page, 'redo').isVisible()], [false, false], 'at 480 px Undo and Redo have left the bar')
    await rename(page, 'One')
    await T(page, 'app-menu').tap()
    t.eq([await T(page, 'menu-undo').textContent(), await T(page, 'menu-undo').isDisabled(), await T(page, 'menu-redo').isDisabled()], ['Undo: Rename workspace', false, true], 'and are the first rows of the menu, which say what they would do')
    await T(page, 'menu-undo').tap()
    await settled(page)
    t.eq([await wsName(page), await T(page, 'app-menu-list').count()], ['Sample', 0], 'the row undoes, and the menu is closed')
    await page.setViewportSize({ width: 481, height: 800 })
    await settled(page)
    t.eq(await T(page, 'undo').isVisible(), true, 'at 481 px they are in the bar')
    await T(page, 'app-menu').tap()
    t.eq(await T(page, 'menu-undo').count(), 0, 'and not in the menu')
  },

  'the menu': async () => {
    const page = await open()
    await T(page, 'app-menu').click()
    t.eq(await T(page, 'app-menu-list').locator('button').evaluateAll((all) => all.slice(-3).map((el) => el.dataset.test)), ['menu-file', 'menu-shortcuts', 'menu-settings'], 'the menu ends with File, the shortcuts and Settings')
    t.ok((await T(page, 'app-version').textContent()).startsWith(APP.name + ' '), 'and says which app and version this is')
    await page.keyboard.press('Escape')
    t.eq([await T(page, 'app-menu-list').count(), await focus(page)], [0, 'app-menu'], 'Escape closes it and gives the keyboard back to its button')
    await page.keyboard.press('?')
    t.eq(await T(page, 'shortcuts').count(), 1, '"?" shows the shortcuts')
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1280, height: 170 })
    await T(page, 'app-menu').click()
    const low = await T(page, 'app-menu-list').evaluate((el) => [el.getBoundingClientRect().bottom <= window.innerHeight, el.scrollHeight > el.clientHeight + 1])
    t.eq([low, await T(page, 'pop-more-down').isVisible()], [[true, true], true], 'in a low window the menu ends inside it, scrolls, and shows that more lies below')
  },

  'diagnostics': async () => {
    const page = await open()
    await rename(page, 'One')
    await toSettings(page, 'trouble')
    await T(page, 'set-diagnostics').click()
    t.eq([await T(page, 'app-screen').isVisible(), await T(page, 'diag-screen').isVisible(), await focus(page), await T(page, 'diag-back').textContent()], [false, true, 'diag-back', 'Back to Settings'], 'the diagnostics take the place of the pages')
    await T(page, 'diag-back').click()
    t.eq([await T(page, 'app-screen').isVisible(), await T(page, 'settings').count()], [true, 1], 'and lead back to where they were opened')
  },

  'a page that fails': async () => {
    const page = await open()
    await page.evaluate(() => {
      window.__ctx.store.list = () => { throw new Error('planted') }
      window.__ctx.store.children = window.__ctx.store.list
    })
    await rename(page, 'One')
    t.ok((await T(page, 'page-failed').textContent()).includes('planted'), 'it says so in its place')
    t.eq(await T(page, 'workspace-name').textContent(), 'One', 'the bar goes on')
    await T(page, 'file-chip').click()
    const [file] = await Promise.all([page.waitForEvent('download'), T(page, 'fm-download').click()])
    t.ok((await file.path()) !== null, 'and the work can be downloaded')
    page.errors.length = 0 // the failure is written to the console, on purpose
  },

  'a file of a newer version': async () => {
    const text = sampleFile(distText()).replace('"schema":' + SCHEMA + ',', '"schema":' + (SCHEMA + 1) + ',')
    const page = await open({ text, width: 480 })
    t.eq([await T(page, 'file-chip').locator(q('file-status')).textContent(), await T(page, 'page').isVisible()], ['Read-only', true], 'it opens, and says that it is read-only')
    await T(page, 'app-menu').click()
    t.eq(await T(page, 'menu-undo').count(), 0, 'the menu has no Undo and no Redo')
    await page.keyboard.press('Escape')
    const left = await T(page, 'page').evaluate((el) => Array.from(el.querySelectorAll('input:not([readonly]):not(:disabled), textarea:not([readonly]):not(:disabled)')).filter((one) => one.getClientRects().length > 0).map((one) => one.dataset.test || one.localName))
    t.eq(left, [], 'no page offers a field to write in')
    await page.keyboard.press('Control+s')
    await settled(page)
    t.eq(await toasts(page), ['This workspace is read-only here, so there is nothing to save'], 'Ctrl+S says why nothing is saved')
    page.errors.length = 0
  },
}

for (const [width, touch, dark] of [[320, true, false], [481, false, false], [761, false, true], [768, true, true], [901, false, false], [1280, false, true]]) {
  scenarios['everything at ' + width + ' px' + (touch ? ', by touch' : '')] = async () => {
    const page = await open({ width, height: 700, touch, dark })
    const least = touch ? 40 : 0
    t.eq(await page.evaluate(() => window.__ctx.root.getAttribute('data-theme')), dark ? 'dark' : 'light', 'the theme follows the computer')
    // the worst a bar has to hold: a name of one long word, and a file with a long name
    await page.evaluate(async (name) => {
      await window.__t.seed(name, await (await fetch(location.href)).text())
      await window.__t.link(name)
    }, 'f'.repeat(60) + '.html')
    await rename(page, 'W'.repeat(200))
    t.eq([await wsName(page), await page.evaluate(() => window.planfile.file.status.state), await overlaps(page)], ['W'.repeat(200), 'linked', []], width + ' px: nothing in the bar lies over its neighbour, however long the names are')
    for (const entry of SCREEN.pages) {
      await page.evaluate((id) => window.__ctx.open(id), entry.id)
      await settled(page)
      t.eq(await misfits(page, '.pf-screen', least), [], width + ' px: the page "' + entry.id + '" fits the window and can be pressed')
    }
    await T(page, 'app-menu').click()
    t.eq(await misfits(page, q('app-menu-list'), least), [], width + ' px: and so does the menu')
    await page.keyboard.press('Escape')
    await T(page, 'file-chip').click()
    t.eq(await misfits(page, q('file-menu'), least), [], width + ' px: the file menu')
    await page.keyboard.press('Escape')
    for (const tab of SCREEN.tabs) {
      await toSettings(page, tab.id)
      t.eq(await misfits(page, q('settings'), least), [], width + ' px: Settings, "' + tab.id + '"')
    }
  }
}

await Promise.all(Object.entries(scenarios).map(([name, run]) => scenario(name, run)))
t.eq(pages.flatMap((page) => page.errors), [], 'no error in the console all along')
await b.close()
t.done()
