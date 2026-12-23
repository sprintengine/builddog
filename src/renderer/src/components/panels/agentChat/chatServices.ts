import type {
  StudioCapability,
  StudioMethodParams,
  StudioSpeechStatus,
  StudioSpeechTranscription,
  StudioSignInDone,
  StudioSignInStarted,
  StudioPushTopic,
  StudioTopicParams,
  StudioTopicPayload,
} from '../../../../../../packages/studio-protocol/src/public'
import type { ConversationCommandCatalog } from '../../../../../shared/conversation/commands'
import type {
  ConversationSearchInput,
  ConversationSearchResult,
  ConversationThreadsResult,
  ConversationWorkspaceKey,
} from '../../../../../shared/conversation-index'
import type {
  ConversationApprovalRuleRevokeResult,
  ConversationApprovalRulesResult,
  ConversationEvent,
  ConversationListSessionsInput,
  ConversationListSessionsResult,
  ConversationPlanDocumentInput,
  ConversationPlanDocumentResult,
  ConversationProviderSignInInput,
  ConversationProviderSignInResult,
  ConversationProvidersListInput,
  ConversationSessionActionResult,
  ConversationTerminalHandoffInput,
  ConversationTerminalHandoffResult,
} from '../../../../../shared/conversation-runtime'
import type {
  ConversationProviderListResult,
  ConversationProviderModelsInput,
  ConversationProviderModelsResult,
  ConversationSecretClearInput,
  ConversationSecretSetInput,
  ConversationSecretStatusInput,
  ConversationSecretStatusResult,
} from '../../../../../shared/ipc/conversations'
import type { FileSearchResult, FileSystemStat } from '../../../../../shared/ipc/filesystem'
import type { ConversationCommandsRequest } from '../../../../../shared/ipc/conversation-commands'

// What a chat view asks of the Studio its window belongs to, whichever machine
// the chat itself runs on: the providers and models it can pick, the files its
// mentions, links and pictures name, a plan opened as a document, and the `/`
// command lists its CLI reports. A chat followed from a paired machine still
// reads these here, as it always has. And what the rest of the window asks of
// that Studio's chats: their live sessions (the sidebar, Stop, Suspend, Resume
// in terminal), their history (the palette's search, a history link), the
// approval rules, and a provider's sign-in and key (Settings).
//
// Every window answers them over the Studio protocol (`studioChat.ts`), as a
// paired desktop, the phone and a browser tab do: there is no IPC for them.

export type ChatProviderSource = {
  list(input?: ConversationProvidersListInput): Promise<ConversationProviderListResult>
  models(input: ConversationProviderModelsInput): Promise<ConversationProviderModelsResult>
  secretStatus(input: ConversationSecretStatusInput): Promise<ConversationSecretStatusResult>
  /** The line a terminal runs to sign the provider's CLI back in. */
  signIn(input: ConversationProviderSignInInput): Promise<ConversationProviderSignInResult>
  /**
   * A CLI's own sign-in on the Studio's machine with no terminal
   * (`providers.signInStart` and the calls after it), for a chat that it
   * names: the link to open, the code to type there, and whether it waits for
   * the code that the page gives back. Used where
   * `capabilities.providerSignInFlow` is.
   */
  signInStart?(input: { providerId: string; workspaceId: string; agentId: string }): Promise<StudioSignInStarted>
  /** The code that the page gave back, for a sign-in that waits for one. */
  signInPaste?(input: { id: string; code: string }): Promise<boolean>
  /** Answered when the sign-in ends. */
  signInWait?(input: { id: string }): Promise<StudioSignInDone>
  signInCancel?(input: { id: string }): Promise<void>
  /** Keep a provider's key in the Studio's credential store; answered with its status, never the key. */
  setSecret(input: ConversationSecretSetInput): Promise<ConversationSecretStatusResult>
  clearSecret(input: ConversationSecretClearInput): Promise<ConversationSecretStatusResult>
  /**
   * Give the machine the chat runs on an agent CLI that it lacks, where that
   * machine can be given one (a chat's own container, from its place's agent
   * cache). Null where it cannot, and absent from a source that never can.
   */
  installAgent?(cli: string): Promise<{ ok: true } | { ok: false; message: string } | null>
}

/** The live sessions of the Studio's chats, by their ids. */
export type ChatSessionSource = {
  list(input?: ConversationListSessionsInput): Promise<ConversationListSessionsResult>
  stop(input: { sessionId: string }): Promise<ConversationSessionActionResult>
  /** End the session's process and keep its place: the next message resumes it. */
  suspend(input: { sessionId: string }): Promise<ConversationSessionActionResult>
  terminalHandoff(input: ConversationTerminalHandoffInput): Promise<ConversationTerminalHandoffResult>
  /**
   * Every chat's lifecycle events as they happen, each without its payload,
   * followed across reconnects. Nothing is replayed, so what happened while
   * the window was not connected is never heard: `onReconnected` is called
   * each time it is connected again, for the reader to read `list` anew.
   */
  onLifecycleEvent(listener: (event: ConversationEvent) => void, onReconnected?: () => void): () => void
}

/** A workspace's history, and a search of it. */
export type ChatHistorySource = {
  threads(input: ConversationWorkspaceKey): Promise<ConversationThreadsResult>
  /** Answered with every hit at once; a newer search under the same `requestId` ends this one. */
  search(input: ConversationSearchInput): Promise<ConversationSearchResult>
  cancelSearch(requestId: string): Promise<void>
}

/** The rules that answer an approval by themselves. */
export type ChatApprovalRuleSource = {
  list(): Promise<ConversationApprovalRulesResult>
  revoke(ruleId: string): Promise<ConversationApprovalRuleRevokeResult>
}

export type ChatFileSearchOptions = {
  limit?: number
  purpose?: 'mention'
  channel?: string
  recentAt?: Record<string, number>
}

export type ChatFileSource = {
  /** Whether this window can ask about a path at all; a preload too old to say leaves links as they read. */
  readonly canStat: boolean
  search(rootPath: string, query: string, options?: ChatFileSearchOptions): Promise<FileSearchResult>
  cancelSearch(channel?: string): Promise<void>
  /** Rejects as the IPC does when the path cannot be read. */
  stat(path: string): Promise<FileSystemStat>
  /** A picture as a data URL, or with `purpose: 'play'` a video or a sound. */
  readImage(path: string, purpose?: 'play'): Promise<string>
  repoRoot(folderPath: string, hostId?: string): Promise<string | null>
}

/** Absent members are a build that does not list a CLI's commands: the menu keeps Studio's own. */
export type ChatCommandSource = {
  list?: (input: ConversationCommandsRequest) => Promise<ConversationCommandCatalog>
  /** Every list published from now on, for whichever (CLI, folder). */
  onChanged?: (listener: (catalog: ConversationCommandCatalog) => void) => () => void
}

/**
 * Follow one of a chat's push topics on the Studio that holds it: every
 * payload, followed again on each new connection. Returns the unsubscriber.
 */
export type ChatPushFollower = <T extends StudioPushTopic>(input: {
  topic: T
  params: StudioTopicParams<T>
  capability: StudioCapability
  onPayload: (payload: StudioTopicPayload<T>) => void
}) => () => void

/** What `speech.transcribe` answered: the text, or the error's code and its words. */
export type ChatSpeechAnswer =
  { ok: true; result: StudioSpeechTranscription } | { ok: false; code: string; message: string }

/**
 * Dictation on the chat's own Studio (`speech.*`), used where
 * `capabilities.dictation` is: which speech providers it has, and a recording
 * staged there and turned into text.
 */
export type ChatSpeechSource = {
  status(): Promise<StudioSpeechStatus>
  /** Stage a recording, a WAV file of 16 kHz, mono, 16-bit PCM, and answer its upload id. */
  stage(wav: Uint8Array): Promise<string>
  /**
   * Turn a staged recording into text. A refusal is answered rather than
   * thrown, with its code (`speech_failed`, `speech_unavailable`,
   * `not_found`, …); an answer lost with the connection is asked for again
   * under the same command id.
   */
  transcribe(input: StudioMethodParams<'speech.transcribe'>): Promise<ChatSpeechAnswer>
  /** Give back a staged recording that will not be transcribed. */
  discard(uploadId: string): Promise<void>
}

export type ChatServices = {
  /** The chat's own Studio's push topics (held and scheduled messages, usage limits); absent where it serves none. */
  followPush?: ChatPushFollower
  providers: ChatProviderSource
  files: ChatFileSource
  planDocument(input: ConversationPlanDocumentInput): Promise<ConversationPlanDocumentResult>
  commands: ChatCommandSource
  sessions: ChatSessionSource
  history: ChatHistorySource
  approvalRules: ChatApprovalRuleSource
  /** Dictation, where the Studio serves it; absent from a source that never does. */
  speech?: ChatSpeechSource
}
