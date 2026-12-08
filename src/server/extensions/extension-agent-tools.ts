import { createExtensionReadTools, type ExtensionReadBackends } from '../../main/automation/automation-tools'
import { createExtensionDevTools, type ExtensionDevBackend } from '../../main/automation/extension-dev-tools'
import { createExtensionInstallTools } from '../../main/automation/extension-install-tools'
import { createExtensionTools, type ExtensionToolsDeps } from '../../main/automation/extension-tools'
import type { ExtensionOpener } from '../../shared/extension-open'
import type { McpToolRegistration } from '../../shared/modules/mcp-tools'
import { createExtensionDevPanelTool } from './surfaces/surface-check-tools'

// The app's own agent tools for extensions, as every server that hosts
// extensions serves them to its own agents (server-modules.ts): the desktop's
// server, one started on its own, a WSL distribution's and an SSH machine's.
// One composition for all of them, over that server's own extensions, its own
// development folders and its own disk, so a chat on a machine upstairs builds,
// checks and installs an extension there as a chat on the laptop does here.
//
//   extension.list, extension.status        what runs on this server
//   extension.create, extension.guide       a new project on this machine, and the guide
//   extension.dev.*                         the dev loop, over development folders on this machine
//   extension.dev.panel                     a surface panel drawn headlessly here, for a check
//   extension.install, extension.update     installing and updating here
//   extension.open                          only where a window of this machine can show it
//
// None of them approves anything. An install, or a development folder, that
// runs code waits for the person, who approves it over the owner-only
// lifecycle methods, in a window or a browser tab of that server.
//
// `extension.open` shows a panel in a window of the machine that the server
// runs on, which only the desktop's server has (its shell's windows). A
// server with no window of its own would always answer that there is none, so
// it does not offer the tool. `visual.extension_shot`, which draws a frame in
// a hidden window, stays the desktop shell's; `extension.dev.panel` is how an
// agent on any server sees a surface panel.

export type ExtensionAgentToolsDeps = {
  /** This server's extensions; null before its kernel loads. */
  backend: () => ExtensionDevBackend | null
  /** The scaffold that makes a project, with this server's folder of installed extensions. */
  scaffold: ExtensionToolsDeps['scaffold']
  guideRoot: ExtensionToolsDeps['guideRoot']
  /** What `extension.list` and `extension.status` read. */
  read: ExtensionReadBackends
  /** A window of this machine, which shows what `extension.open` names. Absent, the tool is not offered. */
  openInWindow?: ExtensionOpener
}

export function createExtensionAgentTools(deps: ExtensionAgentToolsDeps): McpToolRegistration[] {
  const backend = deps.backend
  return [
    ...createExtensionReadTools(deps.read),
    ...createExtensionTools({ scaffold: deps.scaffold, guideRoot: deps.guideRoot }),
    ...createExtensionDevTools({ backend }),
    createExtensionDevPanelTool({ backend }),
    ...createExtensionInstallTools({
      backend,
      ...(deps.openInWindow ? { openInWindow: deps.openInWindow } : {}),
    }).filter((tool) => deps.openInWindow !== undefined || tool.name !== 'extension.open'),
  ]
}
