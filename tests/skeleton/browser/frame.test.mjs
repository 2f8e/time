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
/** What sticks out of the window, or is too small to be pressed with a finger (`least` px high), a title without room for its words, a menu that fell below its row, a text that is cut off, and one tab to choose from. */
const misfits = (page, scope, least) => page.evaluate(async ([sel, min]) => {
  await Promise.all(document.getAnimations().map((one) => one.finished.catch(() => {}))) // a menu opens a little smaller than it is
  const out = []
  const seen = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  if (document.scrollingElement.scrollWidth > window.innerWidth) out.push('the page scrolls sideways')
  for (const el of document.querySelectorAll('.pf-page')) if (seen(el) && el.scrollWidth > el.clientWidth + 1) out.push('the page inside the frame scrolls sideways')
  for (const bar of document.querySelectorAll('.pf-steps-bar')) if (seen(bar) && Array.from(bar.children).filter(seen).length < 2) out.push('a row of tabs has a single one')
  for (const btn of document.querySelectorAll('.pf-item > .pf-icon-btn')) if (seen(btn) && btn.getBoundingClientRect().top >= btn.parentElement.querySelector('.pf-item-main').getBoundingClientRect().bottom) out.push('the menu of a row has fallen below its name')
  for (const el of document.querySelectorAll('textarea')) if (seen(el) && el.scrollHeight > el.clientHeight + 1) out.push('the text in ' + el.getAttribute('data-test') + ' is cut off')
  for (const title of document.querySelectorAll('.pf-page-title')) {
    for (const { 0: word, index } of seen(title) && title.clientHeight > 1 ? title.textContent.matchAll(/\S+/g) : []) {
      const range = document.createRange()
      range.setStart(title.firstChild, index)
      range.setEnd(title.firstChild, index + word.length)
      if (word.length < 16 && range.getClientRects().length > 1) out.push('the title has no room for "' + word + '"')
    }
  }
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
/** What the tab of the browser calls a page that was opened for the first time: a page with views opens the first. */
const called = (entry) => (entry.views ? entry.views[0].label : entry.label)
/** Every page and view of the app, by its address. */
const PLACES = SCREEN.pages.flatMap((entry) => (entry.views ? entry.views.map((view) => entry.id + '/' + view.id) : [entry.id]))
/** The first record of every type that has a page of its own, and each part of that page, by address. */
const records = async (page) => {
  const out = []
  for (const type of Object.keys(SCREEN.records || {})) {
    const id = await page.evaluate((one) => (window.planfile.store.list(one)[0] || {}).id, type)
    if (!id) continue
    await page.evaluate((to) => window.__ctx.open(to), type + '/' + id)
    await settled(page)
    const tabs = await page.locator('.pf-step').evaluateAll((all) => all.map((el) => el.getAttribute('data-test').replace(/^tab-/, '')))
    out.push(type + '/' + id, ...tabs.map((tab) => type + '/' + id + '/' + tab))
  }
  return out
}
const where = (page) => page.evaluate(() => window.__ctx.where().path)
/** A step in the history is not over when it is asked for. */
const back = async (page, how = 'goBack') => {
  await page.evaluate((to) => window.history[to === 'goBack' ? 'back' : 'forward'](), how)
  await page.waitForTimeout(150)
  await settled(page)
}

const scenarios = {
  'the bar': async () => {
    const page = await open()
    t.eq(await T(page, 'workspace-name').textContent(), 'Sample', 'the bar has the name of the workspace')
    t.eq(await page.title(), many ? called(SCREEN.pages.find((entry) => entry.id === (SCREEN.start || '').split('/')[0]) || SCREEN.pages[0]) + ' · Sample' : 'Sample', 'and so has the tab of the browser')
    t.eq(await T(page, 'pages').isVisible(), many, 'the pages are offered when there are several')
    for (const entry of many ? SCREEN.pages : []) {
      await T(page, 'page-' + entry.id).click()
      await settled(page)
      t.eq([await page.title(), await T(page, 'page-' + entry.id).getAttribute('aria-current'), await page.locator('[aria-current="page"]').count(), await T(page, 'page').evaluate((el) => el.children.length)], [called(entry) + ' · Sample', 'page', 1, 1], 'the page "' + entry.id + '" opens')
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

  'places': async () => {
    const page = await open()
    const home = await where(page)
    t.eq(new URL(page.url()).hash, '', 'the address is left alone until somebody goes somewhere')
    for (const path of PLACES) {
      await page.evaluate((to) => window.__ctx.go(to), path)
      await settled(page)
      t.eq([await where(page), path === home || new URL(page.url()).hash === '#/' + path, await T(page, 'page-failed').count()], [path, true, 0], 'the page "' + path + '" has an address')
    }
    if (PLACES.length < 2) return
    const last = PLACES[PLACES.length - 1]
    await back(page)
    t.eq(await where(page), PLACES[PLACES.length - 2], 'Back leads to the page before')
    await back(page, 'goForward')
    t.eq(await where(page), last, 'and Forward to the one after it')
    await page.evaluate(() => window.__ctx.hooks.openSettings())
    await back(page)
    t.eq([await where(page), await T(page, 'settings').count()], [last, 0], 'Back closes a window first, and the page stays')
    await back(page)
    t.eq(await where(page), PLACES[PLACES.length - 2], 'and the next Back leaves it')
    await page.evaluate((to) => { window.location.hash = '#/' + to }, last)
    await page.waitForTimeout(100)
    await settled(page)
    t.eq(await where(page), last, 'an address that is typed leads there')
    await page.reload()
    await page.waitForSelector(q('app-screen'))
    t.eq(await where(page), last, 'and so does a reload')
    await page.evaluate(() => { window.location.hash = '#/nowhere/at/all' })
    await page.waitForTimeout(100)
    await settled(page)
    t.eq([PLACES.includes(await where(page)), await T(page, 'page-failed').count()], [true, 0], 'an address that leads nowhere shows a page there is')
  },

  'a new day': async () => {
    const page = await open()
    await page.clock.install({ time: new Date(2027, 0, 15, 23, 59, 0) })
    await page.reload()
    await page.waitForSelector(q('app-screen'))
    await page.evaluate(() => {
      window.__paints = 0
      window.__ctx.onPaint(() => window.__paints++)
    })
    const paints = () => page.evaluate(() => window.__paints)
    await page.clock.runFor(30000)
    const before = await paints()
    await page.clock.runFor(35000)
    t.eq([before, (await paints()) > 0], [0, true], 'a page that is left open is drawn again when the day changes')
    const late = await paints()
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.clock.runFor(100)
    t.ok((await paints()) > late, 'and when somebody comes back to it: a computer that slept missed the change')
  },

  'pages at the side': async () => {
    const views = SCREEN.pages.filter((entry) => entry.views)
    if (!views.length) return
    const page = await open()
    const [entry] = views
    t.eq(await page.locator('.pf-side .pf-view-btn').evaluateAll((all) => all.every((el) => el.getClientRects().length > 0)), true, 'every view is in sight without opening anything')
    const view = entry.views[entry.views.length - 1]
    await T(page, 'view-' + entry.id + '-' + view.id).click()
    await settled(page)
    t.eq([await where(page), await T(page, 'view-' + entry.id + '-' + view.id).getAttribute('aria-current')], [entry.id + '/' + view.id, 'true'], 'a view is opened from the side')
    const phone = await open({ width: 320, height: 640, touch: true })
    t.eq([await phone.locator('.pf-side .pf-view-btn').first().isVisible(), await T(phone, 'page-' + entry.id).isVisible()], [false, true], 'on a phone the pages are at the lower edge')
    t.eq(await phone.locator('.pf-side .pf-page-btn > span:not(.pf-count)').evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth + 0.5).map((el) => el.textContent)), [], 'and no name is cut off at 320 px')
    await T(phone, 'page-' + entry.id).tap()
    await settled(phone)
    await T(phone, 'viewtab-' + entry.id + '-' + view.id).tap()
    await settled(phone)
    t.eq(await where(phone), entry.id + '/' + view.id, 'with the views above the page')
    const cut = () => phone.locator(q('views-' + entry.id) + ' .pf-view-btn > span:not(.pf-count)').evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth + 0.5).map((el) => el.textContent))
    const own = await cut()
    await phone.evaluate((sel) => {
      const nav = document.querySelector(sel)
      for (const name of ['Overview', 'Invoices', 'Repeating', 'Expenses']) {
        const more = nav.firstElementChild.cloneNode(true)
        more.querySelector('span:not(.pf-count)').textContent = name
        nav.append(more)
      }
    }, q('views-' + entry.id))
    t.eq([own, await cut(), await phone.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth)], [[], [], true], 'no view has its name cut off, however many there are: they take a second row')
  },

  'New and Search': async () => {
    const page = await open({ width: 320, height: 640, touch: true })
    if (SCREEN.make) {
      await T(page, 'new').tap()
      t.eq([await T(page, 'make-menu').locator('button').count() > 0, await misfits(page, q('make-menu'), 40)], [true, []], 'New says what can be made')
      await page.keyboard.press('Escape')
      for (const one of SCREEN.make) {
        const before = await page.evaluate(() => window.planfile.store.version)
        await T(page, 'new').tap()
        if (!(await T(page, 'make-' + one.id).count())) {
          await page.keyboard.press('Escape')
          continue
        }
        await T(page, 'make-' + one.id).tap()
        await settled(page)
        if (await page.locator('.pf-sheet').count()) t.eq([await misfits(page, '.pf-sheet', 40), await page.evaluate(() => window.planfile.store.version)], [[], before], 'the window for "' + one.id + '" fits a small phone, and nothing is changed by looking')
        while (await page.locator('.pf-sheet, .pf-pop').count()) await page.keyboard.press('Escape')
      }
    }
    if (!SCREEN.find) return
    await T(page, 'search').tap()
    await page.keyboard.type(SCREEN.pages[0].label.slice(0, 4))
    await settled(page)
    t.eq([await page.locator('[data-kind="pages"] ' + q('find-row')).count() > 0, await misfits(page, q('find'), 40)], [true, []], 'Search finds the pages of the app too')
    await page.keyboard.type('zzzz')
    t.eq(await T(page, 'find-none').count(), 1, 'and says when nothing was found')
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
    const place = await T(page, 'page').boundingBox() // pages at the side leave the middle of the window beside the middle of the page
    t.ok(box.x > 0 && box.x + box.width < 1280 && Math.abs(box.x + box.width / 2 - (place.x + place.width / 2)) < 12 && box.y + box.height <= 800, 'they sit in the middle of the page, inside the window', JSON.stringify(box))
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

  'merging the file of another workspace': async () => {
    const page = await open({ width: 320, height: 700, touch: true })
    const other = sampleFile(distText(), 'Other') // made anew, so it is another workspace
    const pick = async () => {
      await T(page, 'file-chip').click()
      await T(page, 'fm-merge').click()
      await T(page, 'merge-file').setInputFiles({ name: 'other.html', mimeType: 'text/html', buffer: Buffer.from(other) })
    }
    const before = await page.evaluate(() => { delete window.__ctx.hooks.bringIn; return window.planfile.store.version })
    await pick()
    await T(page, 'merge-error').waitFor()
    t.ok((await T(page, 'merge-error').textContent()).includes('holds a different workspace') && (await T(page, 'merge-bring-in').count()) === 0, 'an app that cannot take it in says that it is another workspace, and offers nothing')
    await page.keyboard.press('Escape')
    await page.evaluate(() => { window.__ctx.hooks.bringIn = async (file) => { window.__brought = [file.name, (await file.text()).length] } })
    await pick()
    await T(page, 'merge-other').waitFor()
    t.eq([(await T(page, 'merge-other').textContent()).includes('other.html'), await T(page, 'merge-error').count(), await misfits(page, q('merge-sheet'), 40)], [true, 0, []], 'one that can says so and offers it, on a small phone too')
    await T(page, 'merge-bring-in').tap()
    await page.waitForFunction(() => window.__brought)
    t.eq([await page.evaluate(() => window.__brought), await T(page, 'merge-sheet').count(), await page.evaluate(() => window.planfile.store.version)], [['other.html', other.length], 0, before], 'the app is handed the file that was picked. The window is closed, and nothing was changed on the way')
  },
}

scenarios['colours'] = async () => {
  const page = await open({ width: 1280, height: 800 })
  const worn = () => page.evaluate(() => { const css = getComputedStyle(window.__ctx.root); return [window.__ctx.root.getAttribute('data-theme'), css.getPropertyValue('--pf-accent').trim()] })
  const pressed = (name) => T(page, name).getAttribute('aria-pressed')
  t.eq(await page.evaluate(() => { // the typeface is there, and what is long is not measured anew for every line (shell.css)
    const long = document.createElement('p')
    long.style.width = '300px'
    long.style.font = '14px/20px var(--pf-font)'
    long.textContent = 'W'.repeat(100)
    document.querySelector('.pf-main').append(long)
    const got = [document.fonts.check('14px Geist'), getComputedStyle(long).fontKerning, getComputedStyle(document.querySelector('.pf-app')).fontFamily.startsWith('Geist')]
    long.remove()
    return got
  }), [true, 'none', true], 'the typeface is in the file, without kerning in what may be long')
  await rename(page, 'Worn') // the workspace has its id with its first change: what is chosen is remembered for it
  await T(page, 'looks-btn').click()
  t.eq([await pressed('looks-system'), await focus(page)], ['true', 'looks-system'], 'the bar has a button for the colours, and says what is chosen')
  await T(page, 'looks-dark').click()
  await T(page, 'accent-orange').click()
  t.eq([await worn(), await pressed('looks-dark'), await pressed('accent-orange'), await pressed('accent-plain')], [['dark', '#ff8c32'], 'true', 'true', 'false'], 'dark and orange are there at once, and the panel stays open')
  await T(page, 'accent-own').evaluate((el) => { el.value = '#0000ff'; el.dispatchEvent(new Event('input', { bubbles: true })) })
  const own = await worn()
  t.ok(/^#[0-9a-f]{6}$/.test(own[1]) && own[1] !== '#0000ff', 'a colour of one\'s own is made light enough to be read in the dark', own[1])
  await page.keyboard.press('Escape')
  t.eq(await focus(page), 'looks-btn', 'Escape closes it')
  await toSettings(page, 'general')
  await T(page, 'set-accent-teal').click()
  t.eq([await worn(), await pressed('set-accent-teal')], [['dark', '#41d3b6'], 'true'], 'Settings changes the same thing')
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  t.eq((await worn())[0], 'light', 'paper is white')
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await page.reload()
  await page.waitForFunction(() => window.__ctx && window.planfile)
  t.eq(await worn(), ['dark', '#41d3b6'], 'and it is still so when the file is opened again')
  const phone = await open({ width: 320, height: 640, touch: true })
  t.eq(await T(phone, 'looks-btn').isVisible(), false, 'a phone has no room for the button')
  await T(phone, 'app-menu').tap()
  await T(phone, 'menu-looks').tap()
  t.eq(await misfits(phone, q('looks'), 40), [], 'there it is a row of the menu, and the panel fits')
  await T(phone, 'accent-violet').tap()
  t.eq(await phone.evaluate(() => window.__ctx.state.get('accent')), 'violet', 'and works by touch')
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
    for (const path of [...PLACES, ...await records(page)]) {
      await page.evaluate((id) => window.__ctx.open(id), path)
      await settled(page)
      if (!(await page.evaluate(() => !!window.__ctx.where().page))) t.ok(false, '"' + path + '" belongs to a page of the app')
      t.eq(await misfits(page, '.pf-screen', least), [], width + ' px: the page "' + path + '" fits the window and can be pressed')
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
