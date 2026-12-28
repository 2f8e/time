// Time as a part of an app: customers, projects, tasks and time entries (time-app-spec, section 4). Declarations only.
//
// The types stand in the order of their names: a Planfile that does not know them writes them in that order, so both
// apps write the same file.
import { bool, color, date, instant, int, oneOf, ref, str } from '../core/kinds.js'

export const TIME = Object.freeze({
  name: 'time',
  // currency: USD when there is none. weekStart: the weekday a week begins with, 0 for Sunday. timerHours: how long a
  // timer runs before somebody is asked whether it was forgotten, 12 when there is none
  workspace: { currency: str, weekStart: int, timerHours: int },
  types: {
    customer: { prefix: 'r', parent: null, ordered: false, fields: { name: str, archived: bool } },
    // Work is billed by the hour or at a fixed price, project by project. rate: cents per hour. price: cents, of a
    // fixed project. budget: minutes
    project: { prefix: 'p', parent: null, ordered: false, fields: { name: str, customer: ref('customer'), billing: oneOf(['hourly', 'fixed'], 'hourly'), rate: int, price: int, budget: int, color, archived: bool } },
    // estimate: minutes. A task that is done is archived: it is no longer offered, and its time stays
    task: { prefix: 'a', parent: 'project', ordered: true, fields: { project: ref('project', true), name: str, billable: bool, archived: bool, estimate: int } },
    // An entry stands by itself: what it points to may be gone, so it keeps the names it was made with. It has either
    // a start (and an end, once it no longer runs) or minutes. rate: cents per hour when it was made.
    time: {
      prefix: 'h', parent: null, ordered: false,
      fields: {
        project: ref('project'), task: ref('task'), card: ref('card'), member: ref('member'),
        customerName: str, projectName: str, taskName: str, cardTitle: str,
        start: instant, end: instant, minutes: int, day: date, note: str, billable: bool, rate: int,
      },
    },
  },
  // A task goes with its project. Nothing contains a time entry, so nothing but a person deletes one.
  contains: { project: [['task', 'project']] },
  counted: ['time'],
  words: {
    customer: { one: 'customer', many: 'customers' },
    project: { one: 'project', many: 'projects' },
    task: { one: 'task', many: 'tasks' },
    time: { one: 'time entry', many: 'time entries', title: 'note' },
  },
  fieldWords: {
    customer: 'customer', project: 'project', task: 'task', member: 'person', rate: 'rate', billing: 'way of billing', price: 'fixed price', currency: 'currency', budget: 'budget', billable: 'billable mark',
    estimate: 'estimate', weekStart: 'first day of the week', timerHours: 'hours until a timer counts as forgotten',
    minutes: 'length', day: 'day', note: 'note', customerName: 'kept customer name', projectName: 'kept project name', taskName: 'kept task name', cardTitle: 'kept card title',
  },
})
