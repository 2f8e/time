#!/usr/bin/env node
// Test runner (spec 16.1).
//
//   node tools/test.mjs [filter…] [--upto N] [--jobs n] [--timeout s] [--list] [--no-build]
//
// Runs tests/unit/*.test.mjs and tests/browser/*.test.mjs, each as its own `node <file>` process.
// The files that measure speed (ALONE below) run last, one at a time, whatever --jobs says.
// A file passes when it exits 0, prints no line starting with `FAIL`, and prints at least one `ok` line.
// Exit codes: 0 all passed, 1 failures, 2 usage, 3 not ready (the build, playwright-core or Chromium).
import { APP } from '../src/parts/app.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')
const KILL_GRACE_MS = 2000
/** Files that hold the app to a time limit: beside other tests they would measure how busy the computer is. */
const ALONE = /-scale(-[a-z0-9-]+)?\.test\.mjs$/

const USAGE = `usage: node tools/test.mjs [filter…] [--upto N] [--jobs n] [--timeout s] [--list] [--no-build]

  filter       run only the files whose path (tests/unit/m1-clock.test.mjs) contains one of the filters
  --upto N     run only the files of milestones 0 to N (names starting m0- … mN-)
  --jobs n     files run at once (default 4); the speed tests (…-scale…) always run last, one at a time
  --timeout s  seconds allowed per file before it is killed and counted as failed (default 120)
  --list       print the matching files and stop
  --no-build   do not run tools/build.mjs first

exit codes: 0 all passed, 1 failures, 2 usage, 3 not ready (build failed, or playwright-core / Chromium missing)`

function usageError(message) {
  console.error('test.mjs: ' + message)
  console.error(USAGE)
  process.exit(2)
}

function parseArgs(argv) {
  const opts = { filters: [], upto: null, jobs: 4, timeout: 120, list: false, build: true }
  const numeric = {
    '--upto': (text) => (/^\d+$/.test(text) ? Number(text) : NaN),
    '--jobs': (text) => (/^\d+$/.test(text) && Number(text) >= 1 ? Number(text) : NaN),
    '--timeout': (text) => (/^\d+(\.\d+)?$/.test(text) && Number(text) > 0 ? Number(text) : NaN),
  }
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      process.exit(0)
    }
    if (!arg.startsWith('-')) {
      opts.filters.push(arg)
      continue
    }
    let value = null
    const eq = arg.indexOf('=')
    if (eq !== -1) {
      value = arg.slice(eq + 1)
      arg = arg.slice(0, eq)
    }
    if (arg === '--list' || arg === '--no-build') {
      if (value !== null) usageError(arg + ' takes no value')
      if (arg === '--list') opts.list = true
      else opts.build = false
    } else if (arg in numeric) {
      if (value === null) value = i + 1 < argv.length ? argv[++i] : ''
      const number = numeric[arg](value)
      if (Number.isNaN(number)) usageError(arg + ' needs a number, got "' + value + '"')
      opts[arg.slice(2)] = number
    } else {
      usageError('unknown option ' + argv[i])
    }
  }
  return opts
}

/** Every test file, as { rel: 'tests/unit/x.test.mjs', abs, kind, name }, unit before browser. */
function discover() {
  const files = []
  // The tests of the engine (in the skeleton only), those that hold for every app, and those of this app.
  for (const at of ['unit', 'browser', 'skeleton/unit', 'skeleton/browser', 'app/unit', 'app/browser']) {
    const kind = at.split('/').pop()
    const dir = path.join(ROOT, 'tests', at)
    let names = []
    try {
      names = fs.readdirSync(dir)
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
    }
    for (const name of names.filter((n) => n.endsWith('.test.mjs')).sort()) {
      files.push({ rel: 'tests/' + at + '/' + name, abs: path.join(dir, name), kind, name })
    }
  }
  return files
}

function milestoneOf(name) {
  const match = /^m(\d+)-/.exec(name)
  return match ? Number(match[1]) : null
}

function runBuilds(logDir) {
  const tool = path.join(ROOT, 'tools', 'build.mjs')
  if (!fs.existsSync(tool)) {
    console.error('not ready: tools/build.mjs does not exist, so dist/ cannot be built. Fix: write the build tool, or pass --no-build to run tests that need no built file.')
    process.exit(3)
  }
  let log = ''
  for (const extra of [[], ['--test-next']]) {
    const command = ['tools/build.mjs', ...extra]
    const result = spawnSync(process.execPath, command, { cwd: ROOT, encoding: 'utf8' })
    const output = (result.stdout || '') + (result.stderr || '') + (result.error ? String(result.error) + '\n' : '')
    log += '$ node ' + command.join(' ') + '\n' + output
    fs.writeFileSync(path.join(logDir, 'build.log'), log)
    if (result.status !== 0) {
      process.stdout.write(output.endsWith('\n') || output === '' ? output : output + '\n')
      console.error(
        'not ready: `node ' + command.join(' ') + '` failed (' +
          (result.signal ? 'signal ' + result.signal : 'exit code ' + result.status) +
          '). Fix the build (output above), or pass --no-build to test the dist/ that is already there.',
      )
      process.exit(3)
    }
  }
}

const running = new Set()
let interrupted = false

function runFile(file, opts, logDir) {
  return new Promise((resolve) => {
    const logPath = path.join(logDir, file.rel.slice('tests/'.length).replace(/\//g, '-').replace(/\.test\.mjs$/, '') + '.log')
    // Both streams go to one file descriptor, so the log keeps the order the test wrote in.
    const fd = fs.openSync(logPath, 'w')
    const started = Date.now()
    const child = spawn(process.execPath, [file.abs], {
      cwd: ROOT,
      env: { ...process.env, PLANFILE_DIST: DIST },
      stdio: ['ignore', fd, fd],
    })
    running.add(child)
    let timedOut = false
    let killTimer = null
    // SIGTERM first, so a browser test can close Chromium; SIGKILL if it does not go.
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
      killTimer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS)
    }, opts.timeout * 1000)
    let spawnError = null
    child.on('error', (err) => {
      spawnError = err
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      clearTimeout(killTimer)
      running.delete(child)
      fs.closeSync(fd)
      const seconds = (Date.now() - started) / 1000
      const lines = fs.readFileSync(logPath, 'utf8').split('\n')
      const okCount = lines.filter((line) => /^ok\b/.test(line)).length
      const failLines = lines.filter((line) => line.startsWith('FAIL'))
      const reasons = []
      if (spawnError) reasons.push('could not start: ' + spawnError.message)
      if (timedOut) reasons.push('timed out after ' + opts.timeout + ' s and was killed')
      else if (signal) reasons.push('killed by ' + signal)
      else if (code !== 0) reasons.push('exit code ' + code)
      if (!timedOut && !failLines.length && okCount === 0) reasons.push('printed no ok line')
      const passed = !spawnError && !timedOut && code === 0 && failLines.length === 0 && okCount > 0
      if (reasons.length) fs.appendFileSync(logPath, '# runner: ' + reasons.join('; ') + '\n')
      // What to show for a failure that printed no FAIL line: the end of its output.
      const tail = failLines.length ? [] : lines.filter((line) => line.trim() !== '').slice(-8)
      // tests/lib/browser.mjs exits 3 when the browser is found but will not start.
      const notReady = file.kind === 'browser' && code === 3
      resolve({ file, passed, notReady, okCount, failLines, reasons, tail, seconds, logPath })
    })
  })
}

function report(result) {
  const { file, passed, okCount, failLines, reasons, tail, seconds } = result
  const out = [
    (passed ? 'PASS  ' : 'FAIL  ') + file.rel + '  ' + okCount + ' ok, ' + failLines.length + ' FAIL  ' + seconds.toFixed(1) + 's' +
      (reasons.length ? '  (' + reasons.join('; ') + ')' : ''),
  ]
  if (!passed) {
    for (const line of failLines) out.push('      ' + line)
    for (const line of tail) out.push('      | ' + line)
    out.push('      log: ' + result.logPath)
  }
  console.log(out.join('\n'))
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const all = discover()
  const selected = all.filter((file) => {
    if (opts.upto !== null) {
      const milestone = milestoneOf(file.name)
      if (milestone === null || milestone > opts.upto) return false
    }
    return opts.filters.length === 0 || opts.filters.some((filter) => file.rel.includes(filter))
  })
  if (selected.length === 0) {
    const asked = [...opts.filters.map((f) => '"' + f + '"'), ...(opts.upto !== null ? ['--upto ' + opts.upto] : [])]
    usageError('no test file matches' + (asked.length ? ' ' + asked.join(' ') : '') + ' (' + all.length + ' test files exist; --list shows them)')
  }
  if (opts.list) {
    for (const file of selected) console.log(file.rel)
    return 0
  }
  for (const file of selected) {
    if (milestoneOf(file.name) === null) console.log('note: ' + file.rel + ' does not start with m<N>- (spec 16.1); --upto will never select it')
  }

  // Not ready? Say so before spending time on anything else. Only browser tests need Playwright.
  if (selected.some((file) => file.kind === 'browser')) {
    const { locatePlaywright } = await import('../tests/lib/browser.mjs')
    const found = locatePlaywright()
    if (!found.ok) {
      console.error('not ready: ' + found.reason)
      return 3
    }
  }

  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planfile-test-'))
  if (opts.build) runBuilds(logDir)
  else if (!fs.existsSync(path.join(DIST, APP.file + '.html'))) {
    console.log('note: the built file does not exist and --no-build was given; tests that need the built file will fail')
  }

  const started = Date.now()
  const results = []
  const runAll = async (files, jobs) => {
    let next = 0
    const worker = async () => {
      while (next < files.length && !interrupted) {
        const result = await runFile(files[next++], opts, logDir)
        results.push(result)
        report(result)
      }
    }
    await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, worker))
  }
  await runAll(selected.filter((file) => !ALONE.test(file.name)), opts.jobs)
  await runAll(selected.filter((file) => ALONE.test(file.name)), 1)

  const failed = results.filter((r) => !r.passed)
  const okTotal = results.reduce((sum, r) => sum + r.okCount, 0)
  const failTotal = results.reduce((sum, r) => sum + r.failLines.length, 0)
  console.log('logs: ' + logDir)
  if (failed.length) console.log('failed: ' + failed.map((r) => r.file.rel).sort().join(' '))
  console.log(
    '# ' + results.length + ' file' + (results.length === 1 ? '' : 's') + ': ' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed; ' +
      okTotal + ' ok, ' + failTotal + ' FAIL; ' + ((Date.now() - started) / 1000).toFixed(1) + 's',
  )
  const unready = results.find((r) => r.notReady)
  if (unready) {
    console.error('not ready: the browser did not start for ' + unready.file.rel + '; its FAIL line above says why and how to fix it')
    return 3
  }
  return failed.length ? 1 : 0
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    interrupted = true
    for (const child of running) child.kill('SIGTERM')
    setTimeout(() => {
      for (const child of running) child.kill('SIGKILL')
      process.exit(signal === 'SIGINT' ? 130 : 143)
    }, running.size ? 500 : 0)
  })
}

process.exitCode = await main()
