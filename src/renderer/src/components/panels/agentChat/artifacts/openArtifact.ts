import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react'

import type { ArtifactLink } from '../../../../../../../packages/studio-protocol/src/chat-link'
import type { ConversationImageAttachment, ConversationKey } from '../../../../../../shared/conversation-runtime'
import { copy } from '../../../../../../shared/copy'
import { showToast } from '../../../../store/toastStore'
import { projectLeadingTo } from '../../../projects/projectsModel'
import { currentEnvironments } from '../../../../hooks/useEnvironments'
import { environmentChatSourceViews, environmentIdOfRoute } from '../../../workspace/otherMachines/environmentChatsNow'
import { followedEnvironmentChats } from '../../../../studio/environmentChats'
import { chatSourcesAvailable, WINDOW_STUDIO_ROUTE } from '../../../../studio/environmentStudio'
import type { QueuedTurn } from '../composerQueue'
import type { ResidentChat } from '../../../residents/residentChat'
import { chatMemoryKey } from '../chatMemoryKeys'
import { localConversationTransport, type ConversationTransport } from '../conversationTransport'
import { paneChatOfView, type PaneChat } from '../paneChat'
import { putSubagentViews, readSubagentViews, type SubagentView } from '../subagentViewStack'
import type { VisualComments } from '../visualCommentStore'

// Which artifact the window has open, and the chat that owns it. An artifact
// always opens with its chat beside it (owner ruling 2026-12-29): whoever
// looks at one can see who made it, and what they say about it goes there.
//
// The chat beside it is the ordinary chat view. A chat is drawn once in a
// window, since its draft and its queue live in its view, so while an open
// artifact holds a chat, the chat's own place in the window stands empty
// behind the dialog (`useHeldByArtifact`).

/** A chat as a pane of this window draws it. */
export type ArtifactOwner = {
  /** What the view is drawn under here: the workspace of the pane that shows it, or the chat's id. */
  workspaceId: string
  /** The chat's own agent, whose sub-agent may have made the artifact. */
  rootAgentId: string
  chat: PaneChat
}

export type OpenedArtifact = {
  owner: ArtifactOwner
  /** The agent that saved it: the chat's own, or a sub-agent. */
  agentId: string
  artifactId: string
  /** The version asked for; the newest for none. */
  version: number | null
  /** The reply that saved that version, for a comment to go back to. */
  turnId: string | null
}

let opened: OpenedArtifact | null = null
/** What the chat showed before a link opened a sub-agent's artifact, put back as it closes. */
let before: readonly SubagentView[] | null = null
const listeners = new Set<() => void>()
const say = () => {
  for (const listener of [...listeners]) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function openArtifact(artifact: OpenedArtifact, views?: readonly SubagentView[]): void {
  closeArtifact()
  const { workspaceId, rootAgentId } = artifact.owner
  if (views) {
    before = readSubagentViews(workspaceId, rootAgentId)
    putSubagentViews(workspaceId, rootAgentId, views)
  }
  opened = artifact
  say()
}

export function closeArtifact(): void {
  if (!opened) return
  const { workspaceId, rootAgentId } = opened.owner
  if (before) putSubagentViews(workspaceId, rootAgentId, before)
  before = null
  opened = null
  say()
}

export function useOpenedArtifact(): OpenedArtifact | null {
  const read = () => opened
  return useSyncExternalStore(subscribe, read, read)
}

/** The chat that a chat view is in, for what the view draws to open an artifact beside. */
export const ArtifactOwnerContext = createContext<ArtifactOwner | null>(null)

/** True inside the open artifact's dialog, whose chat view is the one that is drawn. */
export const InArtifactContext = createContext(false)

/** Hears from the view beside an open artifact whether there is no chat to draw there. */
export const NoChatBesideContext = createContext<((none: boolean) => void) | null>(null)

/** Drawn by a chat view that finds no chat, so that an artifact beside it does not wait for one. */
export function NoChatBeside(): null {
  const tell = useContext(NoChatBesideContext)
  useEffect(() => {
    tell?.(true)
    return () => tell?.(false)
  }, [tell])
  return null
}

/** Whether the open artifact's dialog draws this chat, now. */
export const heldByArtifact = (chat: PaneChat, rootAgentId: string) =>
  opened !== null && opened.owner.rootAgentId === rootAgentId && sameChat(opened.owner.chat, chat)

/**
 * Whether the open artifact's dialog draws this chat, so that its own place
 * does not. The place waits for one draw more after the artifact is closed: a
 * view reads its draft as it is first drawn, and the one in the dialog saves
 * the last words typed there only as it goes.
 */
export function useHeldByArtifact(chat: PaneChat, rootAgentId: string): boolean {
  const read = () => heldByArtifact(chat, rootAgentId)
  const held = useSyncExternalStore(subscribe, read, read)
  const [waits, setWaits] = useState(held)
  useEffect(() => setWaits(held), [held])
  return held || waits
}

// ── What goes with a chat from its place to the dialog, and back ────────────

/** The time that the person picked for the draft to be sent at. */
export type PickedSendTime = { at: number; atLimitReset: boolean }

/** What a chat view holds that its draft on disk does not. */
export type HandedOver = {
  attachments: ConversationImageAttachment[]
  queuedTurns: QueuedTurn[]
  queueHeld: boolean
  sendTime: PickedSendTime | null
}

/** The view that takes it is drawn next. One that never comes leaves the chat as any closed view does. */
const HAND_OVER_MS = 30_000
const handedOver = new Map<string, HandedOver>()

/** A chat view that goes so that another can take its place says what it holds. */
export function handOver(chat: string, agentId: string, held: HandedOver): void {
  const key = chatMemoryKey(chat, agentId)
  handedOver.set(key, held)
  setTimeout(() => {
    if (handedOver.get(key) === held) handedOver.delete(key)
  }, HAND_OVER_MS)
}

/** What the view that went held, once; null when none did. */
export function takeHandedOver(chat: string, agentId: string): HandedOver | null {
  const key = chatMemoryKey(chat, agentId)
  const held = handedOver.get(key) ?? null
  handedOver.delete(key)
  return held
}

/** What an agent's page says of its chat, from the chat's own place there to the dialog that draws it. */
let resident: ResidentChat | null = null

export function lendResident(lent: ResidentChat): () => void {
  resident = lent
  say()
  return () => {
    if (resident !== lent) return
    resident = null
    say()
  }
}

export function useLentResident(): ResidentChat | null {
  const read = () => resident
  return useSyncExternalStore(subscribe, read, read)
}

/** Whether a link names this chat, as the machine that the chat is read from says who it is. */
function namesChat(link: Pick<ArtifactLink, 'environmentId' | 'chatId'>, { environment, chatId }: PaneChat): boolean {
  if (!environment || chatId !== link.chatId) return false
  const source = followedEnvironmentChats().find((each) => each.route === environment.route)
  return source?.environmentId() === link.environmentId
}

/**
 * The chat that a link names, on the machine that has it; null when this
 * window reaches no such machine. `from` is the chat that the link is in. A
 * dog bot's chat is in no list of chats, so a link to something of its own is
 * known by that.
 */
export function chatOfLink(
  link: Pick<ArtifactLink, 'environmentId' | 'chatId'>,
  from: ArtifactOwner | null = null,
): PaneChat | null {
  if (from && namesChat(link, from.chat)) return from.chat
  if (link.environmentId === localConversationTransport.environment.id)
    return paneChatOfView({ route: null, chatId: link.chatId })
  if (!chatSourcesAvailable()) return null
  const sources = environmentChatSourceViews()
  // A machine that has not answered this window yet is known by the environment list's word for it.
  const idOf = environmentIdOfRoute(currentEnvironments(), sources)
  const source = sources.find((each) => idOf(each.route) === link.environmentId)
  if (!source) return null
  return paneChatOfView({ route: source.route === WINDOW_STUDIO_ROUTE ? null : source.route, chatId: link.chatId })
}

/** Whether two panes draw one chat, whichever way each came to it. */
export const sameChat = (a: PaneChat, b: PaneChat): boolean =>
  a.chatId === b.chatId && (a.environment?.route ?? null) === (b.environment?.route ?? null)

/** The same link by way of the project, for one into a thread that runs on another machine than its project. */
function throughProject(link: ArtifactLink): ArtifactLink {
  const found = projectLeadingTo(link)
  if (!found?.project.environmentId) return link
  const { environmentId, chatId, agentId } = found.project
  return { ...link, environmentId, chatId, under: [agentId, ...link.under] }
}

/**
 * Opens the artifact that a link names, with its chat. `from` is the chat that
 * the link is in. What a project's thread made opens with the project's chat,
 * wherever the thread runs.
 */
export function openArtifactLink(named: ArtifactLink, from: ArtifactOwner | null): void {
  const link = throughProject(named)
  const chat = chatOfLink(link, from)
  if (!chat) {
    showToast({ tone: 'error', title: copy.panels.agentChat.artifacts.machineAway })
    return
  }
  const path = [...link.under, link.agentId]
  const rootAgentId = path[0]!
  // The chat that the link is in is drawn under its own pane's workspace.
  const same = from?.rootAgentId === rootAgentId && sameChat(from.chat, chat)
  openArtifact(
    {
      owner: same ? from : { workspaceId: link.chatId, rootAgentId, chat },
      agentId: link.agentId,
      artifactId: link.artifactId,
      version: null,
      turnId: null,
    },
    path.slice(1).map((agentId) => ({ kind: 'chat', agentId })),
  )
}

// ── The chats that are drawn ────────────────────────────────────────────────

/** What a drawn chat lends an artifact of its agent: how to read it, and the draft that comments go into. */
export type ArtifactChatView = {
  transport: ConversationTransport
  key: ConversationKey
  name: string
  cwd: string
  /** Null where the chat takes no comments. */
  comments: VisualComments | null
}

const views = new Map<string, ArtifactChatView>()
const viewKey = (workspaceId: string, agentId: string) => `${workspaceId}\n${agentId}`

/** A chat view says what it lends while it is drawn. Returns what takes it back. */
export function lendToArtifacts(view: ArtifactChatView): () => void {
  const key = viewKey(view.key.workspaceId, view.key.agentId)
  views.set(key, view)
  say()
  return () => {
    if (views.get(key) !== view) return
    views.delete(key)
    say()
  }
}

/** What the drawn chat of an agent lends; null while it is not drawn. */
export function useArtifactChatView(workspaceId: string, agentId: string): ArtifactChatView | null {
  const read = () => views.get(viewKey(workspaceId, agentId)) ?? null
  return useSyncExternalStore(subscribe, read, read)
}
