// Where the releases of this app are, and how one is named: for the app (src/platform/updates.js) and for the
// command-line tool (src/cli/update.js), which holds nothing of src/platform. Who asks, and how, is their business.
import { APP } from '../parts/app.js'

/** null: the app has no releases, and nothing ever asks. */
export const UPDATE_REPO = APP.repo
export const HOME = 'https://github.com/' + UPDATE_REPO
export const LATEST = 'https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest'

/** The version a tag of a release names ('v1.2.3' → '1.2.3'), or null. Only plain versions are releases. */
export function versionOf(tag) {
  const m = /^v(\d{1,6}\.\d{1,6}\.\d{1,6})$/.exec(typeof tag === 'string' ? tag : '')
  return m ? m[1] : null
}
