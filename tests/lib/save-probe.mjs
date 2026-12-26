// Helpers for the save tests that run on a controlled clock (tests/browser/m6-save-rules, m6-save-pace).
//
// Playwright's clock (page.clock) replaces Date, setTimeout, setInterval, requestAnimationFrame and performance in
// the page. Measured with playwright-core 1.66 and this app:
//   - the engine's timers and Date.now() follow it exactly: a change made at T is written at T + 400, not at T + 399
//   - window.__t.sleep / __t.until / __t.saved are made of the page's setTimeout, so on a paused clock they never
//     come back: wait from Node (idle, page.waitForFunction) instead
//   - one big runFor() or fastForward() fires each due timer but not what it starts: a poll or a retry arms its
//     successor only after its file work, which is real asynchronous work. Step to each boundary and idle() there
//   - performance.now() stands still as well: measure durations in a context without the clock
//
//   const ctx = await pausedContext(b, T0)                    // a context whose clock stands still at T0
//   const page = await openApp(ctx, '/planfile.html', { init: installProbe })
//   await begin(page, 'planfile.html', html)                  // window.fake, window.probe, window.heard; linked
//   await advance(page, 399)                                  // run the clock, then let the engine come to rest
//   const s = await look(page)                                // plain values: status, calls, ops, the file's data
//
// The probe wraps a fake handle (tests/lib/fake-handle.mjs) so that every disk operation is recorded:
//   probe.ops       [{ n, op, start, end, ok, error, blob, options }] in start order; op is getFile, text,
//                   createWritable, write, close or abort; start and end are Date.now() of the page (the fake clock)
//   probe.overlaps  one line for every operation that started while another was in flight (rule S1: none)
//   probe.slow      real task hops spent inside every operation, so that an overlap has room to happen
//   probe.hold(op)  the next operations of that kind wait until probe.release(op)

/** Runs in the page before any page script: pass it as openApp's `init`. Must not use this module's scope. */
export function installProbe() {
  'use strict'
  const probes = []
  // A real task hop. MessageChannel is not one of the things the fake clock replaces.
  const hop = () =>
    new Promise((resolve) => {
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {
        channel.port1.close()
        resolve()
      }
      channel.port2.postMessage(0)
    })
  window.__hop = hop

  window.__probe = function probe(fake) {
    const ops = []
    const state = { ops, overlaps: [], inFlight: 0, running: null, slow: 0, gates: {} }
    async function run(op, info, fn) {
      const entry = { n: ops.length, op, start: Date.now(), end: null, ok: null, error: null, ...info }
      if (state.inFlight > 0) state.overlaps.push('#' + entry.n + ' ' + op + ' started during ' + state.running)
      ops.push(entry)
      state.inFlight++
      state.running = op
      try {
        for (let i = 0; i < state.slow; i++) await hop()
        if (state.gates[op]) await state.gates[op].promise
        const out = await fn()
        for (let i = 0; i < state.slow; i++) await hop()
        entry.ok = true
        return out
      } catch (err) {
        entry.ok = false
        entry.error = (err && err.name) || String(err)
        throw err
      } finally {
        entry.end = Date.now()
        state.inFlight--
      }
    }
    const getFile = fake.getFile.bind(fake)
    const createWritable = fake.createWritable.bind(fake)
    fake.getFile = () =>
      run('getFile', null, async () => {
        const file = await getFile()
        return { name: file.name, lastModified: file.lastModified, size: file.size, text: () => run('text', null, () => file.text()) }
      })
    fake.createWritable = (options) =>
      run('createWritable', { options: options === undefined ? null : JSON.stringify(options) }, async () => {
        const writable = await createWritable(options)
        return {
          write: (data) => run('write', { blob: data instanceof Blob }, () => writable.write(data)),
          close: () => run('close', null, () => writable.close()),
          abort: () => run('abort', null, () => writable.abort()),
        }
      })
    state.hold = (op) => {
      let open
      const promise = new Promise((resolve) => {
        open = resolve
      })
      state.gates[op] = { promise, open }
    }
    state.release = (op) => {
      const gate = state.gates[op]
      delete state.gates[op]
      if (gate) gate.open()
    }
    probes.push(state)
    return state
  }

  /**
   * Resolves when the engine has come to rest: no write in flight, no disk operation in flight, and the lock the
   * engine takes around every save and poll (`planfile:…`, rule W6) neither held nor asked for, three looks in a
   * row with a real task between them. Uses no timer, so it works while the clock stands still.
   */
  window.__idle = async function idle() {
    const locks = navigator.locks && typeof navigator.locks.query === 'function' ? navigator.locks : null
    let quiet = 0
    for (let i = 0; quiet < 3; i++) {
      if (i > 50000) throw new Error('idle: the engine never came to rest')
      await hop()
      let busy = window.planfile.file.status.saving || probes.some((p) => p.inFlight > 0)
      if (!busy && locks) {
        const held = await locks.query()
        busy = held.held.concat(held.pending).some((lock) => String(lock.name).startsWith('planfile:'))
      }
      quiet = busy ? 0 : quiet + 1
    }
  }

  /**
   * Another Planfile writer saves into the fake: `mutate(data)` changes the parsed data of the file's current text,
   * the header moves on (rev + 1, another client) and the result becomes the fake's text. Synchronous.
   */
  window.__outside = function outside(fake, mutate) {
    const text = fake.text
    const mark = ' id="planfile-data"'
    const at = text.indexOf(mark)
    const open = text.indexOf('>', at + mark.length)
    const end = text.indexOf('</script>', open + 1)
    const data = JSON.parse(text.slice(open + 1, end))
    mutate(data)
    data.rev = (data.rev || 0) + 1
    data.savedAt = new Date().toISOString()
    data.savedBy = 'othr'
    fake.text = text.slice(0, open + 1) + '\n' + window.planfile.core.serializeData(data) + '\n' + text.slice(end)
  }
}

/** A browser context whose clock stands still at `time` (ms) from before the app boots. */
export async function pausedContext(b, time) {
  const ctx = await b.newContext()
  await ctx.clock.install({ time: time - 60000 })
  await ctx.clock.pauseAt(time)
  return ctx
}

/**
 * In the page: window.fake (a fake handle named `name` holding `text`), window.probe (its probe) and window.heard
 * (`changes` and `errors`, what planfile.on said), then link the fake. Resolves with the state after linking.
 */
export function begin(page, name, text) {
  return page.evaluate(async ({ name, text }) => {
    const p = window.planfile
    window.fake = window.__t.fake(name, text)
    window.probe = window.__probe(window.fake)
    window.heard = { changes: [], errors: [] }
    p.on('change', (e) => window.heard.changes.push({ origin: e.origin, label: e.label, kinds: e.changes.map((c) => c.kind + ':' + c.id) }))
    p.on('error', (e) => window.heard.errors.push({ code: e.code, cause: e.cause ? e.cause.name || e.cause.code : null, isError: e.cause instanceof Error, at: Date.now() }))
    return (await p.file.link(window.fake)).state
  }, { name, text })
}

/** What the engine, the fake and the probe say right now, as plain values. `data` is the file's parsed data. */
export function look(page) {
  return page.evaluate(() => {
    const p = window.planfile
    const fake = window.fake
    const memory = p.store.data()
    return {
      now: Date.now(),
      status: p.file.status,
      calls: { ...fake.calls },
      writes: fake.writes,
      ops: window.probe.ops.map((o) => ({ ...o })),
      overlaps: window.probe.overlaps.slice(),
      data: window.__t.dataOf(fake.text),
      memory: { rev: memory.rev, savedAt: memory.savedAt, savedBy: memory.savedBy, hlc: memory.hlc },
      version: p.store.version,
      changes: window.heard.changes.slice(),
      errors: window.heard.errors.slice(),
      drafts: Object.keys(localStorage).filter((k) => k.startsWith('planfile:draft:')),
      journal: p.journal.length,
    }
  })
}

/** Let the engine finish whatever the last timers started. The clock does not move. */
export function idle(page) {
  return page.evaluate(() => window.__idle())
}

/** Run the page's clock for `ms`, in steps of `step`, letting the engine come to rest after each step. */
export async function advance(page, ms, step = ms) {
  for (let left = ms; left > 0; left -= step) {
    await page.clock.runFor(Math.min(step, left))
    await idle(page)
  }
}

/** Jump the page's clock forward by `ms` (each due timer fires once), then let the engine come to rest. */
export async function jump(page, ms) {
  await page.clock.fastForward(ms)
  await idle(page)
}

/**
 * Step the clock, 50 ms at a time, until the engine has just looked at the file (rule W1): the next poll is then
 * due exactly 1,000 ms from now. For a test that must know where the polls fall. Nothing else may be pending.
 */
export async function afterPoll(page) {
  const count = () => page.evaluate(() => window.probe.ops.length)
  const before = await count()
  for (let i = 0; (await count()) === before; i++) {
    if (i > 100) throw new Error('afterPoll: the engine did not poll in 5 seconds')
    await advance(page, 50)
  }
}
