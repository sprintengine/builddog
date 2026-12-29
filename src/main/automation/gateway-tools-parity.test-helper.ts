import type { McpToolRegistration } from '../../shared/modules/mcp-tools'
import { createAutomationTools } from './automation-tools'
import { createBrowserTools } from './browser-tools'
import { createConversationTools } from './conversation-tools'
import { createConversationChatTools } from './conversation-chat-tools'
import { createSubagentTools } from './subagent-tools'
import { createConversationPullRequestTools } from './conversation-pull-request-tools'
import { createPullRequestTools } from '../../server/pull-requests/pull-request-tools'
import { createLocalServerTools } from '../../server/local-servers/local-server-tools'
import { createFileViewTools } from '../../server/file-views/file-view-tools'
import { createAgentSurfaceTools } from '../../server/agent-surfaces/agent-surface-tools'
import { createArtifactTools } from '../../server/artifacts/artifact-tools'
import { createAgentSecretTools } from '../../server/agent-secrets/agent-secret-tools'
import { createWorkspaceTools } from '../../server/workspaces/workspace-tools'
import { createCliRuntimeTools } from '../../server/core/cli-runtime-tools'
import { createContainerTools } from '../../server/core/container-tools'
import { createMachineTools } from '../../server/core/machine-tools'
import { createEditorShowTools, createEditorStateTool } from './editor-tools'
import { createTailnetTools } from './tailnet/tailnet-tools'
import { createTourTools } from './tour-tools'
import { createVisualTools } from './visual-tools'
import { createWorktreePoolTools } from '../worktree-pool/worktree-pool-tools'
import { createExtensionAgentTools } from '../../server/extensions/extension-agent-tools'
import { createExtensionShotTool } from './extension-shot-tool'
import { createPluginTools } from './plugin-tools'

// The desktop's own tools with stand-ins behind every handler, which the WSL
// relay and dispatch tests list from.

export type DesktopToolParts = {
  browser: McpToolRegistration[]
  editor: McpToolRegistration[]
  tour: McpToolRegistration[]
  visual: McpToolRegistration[]
  automation: McpToolRegistration[]
  extension: McpToolRegistration[]
  plugin: McpToolRegistration[]
  tailnet: McpToolRegistration[]
  core: McpToolRegistration[]
}

/** The desktop's own tools, as app-services composes them, with stand-ins behind every handler. */
export function desktopToolParts(): DesktopToolParts {
  const stub = {} as never
  return {
    browser: createBrowserTools(stub),
    editor: createEditorStateTool(stub),
    tour: createTourTools(stub),
    visual: [...createVisualTools(stub), createExtensionShotTool(stub)],
    automation: createAutomationTools(stub),
    // As every server that hosts extensions composes them; the desktop's has a window to open a panel in.
    extension: createExtensionAgentTools({
      backend: () => null,
      scaffold: stub,
      guideRoot: stub,
      read: stub,
      openInWindow: stub,
      place: stub,
    }),
    plugin: createPluginTools(stub),
    tailnet: createTailnetTools({ resolveTailnet: () => null }),
    core: [
      ...createConversationTools(stub),
      ...createConversationChatTools(stub),
      ...createSubagentTools(stub),
      ...createConversationPullRequestTools(stub),
      ...createPullRequestTools(stub),
      ...createLocalServerTools(stub),
      ...createFileViewTools(stub),
      ...createEditorShowTools(stub),
      ...createAgentSurfaceTools({ surfaces: stub }),
      ...createArtifactTools({
        artifacts: stub,
        folderOf: () => null,
        agentsOver: () => [],
        environmentId: () => null,
      }),
      ...createAgentSecretTools({ secrets: stub, isChat: () => true }),
      ...createWorktreePoolTools(stub),
      ...createWorkspaceTools(stub),
      ...createCliRuntimeTools(stub),
      ...createContainerTools(stub),
      ...createMachineTools(stub),
    ],
  }
}
