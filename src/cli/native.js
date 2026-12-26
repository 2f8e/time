// The command-line tool in the small programs of a release: tools/native/src/main.rs runs this in a JavaScript engine
// of its own and gives it `HOST`, the few things that touch the computer. The last value of the script is the exit
// code. In Node, tools/planfile.mjs does the same work.
import { fail } from './files.js'
import { runCli } from './main.js'
import { APP } from '../parts/app.js'

/** What went wrong with a file, as the program says it: `<code>|<text>`. */
function told(doing, path, err) {
  const [code, ...text] = String((err && err.message) || err).split('|')
  if (code === 'E_NOT_UTF8') return fail('E_NOT_PLANFILE', path + ' is not a Planfile file: it is not UTF-8 text')
  return fail(code, 'cannot ' + doing + ' ' + path + ': ' + text.join('|').replace(/ \(os error \d+\)$/, '').toLowerCase())
}

/** What went wrong with the network or with the program itself: it says so in full. */
function online(fn) {
  try {
    return fn()
  } catch (err) {
    const [code, ...text] = String((err && err.message) || err).split('|')
    const why = text.join('|').replace(/^curl: \(\d+\) /, '')
    if (code !== 'E_SERVER_DOWN') throw fail(code, why)
    throw fail(code, /error: (403|429)\b/.test(why) ? 'GitHub has had too many questions from this network; try again in an hour' : 'GitHub did not hand it out: ' + why)
  }
}

/** Run the command line with what `host` gives: see the functions of tools/native/src/main.rs. */
export function runNative(host) {
  const doing = (what, path, fn) => {
    try {
      return fn()
    } catch (err) {
      throw told(what, path, err)
    }
  }
  return runCli(host.args, {
    program: APP.file,
    source: 'this version (or of the file named with --from)',
    debug: host.debug,
    embedded: true,
    out: (text) => host.out(text),
    err: (text) => host.err(text),
    stdin: () => doing('read', 'standard input', () => host.stdin()),
    read: (path) => doing('read', path, () => host.read(path)),
    write: (path, text) => doing('write', path, () => host.write(path, text)),
    exists: (path) => host.exists(path),
    same: (a, b) => host.same(a, b),
    app: () => ({ path: 'the app in this program', text: host.app() }),
    updater: {
      file: host.file,
      fetch: (url) => online(() => host.fetch(url)),
      install: (url, sha256, version) => online(() => host.install(url, sha256, version)),
    },
  })
}
