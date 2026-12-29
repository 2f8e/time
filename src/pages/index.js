// The screen of Time (docs/PARTS.md). The files time-*.js are its screens as other apps have them too.
import { entryView } from '../parts/time-report.js'
import { beenWords } from '../parts/time-days.js'
import { hours } from '../parts/time-words.js'
import { mountDiagnostics } from '../shell/diagnostics.js'
import { FIRST_TABS, HISTORY_TAB, LAST_TABS, workspaceTab } from '../shell/settingspages.js'
import { newCustomer, newProject, openCustomer } from './make.js'
import { mountProject } from './project.js'
import { mountCustomers, mountDone, mountOpen } from './projects.js'
import { customerOf, customerWord, placeWords, projectMark, todayOf } from './time-common.js'
import { mountEntries, mountReport } from './time-lists.js'
import { newTime, newTimer, openTime } from './time-make.js'
import { timeSettings } from './time-settings.js'
import { mountTimer } from './time-timer.js'
import { mountWeek } from './time-week.js'
import { mountToday } from './today.js'

export const SCREEN = {
  start: 'today',
  state: { usual: { accent: 'orange' } },
  pages: [
    { id: 'today', label: 'Today', icon: 'sun', words: 'now timer start', mount: mountToday },
    { id: 'projects', label: 'Projects', icon: 'folder', words: 'jobs work', views: [
      { id: 'open', label: 'Open', icon: 'folder', words: 'active current', mount: mountOpen },
      { id: 'done', label: 'Done', icon: 'check', words: 'finished archive', mount: mountDone },
      { id: 'customers', label: customerWord() + 's', icon: 'users', words: 'clients people companies', mount: mountCustomers },
    ] },
    { id: 'time', label: 'Time', icon: 'clock', words: 'hours', views: [
      { id: 'week', label: 'Week', icon: 'calendar', words: 'timesheet table', mount: mountWeek },
      { id: 'entries', label: 'Entries', icon: 'text', words: 'log list', mount: mountEntries },
      { id: 'report', label: 'Report', icon: 'print', words: 'sums export csv spreadsheet print', mount: mountReport },
    ] },
  ],
  records: { project: { page: 'projects', mount: mountProject } },
  make: [
    { id: 'time', label: 'Time', icon: 'clock', run: newTime },
    { id: 'timer', label: 'Start timer', icon: 'play', run: newTimer },
    { id: 'project', label: 'Project', icon: 'folder', run: newProject },
    { id: 'customer', label: customerWord(), icon: 'user', run: newCustomer },
  ],
  find: {
    project: { icon: 'folder', fields: ['name'], mark: (ctx, rec) => projectMark(ctx, rec.id, ctx.store.value(rec, 'name')), line: (ctx, rec) => (customerOf(ctx.store, rec) ? ctx.store.value(customerOf(ctx.store, rec), 'name') || '' : '') },
    customer: { icon: 'user', fields: ['name'], path: () => 'projects/customers', open: (ctx, rec) => openCustomer(ctx, rec.id) },
    task: { icon: 'check', fields: ['name'], line: (ctx, rec) => ctx.store.value(ctx.store.get(rec.project), 'name') || '', path: (ctx, rec) => 'project/' + rec.project },
    time: { icon: 'clock', fields: ['note', 'projectName', 'taskName'], mark: (ctx, rec) => projectMark(ctx, rec.project, entryView(ctx.store, rec, ctx.now()).projectName), title: (ctx, rec) => ctx.store.value(rec, 'note') || placeWords(entryView(ctx.store, rec, ctx.now())), line: (ctx, rec) => [rec.day && beenWords(rec.day, todayOf(ctx)), hours(entryView(ctx.store, rec, ctx.now()).seconds) + ' h', placeWords(entryView(ctx.store, rec, ctx.now()))].filter(Boolean).join(' \u00b7 '), path: () => 'time/entries', open: (ctx, rec) => openTime(ctx, rec.id) },
  },
  features: [mountTimer],
  tabs: [...FIRST_TABS, workspaceTab(timeSettings, 'currency money week monday sunday timer forgotten'), HISTORY_TAB, ...LAST_TABS],
  diagnostics: mountDiagnostics,
}
