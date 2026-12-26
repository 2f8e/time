#!/usr/bin/env node
// An app and the skeleton it stands on (docs/PARTS.md). An app is a repository of its own that holds an unchanged copy
// of the skeleton's files beside its own files, and skeleton.json, which says of which version and what they were.
//
//   node tools/skeleton.mjs new <folder> [--example <name>]   a new app: the files of the skeleton and those of an example
//   node tools/skeleton.mjs check                             in an app: is the copy unchanged? Exit code 1 when it is not
//   node tools/skeleton.mjs update --from <skeleton>          in an app: put the files of another version in place
//
// `new` is run in the skeleton. Nothing here goes on the network, and `update` changes nothing when the copy was edited.
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MANIFEST = 'skeleton.json'

/** Where the files of the skeleton are, in the skeleton as in an app. */
const SHARED = ['src/', 'tools/', 'tests/lib/', 'tests/skeleton/', 'docs/']
/** What belongs to the app inside those folders. The skeleton has such files too: its own, for the bench. */
const OWN = ['src/parts/', 'src/pages/', 'src/commands/', 'src/css/app.css', 'src/core/version.js', 'docs/app/']
/** What the skeleton keeps for itself: its fixtures speak of the record types of the bench. */
const BENCH = ['docs/UPSTREAM.md', 'tests/lib/fixtures.mjs', 'tests/lib/m9-dav.mjs', 'tests/lib/markdown-corpus.mjs']

const under = (list, path) => list.some((one) => (one.endsWith('/') ? path.startsWith(one) : path === one))
export const isShared = (path) => under(SHARED, path) && !under(OWN, path) && !under(BENCH, path)

function walk(root, dir = '', out = []) {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = dir + entry.name
    if (entry.isDirectory()) {
      if (!['node_modules', 'target', '.git', 'dist'].includes(entry.name)) walk(root, path + '/', out)
    } else out.push(path)
  }
  return out
}
const sharedOf = (root) => SHARED.filter((dir) => existsSync(join(root, dir))).flatMap((dir) => walk(root, dir)).filter(isShared).sort()
const sumOf = (root, path) => createHash('sha256').update(readFileSync(join(root, path))).digest('hex')
const manifestOf = (root) => {
  if (!existsSync(join(root, MANIFEST))) throw new Error('there is no ' + MANIFEST + ' in ' + root)
  return JSON.parse(readFileSync(join(root, MANIFEST), 'utf8'))
}

/** What differs from what skeleton.json says: { version, changed, missing, added }, or null in the skeleton itself. */
export function compare(root = ROOT) {
  const { version, files } = manifestOf(root)
  if (!files) return null
  const have = sharedOf(root)
  return {
    version,
    changed: have.filter((path) => files[path] && sumOf(root, path) !== files[path]),
    missing: Object.keys(files).filter((path) => !have.includes(path)),
    added: have.filter((path) => !files[path]),
  }
}

/** Copy the skeleton at `from` into the app at `to`, and write down what it was. */
function put(from, to) {
  const { version, files: copied } = manifestOf(from)
  if (copied) throw new Error(from + ' is an app, not the skeleton')
  const files = {}
  for (const path of sharedOf(from)) {
    mkdirSync(dirname(join(to, path)), { recursive: true })
    cpSync(join(from, path), join(to, path))
    files[path] = sumOf(from, path)
  }
  writeFileSync(join(to, MANIFEST), JSON.stringify({ version, files }, null, 1) + '\n')
  return { version, files }
}

export function create(to, example = 'list', from = ROOT) {
  const own = join(from, 'examples', example)
  if (!/^[a-z][a-z0-9-]*$/.test(example) || !existsSync(own)) throw new Error('there is no example called ' + example)
  if (existsSync(to) && (!statSync(to).isDirectory() || readdirSync(to).some((name) => name !== '.git'))) throw new Error(to + ' is not an empty folder')
  const { version, files } = put(from, to)
  cpSync(own, to, { recursive: true })
  for (const name of ['LICENSE', '.gitignore']) if (!existsSync(join(to, name))) cpSync(join(from, name), join(to, name))
  return { version, count: Object.keys(files).length }
}

const edited = ({ changed, missing, added }) => [...changed.map((p) => 'changed  ' + p), ...missing.map((p) => 'missing  ' + p), ...added.map((p) => 'added    ' + p)]

export function update(from, root = ROOT) {
  const now = compare(root)
  if (now === null) throw new Error('this is the skeleton, not an app')
  const wrong = edited(now)
  if (wrong.length) throw new Error('the copy was edited, so nothing was replaced:\n' + wrong.join('\n'))
  const before = Object.keys(manifestOf(root).files)
  const { version, files } = put(from, root)
  for (const path of before) if (!files[path]) rmSync(join(root, path))
  return { from: now.version, to: version }
}

/** Returns the exit code. */
export function main(argv = process.argv.slice(2), { out = (s) => console.log(s), err = (s) => console.error(s) } = {}) {
  const [cmd, ...rest] = argv
  const option = (name) => {
    const at = rest.indexOf(name)
    return at < 0 ? undefined : rest.splice(at, 2)[1]
  }
  try {
    if (cmd === 'new') {
      const example = option('--example')
      if (rest.length !== 1) throw new Error('new needs one folder')
      const to = resolve(rest[0])
      const made = create(to, example)
      out('made ' + (relative(process.cwd(), to) || '.') + ' with ' + made.count + ' files of skeleton ' + made.version + '. Next: src/parts/app.js, which says who the app is (docs/PARTS.md)')
      return 0
    }
    if (cmd === 'check') {
      const got = compare()
      if (got === null) return out('this is the skeleton itself, version ' + manifestOf(ROOT).version), 0
      const wrong = edited(got)
      if (wrong.length === 0) return out('unchanged: skeleton ' + got.version), 0
      err('this copy of skeleton ' + got.version + ' was edited. A change belongs into the skeleton first:\n' + wrong.join('\n'))
      return 1
    }
    if (cmd === 'update') {
      const from = option('--from')
      if (!from) throw new Error('update needs --from <folder of the skeleton>')
      const got = update(resolve(from))
      out('skeleton ' + got.from + ' \u2192 ' + got.to + '. Now run the tests')
      return 0
    }
    throw new Error('one of: new <folder> [--example <name>], check, update --from <skeleton>')
  } catch (e) {
    err('skeleton: ' + e.message)
    return 1
  }
}

const isEntryPoint = () => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}
if (isEntryPoint()) process.exitCode = main()
