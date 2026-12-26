// The command line of the command-line tool: which commands there are, their options, and what a failure looks like.
// tools/planfile.mjs runs it in Node; the small programs of a release run the same code (tools/native, DECISIONS 60).
import { COMMANDS as OWN, EXAMPLE, HELP, outline } from '../commands/index.js'
import { cmdApply, cmdExport, cmdGet, cmdGitMerge, cmdInfo, cmdList, cmdMerge, cmdName, cmdNew, cmdUpdateApp, cmdValidate, oneLine, usageError } from './files.js'
import { cmdSelfUpdate } from './update.js'
import { APP_VERSION } from '../core/version.js'
import { APP } from '../parts/app.js'

/** The text of `help`. `program` is how the tool is called; `source` says where `new` takes the app from. */
export function usageText(program, source) {
  return `usage: ${program} <command> [arguments]

${HELP}Files
  name <file> [new name]
        the name of the workspace
  new <out.html> --name <name> [--from <html>] [--force]
        a new, empty workspace with the app of ${source}
  info <file> [--json]
        header, build id and schema of the app, record counts, problems
  validate <file>
        exit 0 when nothing is in quarantine and there are no orphans; otherwise list them and exit 1
  export <file> --json | --md
        the data object as JSON, or a Markdown outline
  merge <ours> <theirs> [-o <out>]
        merge theirs into ours and repair card numbers; writes ours unless -o is given
  git-merge <base> <ours> <theirs>
        git merge driver: merges the three files, writes the result into ours, exits 0
  update-app <file> --from <html> [--force]
        replace the app code with that of another ${APP.name} file; the data is kept
  version
  self-update [--check]
        put the newest release in place of this program; --check only says whether there is one.
        The only command that uses the network. Not for the tool in Node

Records: everything a file can hold, for scripts
  list <file> --type <t> [--where field=value]... [--json] [--deleted] [--archived]
        records of one type, in order: id, tab, name
  get <file> <id>
        one record as JSON
  apply <file> --ops <json | @path | -> [--json]
        run operations as one transaction; print the ids of created records. Operations, as a JSON array:
  ${EXAMPLE}
  {"op":"update","id":"<id>","fields":{"title":"...","due":null}}        null clears a field
  {"op":"remove","id":"<id>"}        {"op":"restore","id":"<id>"}
  {"op":"move","id":"<id>","parent":"<container id>","before":"<sibling id>"}   or "after"; neither: to the end

Exit codes: 0 success, 1 failure (the file is left as it was), 2 usage error. The records are described in docs/FORMAT.md.`
}

const need = (cmd, value, name) => {
  if (typeof value !== 'string' || value === '') throw usageError(cmd + ': ' + name + ' is required (usage: ' + COMMANDS[cmd].usage + ')')
  return value
}
/** name → { usage, args (how many, or [least, most]), values, flags, multi, alias, run(parsed, io) }. Those of the app (src/commands) are asked for first. */
const COMMANDS = {
  __proto__: null,
  ...OWN,
  name: { usage: 'name <file> [new name]', args: [1, 2], run: (a, io) => cmdName({ file: a._[0], name: a._[1] }, io) },
  new: {
    usage: 'new <out.html> --name <name> [--from <html>] [--force]',
    args: 1, values: ['name', 'from'], flags: ['force'],
    run: (a, io) => cmdNew({ out: a._[0], name: need('new', a.name, '--name'), from: a.from === undefined ? null : a.from, force: !!a.force }, io),
  },
  info: {
    usage: 'info <file> [--json]',
    args: 1, flags: ['json'],
    run: (a, io) => cmdInfo({ file: a._[0], json: !!a.json }, io),
  },
  validate: {
    usage: 'validate <file>',
    args: 1,
    run: (a, io) => cmdValidate({ file: a._[0] }, io),
  },
  list: {
    usage: 'list <file> --type <t> [--where field=value]... [--json] [--deleted] [--archived]',
    args: 1, values: ['type'], multi: ['where'], flags: ['json', 'deleted', 'archived'],
    run: (a, io) => cmdList({ file: a._[0], type: need('list', a.type, '--type'), where: a.where, json: !!a.json, deleted: !!a.deleted, archived: !!a.archived }, io),
  },
  get: {
    usage: 'get <file> <id>',
    args: 2,
    run: (a, io) => cmdGet({ file: a._[0], id: a._[1] }, io),
  },
  apply: {
    usage: 'apply <file> --ops <json | @path | -> [--json]',
    args: 1, values: ['ops'], flags: ['json'],
    run: (a, io) => cmdApply({ file: a._[0], ops: need('apply', a.ops, '--ops'), json: !!a.json }, io),
  },
  merge: {
    usage: 'merge <ours> <theirs> [-o <out>]',
    args: 2, values: ['out'], alias: { '-o': 'out' },
    run: (a, io) => cmdMerge({ ours: a._[0], theirs: a._[1], out: a.out === undefined ? null : a.out }, io),
  },
  'git-merge': {
    usage: 'git-merge <base> <ours> <theirs>',
    args: 3,
    run: (a, io) => cmdGitMerge({ base: a._[0], ours: a._[1], theirs: a._[2] }, io),
  },
  'update-app': {
    usage: 'update-app <file> --from <html> [--force]',
    args: 1, values: ['from'], flags: ['force'],
    run: (a, io) => cmdUpdateApp({ file: a._[0], from: io.embedded && a.from === undefined ? null : need('update-app', a.from, '--from'), force: !!a.force }, io),
  },
  'self-update': { usage: 'self-update [--check]', args: 0, flags: ['check'], run: (a, io) => cmdSelfUpdate({ check: !!a.check }, io) },
  export: {
    usage: 'export <file> --json | --md',
    args: 1, flags: ['json', 'md'],
    run: (a, io) => cmdExport({ file: a._[0], json: !!a.json, md: !!a.md, outline }, io),
  },
}

/** Options and positional arguments of one command. `--name value` and `--name=value` both work; `--` ends the options. */
function parseArgs(cmd, argv) {
  const spec = COMMANDS[cmd]
  const values = spec.values || []
  const flags = spec.flags || []
  const multi = spec.multi || []
  const alias = spec.alias || {}
  const bad = (message) => usageError(cmd + ': ' + message + ' (usage: ' + spec.usage + ')')
  const out = { _: [] }
  for (const name of multi) out[name] = []
  let literal = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (literal || arg === '-' || !arg.startsWith('-')) {
      out._.push(arg)
      continue
    }
    if (arg === '--') {
      literal = true
      continue
    }
    let name = arg
    let inline
    const eq = arg.indexOf('=')
    if (arg.startsWith('--') && eq > 0) {
      name = arg.slice(0, eq)
      inline = arg.slice(eq + 1)
    }
    const key = Object.hasOwn(alias, name) ? alias[name] : name.startsWith('--') ? name.slice(2) : null
    if (key !== null && flags.includes(key)) {
      if (inline !== undefined) throw bad(name + ' takes no value')
      out[key] = true
    } else if (key !== null && (values.includes(key) || multi.includes(key))) {
      let value = inline
      if (value === undefined) {
        if (i + 1 >= argv.length) throw bad(name + ' needs a value')
        value = argv[++i]
      }
      if (multi.includes(key)) out[key].push(value)
      else out[key] = value
    } else throw bad('unknown option ' + name)
  }
  const [least, most] = Array.isArray(spec.args) ? spec.args : [spec.args, spec.args]
  if (out._.length < least) throw bad('missing argument')
  if (out._.length > most) throw bad('unexpected argument ' + JSON.stringify(out._[most]))
  return out
}

/**
 * Run one command. Returns the exit code: 0 success, 1 failure, 2 usage error. A failure prints exactly one line,
 * `planfile: <message>`, on standard error. `io` is what src/cli/files.js, context, describes; beside that `debug`
 * asks for the stack of an internal error, and `source` is for the text of `help`.
 */
export function runCli(argv, io) {
  try {
    if (argv.length === 0) throw usageError('no command given (try --help)')
    const cmd = argv[0]
    const options = argv.includes('--') ? argv.slice(0, argv.indexOf('--')) : argv
    if (cmd === 'help' || options.includes('--help') || options.includes('-h')) {
      io.out(usageText(io.program, io.source))
      return 0
    }
    if (cmd === 'version' || cmd === '--version') {
      io.out(APP.file + ' ' + APP_VERSION)
      return 0
    }
    if (!COMMANDS[cmd]) throw usageError('unknown command ' + JSON.stringify(cmd) + ' (try --help)')
    return COMMANDS[cmd].run(parseArgs(cmd, argv.slice(1)), io).code
  } catch (e) {
    const code = e && typeof e.code === 'string' ? e.code : null
    if (code === null) {
      // not a failure this tool raises on purpose: a bug. Still one line; the stack only when asked for.
      io.err(APP.file + ': internal error: ' + oneLine((e && e.message) || e))
      if (io.debug && e && e.stack) io.err(e.stack)
      return 1
    }
    io.err(APP.file + ': ' + oneLine(e.message) + ' (' + code + ')')
    return code === 'E_USAGE' ? 2 : 1
  }
}
