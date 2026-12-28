// The screens of Time, the way somebody finds them: from the first page on, by touch on a small phone and by keyboard on
// a computer. They are the same in every app that has them, and so is this test: it goes only to pages they have in
// common, and brings its own records.
import { suite } from '../../lib/assert.mjs'
import { launchApp, q, settled } from '../../lib/app.mjs'
import { TYPE_WORDS } from '../../../src/core/registry.js'

const t = suite('time')
const b = await launchApp()
/** A step that does not work is told at once. */
const open = async (opts) => {
  const page = await b.open({ text: b.html, ...opts })
  page.setDefaultTimeout(4000)
  return page
}
const phoneSize = { width: 320, height: 640, touch: true }
const on = (page) => (name) => page.locator(q(name))
const go = async (page, path) => {
  await page.evaluate((to) => window.__ctx.go(to), path)
  await settled(page)
}
const where = (page) => page.evaluate(() => window.__ctx.where().path)
const texts = (page, name) => page.locator(q(name) + ':visible').allTextContents()
const focus = (page) => page.evaluate(() => { const el = document.activeElement; return [el.getAttribute('data-test'), el.getAttribute('data-id')] })
/** Records made in the page. `make(t, day, at)`: day(-1) is yesterday, at(-2) the instant two hours ago. → what it returns */
const seed = async (page, make, arg) => {
  const got = await page.evaluate(([fn, more]) => {
    const two = (n) => String(n).padStart(2, '0')
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) }
    const at = (h) => new Date(Date.now() + h * 36e5).toISOString()
    return window.planfile.store.tx('Seed', (tx) => new Function('return ' + fn)()(tx, day, at, more), { origin: 'external' })
  }, [make.toString(), arg])
  await settled(page)
  return got
}
const entries = (page) => page.evaluate(() => { const { store } = window.planfile; return store.list('time').map((rec) => Object.fromEntries(['minutes', 'start', 'end', 'day', 'project', 'projectName', 'customerName', 'taskName', 'note', 'billable', 'rate'].map((name) => [name, store.value(rec, name)]))) })
const press = async (page, ...keys) => {
  for (const key of keys) await page.keyboard.press(key)
  await settled(page)
}

const stories = {
  'an hour and a timer, by touch on a small phone': async () => {
    const page = await open(phoneSize)
    const T = on(page)
    t.eq([await T('today-start').isVisible(), await T('today-add').isVisible(), await T('timer').isVisible()], [true, true, false], 'the first page has the two ways to begin')
    await T('new').tap()
    await T('make-time').tap()
    await T('new-time-length').fill('1h')
    t.eq(await T('new-time-length-say').textContent(), '= 1:00 h', 'what was understood is said')
    await T('new-time-project').fill('Website')
    await page.locator('[role="option"]').last().tap()
    await T('new-time-customer').fill('Smith')
    await page.locator('[role="option"]').last().tap()
    await T('new-time-task').fill('Writing')
    await page.locator('[role="option"]').last().tap()
    await T('new-time-go').tap()
    await settled(page)
    const [one] = await entries(page)
    t.eq([one.minutes, one.projectName, one.customerName, one.taskName, one.billable], [60, 'Website', 'Smith', 'Writing', true], 'the project, who it is for and the task are made on the way')
    const steps = await page.evaluate(() => { window.planfile.store.undo(); const n = window.planfile.store.list('project').length + window.planfile.store.list('time').length; window.planfile.store.redo(); return n })
    t.eq(steps, 0, 'all of it is one step of undo')
    await go(page, 'today')
    t.eq([(await T('time-sum').textContent()).startsWith('1:00 h'), await T('today-again').textContent()], [true, 'Website \u00b7 Writing'], 'the first page adds it up, and offers to go on')
    await T('today-again').tap()
    await settled(page)
    t.eq([await T('timer').isVisible(), await T('timer-open').textContent().then((words) => words.startsWith('Website \u00b7 Writing')), await page.title().then((words) => words.startsWith('\u25cf Website'))], [true, true, true], 'one tap, and the timer runs in its strip')
    const still = await page.evaluate(async () => {
      const [before, at] = [window.planfile.store.version, document.querySelector('[data-test="timer-clock"]').textContent]
      let paints = 0
      window.__ctx.onPaint(() => paints++)
      await new Promise((done) => setTimeout(done, 2300))
      return [window.planfile.store.version - before, paints, document.querySelector('[data-test="timer-clock"]').textContent !== at]
    })
    t.eq(still, [0, 0, true], 'it counts, and nothing is written or drawn anew for it')
    const back = await page.evaluate(async () => {
      const see = (value) => { Object.defineProperty(document, 'visibilityState', { value, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }
      const [clock, wait] = [() => document.querySelector('[data-test="timer-clock"]').textContent, (ms) => new Promise((done) => setTimeout(done, ms))]
      see('hidden')
      await wait(1200)
      const slept = clock()
      see('visible')
      await wait(100)
      const woken = clock()
      await wait(1100)
      return [slept !== woken, clock() !== woken]
    })
    t.eq(back, [true, true], 'after another tab was looked at it is right at once, and goes on')
    for (const path of ['today', 'time/week', 'time/entries', 'time/report']) {
      await go(page, path)
      await page.evaluate(() => window.__ctx.sayUndo('A message that is in the way', 'x'))
      const clear = await page.evaluate(async () => {
        const main = document.querySelector('.pf-page')
        main.scrollTop = main.scrollHeight
        await new Promise((done) => setTimeout(done, 100))
        const el = Array.from(main.querySelectorAll('button, label.pf-btn')).filter((one) => one.getClientRects().length).pop()
        const box = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) && document.scrollingElement.scrollWidth <= innerWidth && main.scrollWidth <= main.clientWidth + 1
      })
      t.ok(clear, path + ': its last button can be scrolled clear of the strip and a message, and nothing is wider than the phone')
    }
    await T('timer-stop').tap()
    await settled(page)
    t.eq([(await entries(page)).filter((entry) => entry.start && !entry.end).length, await T('timer').isVisible()], [0, false], 'Stop ends it, and the strip goes')
    t.eq(page.errors, [], 'no error in the console')
  },

  'the line of the day': async () => {
    const page = await open(phoneSize)
    const T = on(page)
    await page.clock.setFixedTime(new Date(new Date().setHours(16, 20, 0, 0)))
    await seed(page, (tx, day) => {
      const at = (h, m) => new Date(new Date().setHours(h, m, 0, 0)).toISOString()
      const project = tx.create('project', { name: 'Website' })
      tx.create('time', { project, projectName: 'Website', day: day(0), start: at(8, 0), end: at(12, 0) })
      tx.create('time', { project, projectName: 'Website', day: day(0), start: at(14, 0), end: at(16, 20) })
    })
    const gap = T('day-gap')
    t.eq([await T('day-piece').count(), await gap.count(), await gap.getAttribute('aria-label')], [2, 1, 'Nothing from 12:00 to 14:00: add time'], 'the first page shows what was worked and what is missing')
    await T('day-line').scrollIntoViewIfNeeded()
    const box = await gap.boundingBox()
    const y = box.y + box.height / 2
    t.eq([Math.round(box.height) >= 40, await page.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth)], [true, true], 'large enough for a finger, and it fits')
    await page.mouse.move(box.x + 1, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.75, y, { steps: 5 })
    t.eq(await T('day-said').textContent(), '12:00 to 13:30, 1:30 h', 'while somebody draws, it says what they get')
    await page.mouse.up()
    await settled(page)
    t.eq(await T('new-time-length').inputValue(), '12:00 to 13:30, 1:30 h', 'and the window has it')
    await T('new-time-go').tap()
    await settled(page)
    t.eq([await T('day-piece').count(), await gap.getAttribute('aria-label'), await T('new-time').count()], [3, 'Nothing from 13:30 to 14:00: add time', 0], 'then it stands on the line')
    await gap.focus()
    await press(page, 'Enter')
    t.eq(await T('new-time-length').inputValue(), '13:30 to 14:00, 0:30 h', 'by keyboard a gap is taken whole')
    await press(page, 'Escape')
    await T('day-piece').first().tap()
    await settled(page)
    t.eq(await T('edit-time').count() + await T('time-project').count() > 0, true, 'an entry on the line opens')
    t.eq(page.errors, [], 'no error in the console')
  },

  'the week, by keyboard': async () => {
    const page = await open()
    const T = on(page)
    await seed(page, (tx, day) => {
      tx.update('ws', { weekStart: new Date().getDay() }) // today is the first day of the week on show
      const id = tx.create('project', { name: 'Website', rate: 9000 })
      tx.create('time', { project: id, projectName: 'Website', day: day(0), minutes: 90, billable: true, rate: 9000 })
      tx.create('time', { project: tx.create('project', { name: 'Books' }), projectName: 'Books', day: day(-3), minutes: 10 })
    })
    await T('page-time').focus()
    await press(page, 'Enter')
    t.eq([await where(page), await T('week-row').count(), await T('week-total').textContent()], ['time/week', 2, '1:30'], 'the table has the projects of these weeks')
    await T('cell').nth(7).focus() // Website, today
    t.eq(await T('cell').nth(7).textContent(), '1:30', 'with the time of each day')
    await press(page, 'ArrowRight')
    const [name, id] = await focus(page)
    t.eq([name, id === await T('cell').nth(8).getAttribute('data-id')], ['cell', true], 'the arrows go from field to field')
    await press(page, 'ArrowUp', 'ArrowDown', 'Enter')
    t.eq([await T('new-time-project').inputValue(), await T('new-time-length').evaluate((el) => el === document.activeElement)], ['Website', true], 'an empty field adds time: the project and the day are known')
    await page.keyboard.type('45m')
    await press(page, 'Enter')
    t.eq([await T('cell').nth(8).textContent(), await T('week-total').textContent(), (await entries(page)).some((one) => one.minutes === 45 && one.rate === 9000)], ['0:45', '2:15', true], 'and shows it')
    await T('cell').nth(7).focus()
    await press(page, 'Enter')
    t.eq([await focus(page).then((is) => is[0]), await texts(page, 'row-amount')], ['cell', ['1:30']], 'a field with time shows its entries below, and keeps the keyboard')
    await T('week-back').focus()
    await press(page, 'Enter')
    t.eq([await T('week-total').textContent(), await T('week-today').isVisible()], ['0:10', true], 'the week before is one step away')
    await press(page, 'a')
    await T('new-time').waitFor()
    await press(page, 'Escape')
    await press(page, 's')
    t.eq(await T('start-timer').count(), 1, 'two keys start the timer and add time from anywhere')
    await T('start-timer-project').fill('Books')
    await press(page, 'Enter')
    await T('start-timer-go').focus()
    await press(page, 'Enter')
    t.eq(await T('timer-open').textContent().then((words) => words.startsWith('Books')), true, 'the timer runs')
    await press(page, 's')
    t.eq([await T('timer').isVisible(), (await entries(page)).filter((one) => one.start).length], [false, 1], 'and the same key stops it')
    t.eq(page.errors, [], 'no error in the console')
  },

  'timers that went wrong': async () => {
    const page = await open(phoneSize)
    const T = on(page)
    await seed(page, (tx, day, at) => {
      for (const [name, hours] of [['Website', -2], ['Books', -1]]) tx.create('time', { projectName: name, project: tx.create('project', { name }), start: at(hours), day: day(0) })
    })
    t.eq([await T('timer-open').textContent().then((words) => words.startsWith('Books')), await T('timer-more').textContent()], [true, '+1'], 'two that run at once, joined from two devices, are both told')
    await page.evaluate(() => window.__ctx.state.set({ 'time:entries': { period: 'lastmonth', billable: false } }))
    await T('timer-more').tap()
    await settled(page)
    t.eq([await where(page), (await texts(page, 'group-title'))[0], (await texts(page, 'row-act'))], ['time/entries', '2 timers run at the same time', ['Stop', 'Stop']], 'each with its own way to stop it, whatever was chosen to be looked at there')
    await T('row-act').last().tap()
    await settled(page)
    t.eq((await entries(page)).filter((one) => !one.end).map((one) => one.projectName), ['Books'], 'which stops that one')
    await seed(page, (tx, day, at) => window.planfile.store.list('time').forEach((rec) => rec.end || tx.update(rec.id, { start: at(-30), day: day(-1) })))
    await go(page, 'today')
    t.eq([(await texts(page, 'row-state'))[0], (await texts(page, 'row-act'))[0]], ['Forgotten?', 'Stop at\u2026'], 'a timer that ran too long is asked about')
    await T('timer-stop').tap()
    await T('stop-at-go').tap()
    t.eq([await T('stop-at-at-wrong').isVisible(), (await entries(page)).filter((one) => !one.end).length], [true, 1], 'and never stopped by a guess')
    const said = await page.evaluate(() => { const at = new Date(Date.parse(window.planfile.store.list('time').find((rec) => !rec.end).start) + 36e5); const two = (n) => String(n).padStart(2, '0'); return at.getFullYear() + '-' + two(at.getMonth() + 1) + '-' + two(at.getDate()) + ' ' + two(at.getHours()) + ':' + two(at.getMinutes()) })
    await T('stop-at-at').fill(said)
    await T('stop-at-go').tap()
    await settled(page)
    const books = (await entries(page)).find((one) => one.projectName === 'Books')
    const long = (Date.parse(books.end) - Date.parse(books.start)) / 6e4
    t.ok(long > 58 && long <= 60, 'it ends where somebody says it did', String(long))
    t.eq(page.errors, [], 'no error in the console')
  },

  'one entry, put right': async () => {
    const page = await open(phoneSize)
    const T = on(page)
    await seed(page, (tx, day) => {
      const shop = tx.create('project', { name: 'Shop', rate: 5000 })
      tx.create('task', { project: shop, name: 'Travel', billable: false })
      tx.create('time', { projectName: 'Website', project: tx.create('project', { name: 'Website', rate: 9000 }), day: day(0), minutes: 60, billable: true, rate: 9000 })
    })
    await go(page, 'time/entries')
    await T('row-open').first().tap()
    t.eq([await T('time-length').inputValue(), (await T('time-about').textContent()).includes('worth $90')], ['1:00', true], 'an entry says how long, and what it is worth')
    await T('time-length').fill('2h 15m')
    await T('time-note').tap()
    await T('time-note').fill('Start page')
    await T('time-project').tap()
    await T('time-project-find').fill('Shop')
    await page.locator('[role="option"]').first().tap()
    await settled(page)
    const [now] = await entries(page)
    t.eq([now.minutes, now.note, now.projectName, now.rate, now.billable], [135, 'Start page', 'Shop', 5000, true], 'all of it is changed where it stands. Another project brings its rate')
    await T('time-task').tap()
    await T('time-task-find').fill('Travel')
    await page.locator('[role="option"]').first().tap()
    await settled(page)
    t.eq([(await entries(page))[0].billable, await T('time-billable').isChecked(), (await T('time-about').textContent()).includes('worth')], [false, false, false], 'a task that is not billable makes it so')
    t.eq(await page.evaluate(() => { const el = document.querySelector('.pf-sheet'); return el.scrollWidth <= el.clientWidth }), true, 'the window fits')
    await T('time-again').tap()
    await settled(page)
    t.eq((await entries(page)).map((one) => one.minutes), [135, 135], 'the same again is one tap')
    await T('row-more').first().tap()
    await T('entry-delete').tap()
    await settled(page)
    const left = (await entries(page)).length
    await T('toast-action').tap()
    t.eq([left, (await entries(page)).length], [1, 2], 'and what was deleted comes back with Undo')
    t.eq(page.errors, [], 'no error in the console')
  },

  'an entry that is counted elsewhere': async () => {
    const page = await open(phoneSize)
    const T = on(page)
    const ids = await seed(page, (t, day) => {
      const project = t.create('project', { name: 'Website', rate: 9000 })
      return [60, 90, 30].map((minutes, i) => t.create('time', { project, projectName: 'Website', day: day(-i), minutes, billable: true, rate: 8000, note: 'n' + i }))
    })
    await page.evaluate(([firm, loose]) => {
      window.__ctx.hooks.timeHeld = (id) => (id === firm ? { mark: 'on paper 7', why: 'It stands on paper 7.', label: 'Open the paper', run: () => window.__ctx.go('time/week'), firm: true } : id === loose ? { mark: 'on a draft' } : null)
      window.__ctx.schedule()
    }, ids)
    await go(page, 'time/entries')
    const row = (i) => page.locator('[data-id="' + ids[i] + '"]')
    t.eq([(await row(0).locator(q('row-facts')).textContent()).includes('on paper 7'), (await row(1).locator(q('row-facts')).textContent()).includes('on a draft'), (await row(2).locator(q('row-facts')).textContent()).includes(' on ')], [true, true, false], 'its row says where')
    await row(0).locator(q('row-more')).tap()
    t.eq([await T('entry-delete').count(), await T('entry-edit').count(), await T('entry-again').count(), await T('entry-held').textContent()], [0, 0, 1, 'Open the paper'], 'it can be entered again, and neither changed nor deleted: the way to the paper stands there')
    await page.keyboard.press('Escape')
    await row(0).locator(q('row-open')).tap()
    t.eq([(await T('time-held').textContent()).includes('It stands on paper 7.'), await T('time-length').count()], [true, 0], 'opened, it says why')
    await T('time-held-go').tap()
    await settled(page)
    t.eq(await where(page), 'time/week', 'and leads there')
    await go(page, 'time/entries')
    await row(1).locator(q('row-open')).tap()
    t.eq(await T('time-length').inputValue(), '1:30', 'one that is only on a draft is changed as always')
    await T('time-close').tap()
    await page.setViewportSize({ width: 1000, height: 700 }) // the work stands on the page of the project at once
    await go(page, 'project/' + await page.evaluate((id) => window.planfile.store.get(id).project, ids[0]))
    if (!(await T('project-rate').isVisible())) await T('tab-details').click() // where the rate stands differs from app to app
    t.ok((await T('project-old-rate').textContent()).startsWith('2:00 h were entered at another rate'), 'a new rate is offered for what can still be changed')
    await T('project-new-rate').tap()
    await T('new-rate-go').tap()
    await settled(page)
    t.eq(await page.evaluate((all) => all.map((id) => window.planfile.store.get(id).rate), ids), [8000, 9000, 9000], 'and given to that alone')
    await page.close()
  },
  'the report': async () => {
    const page = await open()
    const T = on(page)
    await seed(page, (tx, day, at, word) => {
      const smith = tx.create('customer', { name: 'Smith' })
      const web = tx.create('project', { name: 'Website', customer: smith, rate: 9000 })
      const fixed = tx.create('project', { name: 'Relaunch', billing: 'fixed', price: 20000 })
      const one = (project, name, minutes, more) => tx.create('time', { project, projectName: name, day: day(0), minutes, billable: true, ...more })
      one(web, 'Website', 90, { rate: 9000, customerName: 'Smith', note: '=1+1' })
      one(web, 'Website', 30, { billable: false, customerName: 'Smith' })
      one(fixed, 'Relaunch', 120, {})
      one(web, 'Website', 60, { day: day(-800), rate: 9000 })
      tx.create('time', { project: web, projectName: 'Website', start: at(-0.1), day: day(0) })
    })
    await T('view-time-report').click()
    await settled(page)
    t.eq([await texts(page, 'row-title'), await texts(page, 'row-amount'), await T('report-foot').textContent()], [['Relaunch', 'Website'], ['2:00', '2:00'], 'Total 4:00 h \u00b7 3:30 h billable \u00b7 $135'], 'this month is added up by project')
    t.eq([(await texts(page, 'row-facts'))[0], (await T('report-lead').textContent()).endsWith('1 timer that still runs is left out.')], ['$200 fixed, $100 an hour so far', true], 'a fixed price says what an hour comes to, and what runs is left out, and said')
    await T('report-period').click()
    await page.keyboard.type('All')
    await press(page, 'Enter')
    await T('report-customer').click()
    await page.keyboard.type('Smi')
    await press(page, 'Enter')
    t.eq([await T('report-foot').textContent(), await T('report-lead').textContent().then((words) => words.startsWith('All time \u00b7 Smith')), (await T('report-customer').textContent())], ['Total 3:00 h \u00b7 2:30 h billable \u00b7 $225', true, TYPE_WORDS.customer.one.charAt(0).toUpperCase() + TYPE_WORDS.customer.one.slice(1) + 'Smith'], 'every choice stands in sight, and in words')
    const [file] = await Promise.all([page.waitForEvent('download'), T('report-csv').click()])
    const stream = await file.createReadStream()
    const parts = []
    for await (const part of stream) parts.push(part)
    const lines = Buffer.concat(parts).toString('utf8').split('\r\n').filter(Boolean)
    t.eq([file.suggestedFilename(), lines.length, lines[0].startsWith('\ufeffdate,start,end,hours'), lines.some((line) => line.includes(",'=1+1,"))], ['Time.csv', 4, true, true], 'the same time as a spreadsheet: a line each, and nothing in it runs as a formula')
    await page.emulateMedia({ media: 'print' })
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
    t.eq([await T('report-filter').isVisible(), await T('report-lead').isVisible(), await T('report-foot').isVisible()], [false, true, true], 'on paper it says what is shown, without the choices')
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await page.emulateMedia({ media: 'screen' })
    await T('report-project').click()
    await page.keyboard.type('Relaunch')
    await settled(page)
    t.eq(await page.locator('[role="option"]:not([data-quiet])').count(), 0, 'only projects of the one that is chosen are offered')
    await press(page, 'Escape', 'Escape')
    await T('report-billable').click()
    await page.keyboard.type('Not')
    await press(page, 'Enter')
    await T('report-period').click()
    await page.keyboard.type('Last month')
    await press(page, 'Enter')
    t.eq(await T('none').textContent().then((words) => words.includes('There is none for') && words.includes('Smith')), true, 'nothing found says what was looked for')
    await T('none-all').click()
    await settled(page)
    t.eq(await T('report-foot').textContent().then((words) => words.startsWith('Total 5:00 h')), true, 'and leads back to everything')
    t.eq(page.errors, [], 'no error in the console')
  },

  'the work on a project': async () => {
    const page = await open()
    const T = on(page)
    const id = await seed(page, (tx, day) => {
      const project = tx.create('project', { name: 'Website', rate: 9000, budget: 120 })
      tx.create('time', { project, projectName: 'Website', day: day(-1), minutes: 100, billable: true, rate: 9000 })
      return project
    })
    await go(page, 'project/' + id)
    t.eq(await T('project-spent').textContent(), '1:40 of 2:00 h', 'the time spent stands against what it may take')
    await T('task-new').click()
    for (const name of ['Writing', 'Pictures']) {
      await page.keyboard.type(name)
      await press(page, 'Enter')
    }
    t.eq(await page.locator(q('tasks') + ' ' + q('row-title')).allTextContents(), ['Writing', 'Pictures'], 'tasks are typed one after the other')
    const tasks = page.locator(q('tasks'))
    await tasks.locator(q('row-open')).first().click()
    await T('task-estimate').fill('1h')
    await press(page, 'Enter')
    await T('task-add-time').click()
    t.eq([await T('new-time-project').inputValue(), await T('new-time-task').inputValue()], ['Website', 'Writing'], 'time for a task knows what it is for')
    await T('new-time-length').fill('1:30')
    await press(page, 'Enter')
    t.eq([await tasks.locator(q('row-amount')).first().textContent(), await tasks.locator(q('row-state')).first().textContent(), await T('project-spent').textContent()], ['1:30 h', '0:30 h over', '3:10 of 2:00 h'], 'and shows where it is more than was thought')
    await tasks.locator(q('row-act')).first().click()
    await settled(page)
    t.eq(await T('timer-open').textContent().then((words) => words.startsWith('Website \u00b7 Writing')), true, 'the timer starts on a task')
    await T('timer-stop').click()
    await tasks.locator(q('row-more')).first().click()
    await T('task-row-done').click()
    await settled(page)
    t.eq([await tasks.locator(q('group-title') + ':visible').allTextContents(), await page.evaluate(() => window.planfile.store.list('task').filter((rec) => rec.archived).length)], [['Done'], 1], 'a task that is done stands below')
    await T('project-rate').fill('100')
    await press(page, 'Enter')
    t.eq([(await entries(page)).every((one) => one.rate === 9000), (await T('project-old-rate').textContent()).includes('were entered at another rate than $100 an hour')], [true, true], 'a new rate leaves old time alone, and says so')
    await T('project-new-rate').click()
    await T('new-rate-from').fill('today')
    await T('new-rate-go').click()
    await settled(page)
    t.eq((await entries(page)).map((one) => one.rate).sort(), [10000, 10000, 9000].sort(), 'it is given to old time from a day on, when somebody asks')
    await T('project-fixed').click()
    await T('project-price').fill('2500')
    await press(page, 'Enter')
    t.eq(await page.evaluate((one) => { const { store } = window.planfile; return ['billing', 'price', 'rate'].map((name) => store.value(store.get(one), name)) }, id), ['fixed', 250000, null], 'and a fixed price takes the place of the rate')
    t.eq(page.errors, [], 'no error in the console')
  },

  'its settings, and Search': async () => {
    const page = await open()
    const T = on(page)
    await seed(page, (tx, day) => tx.create('time', { projectName: 'Website', project: tx.create('project', { name: 'Website', rate: 9000 }), day: day(0), minutes: 60, billable: true, rate: 9000, note: 'Colours of the logo' }))
    await page.evaluate(() => window.__ctx.hooks.openSettings('workspace'))
    await T('set-currency').selectOption('EUR')
    await T('set-week').selectOption('1')
    await T('set-forgotten').fill('8')
    await press(page, 'Enter')
    t.eq(await page.evaluate(() => { const { store } = window.planfile; return ['currency', 'weekStart', 'timerHours'].map((name) => store.value(store.get('ws'), name)) }), ['EUR', 1, 8], 'the currency, the first day of the week and the limit of a timer are kept in the file')
    await T('set-forgotten').fill('a lot')
    await press(page, 'Enter')
    t.eq([await T('set-forgotten').inputValue(), await page.evaluate(() => window.planfile.store.value(window.planfile.store.get('ws'), 'timerHours'))], ['8', 8], 'what is no number changes nothing')
    await press(page, 'Escape')
    await go(page, 'time/week')
    t.eq((await T('table-day').first().textContent()).startsWith('Mon'), true, 'the week begins on that day')
    await go(page, 'time/report')
    t.eq((await T('report-foot').textContent()).endsWith('\u20ac90'), true, 'and amounts are in that currency')
    await press(page, '/')
    await page.keyboard.type('logo')
    await settled(page)
    await page.locator(q('find-row')).first().click()
    t.eq([await T('time').count(), await T('time-note').inputValue()], [1, 'Colours of the logo'], 'Search finds an entry by its note, and opens it')
    t.eq(page.errors, [], 'no error in the console')
  },
}
await Promise.all(Object.entries(stories).map(async ([name, run]) => {
  try {
    await run()
  } catch (err) {
    t.ok(false, name + ': ran to the end', String((err && err.stack) || err).slice(0, 700))
  }
}))
await b.close()
t.done()
