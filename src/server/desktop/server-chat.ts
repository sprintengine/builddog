import type { createConversationTerminalHandoff } from '../../main/conversation-terminal-handoff'
import { createConversationService } from '../../main/conversation-service'
import type { AgentLaunchSettingsStore } from '../../main/launch-settings-store'
import { createStudioChatBackend } from '../../main/studio-rpc/studio-chat-backend'
import type { StudioRpcService } from '../../main/studio-rpc/studio-rpc-service'
import type { StudioCore } from '../core/studio-core'
import type { StudioGateway } from '../core/studio-gateway'
import { knownFolders, workspaceFolders } from '../files/known-folders'
import { conversationSessionReader } from '../../main/conversation-attention'
import { createChatAttentionFeed, listedChatTitle } from '../rpc/studio-chat-attention'

// The chat surface the Studio server serves every client, set up in one place
// for each way the server runs: the desktop's, in a process of its own
// (desktop-server.ts), and a standalone one behind the web front door.

export type ServerChatDeps = {
  core: Pick<
    StudioCore,
    | 'workspaceRegistry'
    | 'agentLaunchSettings'
    | 'conversations'
    | 'platform'
    | 'textGenerationSettings'
    | 'conversationCommands'
    | 'workspaceSyncService'
    | 'holdQueueOf'
  > & { agentLaunchSettings: AgentLaunchSettingsStore }
  gateway: StudioGateway
  studioRpc: StudioRpcService
  /** Resume in terminal, where this process runs terminals; absent, the capability is not offered. */
  terminalHandoff?: ReturnType<typeof createConversationTerminalHandoff>['handoff']
}

export type ServerChatHandles = {
  conversationCommands: { dispose(): Promise<void> }
}

export function provideServerChat(deps: ServerChatDeps): ServerChatHandles {
  const { core } = deps
  const dataDir = () => core.platform.paths.dataDir()
  // The core's own `/` lists, which every window and a paired desktop read over the protocol.
  const conversationCommands = core.conversationCommands()
  // One conversation service over the core's chats, which the Studio RPC's
  // chat surface serves to every client, the app's own windows included.
  const conversationService = {
    ...createConversationService(core.conversations),
    ...(deps.terminalHandoff ? { terminalHandoff: deps.terminalHandoff } : {}),
  }
  deps.studioRpc.provideChat(
    createStudioChatBackend({
      conversation: conversationService,
      commandReceipt: (sessionId, commandId) => core.conversations.commandReceipt(sessionId, commandId),
      onStop: (sessionId) => core.holdQueueOf(sessionId),
      readableRoots: () => knownFolders(core.workspaceRegistry, dataDir()),
      writableRoots: () => workspaceFolders(core.workspaceRegistry),
      commands: (input) => conversationCommands.list(input),
      onCommandsChanged: (listener) => conversationCommands.onChanged(listener),
      onListChanged: (listener) => deps.gateway.onListChanged(listener),
      // Every chat's phase as it moves, as every server serves it (`studio-chat-attention.ts`).
      onAttention: createChatAttentionFeed({
        onEvent: (listener) => core.conversations.onEvent(listener),
        sessionOf: conversationSessionReader(core.conversations),
        titleOf: (workspaceId) =>
          listedChatTitle(core.workspaceSyncService.getSnapshot().state.workspaces, workspaceId),
      }),
      // Export chat: the chat as its record says, its transcript and its
      // pictures, read here where they are kept, for any client to write out.
      exportSource: async (chat) => {
        const { readChatExport } = await import('../../main/chat-export/chat-export-source')
        const record = core.workspaceRegistry.getRecord(chat.workspaceId)
        return readChatExport(core.conversations, record ? [record] : [], chat)
      },
    }),
  )
  return { conversationCommands }
}
