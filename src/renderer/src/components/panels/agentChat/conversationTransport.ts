import {
  createContext,
  createElement,
  useContext,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react'

import { negotiateChatCapabilities, type ChatCapabilities } from '../../../../../../packages/client-runtime/src/public'
import { watchWindowStudioWelcome, windowStudioWelcome } from '../../../studio/windowStudioClient'
import { RouteClock } from '../../../studio/serverClock'
import { followWindowStudioPush } from '../../../studio/windowStudioPush'
import type {
  EnvironmentId,
  StudioAgentSurfacePush,
  StudioEditorShown,
  StudioArtifact,
  StudioArtifactContent,
  StudioSecretAsk,
  StudioSurfaceUp,
  StudioWelcomeFrame,
} from '../../../../../../packages/studio-protocol/src/public'

import type { ChatServices } from './chatServices'
import { copy as appCopy } from '../../../../../shared/copy'
import type { StudioTransportParts } from './studioChat'
import { windowChatServices, windowStudioImplementation as studioImplementation } from './windowChat'
import { studioPullRequestHost, type PullRequestHost } from './pullRequestHost'
import { unwatchPullRequest as unwatchConversationPullRequest } from '../../workspace/useConversationPullRequests'
import type {
  ConversationAttachmentInput,
  ConversationAttachmentResult,
  ConversationForkInput,
  ConversationInterruptInput,
  ConversationLoadEarlierInput,
  ConversationPageResult,
  ConversationRespondToRequestInput,
  ConversationRevertInput,
  ConversationRevertResult,
  ConversationRewindInput,
  ConversationHandoffInput,
  ConversationHandoffResult,
  ConversationImageAttachment,
  ConversationKey,
  ConversationMcpServerActionInput,
  ConversationMcpServerActionResult,
  ConversationRewindResult,
  ConversationSendRequest,
  ConversationSendTurnInput,
  ConversationSessionFrame,
  ConversationSessionSummary,
  ConversationSetModelInput,
  ConversationMessageSubagentInput,
  ConversationStopSubagentInput,
  ConversationCancelSideQuestionInput,
  ConversationContextBreakdownInput,
  ConversationContextBreakdownResult,
  ConversationSideQuestionInput,
  ConversationSideQuestionResult,
  ConversationSetPermissionInput,
  ConversationStartSessionInput,
  ConversationStartSessionResult,
  ConversationSubscribeInput,
  ConversationToolDetailInput,
  ConversationToolDetailResult,
  ConversationEvent,
  ConversationEventReadInput,
  ConversationEventReadResult,
  ConversationTurnDiffInput,
  ConversationTurnDiffResult,
  ConversationDiffInput,
  ConversationDiffResult,
} from '../../../../../shared/conversation-runtime'
import type { ConversationCommandCatalog } from '../../../../../shared/conversation/commands'
import type { ConversationAddress } from '../../../../../../packages/studio-protocol/src/public'
import type { UsageLimitProvider } from '../../../../../shared/usage-limits'
import type { ConversationFileSearchEntry } from '../../../../../../packages/conversation-protocol/src/public'
import type { MeshUsageLimitResumeAction } from '../../../../../shared/tailnet-mesh'

// Where a chat view's conversation lives. The view — its transcript, pending
// dock, composer — is the same whether the conversation runs on this machine
// or on another; only the calls behind it differ. Every transport is a client
// of the Studio that holds the chat, over the Studio protocol: the window's
// own, an SSH machine's or a paired desktop's (`pairedChat.ts`), over this
// window's own client of it.
//
// What a transport can do is said by its capabilities, which every transport
// reads from what the chat's server said (`negotiateChatCapabilities`): a
// window's own Studio's welcome, a paired machine's, an embed's.
// None is a constant, and none is inferred from where the chat runs.
//
// A conversation on this machine is reached over the Studio protocol, through
// the window's Studio client, as every other client reaches it.

export type ConversationTransportCapabilities = ChatCapabilities

/** What an action answers: the local session API's result, or a remote command's. */
type ConversationTransportResult =
  | { ok: true; session?: ConversationSessionSummary; notice?: string }
  // `code` as the runtime names a refusal (`session_not_found`: the session is
  // gone there; `busy`: a turn runs there, to send again after `retryAfterMs`).
  // `untilTurnEnds`: a busy one that stays so for as long as the turn runs.
  | { ok: false; message: string; code?: string; retryAfterMs?: number; untilTurnEnds?: true }

/**
 * The environment a chat runs in, as its server names it: what a chat view
 * says of where it runs, in place of a kind. Every transport answers one.
 */
export type ChatEnvironment = {
  /**
   * The Studio's id (`welcome.environment.id`). Null before its welcome. What
   * the window and its shell reach of the chat's disk is asked of this
   * (`useShellReach`).
   */
  // The one identity type an environment has (env-identity), never a second.
  readonly id: EnvironmentId | null
  /**
   * What the person calls the machine, where it is not the window's own
   * Studio (a paired machine's name); null for the window's own, which the
   * view calls Studio.
   */
  readonly label: string | null
  /**
   * The route this window reaches the environment by (`tailnet:<pairing>`,
   * `ssh:<machine>`, …: `formatEnvironmentRoute`); null for the window's own
   * Studio. What is asked of that environment beside the chat's own calls (a
   * paired desktop's skills and MCP servers, the pane a fork it made opens
   * as) is asked by it.
   */
  readonly route: string | null
}

/** A chat's last-known conversation, kept on this computer by its address (`ConversationTransport.lastKnown`). */
export type LastKnownConversation = {
  /** The kept conversation and when it was saved, or null: none kept, or its machine is live. */
  load(): Promise<{ events: ConversationEvent[]; savedAt: number } | null>
  /** Keep the conversation as the live stream holds it now. */
  save(events: ConversationEvent[]): void
}

export type ConversationTransport = {
  /**
   * Where the chat's Create PR does its work: the server it runs on, in its
   * own checkout there. Used where `capabilities.hostPullRequests` is.
   */
  pullRequestHost?(key: ConversationKey): PullRequestHost
  capabilities: ConversationTransportCapabilities
  readonly environment: ChatEnvironment
  subscribe(input: ConversationSubscribeInput, cb: (frame: ConversationSessionFrame) => void): () => void
  /**
   * What the transcripts read through this transport are kept under once
   * nobody reads them (`useConversationSession.ts`): the window's way to the
   * chat's machine, for a transport that is made again with each view of the
   * chat. Absent, they are kept under the transport itself.
   */
  readonly keptUnder?: object
  /**
   * The conversation as this window last saw it, for a chat whose machine may
   * be out of reach (`environmentChatSnapshots.ts`): drawn, read only, while
   * that machine is not connected, until its live stream replaces it, and
   * kept from that stream while the chat is at rest. Absent for a chat this
   * computer's own Studio holds, which is always live.
   */
  lastKnown?: LastKnownConversation
  loadEarlier(input: ConversationLoadEarlierInput): Promise<ConversationPageResult>
  toolDetail(input: ConversationToolDetailInput): Promise<ConversationToolDetailResult>
  /** The whole of an event that crossed cut to fit (`wireClipped`), by the `seq` and `id` it came under. */
  readEvent(input: ConversationEventReadInput): Promise<ConversationEventReadResult>
  turnDiff(input: ConversationTurnDiffInput): Promise<ConversationTurnDiffResult>
  /** The whole chat's changes and the turns that made them (`conversation.conversationDiff`). */
  conversationDiff(input: ConversationDiffInput): Promise<ConversationDiffResult>
  send(input: ConversationSendTurnInput): Promise<ConversationTransportResult>
  interrupt(input: ConversationInterruptInput): Promise<ConversationTransportResult>
  respond(input: ConversationRespondToRequestInput): Promise<ConversationTransportResult>
  setPermissionPreset(input: ConversationSetPermissionInput): Promise<ConversationTransportResult>
  /** Switch a running session's model; absent where the transport cannot. */
  setModel?(input: ConversationSetModelInput): Promise<ConversationTransportResult>
  /**
   * Move the chat to another agent of the machine that runs it, by the id of
   * that agent's CLI. Its session is over then, and the next message starts
   * the new agent's. Offered only where `capabilities.agentSwitch` is.
   */
  switchAgent?(input: { key: ConversationKey; cli: string; modelId: string }): Promise<ConversationTransportResult>
  /**
   * Set the reasoning effort the chat runs at from its next turn, on the
   * machine that keeps it; none is its provider's own default. Absent for a
   * chat here, whose record is the one the view writes and the runtime reads.
   * A paired machine's chat has it, offered where its session lists efforts,
   * which it does only where that machine takes the command
   * (`conversation-reasoning-effort`).
   */
  setReasoningEffort?(input: { sessionId: string; effort?: string }): Promise<ConversationTransportResult>
  /**
   * Turn the faster speed of the chat's model on or off from its next turn, on
   * the machine that runs the chat, whose record every turn reads. Offered
   * only for a model that the chat's catalog says has one.
   */
  setFastMode(input: { key: ConversationKey; on: boolean }): Promise<ConversationTransportResult>
  // The chat's server holds its queue, keeps its scheduled messages and sends
  // the resume after a usage limit. Each call names the chat (`key`), as the
  // view keys every call; a paired machine's transport names it by its own key.
  /**
   * Hand a message to the server the chat runs on, to hold until the turn
   * ends and send then; answered once it holds it. Used where
   * `capabilities.hostQueue` is, with what it carries beside its words only
   * where `capabilities.hostQueueAttachments` is. `leaves` is asked once, when
   * what it carries is uploaded and the message is about to go: on false it is
   * not sent, its uploads are given back, and the answer is a refusal. One
   * that `declines` a request goes ahead of what that server already holds.
   */
  queue?(
    input: { key: ConversationKey; leaves?: () => boolean } & Pick<
      ConversationSendRequest<ConversationImageAttachment>,
      'message' | 'attachments' | 'skills' | 'mentions' | 'files' | 'declines'
    >,
  ): Promise<ConversationTransportResult>
  /** Take back a message that server holds, by its id there. */
  cancelQueued?(input: { key: ConversationKey; queuedId: string }): Promise<ConversationTransportResult>
  /** Send a message that server holds ahead of the others: into the running turn, or in place of it. */
  sendQueuedNow?(input: { key: ConversationKey; queuedId: string }): Promise<ConversationTransportResult>
  /** Let the messages that a Stop held back on that server go on. */
  resumeQueued?(input: { key: ConversationKey }): Promise<ConversationTransportResult>
  /** Put a message that server holds before another it holds, or last with none named. */
  moveQueued?(input: {
    key: ConversationKey
    queuedId: string
    beforeId?: string
  }): Promise<ConversationTransportResult>
  /**
   * Stop the server the chat runs on watching one of its pull requests
   * (`pullRequests.unwatch` on its Studio). A server whose Studio does not
   * take it is refused in words.
   */
  unwatchPullRequest?(input: { key: ConversationKey; url: string }): Promise<ConversationTransportResult>
  /**
   * Have the machine the chat runs on publish a server the chat linked, one
   * on that machine's loopback only, on its tailnet, and answer the https
   * link (`localServers.share` on its Studio). `shared` is false when the
   * port was shared already. Used where `capabilities.hostLocalServerShare`
   * is; a Studio that cannot take it, or Tailscale there, says why in words.
   */
  shareLocalServer?(input: {
    key: ConversationKey
    serverId: string
  }): Promise<{ ok: true; url: string; shared: boolean } | { ok: false; message: string }>
  /**
   * Have the server the chat runs on keep a message and send it at `sendAt`
   * (epoch ms), or when `untilLimitReset`'s usage limit resets; answered once
   * it keeps it. Used where `capabilities.hostSchedule` is.
   */
  scheduleSend?(input: {
    key: ConversationKey
    message: string
    sendAt: number
    untilLimitReset?: UsageLimitProvider
  }): Promise<ConversationTransportResult>
  /** Send a message that server keeps now (a refused one again), by its id there. */
  sendScheduledNow?(input: { key: ConversationKey; scheduledId: string }): Promise<ConversationTransportResult>
  /** Delete a message that server keeps, by its id there: Delete, and Edit's taking it back. */
  cancelScheduled?(input: { key: ConversationKey; scheduledId: string }): Promise<ConversationTransportResult>
  /**
   * Act on the notice a usage limit left on the chat's turn, on the machine
   * that sends its resume: schedule it (`always`: for every chat a limit
   * stops there), cancel, dismiss or retry it. Used where
   * `capabilities.hostUsageLimits` is.
   */
  usageLimitResume?(input: {
    key: ConversationKey
    action: MeshUsageLimitResumeAction
    always?: boolean
  }): Promise<ConversationTransportResult>
  /**
   * The files and folders in the chat's folder on the machine it runs on whose
   * names match `query`, by their paths relative to that folder. Present for a
   * paired machine's chat, used where `capabilities.mentions` is; a chat here
   * is searched through `services.files`.
   */
  searchMentions?(input: {
    query: string
  }): Promise<{ ok: true; entries: ConversationFileSearchEntry[] } | { ok: false; message: string }>
  /**
   * The slash commands the chat's CLI runs in its folder on the machine it
   * runs on, as that machine lists them; rejects with that machine's words
   * when it cannot. Present for a paired machine's chat, used where
   * `capabilities.commandList` is; a chat here reads `services.commands`.
   */
  listCommands?(input: { refresh?: boolean }): Promise<ConversationCommandCatalog>
  /**
   * A sent image by the reference its `user_message` recorded. A remote
   * conversation's are in the other machine's store, and are asked of it
   * (`conversation-message-images`); a machine that does not serve them
   * answers that it cannot, and the bubble says the image is over there.
   */
  attachment?(input: ConversationAttachmentInput): Promise<ConversationAttachmentResult>
  /**
   * Take the conversation back to before one of its user messages ("Edit
   * from here"). A paired machine's chat has it too, and its session declares
   * `rewind` only where that machine takes the command (`conversation-rewind`).
   * Offered only where the session declares `rewind` as well.
   */
  rewind?(input: ConversationRewindInput): Promise<ConversationRewindResult>
  /**
   * Hand the chat off to a fresh session pointed at a file of its messages,
   * instead of compacting it. A paired machine's chat has it too, and its
   * session declares `handoff` only where that machine takes the command
   * (`conversation-handoff`). Offered only where the session declares
   * `handoff` as well.
   */
  handoff?(input: ConversationHandoffInput): Promise<ConversationHandoffResult>
  /**
   * Start a new chat beside this one holding it up to an earlier message
   * ("Fork from here"). Absent where the transport cannot. A paired machine's
   * chat has it: the fork is made over there, beside the chat, and opens
   * here as a pane of its own onto that machine (`openPairedFork`); its
   * session declares `fork` only where that machine takes the command
   * (`conversation-fork`). The key a remote fork is handed is not the one it
   * forks: it names the chat by its ids over there. Offered only where the
   * session declares `fork` as well. The chat's Studio names the fork beside
   * the workspace's other chats and answers where it is (`conversation.fork`).
   */
  fork?(input: ChatForkInput): Promise<ChatForkResult>
  /**
   * A step's picture as a data URL, asked of the machine the conversation runs
   * on by the step's id (and, for one of those it returned, its place among them). Absent for a local chat, which reads it off this disk.
   * `unsupported` is a machine that does not serve pictures: the picture stays
   * over there.
   */
  toolImage?(input: { toolUseId: string; image?: number }): Promise<ConversationToolImageResult>
  /** Start the chat's provider session here. Present where `capabilities.startSession` is. */
  startSession?(input: ConversationStartSessionInput): Promise<ConversationStartSessionResult>
  /** Revert a turn's files from its checkpoint, or preview that. Used where `capabilities.checkpointRevert` is. */
  revert?(input: ConversationRevertInput): Promise<ConversationRevertResult>
  /**
   * Stop one running agent the chat spawned, by its lane, leaving the chat and
   * its turn running. Absent where the transport cannot: a window on the
   * Studio protocol, which has no method for it yet. A paired machine's chat
   * has it, and its session declares `stopSubagent` only where that machine
   * takes the command (`conversation-stop-subagent`). Offered only where the
   * session declares `stopSubagent` as well.
   */
  stopSubagent?(input: ConversationStopSubagentInput): Promise<ConversationTransportResult>
  /**
   * Pass the person's words to one agent the chat spawned, through the chat's
   * model. Absent where the transport cannot, as `stopSubagent` is. A paired
   * machine's chat has it, and its session declares `messageSubagent` only
   * where that machine takes the command (`conversation-agent-message`).
   * Offered only where the session declares `messageSubagent` as well.
   */
  messageSubagent?(input: ConversationMessageSubagentInput): Promise<ConversationTransportResult>
  /**
   * End the chat's agent session on the server it runs on, keeping the
   * conversation, so the next message starts it again
   * (`conversation.restartSession`): answered with a `notice` where it had
   * none running, and nothing was done. Used where
   * `capabilities.restartSession` is.
   */
  restartSession?(input: { key: ConversationKey }): Promise<ConversationTransportResult>
  /**
   * Reconnect, switch or sign in to one of a live chat's MCP servers, where
   * the session lists the action (`capabilities.mcpServerActions`). A paired
   * machine's chat has it too, its session listing an action only where that
   * machine takes the command (`conversation-mcp-server-actions`). A sign-in
   * there is finished with the address that the browser ended on
   * (`callbackUrl`), since that machine's CLI waits for its callback there.
   */
  mcpServerAction?(input: ConversationMcpServerActionInput): Promise<ConversationMcpServerActionResult>
  /**
   * Ask a side question about the chat: answered from its context, added to
   * nothing, a running turn left as it was. Absent where the transport
   * cannot, as `stopSubagent` is. A paired machine's chat has it, asked of
   * its agent over there, and its session declares `sideQuestion` only where
   * that machine answers one (`conversation-side-questions`). Offered only
   * where the session declares `sideQuestion` as well.
   */
  askSideQuestion?(input: ConversationSideQuestionInput): Promise<ConversationSideQuestionResult>
  /** Call off a side question still being answered. Present wherever `askSideQuestion` is. */
  cancelSideQuestion?(
    input: ConversationCancelSideQuestionInput,
  ): Promise<{ ok: true } | { ok: false; message: string }>
  /**
   * What fills the chat's context window, as its agent measures it. Absent
   * where the transport cannot ask, as `stopSubagent` is; the ring then opens
   * on the total alone. A paired machine's chat has it, read from its agent
   * over there, and its session declares `contextBreakdown` only where that
   * machine says (`conversation-context-breakdown`). Asked only where the
   * session declares `contextBreakdown` as well.
   */
  readContextBreakdown?(input: ConversationContextBreakdownInput): Promise<ConversationContextBreakdownResult>
  /**
   * A file the chat's agent showed in the chat (`file.view`), read on the
   * Studio the chat lives on, through the chat (`fileViews.read`): the
   * machine that holds the file. Present for every chat on the Studio
   * protocol; a Studio that does not serve `file-views` answers that it
   * cannot, in words.
   */
  readFileView?(input: { key: ConversationKey; path: string }): Promise<ChatFileViewRead>
  /**
   * What the chat's editor shows (`editorState.read`): the files or the diff
   * that its agent last opened, read on the Studio the chat lives on. A
   * Studio that does not serve `editor-state` answers that it cannot.
   */
  readEditorState?(input: { key: ConversationKey }): Promise<ChatEditorStateRead>
  /**
   * Save what the person typed into a file the chat's agent showed, on the
   * machine that holds it (`fileViews.write`), unless the file changed there
   * since it was read (`ifMatch`): then `conflict`, and the file is left alone.
   */
  writeFileView?(input: {
    key: ConversationKey
    path: string
    text: string
    ifMatch: string
  }): Promise<ChatFileViewWrite>
  /**
   * Follow a surface that the chat's agent drew in the chat (`surface.show`
   * or `surface.ask`), on the Studio the chat lives on
   * (`agentSurfaces.surface`). The follower hears whether this connection's
   * grant may press it, then every push, and resubscribes after a reconnect.
   */
  followAgentSurface?(input: { key: ConversationKey; surfaceId: string }, follower: AgentSurfaceFollower): () => void
  /** A press on a surface that the chat's agent drew, under the viewer of the newest envelope (`agentSurfaces.act`). */
  actOnAgentSurface?(input: { viewer: string; up: StudioSurfaceUp; commandId: string }): Promise<unknown>
  /**
   * Follow the secrets that the chat's agent asked the person for
   * (`agentSecrets.asks`), on the Studio the chat lives on. The follower hears
   * whether this connection's grant may answer, then every ask on each change.
   */
  followSecretAsks?(input: { key: ConversationKey }, follower: SecretAsksFollower): () => void
  /** What the person typed for an ask (`agentSecrets.save`): it goes nowhere else, and is never read back. */
  saveSecret?(input: { key: ConversationKey; name: string; values: Record<string, string> }): Promise<SecretAnswered>
  /** Decline an ask that waits, or forget what was saved for one (`agentSecrets.dismiss`). */
  dismissSecret?(input: { key: ConversationKey; name: string }): Promise<SecretAnswered>
  /** Follow what the chat's agent saved under a name (`artifacts.list`), on the Studio the chat lives on. */
  followArtifacts?(input: { key: ConversationKey }, follower: ArtifactsFollower): () => void
  /** One version of an artifact (`artifacts.read`). A version never changes once it is saved. */
  readArtifact?(input: { key: ConversationKey; artifactId: string; version: number }): Promise<ArtifactRead>
  /**
   * The Studio this window belongs to: providers, files, plans and command
   * lists. The same for every chat in the window, whichever machine it runs on.
   */
  services: ChatServices
}

/** Who hears the secrets that a chat's agent asked for. */
export type SecretAsksFollower = {
  /** Whether this connection's grant may answer, said before the first push. */
  onAccess(canAnswer: boolean): void
  onAsks(asks: readonly StudioSecretAsk[]): void
  /** There is nothing more to hear: the subscription ended, or that Studio keeps no asks. */
  onEnd(): void
}
/** Who hears what a chat's agent saved under a name. */
export type ArtifactsFollower = {
  onArtifacts(artifacts: readonly StudioArtifact[]): void
  /** There is nothing more to hear: that Studio refused, or keeps none. `away` where it could not be asked. */
  onEnd(away: boolean): void
}
export type ArtifactRead = { ok: true; read: StudioArtifactContent } | { ok: false; message: string }

export type SecretAnswered = { ok: true } | { ok: false; message: string }

/** Who hears a surface that a chat's agent drew. */
export type AgentSurfaceFollower = {
  /** Whether this connection's grant may press the surface, said before its first push. */
  onAccess(canPress: boolean): void
  onPayload(payload: StudioAgentSurfacePush): void
  /** The subscription ended, with why in a sentence when the Studio said. */
  onEnd(message: string | null): void
}

/** What a chat's editor shows, or why it could not be read. */
export type ChatEditorStateRead = { ok: true; shown: StudioEditorShown | null } | { ok: false; message: string }

/** A shown file as read: its text and the hash a save is conditional on; or why it cannot be. */
export type ChatFileViewRead =
  { ok: true; text: string; hash: string; mtimeMs: number } | { ok: false; message: string; code?: string }

/** A save: landed (with the file's hash now), refused for a change on disk since (`conflict`), or why not. */
export type ChatFileViewWrite =
  | { ok: true; hash: string; mtimeMs: number }
  | { ok: false; conflict: true; currentHash: string | null }
  | { ok: false; conflict?: false; message: string }

export type ConversationToolImageResult =
  { ok: true; src: string } | { ok: false; unsupported: boolean; message: string }

/** This window's Studio implementation's parts, read at call time so a replaced client is the one used. */
const localParts = () => studioImplementation().parts

// Each call is answered by this window's Studio implementation, read when it
// is made; the object itself never changes, so what is keyed by it (a shared
// subscription, a picture cache) stays put.
const windowServices: ChatServices = {
  followPush: followWindowStudioPush,
  providers: {
    list: (input) => windowChatServices().providers.list(input),
    models: (input) => windowChatServices().providers.models(input),
    secretStatus: (input) => windowChatServices().providers.secretStatus(input),
    signIn: (input) => windowChatServices().providers.signIn(input),
    // The sign-in with no terminal, which signs in to the config folder that
    // the chat's agent uses. Without these, a chat on this computer fell back
    // to a terminal's sign-in, which signs in to the global folder instead.
    signInStart: (input) => windowChatServices().providers.signInStart!(input),
    signInPaste: (input) => windowChatServices().providers.signInPaste!(input),
    signInWait: (input) => windowChatServices().providers.signInWait!(input),
    signInCancel: (input) => windowChatServices().providers.signInCancel!(input),
    setSecret: (input) => windowChatServices().providers.setSecret(input),
    clearSecret: (input) => windowChatServices().providers.clearSecret(input),
  },
  files: {
    get canStat() {
      return windowChatServices().files.canStat
    },
    search: (rootPath, query, options) => windowChatServices().files.search(rootPath, query, options),
    cancelSearch: (channel) => windowChatServices().files.cancelSearch(channel),
    stat: (path) => windowChatServices().files.stat(path),
    readImage: (path, purpose) => windowChatServices().files.readImage(path, purpose),
    repoRoot: (folderPath, hostId) => windowChatServices().files.repoRoot(folderPath, hostId),
  },
  planDocument: (input) => windowChatServices().planDocument(input),
  commands: {
    get list() {
      return windowChatServices().commands.list
    },
    get onChanged() {
      return windowChatServices().commands.onChanged
    },
  },
  sessions: {
    list: (input) => windowChatServices().sessions.list(input),
    stop: (input) => windowChatServices().sessions.stop(input),
    suspend: (input) => windowChatServices().sessions.suspend(input),
    terminalHandoff: (input) => windowChatServices().sessions.terminalHandoff(input),
    onLifecycleEvent: (listener, onReconnected) =>
      windowChatServices().sessions.onLifecycleEvent(listener, onReconnected),
  },
  history: {
    threads: (input) => windowChatServices().history.threads(input),
    search: (input) => windowChatServices().history.search(input),
    cancelSearch: (requestId) => windowChatServices().history.cancelSearch(requestId),
  },
  approvalRules: {
    list: () => windowChatServices().approvalRules.list(),
    revoke: (ruleId) => windowChatServices().approvalRules.revoke(ruleId),
  },
  speech: {
    status: () => windowChatServices().speech!.status(),
    stage: (wav) => windowChatServices().speech!.stage(wav),
    transcribe: (input) => windowChatServices().speech!.transcribe(input),
    discard: (uploadId) => windowChatServices().speech!.discard(uploadId),
  },
}

/** What a transport over one Studio is built from: its chat parts and services, read at each call. */
export type StudioTransportImplementation = {
  parts: () => StudioTransportParts
  services: ChatServices
  /** Stop the Studio watching one of the chat's pull requests. */
  unwatchPullRequest(input: { key: ConversationKey; url: string }): Promise<ConversationTransportResult>
  /** Where Create PR does its work, for a Studio whose checkout this window's shell reaches. */
  pullRequestHost?(key: ConversationKey): PullRequestHost
  /** What the person calls the machine (`ChatEnvironment.label`); absent for the window's own Studio. */
  label?: string
  /** The route this window reaches it by (`ChatEnvironment.route`); absent for the window's own Studio. */
  route?: string
}

/**
 * A chat on one Studio over the protocol, whose capabilities are read off the
 * welcome `welcome` answers when asked (that Studio's latest): read again only
 * when that changes. The window's own Studio by default; an environment's
 * (`environmentChat.ts`) is the same transport over that environment's client.
 */
export function studioConversationTransport(
  welcome: () => Pick<StudioWelcomeFrame, 'capabilities' | 'conversation' | 'grant' | 'environment'> | null,
  implementation: StudioTransportImplementation = windowImplementation,
): ConversationTransport {
  let said: { welcome: object | null; capabilities: ConversationTransportCapabilities } | null = null
  // Held while the id is, as views key memos on it.
  let where: ChatEnvironment | null = null
  return {
    ...studioCalls(implementation),
    get capabilities() {
      const now = welcome()
      if (said?.welcome !== now)
        said = { welcome: now, capabilities: negotiateChatCapabilities(now ? { via: 'studio', welcome: now } : null) }
      return said.capabilities
    },
    get environment() {
      const id = welcome()?.environment.id ?? null
      if (where?.id !== id) where = { id, label: implementation.label ?? null, route: implementation.route ?? null }
      return where
    },
  }
}

function studioCalls(
  implementation: StudioTransportImplementation,
): Omit<ConversationTransport, 'capabilities' | 'environment'> {
  const parts = implementation.parts
  return {
    subscribe: (input, cb) => parts().subscribe(input, cb),
    loadEarlier: (input) => parts().loadEarlier(input),
    toolDetail: (input) => parts().toolDetail(input),
    readEvent: (input) => parts().readEvent(input),
    turnDiff: (input) => parts().turnDiff(input),
    conversationDiff: (input) => parts().conversationDiff(input),
    send: (input) => parts().send(input),
    interrupt: (input) => parts().interrupt(input),
    respond: (input) => parts().respond(input),
    setPermissionPreset: (input) => parts().setPermissionPreset(input),
    setModel: (input) => parts().setModel(input),
    setFastMode: (input) => parts().setFastMode(input),
    switchAgent: (input) => parts().switchAgent(input),
    attachment: (input) => parts().attachment(input),
    rewind: (input) => parts().rewind(input),
    handoff: (input) => parts().handoff(input),
    fork: (input) => parts().fork(input),
    startSession: (input) => parts().startSession(input),
    revert: (input) => parts().revert(input),
    mcpServerAction: (input) => parts().mcpServerAction(input),
    stopSubagent: (input) => parts().stopSubagent(input),
    messageSubagent: (input) => parts().messageSubagent(input),
    askSideQuestion: (input) => parts().askSideQuestion(input),
    cancelSideQuestion: (input) => parts().cancelSideQuestion(input),
    readContextBreakdown: (input) => parts().readContextBreakdown(input),
    queue: (input) => parts().queue(input),
    restartSession: (input) => parts().restartSession(input),
    unwatchPullRequest: (input) => implementation.unwatchPullRequest(input),
    ...(implementation.pullRequestHost
      ? { pullRequestHost: (key: ConversationKey) => implementation.pullRequestHost!(key) }
      : {}),
    cancelQueued: (input) => parts().cancelQueued(input),
    sendQueuedNow: (input) => parts().sendQueuedNow(input),
    moveQueued: (input) => parts().moveQueued(input),
    resumeQueued: (input) => parts().resumeQueued(input),
    scheduleSend: (input) => parts().scheduleSend(input),
    sendScheduledNow: (input) => parts().sendScheduledNow(input),
    cancelScheduled: (input) => parts().cancelScheduled(input),
    usageLimitResume: (input) => parts().usageLimitResume(input),
    readFileView: (input) => parts().readFileView(input),
    readEditorState: (input) => parts().readEditorState(input),
    writeFileView: (input) => parts().writeFileView(input),
    followAgentSurface: (input, follower) => parts().followAgentSurface(input, follower),
    actOnAgentSurface: (input) => parts().actOnAgentSurface(input),
    followSecretAsks: (input, follower) => parts().followSecretAsks(input, follower),
    followArtifacts: (input, follower) => parts().followArtifacts(input, follower),
    readArtifact: (input) => parts().readArtifact(input),
    saveSecret: (input) => parts().saveSecret(input),
    dismissSecret: (input) => parts().dismissSecret(input),
    services: implementation.services,
  }
}

const windowImplementation: StudioTransportImplementation = {
  parts: localParts,
  services: windowServices,
  unwatchPullRequest: async ({ key, url }) => {
    const stopped = await unwatchConversationPullRequest({ workspaceId: key.workspaceId, agentId: key.agentId }, url)
    return stopped.ok ? { ok: true } : { ok: false, message: stopped.message }
  },
  pullRequestHost: (key) => studioPullRequestHost({ workspaceId: key.workspaceId, agentId: key.agentId }),
}

export const localConversationTransport: ConversationTransport = studioConversationTransport(() => readWelcome())

/** Where to fork a chat, and the new chat's id; the Studio that holds it names it. */
export type ChatForkInput = ConversationForkInput extends infer Fork
  ? Fork extends unknown
    ? Omit<Fork, 'title'>
    : never
  : never

/** A fork made: where it is and what it was called, as a Studio answers `conversation.fork`. */
export type ChatForkResult = { ok: true; address: ConversationAddress; name: string } | { ok: false; message: string }

const ConversationTransportContext = createContext<ConversationTransport>(localConversationTransport)

/**
 * Another transport to the machine that the view around it already reads, whose
 * clock therefore stands. The chat's body draws this at each keystroke, so it is
 * the context alone, with no component of its own to redraw.
 */
export const SameMachineTransportProvider = ConversationTransportContext.Provider

/** What a chat's view reads the chat through, and whose clock its running times count on: its machine's. */
export function ConversationTransportProvider({
  value,
  children,
}: {
  value: ConversationTransport
  children?: ReactNode
}): ReactElement {
  return createElement(
    ConversationTransportContext.Provider,
    { value },
    createElement(RouteClock, { route: value.environment.route }, children),
  )
}

const windowApi = (): object | null =>
  typeof window === 'undefined' ? null : ((window.api as object | undefined) ?? null)
const watchWelcome = (listener: () => void) => {
  const api = windowApi()
  return api ? watchWindowStudioWelcome(api, listener) : () => undefined
}
const readWelcome = () => {
  const api = windowApi()
  return api ? windowStudioWelcome(api) : null
}

// ── Read only ───────────────────────────────────────────────────────────────

/** What a read-only view may still ask of its chat's transport: reads, never a change. */
const READ_ONLY_CALLS: ReadonlySet<PropertyKey> = new Set<keyof ConversationTransport>([
  'subscribe',
  'loadEarlier',
  'toolDetail',
  'readEvent',
  'turnDiff',
  'conversationDiff',
  'attachment',
  'toolImage',
  'readContextBreakdown',
  'readFileView',
  'readEditorState',
  'followAgentSurface',
  'followSecretAsks',
  'followArtifacts',
  'readArtifact',
  'searchMentions',
  'listCommands',
])
/** What it may still offer: reading, never changing. Every other capability is off. */
const READ_ONLY_CAPABILITIES: ReadonlySet<keyof ConversationTransportCapabilities> = new Set([
  'keepsSideQuestions',
  'hostChanges',
  'transcriptExport',
])
/**
 * What a read-only view may still ask of the chat's services: reads, by name,
 * as its own calls are. A service read whole (`true`) is one call that only
 * reads; any other call, or a service added later and not named here, is
 * refused.
 */
const SERVICE_READS: Record<string, true | ReadonlySet<string>> = {
  followPush: true,
  planDocument: true,
  providers: new Set(['list', 'models', 'secretStatus']),
  files: new Set(['search', 'cancelSearch', 'stat', 'readImage', 'repoRoot']),
  commands: new Set(['list', 'onChanged']),
  sessions: new Set(['list', 'onLifecycleEvent']),
  history: new Set(['threads', 'search', 'cancelSearch']),
  approvalRules: new Set(['list']),
  speech: new Set(['status']),
}

const readOnlyOf = new WeakMap<ConversationTransport, ConversationTransport>()
const liveOf = new WeakMap<ConversationTransport, ConversationTransport>()

/**
 * A chat's transport as a read-only view holds it (a last-known conversation
 * drawn while its machine is not connected): every capability that would
 * change the chat is off, and every call that would is refused in words,
 * naming the machine as it is called when it refuses, without reaching the
 * server, whichever control asks (a button, the palette, a shortcut, a slash
 * command). Reads go through. One per transport, so a view keeps it across
 * renders.
 */
export function readOnlyConversationTransport(live: ConversationTransport): ConversationTransport {
  const held = readOnlyOf.get(live)
  if (held) return held
  const refused = async () => ({
    ok: false as const,
    message: appCopy.panels.agentChatView.readOnlyUntilConnected(live.environment.label ?? ''),
    reason: 'failed' as const,
  })
  let said: { from: ConversationTransportCapabilities; to: ConversationTransportCapabilities } | null = null
  const services = Object.fromEntries(
    Object.entries(live.services).map(([name, service]) => {
      const reads = SERVICE_READS[name]
      if (reads === true) return [name, service]
      if (typeof service === 'function') return [name, refused]
      if (!service || typeof service !== 'object') return [name, service]
      return [
        name,
        Object.fromEntries(
          Object.entries(service).map(([call, value]) => [
            call,
            typeof value === 'function' && !reads?.has(call) ? refused : value,
          ]),
        ),
      ]
    }),
  ) as ChatServices
  const guarded = new Proxy(live, {
    get(target, property, receiver) {
      if (property === 'capabilities') {
        const from = target.capabilities
        if (said?.from !== from) {
          const to = Object.fromEntries(
            Object.entries(from).map(([name, value]) => [
              name,
              READ_ONLY_CAPABILITIES.has(name as keyof ConversationTransportCapabilities) ? value : false,
            ]),
          ) as ConversationTransportCapabilities
          said = { from, to }
        }
        return said.to
      }
      if (property === 'services') return services
      const value: unknown = Reflect.get(target, property, receiver)
      if (typeof value !== 'function' || READ_ONLY_CALLS.has(property)) return value
      // Create PR's host is never offered; a call that changes the chat is refused.
      if (property === 'pullRequestHost') return undefined
      return refused
    },
  })
  readOnlyOf.set(live, guarded)
  liveOf.set(guarded, live)
  return guarded
}

/** The transport a read-only one stands for, or the transport itself: what a chat's session is shared by. */
export function liveConversationTransport(transport: ConversationTransport): ConversationTransport {
  return liveOf.get(transport) ?? transport
}

/**
 * The chat's transport, and a render whenever the window's Studio welcomes it
 * again: what a chat here may do is read off that welcome.
 */
export function useConversationTransport(): ConversationTransport {
  useSyncExternalStore(watchWelcome, readWelcome, readWelcome)
  return useContext(ConversationTransportContext)
}
