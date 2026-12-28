// Who this app is (docs/PARTS.md).

export const APP = Object.freeze({
  name: 'Time', // in the page, in messages, and as the title of a workspace without a name
  // Time belongs to Planfile's family: the same file format, so each opens, merges and syncs the files of the other.
  // Never change this: the app would refuse its own files.
  family: 'planfile',
  app: 'time', // an update only ever puts Time in place of Time
  file: 'time', // the name of a new file, and of the file in a release, without .html
  repo: null, // no releases yet, so the app never asks for one
  place: 'page', // "does not show on a page"
  holder: 'project', // "has lost the project it belongs to"
  // The note at the top of every file, for whoever opens it as text (src/core/guide.js puts it together).
  guide: Object.freeze({
    about: 'what somebody worked on and for how long, in one HTML file that saves itself',
    examples: `
  {"id":"r_smith","type":"customer","name":"Smith"}
  {"id":"p_site","type":"project","name":"Website","customer":"r_smith","rate":9000}
  {"id":"a_text","type":"task","project":"p_site","name":"Writing","billable":true}
  {"id":"h_1","type":"time","project":"p_site","projectName":"Website","day":"2027-01-15","minutes":90,"billable":true}
  {"id":"h_2","type":"time","day":"2027-01-15","start":"2027-01-15T14:00:00.000Z","end":"2027-01-15T15:30:00.000Z"}
  A time has minutes, or a start and an end in UTC, never both. Without an end it is running.
  rate is in cents per hour, budget in minutes, day is where the person was. A time is worth something only with
  billable and a rate of its own.
  A project has a rate, or "billing":"fixed" and a price in cents.`,
    others: 'member, label, sprint, board, list, card, check, comment, link, view, move, all of Planfile.\n  Planfile shares this format',
    tool: `
THE SAFE WAY TO CHANGE IT is the command-line tool, in the source of this app:
  node tools/planfile.mjs report FILE --from 2027-01-01
  node tools/planfile.mjs log FILE Website 1:30 --task Writing --day yesterday
  node tools/planfile.mjs help                        everything it can do
`,
    leaveOut: `Leave out c, fu and pos: Time fills them in.`,
    change: `Change a value, or clear it with null, or delete a record with "deleted":true (then do the same to each task of a
    project; the time spent on it stays). A new rate of a project does not change the time that was entered before.`,
    field: 'note',
    alone: 'c, pos, cardSeq, the ids,',
    more: '',
  }),
})
