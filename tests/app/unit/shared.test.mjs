// The part "time" is used unchanged by other apps (docs/PARTS.md, "Parts from other apps"): what it imports has to be
// there as well, and its words are those of the app it is in.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { suite } from '../../lib/assert.mjs'

const t = suite('shared')
const root = new URL('../../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const parts = existsSync(new URL('parts.json', root)) ? JSON.parse(read('parts.json')) : {}
const files = parts.gives && parts.gives.time ? parts.gives.time : Object.keys(parts.takes.time.files)

const mine = ['src/pages', 'src/parts', 'src/css/parts', 'src/commands'].flatMap((dir) => readdirSync(new URL(dir, root)).filter((name) => name.startsWith('time')).map((name) => dir + '/' + name))
t.eq(mine.filter((path) => !files.includes(path)), [], 'every file of the part is handed on with it')

const imports = files.filter((path) => path.startsWith('src/') && path.endsWith('.js')).flatMap((path) => Array.from(read(path).matchAll(/^import .* from '([^']+)'/gm), ([, from]) => [path, new URL(from, new URL(path, root)).pathname.slice(root.pathname.length)]))
const allowed = (path) => /^src\/(core|shell|platform|cli)\//.test(path) || path === 'src/parts/app.js' || files.includes(path)
t.eq(imports.filter(([, to]) => !allowed(to)), [], 'it imports from the skeleton and from itself, and from nothing an app has of its own')
t.ok(imports.length > 40, 'and that was looked for', String(imports.length))

const said = files.filter((path) => path.startsWith('src/pages/')).flatMap((path) => Array.from(read(path).replace(/^\s*\/\/.*$/gm, '').matchAll(/'[^'\n(){}=]*\b[Cc]ustomers?\b [^'\n(){}=]*'/g), ([words]) => path + ' ' + words))
t.eq(said, [], 'no page says "customer" in a sentence: an app may call them something else')
t.done()
