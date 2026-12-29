import { meshConversationSessionId } from '../../../../shared/tailnet-mesh'
import type { Workspace } from '../../../../shared/workspace'
import { searchEnvironmentChats, searchStudioChats } from '../../studio/environmentChatRecords'
import { windowStudioClient } from '../../studio/windowStudioClient'
import { WINDOW_STUDIO_ROUTE } from '../../studio/environmentStudio'
import { openConversationMatch, requestConversationJump } from '../../utils/conversationHistoryNavigation'
import { workspaceSwitchRowId } from '../commandPaletteSearch'
import { environmentChatSourceViews, environmentChatsNow } from '../workspace/otherMachines/environmentChatsNow'
import {
  environmentChatKey,
  openSpecOfConversation,
  type RemoteSessionOpenSpec,
} from '../workspace/otherMachines/remoteSessionsModel'
import type { ChatSearchPlace } from './conversationHistoryProvider'

// The environments whose chats the palette searches:
// this computer's, through the window's own Studio, then every
// environment the window follows whose Studio takes a search from here, each
// through its own. A match opens the chat as its sidebar row does.

export type ChatSearchPlacesInput = {
  /** This window's own chats the palette lists (rail-visible, from its own Studio's list), by id. */
  chats: () => ReadonlyMap<string, Pick<Workspace, 'id' | 'mode' | 'folderPath'>>
  /** This desktop's records and views, for which layer shows each chat. */
  windows: () => Parameters<typeof environmentChatsNow>[0]
  /** Open another environment's chat as its row does; the id of the chat here that shows it, or null. */
  openEnvironmentChat: (spec: RemoteSessionOpenSpec) => string | null
  /**
   * Open one of this window's own chats beside the project that it is a thread
   * of, on another machine; the id of the chat here that shows it, or null for
   * every other chat.
   */
  openThread: (chatId: string) => string | null
}

export function chatSearchPlaces(input: ChatSearchPlacesInput): ChatSearchPlace[] {
  const here: ChatSearchPlace = {
    badge: null,
    search: (query) => searchStudioChats(windowStudioClient(), query),
    rowOf: (chat) => {
      const workspace = input.chats().get(chat.workspaceId)
      if (!workspace?.folderPath) return null
      const workspaceRoot = workspace.folderPath
      return {
        id: workspaceSwitchRowId(workspace.id),
        mark: { kind: 'chat', workspaceId: workspace.id, mode: workspace.mode },
        open: (match) => {
          const opened = input.openThread(workspace.id)
          if (opened) requestConversationJump(opened, match.agentId, match.seq)
          else void openConversationMatch({ workspaceRoot, workspaceId: workspace.id, ...match })
        },
      }
    },
  }
  const elsewhere = environmentChatSourceViews()
    // This computer's is asked above. One that rests, or whose Studio takes no search from this pairing, is not asked.
    .filter((source) => source.route !== WINDOW_STUDIO_ROUTE && source.live && source.entry.manage?.search === true)
    .map((source): ChatSearchPlace => ({
      badge: source.machineName,
      // One not connected now (off the tailnet, asleep) says so at once rather than holding the list up.
      search: (query) =>
        searchEnvironmentChats({ route: source.route, name: source.machineName }, query, { onlyWhenConnected: true }),
      rowOf: (chat) => {
        // A long-lived agent's own chat is in no list, so what was said in it is no row either.
        const listed = source.entry.browse?.workspaces.find((workspace) => workspace.id === chat.workspaceId)
        if (listed?.resident) return null
        const key = environmentChatKey(source.environmentId, source.route, chat.workspaceId)
        return {
          id: workspaceSwitchRowId(key),
          mark: { kind: 'chat', workspaceId: key, mode: 'standard' },
          open: (match) => {
            const row = environmentChatsNow(input.windows()).find(
              (candidate) => candidate.route === source.route && candidate.workspaceId === chat.workspaceId,
            )
            if (!row) return
            const spec = openSpecOfConversation(row, match.agentId)
            // The pane comes forward on the agent the match is in, listed or not.
            const opened = input.openEnvironmentChat({
              ...spec,
              agent:
                spec.agent?.agentId === match.agentId
                  ? spec.agent
                  : {
                      agentId: match.agentId,
                      sessionId: meshConversationSessionId(chat.workspaceId, match.agentId),
                      // An agent the list does not name is called by its chat.
                      title: spec.title,
                      cli: spec.agent?.cli ?? null,
                    },
              agentAsked: true,
            })
            if (opened) requestConversationJump(opened, match.agentId, match.seq)
          },
        }
      },
    }))
  return [here, ...elsewhere]
}
