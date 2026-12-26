// What Time adds to the command-line tool (docs/PARTS.md). start, stop, log, report and projects come with milestone 2.
import { oneLine } from '../cli/files.js'
import { titleOf } from '../core/format.js'

/** name → { usage, args, values, flags, multi, alias, run(parsed, io) }: src/cli/main.js says what each means. */
export const COMMANDS = {}

/** Their part of the text of `help`. */
export const HELP = ''

/** The operations `apply` takes, as examples with this app's own types, for `help`. */
export const EXAMPLE = '{"op":"create","type":"time","fields":{"project":"<project id>","day":"2027-01-15","minutes":90},"id":"<optional id>"}'

/** What `export --md` prints: the projects with their tasks. */
export function outline(store) {
  const words = (rec) => oneLine(store.value(rec, 'name') || '') || '(unnamed)'
  const lines = ['# ' + titleOf(store.data())]
  for (const project of store.list('project')) {
    lines.push('', '## ' + words(project))
    const tasks = store.children(project.id, 'task')
    if (tasks.length) lines.push('', ...tasks.map((task) => '- ' + words(task)))
  }
  return lines.join('\n')
}
