#!/usr/bin/env node
// The Planfile command-line tool in Node (spec section 13, rules C1 to C3). Node built-ins only.
//
//   node tools/planfile.mjs <command> [arguments]        (see help)
//
// What it does is in src/cli; this file gives it files, standard input and output. The small programs of a release
// run the same code in a shell of their own (tools/native). Importing this file has no side effects; the command
// line runs only when it is the process entry point.

import { closeSync, existsSync, fchmodSync, fsyncSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { runCli, usageText } from '../src/cli/main.js'
import { APP } from '../src/parts/app.js'
import { PlanfileError } from '../src/core/errors.js'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** The built file `new` copies the app from when `--from` is not given. */
export const DEFAULT_SOURCE = join(ROOT, 'dist', APP.file + '.html')

const PROGRAM = 'node tools/planfile.mjs'
const SOURCE = 'a built file (default: dist/' + APP.file + '.html)'
export const USAGE = usageText(PROGRAM, SOURCE)

/** A disk failure as a short error: `cannot read x.html: no such file or directory`, keeping Node's code. */
function diskError(doing, path, err) {
  const why = String((err && err.message) || err).replace(/^[A-Z0-9_]+: /, '').replace(/, [a-z]+\b.*$/s, '')
  const out = new Error('cannot ' + doing + ' ' + path + ': ' + why)
  out.code = (err && err.code) || 'E_IO'
  return out
}

/** All of standard input as text. Reads the descriptor directly: a pipe may answer EAGAIN before it has data. */
function readStdin() {
  const chunks = []
  const buf = Buffer.alloc(65536)
  const pause = new Int32Array(new SharedArrayBuffer(4))
  for (;;) {
    let n
    try {
      n = readSync(0, buf, 0, buf.length, null)
    } catch (err) {
      if (err.code === 'EAGAIN') {
        Atomics.wait(pause, 0, 0, 20)
        continue
      }
      if (err.code === 'EOF') break
      throw diskError('read', 'standard input', err)
    }
    if (n === 0) break
    chunks.push(Buffer.from(buf.subarray(0, n)))
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** The text of a file. Refuses bytes that are not UTF-8: writing them back would change them. */
function readText(path, name) {
  let bytes
  try {
    bytes = readFileSync(path)
  } catch (err) {
    throw diskError('read', name, err)
  }
  const text = bytes.toString('utf8')
  if (!Buffer.from(text, 'utf8').equals(bytes)) throw new PlanfileError('E_NOT_PLANFILE', name + ' is not a Planfile file: it is not UTF-8 text')
  return text
}

/**
 * C1: write `<target>.<pid>.tmp` beside the target, then rename it over the target, so a reader sees the old file
 * or the new one and never a part of either. C2: on any failure the temp file is removed and the target is as it was.
 */
export function writeFileAtomic(path, text) {
  let target = path
  try {
    target = realpathSync(path) // a link stays a link: the file it names is the one replaced
  } catch {
    // a new file
  }
  const temp = target + '.' + process.pid + '.tmp'
  let fd = null
  try {
    let mode = null
    try {
      const st = statSync(target)
      if (st.isFile()) mode = st.mode & 0o7777
    } catch {
      // a new file: the default mode
    }
    fd = openSync(temp, 'w')
    if (mode !== null) fchmodSync(fd, mode)
    writeFileSync(fd, text, 'utf8')
    fsyncSync(fd)
    closeSync(fd)
    fd = null
    renameSync(temp, target)
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        // the first failure is the one to report
      }
    }
    try {
      rmSync(temp, { force: true })
    } catch {
      // the first failure is the one to report
    }
    throw err
  }
}

/**
 * Run the command line. Returns the exit code: 0 success, 1 failure, 2 usage error. `io` may replace `out`, `err`
 * (functions taking one line), `stdin` (a function returning text), `cwd`, `now`, `rand` and `schema`, and any other
 * part of what src/cli/files.js, context, describes: that is how the tests call it in-process.
 */
export function main(argv = process.argv.slice(2), io = {}) {
  const at = (path) => resolve(io.cwd || process.cwd(), path)
  return runCli(argv, {
    program: PROGRAM,
    source: SOURCE,
    debug: !!process.env.PLANFILE_DEBUG,
    out: (text) => process.stdout.write(text + '\n'),
    err: (text) => process.stderr.write(text + '\n'),
    stdin: readStdin,
    read: (path) => readText(at(path), path),
    write: (path, text) => {
      try {
        writeFileAtomic(at(path), text)
      } catch (err) {
        throw diskError('write', path, err)
      }
    },
    exists: (path) => existsSync(at(path)),
    same: (a, b) => at(a) === at(b),
    app: () => {
      if (!existsSync(DEFAULT_SOURCE)) throw new PlanfileError('E_NO_APP', 'there is no built app at ' + DEFAULT_SOURCE + ': run `node tools/build.mjs`, or name a file with --from')
      return { path: DEFAULT_SOURCE, text: readText(DEFAULT_SOURCE, DEFAULT_SOURCE) }
    },
    ...io,
  })
}

function isEntryPoint() {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isEntryPoint()) {
  // a reader that closes the pipe early is not a failure of the command
  process.stdout.on('error', (err) => {
    if (!err || err.code !== 'EPIPE') throw err
  })
  process.exitCode = main()
}
