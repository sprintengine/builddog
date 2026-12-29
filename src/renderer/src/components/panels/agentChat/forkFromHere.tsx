// "Fork from here" on a message: a new chat opens in the tab after this one,
// holding the conversation up to that point, and carries on by itself. Forked
// at a reply, the fork holds that turn; forked at one of the person's messages,
// it holds what came before it, and the message waits in the fork's composer
// to be sent again, changed or not. Nothing about this chat changes, and both
// chats work in the same files, which the toast that announces the fork says.

import { formatChatAddress } from '../../../../../../packages/studio-protocol/src/environment'
import { closeArtifact } from './artifacts/openArtifact'
import { holdForkedAttachments } from './forkedAttachments'
import { useState } from 'react'
import { newAgentIdSuffix } from '../../../../../shared/agent-ids'

import type { ConversationImageAttachment, ConversationKey } from '../../../../../shared/conversation-runtime'
import type { ConversationAddress } from '../../../../../../packages/studio-protocol/src/public'
import { GhostButton, Tooltip } from '../../ui'
import { showToast } from '../../../store/toastStore'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { placeSpawnedAgentTab } from '../../workspace/manager/layoutTabActions'
import { addAgentTabAfter, addMeshConversationTabAfter, revealAgentTabOnMount } from '../../../utils/modelRegistry'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { getCurrentWorkspaceWindowIdForSlice } from '../../../store/slices/workspacesSlice'
import { pairedConnectionOf } from '../../../studio/environmentStudio'
import { composerDraftStore, type ComposerDraft } from './draftStore'
import type { TranscriptEntry } from './conversationProjection'
import { useConversationTransport, type ConversationTransport } from './conversationTransport'
import { editFromHereDraft } from './editFromHere'
import { attachedFilePaths } from '../../../utils/attachedFiles'
import { copy } from '../../../../../shared/copy'
import { errorMessage } from '../../../../../shared/errors'

type UserEntry = Extract<TranscriptEntry, { kind: 'user' }>

/** Where to fork: after a reply's turn, or before one of the person's messages, which the fork's composer gets back. */
export type ForkFromHereTarget =
  // `draft`: words for the fork's composer, ready to send there (a side
  // question carried on in a chat of its own).
  | { side: 'assistant'; turnId: string; draft?: { text: string } }
  | {
      side: 'user'
      turnSeq: number
      // `files`: the files it attached by path, as the fork composer's cards.
      draft: Omit<ComposerDraft, 'updatedAt' | 'files'> & { files?: string[] }
      // The images the message carried, staged in the fork's composer with it.
      attachments?: ConversationImageAttachment[]
    }

/** "Fork from here" under one of the person's messages. */
export function ForkMessageAction({
  entry,
  running,
  onFork,
  className,
}: {
  entry: UserEntry
  running: boolean
  onFork: (target: ForkFromHereTarget) => Promise<void>
  className?: string
}) {
  const transport = useConversationTransport()
  const turnSeq = entry.seq
  // A bubble not yet in the transcript has no point to fork at.
  if (turnSeq === undefined || typeof transport.fork !== 'function') return null
  return (
    <ForkFromHereButton
      running={running}
      tooltip={copy.panels.agentChat.forkFromHere.forkWithThisMessageReady}
      className={className}
      onFork={async () => onFork(await forkTargetAtMessage(entry, turnSeq, transport))}
    />
  )
}

/**
 * Where a fork before one of the person's messages cuts, with the message
 * ready in the fork's composer: for its own Fork from here and for the "+"
 * menu's Fork from….
 */
export async function forkTargetAtMessage(
  entry: UserEntry,
  turnSeq: number,
  transport: Pick<ConversationTransport, 'attachment'>,
): Promise<ForkFromHereTarget> {
  // The message goes back as it was sent, its images included, read from
  // the store when the send is no longer in memory.
  const { attachments } = await editFromHereDraft(entry, transport)
  return {
    side: 'user',
    turnSeq,
    // Its files go with it, as the fork composer's cards.
    draft: {
      text: entry.text,
      skillIds: entry.skills ?? [],
      mentions: entry.mentions ?? [],
      files: attachedFilePaths(entry.files),
    },
    ...(attachments.length ? { attachments } : {}),
  }
}

/** "Fork from here" on a reply's meta line. */
export function ForkReplyAction({
  turnId,
  running,
  onFork,
  className,
}: {
  turnId: string
  running: boolean
  onFork: (target: ForkFromHereTarget) => Promise<void>
  className?: string
}) {
  // Only a transport that can fork offers it, as for a message; the
  // provider's own `fork` capability is the caller's gate.
  const transport = useConversationTransport()
  if (typeof transport.fork !== 'function') return null
  return (
    <ForkFromHereButton
      running={running}
      tooltip={copy.panels.agentChat.forkFromHere.forkTheChatUpTo}
      className={className}
      onFork={() => onFork({ side: 'assistant', turnId })}
    />
  )
}

function ForkFromHereButton({
  running,
  tooltip,
  onFork,
  className,
}: {
  running: boolean
  tooltip: string
  onFork: () => Promise<void>
  className?: string
}) {
  const [pending, setPending] = useState(false)
  async function fork() {
    if (running || pending) return
    setPending(true)
    try {
      await onFork()
    } catch (error) {
      showToast({
        tone: 'error',
        title: copy.panels.agentChat.forkFromHere.couldnTFork(errorMessage(error)),
      })
    } finally {
      setPending(false)
    }
  }
  return (
    <Tooltip content={running ? copy.panels.agentChat.forkFromHere.stopTheRunningTurnTo : tooltip}>
      <span className={className} data-message-action="">
        <GhostButton size="inline" disabled={running || pending} onClick={() => void fork()}>
          {pending ? copy.panels.agentChat.forkFromHere.forking : copy.panels.agentChat.forkFromHere.forkFromHere}
        </GhostButton>
      </span>
    </Tooltip>
  )
}

/**
 * Make the fork and open it, for every chat. The chat's server makes the fork
 * beside it, as its twin (its CLI, model, effort, permission mode, skills and
 * working folder), named after it beside its workspace's other chats, and
 * answers where it is and what it called it: it opens by that address, in the
 * tab after this one's once its record has arrived, with a message forked
 * before in its composer. A chat whose record this window does not keep hands
 * in how its forks open (`ForkOpener`): a paired desktop's opens as a pane onto
 * that machine (`pairedForkOpener`), as its chats do here. The address must be
 * on the chat's own machine: a fork is made beside the chat it came from.
 */
export async function forkChat(input: {
  transport: Pick<ConversationTransport, 'fork' | 'environment'>
  /** The chat as the view names it: its workspace here, and its id where it runs. */
  key: ConversationKey
  /** The chat's provider, which names the fork's id as every chat's is named. */
  providerId: string
  /** The chat's name, for a fork its server does not name. */
  name?: string
  target: ForkFromHereTarget
  /** How the fork opens, for a chat whose record this window does not keep; else by its record here. */
  open?: ForkOpener
}): Promise<void> {
  const { key, target } = input
  if (!input.transport.fork) throw new Error(copy.panels.agentChat.forkFromHere.thisChatCannotBeForked)
  const newAgentId = `conversation-${input.providerId}-${newAgentIdSuffix()}`
  const forked = await input.transport.fork({
    key,
    newAgentId,
    ...(target.side === 'user'
      ? { side: 'user' as const, turnSeq: target.turnSeq }
      : { side: 'assistant' as const, turnId: target.turnId }),
  })
  if (!forked.ok) throw new Error(forked.message)
  const { environment } = input.transport
  const lost = copy.panels.agentChat.forkFromHere.forkedButCouldntFindIt
  if (!forked.name || (environment.id !== null && forked.address.environmentId !== environment.id))
    throw new Error(lost)
  // The fork opens in the chat's own place, which an open artifact covers.
  closeArtifact()
  if (input.open) {
    await input.open({ key, address: forked.address, name: forked.name, target })
    return
  }
  if (forked.address.chatId !== key.workspaceId) throw new Error(lost)
  await openFork(forked.address, forked.name, key.agentId, target)
}

/** How long a fork's record is waited for here before its tab opens all the same. */
const FORK_RECORD_WAIT_MS = 5_000

function untilAgentRecord(workspaceId: string, agentId: string): Promise<void> {
  const has = () =>
    Boolean(useWorkspaceStore.getState().workspaces.find((workspace) => workspace.id === workspaceId)?.agents[agentId])
  if (has()) return Promise.resolve()
  return new Promise((resolve) => {
    let stop = () => {}
    const timer = setTimeout(() => {
      stop()
      resolve()
    }, FORK_RECORD_WAIT_MS)
    stop = useWorkspaceStore.subscribe(() => {
      if (!has()) return
      clearTimeout(timer)
      stop()
      resolve()
    })
  })
}

/** Put what waits for the fork, a message forked before with its images or a side question's words, in its composer. */
function fillForkComposer(chat: string, agentId: string, target: ForkFromHereTarget): void {
  const drafts = composerDraftStore().getState()
  if (target.side === 'user') {
    drafts.put(chat, agentId, target.draft)
    if (target.attachments?.length) holdForkedAttachments(chat, agentId, target.attachments)
  } else if (target.draft?.text.trim())
    drafts.put(chat, agentId, { text: target.draft.text, skillIds: [], mentions: [] })
}

/**
 * Open a fork this window's Studio made, by its address: the workspace's
 * record arrives from the Studio, then its tab opens after the chat it came
 * from, with the message forked before in its composer.
 */
async function openFork(
  address: ConversationAddress,
  name: string,
  afterAgentId: string,
  target: ForkFromHereTarget,
): Promise<void> {
  const { chatId: workspaceId, agentId } = address
  await untilAgentRecord(workspaceId, agentId)
  fillForkComposer(formatChatAddress(address), agentId, target)
  placeSpawnedAgentTab(workspaceId, agentId, name, { afterAgentId })
  showToast({ tone: 'neutral', title: copy.panels.agentChat.forkFromHere.forkedIntoBothShareThe(name) })
}

/** How a fork a chat's server made opens here: its chat as the view names it, and where the fork is. */
export type ForkOpener = (forked: {
  key: ConversationKey
  address: ConversationAddress
  name: string
  target: ForkFromHereTarget
}) => Promise<void>

/**
 * How another machine's chat's forks open here. The fork was made beside the
 * chat in its workspace there, named after it beside that workspace's other
 * chats, in the same files: a new agent of the same chat over there. In the
 * chat's own view (opened by its address) it is that chat's agent tab, after
 * the one it was forked from; in a pane following the chat from another
 * chat's layout, a pane after that one. Else the chat is opened here by its
 * address, on the fork. A message forked before goes into its composer; the
 * files it attached by path stay behind, since those paths are on that
 * machine's disk.
 */
export function pairedForkOpener(machine: { route: string; machineName: string }): ForkOpener {
  return async ({ key, address, name, target }) => {
    const { route, machineName } = machine
    const { chatId, agentId } = address
    // A pane following the chat from another chat's layout is a paired desktop's alone.
    const connectionId = pairedConnectionOf(route) // chat-locality-allow: a pane following a fork is a paired desktop's alone
    const view = chatViewOfWorkspace(useWorkspaceStore.getState(), key.workspaceId)
    const ownChat = view !== undefined && view.route === route && view.chatId === chatId
    const placed = ownChat
      ? addAgentTabAfter(key.workspaceId, agentId, name, key.agentId)
      : connectionId !== null &&
        addMeshConversationTabAfter(
          key.workspaceId,
          { connectionId, machineName, remoteWorkspaceId: chatId, remoteAgentId: agentId, title: name },
          { connectionId, remoteWorkspaceId: chatId, remoteAgentId: key.agentId },
        )
    if (!placed) {
      const opened = await useWorkspaceStore
        .getState()
        .openChatInWindow(getCurrentWorkspaceWindowIdForSlice(), { chatId, route, environmentId: null })
      if (!opened) {
        showToast({
          tone: 'neutral',
          title: copy.panels.agentChat.forkFromHere.forkedIntoOn(name, machineName),
          description: copy.panels.agentChat.forkFromHere.findItUnderInThe(machineName),
        })
        return
      }
      revealAgentTabOnMount(opened, agentId, name, chatViewOfWorkspace(useWorkspaceStore.getState(), opened)?.key)
    }
    fillForkComposer(
      formatChatAddress(address),
      agentId,
      target.side === 'user' ? { ...target, draft: { ...target.draft, files: [] } } : target,
    )
    showToast({
      tone: 'neutral',
      title: copy.panels.agentChat.forkFromHere.forkedIntoOnBothShare(name, machineName),
    })
  }
}
