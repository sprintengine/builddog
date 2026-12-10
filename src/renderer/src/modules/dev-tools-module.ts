import React from 'react'

import type { RendererModule } from './renderer-host'
import { copy } from '../../../shared/copy'

// Lazy so the editor panel's own code only loads when the panel renders —
// never, when the module is disabled. Monaco is not behind this boundary: it is
// fetched after the window's first paint (utils/monacoLoader.ts), and the
// editor holds its place until it is there.
const EditorPanel = React.lazy(() => import('../components/panels/EditorPanel'))

// Dev Tools (file explorer + editor) as a renderer-only
// capability module. Like git, the *backend* is foundational:
// the filesystem IPC stays always-registered in register-core-ipc because
// agents and search depend on it. Only the panels gate.
//
// The canonical `editor` panel is served through the host (it fits the
// generic `{ workspaceId }` contract). The `explorer` and
// per-file `file-editor` panels stay local lazy consts in WorkspaceLayout
// because they take extra props (`onStartFuturePlan`, `filePath`) the host panel
// contract omits — the same split git uses for its conflict resolver. All of
// them gate on this module's enablement.
export const devToolsRendererModule: RendererModule = {
  manifest: {
    id: 'dev-tools',
    displayName: copy.modules.devToolsModule.devTools,
    version: 1,
    publisher: 'sprintengine',
    category: 'dev-tools',
    summary: copy.modules.devToolsModule.fileExplorerAndCodeEditor,
    defaultEnabled: true,
  },
  registerRenderer(host) {
    host.registerPanel('editor', EditorPanel)
  },
}
