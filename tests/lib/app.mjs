// What the tests that hold for every app (tests/skeleton) share. They know nothing of an app but what it says of
// itself: src/parts, src/pages, src/commands, and the fixture tests/app/sample.mjs.
import { launch, openApp, distText } from './browser.mjs'
import { main } from '../../tools/planfile.mjs'
import { APP } from '../../src/parts/app.js'
import { SAMPLE } from '../app/sample.mjs'

export const q = (name) => '[data-test="' + name + '"]'

/** The command-line tool on files in memory → { code, out }. */
export function tool(files, args) {
  const out = []
  const io = { out: (s) => out.push(s), err: (s) => out.push(s), read: (p) => files[p], write: (p, text) => void (files[p] = text), exists: (p) => p in files, same: (a, b) => a === b }
  const code = main(args, io)
  return { code, out: out.join('\n') }
}

/** The built app `html` as a file with the sample in it, called `name`. */
export function sampleFile(html, name = 'Sample') {
  const files = { app: html }
  for (const args of [['new', 'w', '--name', name, '--from', 'app'], ['apply', 'w', '--ops', JSON.stringify(SAMPLE)]]) {
    const { code, out } = tool(files, args)
    if (code !== 0) throw new Error('the sample does not go into a file: ' + out)
  }
  return files.w
}

// The line that hands the tests the context of the frame. It stands in the module every app has.
const ANCHOR = 'function mountKeys(ctx) {'

/** A browser, and pages of this app that show its own interface. */
export async function launchApp() {
  const b = await launch()
  const built = distText()
  if (built.split(ANCHOR).length !== 2) throw new Error('the built file does not hold "' + ANCHOR + '" exactly once')
  const html = built.replace(ANCHOR, ANCHOR + '\n  window.__ctx = ctx')
  let at = 0
  return {
    ...b,
    html,
    /** A page in a context of its own with the file `text` (the sample, when left out). */
    async open({ text = sampleFile(html), width = 1280, height = 800, touch = false, dark = false, init, name = APP.file + '-' + ++at + '.html' } = {}) {
      b.server.put('/' + name, text)
      const ctx = await b.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, colorScheme: dark ? 'dark' : 'light', acceptDownloads: true })
      const page = await openApp(ctx, '/' + name, { view: 'board', init })
      await page.waitForSelector(q('app-screen'))
      await settled(page)
      return page
    },
  }
}

/** Two frames later everything a change asked for is drawn. */
export const settled = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

/** Change something in the page: the name of the workspace, which every app has. */
export async function rename(page, name) {
  await page.evaluate((to) => window.planfile.store.tx('Rename workspace', (t) => t.update('ws', { name: to })), name)
  await settled(page)
}
