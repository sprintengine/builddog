import type { AgentState } from '../../../../../shared/workspace'
import type { ChatLink } from '../../../../../shared/deep-link'
import type { ConvertedChat } from '../../../../../shared/workspace-sync'
import { WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import type { RemoteConversation } from '../otherMachines/remoteSessionsModel'

// What a window does with a `sprintengine://chat/…` link main handed it
// (main/chat-link-router.ts picked the window): select the chat, and bring the
// named agent's tab forward when the chat has that agent. Nothing else: no
// agent starts, nothing is typed or sent.
//
// A link names a chat by its address, the environment that holds it and its
// id there (`packages/studio-protocol/src/chat-link.ts`):
//
//   - this machine's environment: the chat of that id its own Studio lists
//     (`chatHereOfRows`), as every other environment's is found in its list;
//   - another environment's (a paired desktop's, an SSH machine's, a WSL
//     distribution's): the view a window here holds at its address, which
//     opens even while its machine is away; else the chat as that environment
//     lists it, opened by its address as its sidebar row opens it;
//   - none, a link from before links named one: every machine's chat of that
//     id is a candidate. One opens; several are named and none opens, since
//     the link cannot say which; none is said.
//
// A chat not found was closed, or lives on a machine this one does not follow,
// and the person is told so rather than left wondering whether the click
// reached the app. A workspace the rail hides (a module's background host) is
// not a chat anyone links to, and is answered the same way: opening one would
// leave the person somewhere the rail cannot take them back from.
//
// Main sends the link to the window that holds the chat. One filed under a
// window that is not open is moved here, as "Move to Main Window" would. The
// link has opened once the chat's view is in this window, not when it is asked.
//
// Store-free, so every path is tested without a window: WorkspaceManager hands
// in the reads and writes.

/** Another environment's chat a link can open (`environmentChatsNow.ts`'s `chatsAtAddress`). */
export type RemoteChatChoice = {
  environmentId: string | null
  machineName: string
  /** Whether its view is in this window once the registry answered. */
  open: () => Promise<boolean>
}

export type ChatLinkOpenerDeps = {
  /** This machine's environment id; null while the environment list has not said it. */
  localEnvironmentId: string | null
  /** This computer's chat, when its own Studio lists one the rail draws (`chatHereOfRows`); null otherwise. */
  getChat: (chatId: string) => { agents: Record<string, { name: string }> } | null
  /**
   * Another environment's chat a window here holds a view of at this address:
   * brought here, on the link's agent, without asking its machine. Whether it
   * landed; null when no window holds it.
   */
  openHeld: (address: { environmentId: string; chatId: string }, agentId: string | null) => Promise<boolean> | null
  /** Other environments' chats the link names, from their rows (`chatsAtAddress`). */
  remoteChats: (link: ChatLink) => RemoteChatChoice[]
  /** The window the store files the chat under, if any. */
  holderOf: (chatId: string) => string | null
  /** This window's workspace-window id. */
  windowId: string
  moveHere: (chatId: string, fromWindowId: string | null) => void
  /** What a click on the chat's sidebar row does. */
  select: (chatId: string) => void
  /** Whether the chat's view is in this window, once what was asked of the registry is answered. */
  heldHere: (chatId: string) => Promise<boolean>
  revealAgent: (chatId: string, agentId: string, name: string) => void
  /** An old link that more than one machine has a chat for: where they are, this computer as "this computer". */
  several: (places: string[]) => void
  notOnThisMachine: () => void
}

const THIS_COMPUTER = 'this computer'

/**
 * A link that names a chat by a record format 10 let go of, sent to where its
 * chat went (`converted_chats`): one copied before chats had addresses, or by
 * this machine's id, naming the record that stood here for an SSH machine's,
 * WSL distribution's or paired desktop's chat, is that machine's chat under
 * its id there (by its id alone while that machine has not said its own); one
 * naming a WSL distribution's chat that is this computer's now opens here.
 * Any other link is as it was.
 */
export function redirectedChatLink(
  link: ChatLink,
  converted: readonly ConvertedChat[],
  ids: { local: string | null; ofRoute(route: string): string | null },
): ChatLink {
  const named = link.environmentId === null || link.environmentId === ids.local
  for (const chat of converted) {
    if (chat.here) {
      if (link.chatId === chat.chatId && link.environmentId !== null && link.environmentId === ids.ofRoute(chat.route))
        return { ...link, environmentId: ids.local, chatId: chat.oldId }
      continue
    }
    if (named && link.chatId === chat.oldId)
      return { ...link, environmentId: ids.ofRoute(chat.route), chatId: chat.chatId }
  }
  return link
}

/** True once the chat's view is in this window. */
export async function openChatLink(link: ChatLink, deps: ChatLinkOpenerDeps): Promise<boolean> {
  // While this machine's id is not known the link cannot be placed, so it is
  // read as an old one: its chat id among every machine's.
  const environmentId = link.environmentId !== null && deps.localEnvironmentId !== null ? link.environmentId : null

  if (environmentId === deps.localEnvironmentId && environmentId !== null) {
    if (await openHere(link.chatId, link.agentId, deps)) return true
    deps.notOnThisMachine()
    return false
  }

  if (environmentId !== null) {
    const held = deps.openHeld({ environmentId, chatId: link.chatId }, link.agentId)
    if (held && (await held)) return true
    const remote = deps.remoteChats(link)[0]
    if (remote && (await remote.open())) return true
    deps.notOnThisMachine()
    return false
  }

  const here = deps.getChat(link.chatId) ? [THIS_COMPUTER] : []
  const remote = deps.remoteChats({ ...link, environmentId: null })
  const places = [...here, ...remote.map((choice) => choice.machineName)]
  if (places.length === 0) {
    deps.notOnThisMachine()
    return false
  }
  if (places.length > 1) {
    deps.several(places)
    return false
  }
  if (here.length > 0) return openHere(link.chatId, link.agentId, deps)
  return remote[0]!.open()
}

async function openHere(chatId: string, agentId: string | null, deps: ChatLinkOpenerDeps): Promise<boolean> {
  const chat = deps.getChat(chatId)
  if (!chat) return false
  const holder = deps.holderOf(chatId)
  if (holder !== deps.windowId) deps.moveHere(chatId, holder)
  deps.select(chatId)
  if (!(await deps.heldHere(chatId))) return false
  // An agent the chat no longer has (closed since the link was copied) still
  // lands on the chat, as it was left.
  const agent = agentId ? chat.agents[agentId] : undefined
  if (agentId && agent) deps.revealAgent(chatId, agentId, agent.name)
  return true
}

/**
 * This computer's chat of that id, as its own Studio lists it now, with the
 * agents a link can bring forward: the ones the list names, and the window's
 * own terminal agents in it, which the window keeps (they are not on the
 * protocol yet). Null when the list has no such chat, or it is of a kind the
 * rail does not draw.
 */
export function chatHereOfRows(
  rows: readonly Pick<RemoteConversation, 'route' | 'workspaceId' | 'mode' | 'agents'>[],
  chatId: string,
  options: {
    hidden: (mode: string) => boolean
    /** The window's record of the chat's agents, for its terminal agents. */
    windowAgents?: Readonly<Record<string, Pick<AgentState, 'name' | 'runtimeKind'>>>
  },
): { agents: Record<string, { name: string }> } | null {
  const row = rows.find((candidate) => candidate.route === WINDOW_STUDIO_ROUTE && candidate.workspaceId === chatId)
  if (!row || (row.mode && options.hidden(row.mode))) return null
  const agents: Record<string, { name: string }> = {}
  for (const [agentId, agent] of Object.entries(options.windowAgents ?? {}))
    if (agent.runtimeKind !== 'conversation') agents[agentId] = { name: agent.name }
  for (const agent of row.agents) agents[agent.remoteAgentId] = { name: agent.title }
  return { agents }
}
