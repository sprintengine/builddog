import { createExtensionReadTools, type ExtensionReadBackends } from '../../main/automation/automation-tools'
import { createExtensionDevTools, type ExtensionDevBackend } from '../../main/automation/extension-dev-tools'
import { createExtensionInstallTools } from '../../main/automation/extension-install-tools'
import { createExtensionTools, type ExtensionToolsDeps } from '../../main/automation/extension-tools'
import { copy } from '../../shared/copy'
import type { ExtensionOpener } from '../../shared/extension-open'
import { isRecord, type McpToolRegistration, type McpToolResult } from '../../shared/modules/mcp-tools'
import type { ServerPlace } from '../core/server-place'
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
//
// The tools that put an extension on this server, or read one there, name the
// machine in their answer (`machine`, as `extension.installed` names it), so
// that an agent in a WSL or SSH chat knows which server the extension went
// to. The desktop's window shows the doors of what is installed on it, on a
// WSL distribution's server and on an SSH machine's. A chat container's server
// carries a copy of the desktop's extensions, so its own doors are not shown,
// and there the answer says so (`rail`).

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
  /** Where this server runs, which the answers below name. */
  place: () => ServerPlace
}

/** The tools whose answer names the machine that the extension is on. */
const NAMES_THE_MACHINE: ReadonlySet<string> = new Set([
  'extension.create',
  'extension.dev.load',
  'extension.install',
  'extension.status',
])

/** A successful answer, with the machine that the extension is on and, in a chat container, why its doors do not show. */
function withMachine(result: McpToolResult, place: ServerPlace): McpToolResult {
  if (result.isError || !isRecord(result.structuredContent)) return result
  const said = {
    machine: place.machine,
    ...(place.kind === 'container' ? { rail: copy.server.extensions.doorsOfAChatContainer(place.machine) } : {}),
  }
  // The first part is the answer as JSON, which the agent reads; any other part (the guide) is left as it is.
  const [first, ...rest] = result.content
  let summary: unknown = null
  try {
    summary = first?.type === 'text' ? JSON.parse(first.text) : null
  } catch {
    summary = null
  }
  return {
    ...result,
    content: isRecord(summary)
      ? [{ type: 'text', text: JSON.stringify({ ...summary, ...said }, null, 2) }, ...rest]
      : result.content,
    structuredContent: { ...result.structuredContent, ...said },
  }
}

function namingTheMachine(tool: McpToolRegistration, place: () => ServerPlace): McpToolRegistration {
  if (!NAMES_THE_MACHINE.has(tool.name)) return tool
  return {
    ...tool,
    description:
      `${tool.description} The answer names the machine that the extension is on (\`machine\`), which is ` +
      'the server that this chat runs on.',
    handler: async (args, context) => withMachine(await tool.handler(args, context), place()),
  }
}

export function createExtensionAgentTools(deps: ExtensionAgentToolsDeps): McpToolRegistration[] {
  const backend = deps.backend
  const tools = [
    ...createExtensionReadTools(deps.read),
    ...createExtensionTools({ scaffold: deps.scaffold, guideRoot: deps.guideRoot }),
    ...createExtensionDevTools({ backend }),
    createExtensionDevPanelTool({ backend }),
    ...createExtensionInstallTools({
      backend,
      ...(deps.openInWindow ? { openInWindow: deps.openInWindow } : {}),
    }).filter((tool) => deps.openInWindow !== undefined || tool.name !== 'extension.open'),
  ]
  return tools.map((tool) => namingTheMachine(tool, deps.place))
}
