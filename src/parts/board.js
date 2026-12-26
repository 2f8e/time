// The board as a part of an app: its record types and the rules the store keeps for them (docs/PARTS.md).
// Declarations only. The code that acts on them is in src/core, and it knows no type by name.
import { bool, color, counter, date, instant, int, json, number, oneOf, ref, set, str, text } from '../core/kinds.js'

export const BOARD = Object.freeze({
  name: 'board',
  workspace: { cardSeq: counter, keyPrefix: str(8) },
  settings: { archiveDays: 0 },
  types: {
    member: { prefix: 'u', parent: null, ordered: false, fields: { name: str(100), color } },
    label: { prefix: 't', parent: null, ordered: false, fields: { name: str(60), color } },
    sprint: { prefix: 's', parent: null, ordered: false, fields: { name: str(200), start: date, end: date, state: oneOf(['planned', 'active', 'closed'], 'planned') } },
    board: { prefix: 'b', parent: null, ordered: true, fields: { name: str(200), desc: text, hideTicks: bool, archived: bool } },
    list: { prefix: 'l', parent: 'board', ordered: true, fields: { board: ref('board', true), name: str(200), wip: int, doneRule: bool, collapsed: bool, archived: bool } },
    card: {
      prefix: 'c', parent: 'list', ordered: true,
      fields: {
        list: ref('list', true), title: { kind: 'string', max: 500, required: true }, desc: text, num: int,
        labels: set('label'), assignees: set('member'), due: date, start: date, done: bool, doneAt: instant,
        estimate: number, cover: str(20), archived: bool, archivedAt: instant, sprint: ref('sprint'),
        template: bool, recur: json,
      },
    },
    check: { prefix: 'k', parent: 'card', ordered: true, fields: { card: ref('card', true), text: str(500), done: bool } },
    comment: { prefix: 'm', parent: 'card', ordered: false, fields: { card: ref('card', true), body: text, author: ref('member') } },
    link: { prefix: 'n', parent: null, ordered: false, fields: { from: ref('card', true), to: ref('card', true), kind: oneOf(['blocks', 'relates'], 'relates') } },
    view: { prefix: 'v', parent: 'board', ordered: true, fields: { board: ref('board', true), name: str(200), config: json } },
  },
  // 7.7: what goes with a record when it is deleted, as [type, ref field]. A link goes with either of its cards.
  contains: {
    board: [['list', 'board'], ['view', 'board']],
    list: [['card', 'list']],
    card: [['check', 'card'], ['comment', 'card'], ['link', 'from'], ['link', 'to']],
  },
  // 7.8, R14: a new card takes the next number, and two devices that gave the same one are put right.
  numbered: [{ type: 'card', field: 'num', counter: 'cardSeq', label: 'Repair card numbers' }],
  // R13: a card that lies in the archive longer than the setting says is deleted.
  expiring: [{ type: 'card', flag: 'archived', at: 'archivedAt', setting: 'archiveDays' }],
  // R11: a card whose list is gone moves to a list of its last known board.
  rescued: [{ type: 'card', into: 'list', on: 'board' }],
  // What a person counts by, when the app says how much of theirs something concerns.
  counted: ['card'],
  // How records and their fields are called, in the order a list of them is told: what a merge brought, what a copy
  // replaced. `title` is the field a record is known by, where that is not `name`.
  words: {
    board: { one: 'board', many: 'boards' },
    list: { one: 'list', many: 'lists' },
    card: { one: 'card', many: 'cards', title: 'title' },
    check: { one: 'checklist item', many: 'checklist items', title: 'text' },
    label: { one: 'label', many: 'labels' },
    comment: { one: 'comment', many: 'comments', title: 'body' },
    link: { one: 'link between cards', many: 'links between cards' },
    view: { one: 'view', many: 'views' },
    member: { one: 'person', many: 'people' },
    sprint: { one: 'sprint', many: 'sprints' },
  },
  fieldWords: {
    title: 'title', desc: 'description', due: 'due date', start: 'start date', done: 'done mark', doneAt: 'completion time',
    labels: 'labels', assignees: 'people', list: 'list', board: 'board', card: 'card', wip: 'card limit',
    doneRule: '\u201ccompletes its cards\u201d setting', hideTicks: 'checkbox setting', collapsed: 'folded state', archived: 'archive mark',
    archivedAt: 'archive time', color: 'colour', text: 'text', body: 'text', estimate: 'estimate', num: 'number', cover: 'cover',
    sprint: 'sprint', end: 'end date', state: 'state', kind: 'kind', config: 'settings', keyPrefix: 'key prefix',
    template: 'template mark', recur: 'repeat rule', author: 'author', from: 'first card', to: 'second card',
  },
})
