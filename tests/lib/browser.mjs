// Browser test harness (spec 16.1, docs/INTERNALS.md "tools/test.mjs and tests/lib").
//
// playwright-core is not a dependency of this repo. It is loaded at run time from the first of:
//   1. PLANFILE_PLAYWRIGHT: a playwright-core folder, or a node_modules folder that contains it
//   2. each entry of NODE_PATH
//   3. ~/planfile-pw/node_modules
// The browser is PLANFILE_CHROMIUM when set, otherwise the Chromium that playwright-core reports
// (chromium.executablePath()), run headless.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { startServer } from './server.mjs'
import { FAKE_HANDLE_SOURCE } from './fake-handle.mjs'
import { APP } from '../../src/parts/app.js'

const require = createRequire(import.meta.url)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const INSTALL_FIX = 'mkdir -p ~/planfile-pw && cd ~/planfile-pw && npm init -y && npm i playwright-core'
const BLANK_HTML =
  '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>blank</title>\n</head>\n<body>\n</body>\n</html>\n'
const READY_TIMEOUT_MS = 10000

const oneLine = (text) => String(text).split('\n')[0].trim()

/** The folder holding the built files: PLANFILE_DIST (set by tools/test.mjs), else <repo>/dist. */
export function distDir() {
  return process.env.PLANFILE_DIST ? path.resolve(process.env.PLANFILE_DIST) : path.join(ROOT, 'dist')
}

function isPlaywrightCore(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name === 'playwright-core'
  } catch {
    return false
  }
}

function playwrightCandidates() {
  const list = []
  const named = process.env.PLANFILE_PLAYWRIGHT
  if (named) {
    const dir = path.resolve(named)
    list.push(dir, path.join(dir, 'playwright-core'), path.join(dir, 'node_modules', 'playwright-core'))
  }
  for (const entry of (process.env.NODE_PATH || '').split(path.delimiter)) {
    if (entry) list.push(path.join(path.resolve(entry), 'playwright-core'))
  }
  list.push(path.join(os.homedir(), 'planfile-pw', 'node_modules', 'playwright-core'))
  return list
}

/**
 * Finds playwright-core and the Chromium binary without starting anything.
 * → { ok: true, dir, version, chromium, executablePath } or { ok: false, reason } (reason is one line
 * that says what is missing and how to fix it). tools/test.mjs uses this for exit code 3.
 */
export function locatePlaywright() {
  const dir = playwrightCandidates().find(isPlaywrightCore)
  if (!dir) {
    return {
      ok: false,
      reason:
        'playwright-core not found (looked in PLANFILE_PLAYWRIGHT, NODE_PATH and ~/planfile-pw/node_modules). ' +
        'Fix: ' + INSTALL_FIX + ' (or point PLANFILE_PLAYWRIGHT at an existing copy)',
    }
  }
  let chromium
  let version
  try {
    chromium = require(dir).chromium
    version = require(path.join(dir, 'package.json')).version
  } catch (err) {
    return {
      ok: false,
      reason: 'playwright-core at ' + dir + ' does not load: ' + oneLine(err.message) + '. Fix: reinstall it: ' + INSTALL_FIX,
    }
  }
  const named = process.env.PLANFILE_CHROMIUM
  if (named) {
    if (!fs.existsSync(named)) {
      return {
        ok: false,
        reason:
          'Chromium not found: PLANFILE_CHROMIUM is ' + named + ', which does not exist. ' +
          'Fix: point it at a Chromium or Chrome binary, or unset it to use the one playwright-core installs',
      }
    }
    return { ok: true, dir, version, chromium, executablePath: named }
  }
  let executablePath = ''
  try {
    executablePath = chromium.executablePath()
  } catch {
    executablePath = ''
  }
  if (!executablePath || !fs.existsSync(executablePath)) {
    const project = path.basename(path.dirname(dir)) === 'node_modules' ? path.dirname(path.dirname(dir)) : dir
    return {
      ok: false,
      reason:
        'Chromium not found: playwright-core ' + version + ' wants ' + (executablePath || 'a build that is not installed') + '. ' +
        'Fix: cd ' + project + ' && npx playwright-core install chromium (or set PLANFILE_CHROMIUM to a browser binary)',
    }
  }
  return { ok: true, dir, version, chromium, executablePath }
}

function notReady(reason) {
  console.log('FAIL browser tests not ready :: ' + oneLine(reason))
  process.exit(3)
}

/**
 * → { browser, server, newContext(options?), close() }
 * Exits the process with code 3 and one line of explanation when playwright-core or Chromium is
 * missing. The server has '/blank.html' and, when it has been built, '/planfile.html' (dist/planfile.html).
 * Contexts get the server's origin as baseURL, so openApp(ctx, '/planfile.html') works.
 * Call close() before t.done(): an open browser or server keeps the process alive. close() may be
 * called any number of times. A signal or process.exit also takes the browser down.
 */
export async function launch() {
  const found = locatePlaywright()
  if (!found.ok) notReady(found.reason)
  let browser
  try {
    browser = await found.chromium.launch({ headless: true, executablePath: found.executablePath })
  } catch (err) {
    notReady(
      'Chromium at ' + found.executablePath + ' did not start: ' + oneLine(err.message) + '. Fix: ' +
        (process.env.PLANFILE_CHROMIUM
          ? 'point PLANFILE_CHROMIUM at a working Chromium or Chrome binary, or unset it'
          : 'cd ' + path.dirname(path.dirname(found.dir)) + ' && npx playwright-core install chromium (or set PLANFILE_CHROMIUM)'),
    )
  }
  const server = await startServer()
  server.put('/blank.html', BLANK_HTML)
  // Full Chromium asks for a favicon on every page; a 404 there would be logged as a console error.
  server.put('/favicon.ico', '', 'image/x-icon')
  const main = path.join(distDir(), APP.file + '.html')
  if (fs.existsSync(main)) server.put('/' + APP.file + '.html', fs.readFileSync(main, 'utf8'))

  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
  let closing = null
  const close = () => {
    if (!closing) {
      for (const signal of signals) process.off(signal, onSignal)
      closing = (async () => {
        await browser.close().catch(() => {})
        await server.close()
      })()
    }
    return closing
  }
  // Playwright's own handlers close the browser on SIGTERM and SIGHUP but leave the process running.
  function onSignal(signal) {
    close().finally(() => process.exit(signal === 'SIGINT' ? 130 : 143))
  }
  for (const signal of signals) process.on(signal, onSignal)

  return {
    browser,
    server,
    // Every page of the context, pages a test opens by hand included, asks for the workbench (docs/PARTS.md,
    // "Two screens"): the engine tests were written against that screen. openApp(…, { view: 'board' }) overrides it.
    newContext: async (options = {}) => {
      const ctx = await browser.newContext({ baseURL: server.origin, ...options })
      await ctx.addInitScript({ content: DEFAULT_VIEW_SOURCE })
      return ctx
    },
    close,
  }
}

// Which screen src/app/main.js mounts is read from window.__planfileView when boot has finished. Playwright runs
// init scripts in the order they were added, whether to the context or to the page (probed with playwright-core
// 1.66: context, page, context, page comes out in exactly that order, on a reload too), so the context's script
// runs before the one openApp adds. The two are written so that the order does not matter anyway: the default
// only fills an empty slot, the page's choice always overwrites.
const DEFAULT_VIEW_SOURCE = "if (window.__planfileView === undefined) window.__planfileView = 'workbench'"
const viewSource = (view) => 'window.__planfileView = ' + JSON.stringify(view)

/** Text of a file in dist/. */
export function distText(name = APP.file + '.html') {
  const file = path.join(distDir(), name)
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
    throw new Error(file + ' does not exist: run `node tools/build.mjs` (and `--test-next` for planfile-next.html)')
  }
}

/**
 * A workspace file: `shellHtml` with its data block replaced by `data` (data text, or filled data
 * that is serialised first) and its title set to the workspace name ('Planfile' when the data text
 * does not parse). Synchronous; src/core/format.js is loaded on first use.
 */
export function fileWith(shellHtml, data) {
  const { spliceFile, serializeData, parseDataText, titleOf } = require('../../src/core/format.js')
  if (typeof data !== 'string') return spliceFile(shellHtml, serializeData(data), titleOf(data))
  let title = APP.name
  try {
    title = titleOf(parseDataText(data))
  } catch {
    // broken data text on purpose: keep the default title
  }
  return spliceFile(shellHtml, data, title)
}

// Runs in the page before any page script. Serialised with toString(), so it must not use anything
// from this module's scope.
function installPageHelpers(window) {
  'use strict'
  // Kept from before any page script, so a page (or a test) that replaces timers later cannot stall them.
  const setTimer = window.setTimeout.bind(window)
  const now = Date.now
  const sleep = (ms) => new Promise((resolve) => setTimer(resolve, ms))

  const root = () => navigator.storage.getDirectory()
  const fileHandle = async (name, create) => (await root()).getFileHandle(name, { create })
  const replaceText = async (handle, text) => {
    const writable = await handle.createWritable()
    try {
      await writable.write(text)
      await writable.close()
    } catch (err) {
      await writable.abort().catch(() => {})
      throw err
    }
  }

  async function until(fn, timeoutMs = 5000, label) {
    const deadline = now() + timeoutMs
    let lastError = null
    for (;;) {
      try {
        const value = await fn()
        if (value) return value
        lastError = null
      } catch (err) {
        lastError = err
      }
      if (now() >= deadline) {
        throw new Error(
          (label || 'until(' + String(fn).slice(0, 100) + ')') +
            ' (not true after ' + timeoutMs + ' ms' +
            (lastError ? '; last error: ' + (lastError.message || lastError) : '') + ')',
        )
      }
      await sleep(50)
    }
  }

  window.__t = {
    /** Create or overwrite an origin-private file. */
    async seed(name, text) {
      await replaceText(await fileHandle(name, true), text)
    },
    /** The file's text. */
    async read(name) {
      return (await (await fileHandle(name, false)).getFile()).text()
    },
    /** An outside write to an existing file: a separate handle, createWritable, write, close. */
    async write(name, text) {
      await replaceText(await fileHandle(name, false), text)
    },
    /** The FileSystemFileHandle (a new handle object on every call; the file is created when missing). */
    handle(name) {
      return fileHandle(name, true)
    },
    async link(name) {
      return window.planfile.file.link(await fileHandle(name, true))
    },
    /** A fake handle (tests/lib/fake-handle.mjs). Synchronous. */
    fake(name, text, opts) {
      return window.__makeFakeHandle(name, text, opts)
    },
    /** Resolves with file.status once it is { state: 'linked', dirty: false, saving: false }. */
    async saved(timeoutMs = 5000) {
      let status
      const settled = () => {
        status = window.planfile.file.status
        return status.state === 'linked' && status.dirty === false && status.saving === false ? status : null
      }
      try {
        return await until(settled, timeoutMs, 'saved')
      } catch (err) {
        throw new Error(err.message + '; file.status = ' + JSON.stringify(status))
      }
    },
    /** Polls fn() (sync or async) every 50 ms until it is truthy and resolves with that value. */
    until,
    /** JSON.parse of the data block of a file's text (rule F2: indexOf only). Synchronous. */
    dataOf(htmlText) {
      const marker = ' id="FAMILY-data"'
      const at = htmlText.indexOf(marker)
      const open = at === -1 ? -1 : htmlText.indexOf('>', at + marker.length)
      const end = open === -1 ? -1 : htmlText.indexOf('</script>', open + 1)
      if (end === -1) throw new Error('dataOf: no data block in this text')
      return JSON.parse(htmlText.slice(open + 1, end).replace(/\r\n/g, '\n').trim())
    },
    sleep,
    /** { lastModified, size } of an origin-private file. */
    async stat(name) {
      const file = await (await fileHandle(name, false)).getFile()
      return { lastModified: file.lastModified, size: file.size }
    },
    /** Delete an origin-private file. */
    async remove(name) {
      await (await root()).removeEntry(name)
    },
  }
}

const PAGE_HELPERS_SOURCE = FAKE_HANDLE_SOURCE + ';\n(' + installPageHelpers.toString().replace('FAMILY', APP.family) + ')(window)'

/**
 * Opens `url` (absolute, or a path on the test server) in a new page of `ctx` and returns the page.
 * page.errors collects console errors and uncaught page errors as strings. window.__t and then
 * `init` (a function or a string of JavaScript) run before any script of the page, on every load.
 * With `wait`, waits for window.planfile and for planfile.whenReady when the app has one.
 * `view` picks the screen for this page: 'board' for the product interface, 'workbench' for the test bench.
 * Left out, the page gets the context's default, which is the workbench (see launch().newContext).
 */
export async function openApp(ctx, url, { init, wait = true, view } = {}) {
  const page = await ctx.newPage()
  page.errors = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const where = message.location()
    page.errors.push('console: ' + message.text() + (where && where.url ? ' (' + where.url + ')' : ''))
  })
  page.on('pageerror', (err) => {
    page.errors.push('pageerror: ' + ((err && (err.stack || err.message)) || String(err)))
  })
  // The browser hands a file chooser to the test only once somebody listens for one, and it is told so a moment
  // after the first listener is added. A test that starts to listen in the same breath as it presses Space on a
  // file control (a key press, unlike a click, waits for nothing) can lose that race on a busy machine: the chooser
  // opens for nobody and the test times out. Listening from the start settles it before any key is pressed.
  page.on('filechooser', () => {})
  await page.addInitScript({ content: PAGE_HELPERS_SOURCE })
  if (view !== undefined && view !== null) await page.addInitScript({ content: viewSource(view) })
  if (init !== undefined && init !== null) {
    await page.addInitScript(typeof init === 'string' ? { content: init } : init)
  }
  const response = await page.goto(url)
  if (wait) {
    if (response && response.status() >= 400) {
      throw new Error('openApp: ' + url + ' answered ' + response.status() + ' (is dist/ built?)')
    }
    try {
      await page.waitForFunction(() => !!window.planfile, null, { timeout: READY_TIMEOUT_MS })
    } catch {
      throw new Error(
        'openApp: window.planfile did not appear at ' + url + ' within ' + READY_TIMEOUT_MS / 1000 +
          ' s; page errors: ' + JSON.stringify(page.errors),
      )
    }
    await page.evaluate(async (limit) => {
      const ready = window.planfile.whenReady
      if (!ready) return
      let timer
      const late = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('openApp: planfile.whenReady did not resolve within ' + limit + ' ms')), limit)
      })
      await Promise.race([ready, late]).finally(() => clearTimeout(timer))
    }, READY_TIMEOUT_MS)
  }
  return page
}

/**
 * Copies the origin-private file's current text to the server, so a reload boots from what was
 * saved (spec 16.1, "standing in for a real file"). Returns the text.
 */
export async function publish(page, server, name = APP.file + '.html', urlPath = '/' + name) {
  const text = await page.evaluate((fileName) => window.__t.read(fileName), name)
  server.put(urlPath, text)
  return text
}

/** Go to one page of Settings by the "\u22ef" menu, from the board or from an open menu. `press`: 'click' or 'tap'. */
export async function toSettings(page, tab, press = 'click') {
  const el = (name) => page.locator('[data-test="' + name + '"]')
  if (await el('settings').count()) return el('set-tab-' + tab)[press]()
  if (await el('file-menu').count()) await page.keyboard.press('Escape')
  if (!(await el('app-menu-list').count())) await el('app-menu')[press]()
  await el('menu-settings')[press]()
  await el('set-tab-' + tab)[press]()
}

/** Open the form for one storage, by Settings, Connections: the id of a cloud service, or 'webdav'. */
export async function toStore(page, id) {
  await toSettings(page, 'connections')
  await page.locator('[data-test="set-services"] li[data-id="' + id + '"] [data-test="set-connect"]').click()
}

/**
 * Wait until the form for a storage is done and the list of connections is back, then close Settings.
 * → what the row of the storage `id` says, or null when Settings did not stay open.
 */
export async function backFromStore(page, id) {
  const el = (name) => page.locator('[data-test="' + name + '"]')
  await el('fm-step').waitFor({ state: 'detached' })
  if (!(await el('set-services').count()) || !(await el('set-services').isVisible())) return null
  const said = await page.locator('[data-test="set-services"] li[data-id="' + id + '"] [data-test="set-service-state"]').textContent()
  await el('fs-close').click()
  await el('settings').waitFor({ state: 'detached' })
  return said
}
