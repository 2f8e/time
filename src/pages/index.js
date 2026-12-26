// The screen of Time (docs/PARTS.md).
import { mountDiagnostics } from '../shell/diagnostics.js'
import { FIRST_TABS, HISTORY_TAB, LAST_TABS, workspaceTab } from '../shell/settingspages.js'
import { mountNow } from './now.js'

export const SCREEN = {
  pages: [{ id: 'now', label: 'Now', icon: 'calendar', mount: mountNow }],
  tabs: [...FIRST_TABS, workspaceTab(), HISTORY_TAB, ...LAST_TABS],
  diagnostics: mountDiagnostics,
}
