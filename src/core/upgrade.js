// Replacing the app code in a workspace file (spec 12.3). Pure: used by the app, the CLI and the build.
import { APP } from '../parts/app.js'
import { PlanfileError } from './errors.js'
import { extractParts, parseDataText, spliceFile } from './format.js'

// The data block marker of F2, in two halves as in format.js, so that the bundled app never spells it.
const DATA_MARK = ' id="' + APP.family + '-data"'

/** Does `html` spell the data block marker more than once? No file Planfile wrote does (see replaceApp). */
export function spellsMarkerTwice(html) {
  const mark = html.indexOf(DATA_MARK)
  return mark >= 0 && html.indexOf(DATA_MARK, mark + DATA_MARK.length) >= 0
}

/** Compare two versions or build ids (`1.2.3` or `1.2.3+hash`) by their numeric dot segments: -1, 0 or 1. */
export function compareVersions(a, b) {
  const seg = (v) => String(v).split('+')[0].split('.').map((x) => parseInt(x, 10) || 0)
  const x = seg(a)
  const y = seg(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  return 0
}

/**
 * The text of `sourceHtml` (another Planfile file, the new app) carrying this workspace's data text and title.
 * Throws E_NOT_PLANFILE when the source is not a Planfile file, E_NEWER_SCHEMA when the source app's schema is
 * older than the data's, and E_OLDER_BUILD when the source build is older than `currentBuild` (unless `force`).
 * E_OTHER_APP when the source is another app of the family than `currentApp`, the one in the file now: that would
 * leave somebody with a file that opens as something else. `force` is about age and does not allow it.
 */
export function replaceApp(sourceHtml, dataText, title, { force = false, currentBuild = null, currentApp = APP.app } = {}) {
  const parts = extractParts(sourceHtml)
  if (!parts) throw new PlanfileError('E_NOT_PLANFILE', 'the source is not a Planfile file')
  // A file this app wrote spells the data block marker exactly once: a data text cannot spell it (its quotes are
  // escaped as JSON), a title cannot (it is escaped as HTML) and the build refuses app code that does. With a
  // second one, in the styles of a hand-made file say, the splice would start at the wrong one and cut away the
  // data element's opening tag, and the result would still pass the self-check.
  if (spellsMarkerTwice(sourceHtml)) {
    throw new PlanfileError('E_NOT_PLANFILE', 'the source spells the data block marker more than once: it is not a file Planfile wrote')
  }
  if (parts.app !== currentApp) {
    throw new PlanfileError('E_OTHER_APP', 'the source is another app (' + (parts.app || APP.family) + ') than the one in the file (' + (currentApp || APP.family) + ')', { source: parts.app, current: currentApp })
  }
  const data = parseDataText(dataText)
  if (parts.schema < data.schema) {
    throw new PlanfileError('E_NEWER_SCHEMA', 'the source app understands schema ' + parts.schema + ' but the data is schema ' + data.schema)
  }
  if (!force && currentBuild && compareVersions(parts.build, currentBuild) < 0) {
    throw new PlanfileError('E_OLDER_BUILD', 'the source build ' + parts.build + ' is older than ' + currentBuild)
  }
  return spliceFile(sourceHtml, dataText, title)
}
