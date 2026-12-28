#!/usr/bin/env node
// An app and the skeleton it stands on (docs/PARTS.md). An app is a repository of its own that holds an unchanged copy
// of the skeleton's files beside its own files, and skeleton.json, which says of which version and what they were.
//
//   node tools/skeleton.mjs new <folder> [--example <name>]   a new app: the files of the skeleton and those of an example
//   node tools/skeleton.mjs check                             in an app: is the copy unchanged? Exit code 1 when it is not
//   node tools/skeleton.mjs update --from <skeleton>          in an app: put the files of another version in place
//   node tools/skeleton.mjs take <part> --from <folder>       in an app: put a part of another app in place, or its newer files
//
// A part (record types, their rules, pages, styles, tests) is written in one app and used in others, unchanged. The app
// it is written in names its files in parts.json: { "gives": { "<part>": ["src/parts/time.js", …] } }. The app that
// takes it has them at the same paths, and its parts.json says where they came from and what they were.
//
// `new` is run in the skeleton. Nothing here goes on the network, and `update` changes nothing when the copy was edited.
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MANIFEST = 'skeleton.json'
const PARTS = 'parts.json'

/** Where the files of the skeleton are, in the skeleton as in an app. */
const SHARED = ['src/', 'tools/', 'tests/lib/', 'tests/skeleton/', 'docs/']
/** What belongs to the app inside those folders. The skeleton has such files too: its own, for the bench. */
const OWN = ['src/parts/', 'src/pages/', 'src/services/', 'src/commands/', 'src/css/app.css', 'src/css/parts/', 'src/core/version.js', 'docs/app/']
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

const partsOf = (root) => (existsSync(join(root, PARTS)) ? JSON.parse(readFileSync(join(root, PARTS), 'utf8')) : {})

/** What differs from the parts this app took: ['changed  src/…', …]. */
export function compareParts(root = ROOT) {
  return Object.values(partsOf(root).takes || {}).flatMap(({ files }) =>
    Object.keys(files).flatMap((path) => (!existsSync(join(root, path)) ? ['missing  ' + path] : sumOf(root, path) !== files[path] ? ['changed  ' + path] : [])))
}

/** Where the files of a part may lie: among those that are an app's own, never among the skeleton's. */
const mayGive = (path) => /^(src|tests\/app|docs\/app)\/[\w./-]+$/.test(path) && !path.split('/').includes('..') && !isShared(path)

/** Put the part `name` of the app at `from` into the app at `root`. Nothing is written unless all of it can be. */
export function take(name, from, root = ROOT) {
  const { gives = {} } = partsOf(from)
  if (!Object.prototype.hasOwnProperty.call(gives, name)) throw new Error(from + ' gives no part called ' + name + (Object.keys(gives).length ? '. It gives ' + Object.keys(gives).join(', ') : ''))
  const [here, there] = [manifestOf(root).version, manifestOf(from).version]
  if (here !== there) throw new Error('it stands on skeleton ' + there + ' and this app on ' + here + ': bring both to the same one first')
  const own = partsOf(root)
  const others = Object.entries(own.takes || {}).filter(([other]) => other !== name)
  const before = own.takes && own.takes[name] ? own.takes[name].files : {}
  const paths = gives[name].slice().sort()
  const wrong = [
    ...compareParts(root).filter((line) => Object.prototype.hasOwnProperty.call(before, line.slice(9)) && line.startsWith('changed')),
    ...paths.filter((path) => !mayGive(path)).map((path) => 'not a file an app can give  ' + path),
    ...paths.filter((path) => !existsSync(join(from, path))).map((path) => 'not there  ' + path),
    ...paths.filter((path) => others.some(([, one]) => one.files[path])).map((path) => 'belongs to another part  ' + path),
    ...paths.filter((path) => !before[path] && existsSync(join(root, path)) && existsSync(join(from, path)) && sumOf(root, path) !== sumOf(from, path)).map((path) => 'this app has another file there  ' + path),
  ]
  if (wrong.length) throw new Error('nothing was replaced:\n' + wrong.join('\n'))
  const files = {}
  for (const path of paths) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    cpSync(join(from, path), join(root, path))
    files[path] = sumOf(from, path)
  }
  for (const path of Object.keys(before)) if (!files[path]) rmSync(join(root, path), { force: true })
  const pack = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'))
  const takes = Object.fromEntries([...others, [name, { from: pack.name, version: pack.version, files }]].sort((a, b) => (a[0] < b[0] ? -1 : 1)))
  writeFileSync(join(root, PARTS), JSON.stringify({ ...own, takes }, null, 1) + '\n')
  return { count: paths.length, from: pack.name }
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
      const parts = compareParts()
      if (parts.length) {
        err('a part of another app was edited here. The change belongs into that app first:\n' + parts.join('\n'))
        if (got === null || edited(got).length === 0) return 1
      }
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
    if (cmd === 'take') {
      const from = option('--from')
      if (!from || rest.length !== 1) throw new Error('take needs the name of a part and --from <folder of the app it is written in>')
      if (compare() === null) throw new Error('this is the skeleton, not an app')
      const got = take(rest[0], resolve(from))
      out('took ' + rest[0] + ' from ' + got.from + ': ' + got.count + ' files. Now run the tests')
      return 0
    }
    throw new Error('one of: new <folder> [--example <name>], check, update --from <skeleton>, take <part> --from <app>')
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
