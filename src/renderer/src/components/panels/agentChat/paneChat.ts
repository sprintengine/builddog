import { useMemo } from 'react'

import { parseEnvironmentRoute } from '../../../../../../packages/studio-protocol/src/environment'
import type { EnvironmentTarget } from '../../../studio/environmentStudio'
import { pairedConnectionOf, pairedTarget } from '../../../studio/environmentStudio'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { selectChatViewOfWorkspace } from '../../../store/windowChatViews'
import { currentEnvironments } from '../../../hooks/useEnvironments'
import { followedEnvironmentTargets } from '../../../studio/environmentChats'
import { environmentOfRoute } from '../../../../../shared/environments'
import { chatTargetOfRecord, type ChatView } from '../../../../../shared/chat-views'
import { hostIdForFolder, LOCAL_HOST_ID, wslHostId, type ExecutionHostId } from '../../../../../shared/execution-host'
import type { Workspace } from '../../../../../shared/workspace'
import { environmentTargetOf } from './environmentChat'
import { useRemoteChat } from './remoteChatRegistry'

// The chat a pane shows, by where it lives: the environment whose Studio holds
// it and its id there. Every chat pane (this computer's, an SSH machine's, a
// WSL distribution's and a paired desktop's) is one view over the transport of
// that environment (`AgentChatView`).
//
// What the pane reads of the chat's agents comes from one of two places, by
// what this window holds. A chat whose record the window keeps (its own, and
// an SSH machine's or a WSL distribution's copy) is read off that record. A
// chat the window keeps no record of (a paired desktop's) is read off its
// environment's list (`listed`). That second kind is every non-local chat once
// copies go (design-environments PR 3c-5).

export type PaneChat = {
  /** The environment that holds the chat; null for this window's own Studio. */
  environment: EnvironmentTarget | null
  /** The chat's id on that environment. */
  chatId: string
  /**
   * Set for a chat whose record this window does not keep: what its tab
   * carries to follow it on its environment's list until that list is read.
   */
  listed?: { connectionId: string; title?: string }
}

/**
 * The name a window gives the machine a route reaches: the record here that
 * stands for the chat names it (an SSH machine's or a WSL distribution's
 * copy, a paired chat attached here before chats opened by address), else the
 * environment list does, else the name the window follows it by, else the
 * route itself.
 */
export function machineNameOfRoute(
  route: string,
  record?: Pick<Workspace, 'environment' | 'remoteOrigin'> | null,
): string {
  const copy = environmentTargetOf(record?.environment)
  if (copy?.route === route) return copy.name
  const origin = record?.remoteOrigin
  if (origin && pairedConnectionOf(route) === origin.connectionId && origin.machineName) return origin.machineName
  const parsed = parseEnvironmentRoute(route)
  return (
    (parsed ? environmentOfRoute(currentEnvironments(), parsed)?.displayName : null) ??
    followedEnvironmentTargets().find((target) => target.route === route)?.name ??
    route
  )
}

/** The chat a view is of, by its address: its environment, its id there, and, for a paired desktop's, its pairing. */
export function paneChatOfView(
  view: Pick<ChatView, 'route' | 'chatId'>,
  record?: Pick<Workspace, 'environment' | 'remoteOrigin'> | null,
): PaneChat {
  if (view.route === null) return { environment: null, chatId: view.chatId }
  const connectionId = pairedConnectionOf(view.route)
  return {
    environment: { route: view.route, name: machineNameOfRoute(view.route, record) },
    chatId: view.chatId,
    // A paired desktop's chat is read off its list: no record here stands for it.
    ...(connectionId ? { listed: { connectionId } } : {}),
  }
}

/**
 * The chat a pane column's tab set belongs to, by its view's address
 * (`windowChatViews.ts`): its route and its chat id there, a waiting view's
 * included. A layer is its record's id or, where no record here stands for
 * the chat (another machine's, opened by its address), its view's key.
 * Everything the pane opens beside the chat (its Files, Git, terminals and
 * boards) asks the chat's own environment. Stable while the view names the
 * same chat.
 */
export function usePaneChat(workspaceId: string): PaneChat {
  const key = useWorkspaceStore((state) => {
    const record = state.workspaces.find((workspace) => workspace.id === workspaceId)
    const view = selectChatViewOfWorkspace(state, workspaceId)
    // A record a window holds no view of yet is read by the address it names.
    const chat = paneChatOfView(view ?? chatTargetOfRecord(record ?? { id: workspaceId }), record)
    return JSON.stringify([chat.environment?.route ?? null, chat.chatId, chat.environment?.name ?? null])
  })
  return useMemo(() => {
    const [route, chatId, name] = JSON.parse(key) as [string | null, string, string | null]
    if (route === null) return { environment: null, chatId }
    const connectionId = pairedConnectionOf(route)
    return {
      environment: { route, name: name ?? route },
      chatId,
      ...(connectionId ? { listed: { connectionId } } : {}),
    }
  }, [key])
}

/** What this window opens beside a chat, by where the chat lives. */
export type PaneReach = {
  /** The chat's machine by name, for a chat another environment holds; null for this computer's. */
  machine: string | null
  /**
   * Its Files and Git: asked of the chat's own Studio, which its folder's path
   * names (`studio/paneStudio.ts`). False for a chat whose folder this window
   * cannot ask for (a paired desktop's: its changes come from its pane).
   */
  files: boolean
  /**
   * Its terminals: a pty of this computer's, on the host the chat runs on (a
   * WSL distribution's through `wsl.exe`, picked by its route). Null where no
   * terminal of the chat's can run from here: an SSH machine's BuildDog server
   * carries no terminals, and a paired desktop's are its own.
   */
  terminal: { hostId?: ExecutionHostId } | null
}

/**
 * The host a chat's CLI runs on, read off its address: a WSL distribution's
 * for a chat there; for one on the window's own Studio, the host its folder
 * is on (a folder inside a distribution, owner ruling 2026-10-03); none for a
 * chat on another machine, which runs its own.
 */
export function chatHostIdOf(route: string | null, folderPath: string | null | undefined): ExecutionHostId | undefined {
  const parsed = route ? parseEnvironmentRoute(route) : null
  if (parsed?.kind === 'wsl') return wslHostId(parsed.distro)
  if (parsed?.kind === 'ssh' || parsed?.kind === 'tailnet') return undefined
  return hostIdForFolder(folderPath) ?? LOCAL_HOST_ID
}

/**
 * Whether a chat's Create PR is asked of the server it runs on, read off its
 * address: this computer's and a paired desktop's are; an SSH machine's or a
 * WSL distribution's server opens none for this window (design-wsl-ssh-direct).
 */
export function chatServerOpensPullRequests(route: string | null): boolean {
  const kind = route ? parseEnvironmentRoute(route)?.kind : null
  return kind !== 'ssh' && kind !== 'wsl'
}

/** What this window opens beside a chat, read off its address alone. */
export function paneReachOf(chat: Pick<PaneChat, 'environment'>): PaneReach {
  if (!chat.environment) return { machine: null, files: true, terminal: {} }
  const route = parseEnvironmentRoute(chat.environment.route)
  const machine = chat.environment.name
  if (route?.kind === 'wsl') return { machine, files: true, terminal: { hostId: wslHostId(route.distro) } }
  if (route?.kind === 'ssh') return { machine, files: true, terminal: null }
  return { machine, files: false, terminal: null }
}

/**
 * What this window opens beside the chat a pane belongs to. Given the agent in
 * view, a chat its pane follows on a paired desktop's list (`remoteChatRegistry`)
 * is that desktop's, whatever record holds its tab.
 */
export function usePaneReach(workspaceId: string, agentId: string | null = null): PaneReach {
  const chat = usePaneChat(workspaceId)
  const listed = useRemoteChat(workspaceId, agentId)
  const connectionId = listed?.key.connectionId ?? null
  const machineName = listed?.machineName ?? ''
  return useMemo(
    () => paneReachOf(connectionId ? { environment: pairedTarget({ id: connectionId, machineName }) } : chat),
    [chat, connectionId, machineName],
  )
}

/** What a paired chat's tab saves to follow it (`MESH_CONVERSATION_COMPONENT`). */
export type PairedChatTabConfig = {
  connectionId?: string
  machineName?: string
  remoteWorkspaceId?: string
  remoteAgentId?: string
  title?: string
}

/** The chat a paired chat's tab shows, and its agent there; null for a tab that does not say. */
export function paneChatOfPairedTab(
  config: PairedChatTabConfig | undefined,
): { chat: PaneChat; agentId: string } | null {
  if (!config?.connectionId || !config.remoteWorkspaceId || !config.remoteAgentId) return null
  return {
    chat: {
      environment: pairedTarget({
        id: config.connectionId,
        machineName: config.machineName ?? 'Remote machine',
      }),
      chatId: config.remoteWorkspaceId,
      listed: { connectionId: config.connectionId, ...(config.title ? { title: config.title } : {}) },
    },
    agentId: config.remoteAgentId,
  }
}
