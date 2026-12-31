import { nanoid } from 'nanoid'
import { createContext, useEffect, useSyncExternalStore } from 'react'

import type { ArtifactLink } from '../../../../../../../packages/studio-protocol/src/chat-link'
import type { ConversationKey } from '../../../../../../shared/conversation-runtime'
import { copy } from '../../../../../../shared/copy'
import type { WorkspacePaneTab } from '../../../../../../shared/workspace'
import { currentEnvironments } from '../../../../hooks/useEnvironments'
import { showToast } from '../../../../store/toastStore'
import { chatViewOfWorkspace } from '../../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { followedEnvironmentChats } from '../../../../studio/environmentChats'
import { chatSourcesAvailable, WINDOW_STUDIO_ROUTE } from '../../../../studio/environmentStudio'
import { projectLeadingTo } from '../../../projects/projectsModel'
import { requestChatLinkOpen } from '../../../workspace/otherMachines/environmentChatOpenRequest'
import { environmentChatSourceViews, environmentIdOfRoute } from '../../../workspace/otherMachines/environmentChatsNow'
import { paneOpensHandedOff } from '../../../workspace/pane/popout/panePopOutRedirect'
import { localConversationTransport, type ConversationTransport } from '../conversationTransport'
import { paneChatOfView, type PaneChat } from '../paneChat'
import { readSubagentViews } from '../subagentViewStack'
import type { VisualComments } from '../visualCommentStore'

// How an artifact is opened, from anywhere. It opens as a tab at the right side
// of the chat that owns it (ArtifactTab.tsx), so the chat stays where it is,
// and what the person says about the artifact goes there. What a sub-agent or a
// project's thread made opens beside the chat that it works for, and its
// comments go to the one that made it. A link to another chat's artifact goes
// to that chat first. A dog bot's chat has no side, and its page shows the
// artifact in the chat's place (`useArtifactAlone`).

/** A chat as a pane of this window draws it. */
export type ArtifactOwner = {
  /** What the view is drawn under here: the workspace of the pane that shows it, or the chat's id. */
  workspaceId: string
  /** The chat's own agent, whose sub-agent may have made the artifact. */
  rootAgentId: string
  chat: PaneChat
}

export type ArtifactToOpen = {
  owner: Pick<ArtifactOwner, 'workspaceId' | 'rootAgentId'>
  /** The agent that saved it: the chat's own, or a sub-agent. */
  agentId: string
  /** The sub-agents between the two; read off what the chat has open when they are left out. */
  under?: readonly string[]
  artifactId: string
  /** The version asked for; the newest for none. */
  version: number | null
  /** The reply that saved that version, for a comment to go back to. */
  turnId: string | null
}

/** The artifact that a tab shows, and what was asked for the last time that it was opened. */
export type OpenedArtifact = NonNullable<WorkspacePaneTab['artifact']>

const listeners = new Set<() => void>()
const say = () => {
  for (const listener of [...listeners]) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

let alone: { workspaceId: string; artifact: OpenedArtifact } | null = null

/** The sub-agents that were gone through to reach `agentId`, as the chat has them open. */
function openedUnder(workspaceId: string, rootAgentId: string, agentId: string): string[] {
  const chats = readSubagentViews(workspaceId, rootAgentId).flatMap((view) =>
    view.kind === 'chat' ? view.agentId : [],
  )
  return chats.slice(0, Math.max(0, chats.indexOf(agentId)))
}

/** Opens an artifact, or brings forward the tab that it is open in already, on the version that is asked for. */
export function openArtifact({ owner, agentId, under, artifactId, version, turnId }: ArtifactToOpen): void {
  const { workspaceId, rootAgentId } = owner
  const artifact: OpenedArtifact = {
    rootAgentId,
    under: [...(under ?? openedUnder(workspaceId, rootAgentId, agentId))],
    agentId,
    artifactId,
    asked: { key: nanoid(8), version, turnId },
  }
  if (chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)) {
    const tabId = useWorkspaceStore.getState().openPaneTab(workspaceId, { kind: 'artifact', artifact })
    if (tabId === null && !paneOpensHandedOff(workspaceId))
      showToast({
        tone: 'warn',
        title: copy.panels.agentChat.artifacts.sideFull,
        description: copy.panels.agentChat.artifacts.closeATab,
      })
    return
  }
  alone = { workspaceId, artifact }
  say()
}

/** The artifact that a chat with no side of its own has open. */
export function useArtifactAlone(workspaceId: string): OpenedArtifact | null {
  const read = () => (alone?.workspaceId === workspaceId ? alone.artifact : null)
  return useSyncExternalStore(subscribe, read, read)
}

export function closeArtifactAlone(): void {
  if (!alone) return
  alone = null
  say()
}

/** The chat that a chat view is in, for what the view draws to open an artifact beside. */
export const ArtifactOwnerContext = createContext<ArtifactOwner | null>(null)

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
 * Opens the artifact that a link names, beside its chat. `from` is the chat
 * that the link is in; the window goes to any other chat first. What a
 * project's thread made opens beside the project's chat, wherever the thread
 * runs.
 */
export function openArtifactLink(named: ArtifactLink, from: ArtifactOwner | null): void {
  const link = throughProject(named)
  const chat = chatOfLink(link, from)
  if (!chat) {
    showToast({ tone: 'error', title: copy.panels.agentChat.artifacts.machineAway })
    return
  }
  const { agentId, artifactId } = link
  const [rootAgentId = agentId, ...under] = link.under
  const open = (workspaceId: string) =>
    openArtifact({ owner: { workspaceId, rootAgentId }, agentId, under, artifactId, version: null, turnId: null })
  // The chat that the link is in is drawn under its own pane's workspace.
  if (from?.rootAgentId === rootAgentId && sameChat(from.chat, chat)) return open(from.workspaceId)
  requestChatLinkOpen(
    { kind: 'chat', environmentId: link.environmentId, chatId: link.chatId, agentId: rootAgentId },
    open,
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

// ── The chats that cannot be ────────────────────────────────────────────────

const without = new Map<string, string>()

/** Drawn where a chat should be and is not, so that an artifact of it says why and does not wait for it. */
export function NoChatForArtifacts({
  workspaceId,
  agentId,
  why = copy.panels.agentChat.artifacts.gone,
}: {
  workspaceId: string
  agentId: string
  why?: string
}): null {
  useEffect(() => {
    const key = viewKey(workspaceId, agentId)
    without.set(key, why)
    say()
    return () => {
      without.delete(key)
      say()
    }
  }, [workspaceId, agentId, why])
  return null
}

/** Why the chat of an agent is not drawn; null while it is, or while it may still come. */
export function useNoChatForArtifacts(workspaceId: string, agentId: string): string | null {
  const read = () => without.get(viewKey(workspaceId, agentId)) ?? null
  return useSyncExternalStore(subscribe, read, read)
}
