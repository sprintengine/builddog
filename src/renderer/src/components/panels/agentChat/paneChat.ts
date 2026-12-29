import { useMemo, useSyncExternalStore } from 'react'

import {
  parseEnvironmentRoute,
  type EnvironmentRoute,
} from '../../../../../../packages/studio-protocol/src/environment'
import type { EnvironmentTarget } from '../../../studio/environmentStudio'
import { pairedRoute, pairedTarget, WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { selectChatViewOfWorkspace } from '../../../store/windowChatViews'
import { currentEnvironments } from '../../../hooks/useEnvironments'
import { followedEnvironmentTargets } from '../../../studio/environmentChats'
import { environmentOfRoute } from '../../../../../shared/environments'
import { chatTargetOfRecord, type ChatView } from '../../../../../shared/chat-views'
import { hostIdForFolder, LOCAL_HOST_ID, wslHostId, type ExecutionHostId } from '../../../../../shared/execution-host'
import { readRemoteChat, useRemoteChat } from './remoteChatRegistry'
import { serverRunsTerminals, watchServerTerminals } from '../../../studio/serverTerminals'
import { terminalsOn, type Terminals } from '../../../studio/terminals'
import { chatShellsOf, useWorkspaceTerminalSessionsOn } from '../../../hooks/useTerminalSessions'
import { copy } from '../../../../../shared/copy'

// The chat a pane shows, by where it lives: the environment whose Studio holds
// it and its id there. Every chat pane (this computer's, an SSH machine's, a
// WSL distribution's and a paired desktop's) is one view over the transport of
// that environment (`AgentChatView`).
//
// What the pane reads of the chat's agents comes from one of two places, by
// where the chat lives. This window's own chat is read off its record. Every
// chat of another machine is read off its environment's list (`listed`): no
// record here stands for it.

export type PaneChat = {
  /** The environment that holds the chat; null for this window's own Studio. */
  environment: EnvironmentTarget | null
  /** The chat's id on that environment. */
  chatId: string
  /**
   * Set for a chat whose record this window does not keep (every other
   * machine's chat since data format 10): what its tab carries to follow it
   * on its environment's list until that list is read.
   */
  listed?: { title?: string }
}

/**
 * The name a window gives the machine a route reaches: the environment list's,
 * else the name the window follows it by, else the route itself.
 */
export function machineNameOfRoute(route: string): string {
  const parsed = parseEnvironmentRoute(route)
  return (
    (parsed ? environmentOfRoute(currentEnvironments(), parsed)?.displayName : null) ??
    followedEnvironmentTargets().find((target) => target.route === route)?.name ??
    route
  )
}

/** The chat a view is of, by its address: its environment, its id there, and, for a paired desktop's, its pairing. */
export function paneChatOfView(view: Pick<ChatView, 'route' | 'chatId'>): PaneChat {
  if (view.route === null) return { environment: null, chatId: view.chatId }
  return {
    environment: { route: view.route, name: machineNameOfRoute(view.route) },
    chatId: view.chatId,
    // Another machine's chat is read off its list: no record here stands for it.
    listed: {},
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
    const view = selectChatViewOfWorkspace(state, workspaceId)
    // A record a window holds no view of yet is read by the address it names.
    const chat = paneChatOfView(view ?? chatTargetOfRecord({ id: workspaceId }))
    return JSON.stringify([chat.environment?.route ?? null, chat.chatId, chat.environment?.name ?? null])
  })
  return useMemo(() => {
    const [route, chatId, name] = JSON.parse(key) as [string | null, string, string | null]
    if (route === null) return { environment: null, chatId }
    return { environment: { route, name: name ?? route }, chatId, listed: {} }
  }, [key])
}

/** What this window opens beside a chat, by where the chat lives. */
export type PaneReach = {
  /** The chat's machine by name, for a chat another environment holds; null for this computer's. */
  machine: string | null
  /**
   * Its Files and Git: asked of the chat's own Studio, which its folder's path
   * names (`studio/paneStudio.ts`): an SSH machine's `ssh://<id>/…`, a WSL
   * distribution's share, a paired desktop's `paired://<pairing>/…`, a server
   * that a paired desktop carries this window to `paired://<pairing>.<id>/…`.
   * False for an address that names no machine this window knows how to ask.
   */
  files: boolean
  /**
   * Its terminals, on the machine the chat runs on. A chat of this computer's
   * opens a pty here, on the host it runs on (a WSL distribution's through
   * `wsl.exe`, picked by its route). A paired desktop's chat, or an SSH
   * machine's, opens one on that machine, through its own server (`server`),
   * in the chat's folder there. An SSH machine's server runs them with the
   * terminal module that its install put beside it, and says so to this
   * window. A machine that a paired desktop carries this window to (its WSL
   * distribution, SSH machine or container) opens them the same way, over the
   * carried connection. Null for an address that names no such machine, and
   * for one whose server says that it runs no terminals (`noTerminal`).
   */
  terminal: PaneTerminalReach | null
  /** Why no terminal opens beside the chat, and where one does, when its server says that it runs none. */
  noTerminal?: string
}

/** Where a chat's terminals run: on this computer's server, or on another machine's. */
export type PaneTerminalReach = {
  /** The host on this computer that runs them; absent for the one the chat's folder is on. */
  hostId?: ExecutionHostId
  /** The other machine's server that runs them, and the chat's id there; absent for this computer's. */
  server?: { target: EnvironmentTarget; chatId: string }
}

/**
 * The host a chat's CLI runs on, read off its address: a WSL distribution's
 * for a chat there; for one on the window's own Studio, the host its folder
 * is on (a folder inside a distribution, owner ruling 2026-10-03); none for a
 * chat on another machine, which runs its own.
 */
export function chatHostIdOf(route: string | null, folderPath: string | null | undefined): ExecutionHostId | undefined {
  const parsed = route ? parseEnvironmentRoute(route) : null
  if (parsed?.kind === 'wsl') return wslHostId(parsed.distro) // chat-locality-allow: what this window opens beside a chat is read off its route here
  if (parsed?.kind === 'ssh' || parsed?.kind === 'tailnet' || parsed?.kind === 'relay') return undefined // chat-locality-allow: a chat on another computer runs its own CLI there
  return hostIdForFolder(folderPath) ?? LOCAL_HOST_ID
}

/** What a chat whose server runs no terminals says: where they open instead, when that is known. */
function noTerminalOn(route: EnvironmentRoute, machine: string): string {
  const entry = environmentOfRoute(currentEnvironments(), route)
  // The desktop that holds a distribution opens its terminals itself.
  return entry?.carriedMachine === 'wsl' && entry.machine.kind === 'paired'
    ? copy.panels.agentChat.paneChat.terminalsOpenOnlyOn(entry.machine.name)
    : copy.panels.agentChat.paneChat.noTerminalsOn(machine)
}

/** What this window opens beside a chat, read off its address and what its server says that it runs. */
export function paneReachOf(chat: Pick<PaneChat, 'environment' | 'chatId'>): PaneReach {
  if (!chat.environment) return { machine: null, files: true, terminal: {} }
  const route = parseEnvironmentRoute(chat.environment.route)
  const machine = chat.environment.name
  if (route?.kind === 'wsl') return { machine, files: true, terminal: { hostId: wslHostId(route.distro) } } // chat-locality-allow: a distribution's terminal runs through wsl.exe here
  // What the chat's server says decides, whatever kind of machine it is.
  if (route && !serverRunsTerminals(chat.environment.route))
    return { machine, files: true, terminal: null, noTerminal: noTerminalOn(route, machine) }
  const server = { target: chat.environment, chatId: chat.chatId }
  if (route?.kind === 'ssh') return { machine, files: true, terminal: { server } } // chat-locality-allow: an SSH machine's own server runs its chats' terminals
  if (route?.kind === 'tailnet') return { machine, files: true, terminal: { server } } // chat-locality-allow: a paired desktop's own server runs its chats' terminals, files and git
  if (route?.kind === 'relay') return { machine, files: true, terminal: { server } } // chat-locality-allow: a server that a paired desktop carries this window to runs its chats' terminals, files and git
  return { machine, files: false, terminal: null }
}

/**
 * What this window opens beside the chat a pane belongs to. Given the agent in
 * view, a chat its pane follows on another machine's list (`remoteChatRegistry`)
 * is that machine's, whatever record holds its tab.
 */
export function usePaneReach(workspaceId: string, agentId: string | null = null): PaneReach {
  const chat = usePaneChat(workspaceId)
  const listed = useRemoteChat(workspaceId, agentId)
  const route = listed ? (listed.route ?? pairedRoute(listed.key.connectionId)) : null
  const machineName = listed?.machineName ?? ''
  const listedChatId = listed?.key.workspaceId ?? ''
  // This computer's own chat, drawn in the tab of another machine's project.
  const own = route === WINDOW_STUDIO_ROUTE
  const asked = own ? null : (route ?? chat.environment?.route ?? null)
  const readRuns = (): boolean => asked === null || serverRunsTerminals(asked)
  const runsTerminals = useSyncExternalStore(watchServerTerminals, readRuns, readRuns)
  return useMemo(
    () => paneReachOf(route ? { environment: own ? null : { route, name: machineName }, chatId: listedChatId } : chat),
    // runsTerminals: `paneReachOf` reads it, so the answer changes with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat, route, own, machineName, listedChatId, runsTerminals],
  )
}

/** The same, read now rather than followed: for a call that closes a pane's terminal. */
export function paneReachNow(workspaceId: string): PaneReach {
  const listed = readRemoteChat(workspaceId, null)
  if (listed) {
    const route = listed.route ?? pairedRoute(listed.key.connectionId)
    return paneReachOf({ environment: { route, name: listed.machineName }, chatId: listed.key.workspaceId })
  }
  const view = selectChatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)
  return paneReachOf(paneChatOfView(view ?? chatTargetOfRecord({ id: workspaceId })))
}

/** The terminals a pane's chat reaches: its own machine's server's, or this window's own Studio's. */
export function terminalsOfReach(terminal: PaneTerminalReach | null): Terminals {
  return terminalsOn(terminal?.server?.target ?? null)
}

/**
 * The terminals of the chat a pane belongs to, read now: where its pane and
 * layout tabs' terminals are closed, so a shell on another machine is ended
 * there and not looked for here.
 */
export function paneTerminalsNow(workspaceId: string): Terminals {
  return terminalsOfReach(paneReachNow(workspaceId).terminal)
}

/**
 * The plain shells of the chat a layer holds, as the machine that runs them
 * lists them: this window's own Studio for a chat of this computer's, a paired
 * desktop's server for a chat of that desktop's, under the chat's id there.
 * Opened from any window, that machine's own included. Empty for no layer,
 * and where no terminal of the chat's can be opened.
 */
export function useChatShells(workspaceId: string | null): TerminalSessionSnapshot[] {
  const terminal = usePaneReach(workspaceId ?? '').terminal
  const chatId = workspaceId === null || !terminal ? null : (terminal.server?.chatId ?? workspaceId)
  const sessions = useWorkspaceTerminalSessionsOn(terminal?.server?.target ?? null, chatId)
  return useMemo(() => chatShellsOf(sessions, chatId), [sessions, chatId])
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
        machineName: config.machineName ?? copy.panels.agentChat.paneChat.remoteMachine,
      }),
      chatId: config.remoteWorkspaceId,
      listed: config.title ? { title: config.title } : {},
    },
    agentId: config.remoteAgentId,
  }
}
