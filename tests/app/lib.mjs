// What the unit tests of Time share. Import this first: it sets the zone, New York, before any date is made.
process.env.TZ = 'America/New_York'
import { main } from '../../tools/planfile.mjs'
import { createClock } from '../../src/core/clock.js'
import { emptyData, extractDataText, parseDataText } from '../../src/core/format.js'
import { createStore } from '../../src/core/store.js'
import { SCHEMA } from '../../src/core/version.js'
import { buildHtml } from '../../tools/build.mjs'

/** A moment on the clock in New York: at('2027-01-15 09:00'). */
export const at = (text) => new Date(text.replace(' ', 'T')).getTime()

let seed = 1
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
let client = 0

/** An empty store whose clock stands at `time.now`. */
export function storeAt(time) {
  const now = () => time.now
  return createStore({ data: emptyData(SCHEMA), clock: createClock({ now, client: 'a' + String(++client).padStart(3, '0') }), now, rand })
}

/** Files in memory, and the tool on them at a moment: tool(files, now)('log', 'w', …) → { code, out, err }. */
export const tool = (files, now) => (...args) => {
  const out = []
  const err = []
  const code = main(args, {
    out: (s) => out.push(s), err: (s) => err.push(s), read: (p) => files[p], write: (p, text) => void (files[p] = text),
    exists: (p) => p in files, same: (a, b) => a === b, now: () => now, rand,
  })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

const { html } = await buildHtml()
/** Files with one workspace `w`, made at `now` by these commands (each a list of words, without the file). */
export function workspace(now, commands = []) {
  const files = { app: html }
  const run = tool(files, now)
  for (const args of [['new', 'w', '--name', 'Work', '--from', 'app'], ...commands.map(([cmd, ...rest]) => [cmd, 'w', ...rest])]) {
    const got = run(...args)
    if (got.code !== 0) throw new Error(args.join(' ') + ': ' + got.err)
  }
  return files
}

/** The live records of a type in a file. */
export const records = (text, type) => parseDataText(extractDataText(text)).records.filter((rec) => rec.type === type && !rec.deleted)

/**
 * Two copies of a file, changed apart from each other and joined both ways round. `here` and `there` are lists of
 * [moment, command, …words]. → { a, b, same }: the two results, and whether they hold the same records.
 */
export function apart(files, here, there, later) {
  const two = { ...files, a: files.w, b: files.w }
  for (const [name, steps] of [['a', here], ['b', there]]) {
    for (const [now, cmd, ...rest] of steps) {
      const got = tool(two, now)(cmd, name, ...rest)
      if (got.code !== 0) throw new Error(cmd + ' ' + rest.join(' ') + ': ' + got.err)
    }
  }
  const x = two.a
  const run = tool(two, later)
  for (const args of [['merge', 'a', 'b'], ['merge', 'b', 'x']]) {
    two.x = x
    const got = run(...args)
    if (got.code !== 0) throw new Error(args.join(' ') + ': ' + got.err)
  }
  const all = (text) => JSON.stringify(parseDataText(extractDataText(text)).records)
  return { a: two.a, b: two.b, same: all(two.a) === all(two.b) }
}
