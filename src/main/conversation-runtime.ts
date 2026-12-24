import type { ConversationWireModelOption } from '../../packages/conversation-protocol/src/public'
import { failurePayload } from './providers/agent-failure-error'
import { randomUUID } from 'node:crypto'
import { readdir, stat } from 'fs/promises'
import { basename, join } from 'node:path'
import { homedir } from 'node:os'
import {
  MAX_CONVERSATION_METADATA_BYTES,
  removeConversationStorage,
  writeConversationStorage,
} from './conversation-persistence'
import {
  foldReceiptRecord,
  readConversationReceipts,
  receiptRecord,
  type ConversationCommandReceipt,
} from './conversation-command-receipts'

import type {
  ConversationAttachmentResult,
  ConversationPlanDocumentInput,
  ConversationPlanDocumentResult,
  ConversationCliRuntimeOverrides,
  ConversationPageResult,
  ConversationEvent,
  ConversationImageAttachment,
  ConversationStoredImageAttachment,
  ConversationInterruptInput,
  ConversationMcpServer,
  ConversationPermissionPreset,
  ConversationListSessionsInput,
  ConversationListSessionsResult,
  ConversationRespondToRequestInput,
  ConversationSendTurnInput,
  ConversationSessionActionResult,
  ConversationSessionSummary,
  ConversationSkillRef,
  ConversationSubagentStatusPayload,
  ConversationSetModelInput,
  ConversationMcpServerActionInput,
  ConversationMcpServerActionResult,
  ConversationSetPermissionInput,
  ConversationStartSessionInput,
  ConversationStartSessionResult,
  ConversationStopSessionInput,
  ConversationMessageSubagentInput,
  ConversationStopSubagentInput,
  ConversationCancelSideQuestionInput,
  ConversationContextBreakdownInput,
  ConversationContextBreakdownResult,
  ConversationSideQuestionInput,
  ConversationSideQuestionResult,
  ConversationSuspendSessionInput,
  ConversationTranscriptInput,
  ConversationTranscriptResult,
  ConversationToolDetailInput,
  ConversationToolDetailResult,
  ConversationEventReadInput,
  ConversationEventReadResult,
  ConversationToolDetail,
  ConversationJsonValue,
  ConversationToolStatus,
  ConversationTurnDiffInput,
  ConversationDiffInput,
  ConversationDiffResult,
  ConversationTurnDiffResult,
  ConversationRevertInput,
  ConversationRevertResult,
  ConversationRewindInput,
  ConversationRewindResult,
  ConversationHandoffInput,
  ConversationHandoffResult,
  ConversationSwitchAgentInput,
  ConversationSwitchAgentResult,
  ConversationSwitchUndo,
  ConversationForkInput,
  ConversationForkResult,
  ConversationImportTranscriptInput,
  ConversationImportTranscriptResult,
  ConversationCommandReceiptState,
  ConversationKey,
} from '../shared/conversation-runtime'
import {
  CONVERSATION_SESSION_NOT_FOUND,
  isStudioCompactionReason,
  readConversationMessageOrigin,
  runsTurnMode,
} from '../shared/conversation-runtime'
import {
  CONVERSATION_SIDE_QUESTION_MAX_ANSWER,
  isStaleConversationSend,
  type ConversationSideQuestionPayload,
  type ConversationStudioMessageReason,
} from '../../packages/conversation-protocol/src/public'
import { chatCliRuntimes } from '../shared/execution-host'
import { inferConversationToolKind } from '../shared/conversation/toolKind'
import { classifyKnowledgeStep, type KnowledgeStepMatch } from '../../packages/conversation-protocol/src/knowledgeSteps'
import { isTurnlessSubagentStep, readSubagentStatus } from '../shared/conversation/subagents'
import { readBackgroundTasks } from '../shared/conversation/backgroundTasks'
import { applyFileActivityEvent } from '../shared/conversation/fileActivity'
import {
  conversationPhaseWorking,
  conversationSessionWorking,
  conversationSummaryPhase,
} from '../shared/conversation/phase'
import {
  workingStretchOnReading,
  workingStretchOnTurn,
  workingStretchSince,
  type WorkingStretch,
} from '../shared/conversation/workingStretch'
import {
  redactConversationValue,
  ToolDetailWriteQueue,
  ToolDetailStore,
  ToolOutputStream,
  TOOL_PREVIEW_CHARS,
} from './conversation-tool-details'
import {
  createConversationSkillsResolver,
  type ConversationSkillsResolver,
  type ResolvedConversationSkills,
} from './conversation-skills'
import { resolveConversationMentions } from './conversation-mentions'
import { attachedFilesContext } from './conversation-attached-files'
import { noteUploadsSent } from './upload-references'
import { parseConversationAttachedFiles, type ConversationAttachedFile } from '../shared/conversation/attachedFiles'
import { worktreeLeases, type WorktreeBusy, type WorktreeHold, type WorktreeLeases } from './worktree-leases'
import { ConversationCheckpoints } from './conversation-checkpoints'
import type { ConversationTransferPayload } from '../../packages/conversation-protocol/src/events'
import { parseStoredAttachments } from '../../packages/conversation-timeline/src/conversationProjection'
import { ConversationIndex } from './conversation-index'
import { createChatLogs, type ChatLogs } from '../server/db/chat-logs'
import type { StudioDatabase } from '../server/db/database'
import type {
  ConversationWorkspaceKey,
  ConversationSearchInput,
  ConversationSearchHit,
  ConversationRenameInput,
} from '../shared/conversation-index'
import { presentToolItem } from '../shared/conversation/presentation'
import { isLooserCliPermissionPreset, type CliPermissionPreset } from '../shared/cli-permission-preset'
import { copy } from '../shared/copy'
import { plainLineBreaks } from '../shared/conversation/lineBreaks'
import { STUDIO_NOTICE_PREFIX } from '../shared/studio-notice'
import { referencesForAgent } from '../shared/chat-reference'
import { defangQuoteSyntax, expandQuotesForAgent, quotesToInlineText } from '../shared/chat-quotes'
import { applyPromptCacheEvent } from '../shared/prompt-cache'
import { ConversationApprovalRuleStore } from './conversation-approval-rules'
import { ConversationAttachmentStore } from './conversation-attachment-store'
import { ConversationPlanStore } from './conversation-plan-store'
import { ConversationOutbox } from './conversation-outbox'
import {
  approvalRememberLabels,
  approvalRuleCandidate,
  type ConversationApprovalRule,
} from '../shared/conversation/approvalRules'
import {
  looksLikePermissionSettingRefusal,
  permissionFallbackNotice,
  permissionModeAllows,
  permissionModeApprovalLabel,
  type PermissionModeRequest,
} from '../shared/conversation/permissionModes'
import { isRecord } from '../shared/records'
import { getConversationProviderById } from './plugin-registry-instance'
import { ProviderSecretStore } from './secret-store'
import {
  mcpSignInRequestFor,
  mcpSignInReturnOf,
  requestMcpSignInReturn,
  type McpSignInReturn,
} from './mcp-sign-in-return'
import { clampSuspendIdleAfterMs, DEFAULT_SUSPEND_IDLE_AFTER_MS } from './terminal-reap-policy'
import type { TerminalRootInfo } from './workspace-memory'
import type { PowerActivity } from './power-activity'
import { KNOWLEDGE_BASE_REMOVED_INSTRUCTION } from '../shared/knowledge-base'
import type { ChatKnowledgeBase } from '../server/agent-setup/knowledge-bases'
import {
  type ConversationKnowledgeBaseInput,
  type ConversationMessage,
  type ConversationProviderAdapter,
  type ConversationToolHooks,
  type MockAdapterTurnInput,
  type ConversationProviderCursor,
  type ConversationProviderEventStream,
  type ConversationProviderSteerResult,
} from './providers/conversation-provider-adapter'
import { recapIntro, recapMessages, recapText } from './conversation-handoff-recap'
import { createMockConversationProvider } from './providers/mock-conversation-provider'
import { CLAUDE_AGENT_PROVIDER_ID, createClaudeAgentProvider } from './providers/claude-agent-provider'
import { createCodexConversationProvider } from './providers/codex-conversation-provider'
import { ACP_PROFILES, createAcpConversationProvider } from './providers/acp-conversation-provider'
import { createAcpModelMemory } from './providers/acp-model-memory'
import { customAgentEnvironment, customAgentProfile } from './providers/custom-agent-profile'
import { customAgentCli, customAgentNameFromId } from '../shared/custom-agents'
import { customAgentOfProvider } from '../server/custom-agents/custom-agent-store'
import { leadingCommandFor } from './conversation-commands/leading-command'
import { extensionHookRefusal, type ExtensionHooks } from '../server/extensions/hooks/extension-hooks'
import { EXTENSION_HOOK_TOOL_BUDGET_MS } from '../../packages/extension-sdk/src/hooks'
import type { AgentStarter } from '../shared/agent-state'
import type { ConversationPromptHookAs } from '../shared/conversation-runtime'
import { activeInvoker, nobodyInvoker, type ExtensionInvoker } from './module-host/extension-invocation'
import { fitEffort, modelEfforts, type ChatModelTraits } from '../shared/chat-model-traits'
import { CONVERSATION_DEFAULT_MODEL_ID, cliForConversationProvider } from '../shared/conversation-harness'
import { agentPolicyRefusal, withPolicyPermissionCap } from './agent-policy'
import { machinePolicy } from '../server/policy/machine-policy'
import { policyPermissionCap } from '../shared/policy/policy-limits'
import { isBeyondLimit, type CallerLimit } from '../shared/permission-ceiling'
import { workspaceStorePath } from './workspace-store'
import { ConversationSecretStream } from './conversation-secret-stream'
import type { SecretMask } from '../server/agent-secrets/secret-mask'
import {
  ConversationEventLog,
  isMergeableDelta,
  joinsDeltaRun,
  type ConversationAppendOutcome,
  type ConversationEventLogOptions,
  type ConversationLogRecord,
} from './conversation-event-log'
import {
  ConversationTranscriptReader,
  DEFAULT_TRANSCRIPT_LIMITS,
  type ConversationTranscriptLimits,
  type TranscriptSyncResult,
} from './conversation-transcript-reader'
import {
  agentContextSections,
  chatExtensionContributions,
  type ChatExtensionContributions,
} from '../server/extensions/agent-contributions/projection'
import { studioPlatform } from '../server/platform/platform'

// The extensions' servers and then the person's own, leaving out any of the
// person's that has the name of an extension's server.
export function withUserMcpServers(
  contributions: ChatExtensionContributions,
  userServers: readonly ConversationMcpServer[],
): ChatExtensionContributions {
  if (userServers.length === 0) return contributions
  const taken = new Set(contributions.mcpServers.map((server) => server.id))
  return {
    ...contributions,
    mcpServers: [...contributions.mcpServers, ...userServers.filter((server) => !taken.has(server.id))],
  }
}

// What the installed extensions hand a chat, read from this machine's data
// folder; nothing where no platform is installed (a test's runtime).
function defaultChatExtensionContributions(): ChatExtensionContributions {
  try {
    return chatExtensionContributions(studioPlatform().paths.dataDir())
  } catch {
    return { mcpServers: [], pluginDirs: [] }
  }
}

// What the installed extensions add to the standing instructions of a chat in
// a folder (`contributes.agentContext`); nothing where no platform is installed.
async function defaultAgentContextFor(workspaceRoot: string): Promise<readonly string[]> {
  try {
    return await agentContextSections(studioPlatform().paths.dataDir(), workspaceRoot)
  } catch {
    return []
  }
}

/** What a terminal needs to resume a chat's CLI session (`terminalHandoffTarget`). */
export type ConversationTerminalHandoffTarget = {
  workspaceId: string
  agentId: string
  providerId: string
  modelId: string
  /** Where the chat runs: its worktree, else the workspace folder. The CLI keys its sessions by it. */
  workspaceRoot: string
  /** The CLI's own session id: Claude's session, Codex's thread. */
  providerSessionId: string
  permissionPreset?: ConversationPermissionPreset
  permissionMode?: string
  cliRuntimes?: ConversationCliRuntimeOverrides
}

type RuntimeSession = ConversationSessionSummary & {
  // The MCP sign-ins this session started, by server: where each returns to,
  // which a pasted address is checked against (mcp-sign-in-return.ts), and
  // when its server is signed in.
  mcpSignIns?: Map<string, McpSignInReturn & { signedIn?: Promise<void> }>
  // The idle listeners were told this session came to rest, and it has not
  // been busy since (noteSettled).
  idleAnnounced?: boolean
  // The stretch of work the chat is in (conversation/workingStretch.ts): begun
  // by a person's message, carried through the turns the chat opens by
  // itself, ended once it settles with nothing working. Reported as
  // `workingSince`.
  workingStretch?: WorkingStretch
  // Spawned agents still running, by spawning tool call.
  runningSubagents: Map<string, ConversationSubagentStatusPayload>
  // Side questions being answered now, and when the last one ended. Neither
  // moves `updatedAt`, which is the chat saying something; the idle sweep
  // reads them beside it, so a child a side question started or is using is
  // not ended under it.
  sideQuestionsOpen?: number
  // Turns Studio opened with its own `/compact` before the chat's cache
  // expired, whose end is not one the person is told about.
  quietTurnIds?: Set<string>
  sideQuestionAt?: number
  // The tool call that first spawned each agent the chat has seen, by task:
  // a provider started again resumes an agent in that lane.
  subagentLanes: Map<string, string>
  // The knowledge base this session was told about, as its steps are matched
  // against it: each read inside its folder, or call to its MCP server, is
  // marked as the knowledge base's as it starts (`knowledge` on `tool_started`).
  knowledge?: KnowledgeStepMatch
  // Which knowledge base that was (`knowledgeBaseKeyFor`), compared at each
  // message so that one set while the chat is open reaches it.
  knowledgeKey?: string | null
  // A line about the knowledge base that the agent is still owed, sent ahead
  // of the next message that is not a command.
  knowledgeOwed?: string
  // The line as a message told it, kept because `/clear` and a compaction can
  // take that message out of what the agent remembers: it is owed again then.
  // Absent when the standing instructions hold it.
  knowledgeTold?: string
  workspaceRoot: string
  fileScope: string
  activeTurnId: string | null
  pendingRequestId: string | null
  activeTurnAbort: AbortController | null
  canceledTurnIds: Set<string>
  // Completed turns only, in send order, so each new turn carries prior context.
  // A failed/interrupted turn is not recorded, so a retry re-sends cleanly.
  // Kept for a stateless session only, which replays it every turn, and
  // dropped while it rests (null), to be read back from the transcript by the
  // next send. A stateful provider owns its history.
  history: ConversationMessage[] | null
  // True when the provider adapter owns history/resume (sessions: 'stateful').
  // Stateful sessions never replay history and resolve approvals mid-turn.
  stateful: boolean
  // The requestId allocated at turn start. For stateful sessions it doubles as
  // the send lock while a turn is streaming; mid-turn approvals temporarily
  // override pendingRequestId with their own ids.
  turnLockRequestId: string | null
  // All approval request ids currently unresolved on a stateful turn (the
  // provider can hold several permission callbacks open at once).
  pendingApprovalRequestIds: Set<string>
  // Serializes continuation-channel events (post-`result` turns the provider
  // opens outside a sendTurn) so their persistence and broadcast stay ordered.
  continuationTail: Promise<void>
  checkpointTurnSeq: number | null
  checkpointCapture: Promise<void> | null
  checkpointCaptured: boolean
  revertedNote?: string
  // Skills attached to a message that opened with a slash command. The CLI
  // runs that message as the command, so they wait here and go with the next
  // message that is not one, exactly once.
  pendingSkills?: ConversationSkillRef[]
  // Skills the CLI has been told to run in this chat. They live in its own
  // history from then on, so a skill that stays attached is run once, not on
  // every message.
  invokedSkills?: Set<string>
  // Every request that waits on an answer, with the turn that its card is in:
  // a steer can have moved the chat on to a later one.
  approvalRequests: Map<string, PermissionModeRequest & { turnId?: string }>
  // Never among the pending requests, which a turn waits on.
  openQuestions: Map<string, OpenQuestion>
  // The mode and the effort that the last turn ran in.
  lastTurnRan?: Pick<OpenQuestion, 'mode' | 'reasoningEffort'>
  automaticApprovals: Map<string, string>
  // Requests an answer has been sent for, by the person, a remembered rule or
  // the chat's mode, whose resolution the provider has not reported yet. A
  // second answer to one of them is refused, so a mode switch that sweeps the
  // waiting requests never answers, or labels, one the person just answered.
  answeredApprovals: Set<string>
  // Requests whose `approval_requested` is still being decided on (a
  // remembered rule is being looked up) and has not been published. The mode
  // is read again once that is done, so a switch meanwhile leaves them to it
  // rather than resolving a request no client has been shown yet.
  unpublishedApprovals: Set<string>
  cliRuntimes?: ConversationCliRuntimeOverrides
  permissionPreset?: ConversationPermissionPreset
  permissionChangeTail?: Promise<ConversationSessionActionResult>
  modelChangeTail?: Promise<ConversationSessionActionResult>
  allowedTools?: string[]
  // Handed to the adapter at start and never reported: a server's env and
  // headers can carry the person's tokens.
  mcpServers?: ConversationMcpServer[]
  // Detail files of tools still open in this session, closed when a turn ends.
  toolDetailPaths: Set<string>
  // The provider stream of the turn a send is running, once the provider has
  // been handed it; see ProviderTurn.
  providerTurn: ProviderTurn | null
  // The chat's log refused a write, and the session is being stopped for it
  // (`lostCommit`).
  stoppingUnsaved?: boolean
}

/**
 * One provider stream: a send's, or a continuation the agent carried on with
 * by itself. Its events carry `streamTurnId`, the turn it was sent (or opened)
 * as, and count toward `turnId`: the same turn until a steer ends it where the
 * steered message lands and opens the next, after which the stream's
 * remaining events are that turn's. `finished` once the stream's own end has
 * been written; `ended` settles, through `settle`, when the stream closes.
 */
type ProviderTurn = {
  streamTurnId: string
  turnId: string
  finished: boolean
  continuation: boolean
  ended: Promise<ConversationSessionActionResult>
  settle: (result: ConversationSessionActionResult) => void
}

function openProviderTurn(turnId: string, continuation: boolean): ProviderTurn {
  let settle: (result: ConversationSessionActionResult) => void = () => undefined
  const ended = new Promise<ConversationSessionActionResult>((resolve) => (settle = resolve))
  return { streamTurnId: turnId, turnId, finished: false, continuation, ended, settle }
}

export type ConversationRuntimeOptions = {
  /** The data folder's database: every chat's log, receipts, rows, search and tool details are kept in it. */
  database: StudioDatabase
  /**
   * The mode a chat's launch holds it to (`AgentState.conversationModeHeld`), if
   * any. Read at each send, because the chat's record is where it lives and a
   * session is started again by whichever side reaches it first.
   */
  heldChatMode?: (chat: { workspaceId: string; agentId: string }) => 'plan' | 'ask' | undefined
  /** Whether a sub-agent that the chat started has not ended: it stops with the chat's session. */
  hasOpenSubagents?: (chat: { workspaceId: string; agentId: string }) => boolean
  /**
   * Since when a chat has waited on the person for something that its log does
   * not hold, such as a secret its agent asked for, or undefined when it does
   * not. It counts as an open question does. `personAwaitedChanged` says when
   * the answer to this changes.
   */
  personAwaitedSince?: (chat: { workspaceId: string; agentId: string }) => number | undefined
  /**
   * The Ask mode that a chat's launch holds it to, when the person picking a
   * permission preset may end it, or null. Picking a preset is the only way
   * out of Ask that the chat offers, so it ends Ask, but never for a sub-agent
   * that was started read-only. `release` clears the hold on the chat's
   * record, so that later turns run in the mode that their sender names.
   */
  releasableAskHold?: (chat: { workspaceId: string; agentId: string }) => { release: () => void } | null
  /**
   * Whether a chat's record asks for its model's faster speed
   * (`AgentState.conversationFast`), and how to clear that. Read at each send,
   * so that every sender's turn runs at the speed that the chat shows.
   */
  fastMode?: (chat: { workspaceId: string; agentId: string }) => { on: boolean; clear: () => void }
  /**
   * The effort that a chat's record keeps, for a turn that BuildDog starts itself
   * (a launched agent's notice, a resume), whose sender has none to name.
   */
  reasoningEffortOf?: (chat: { workspaceId: string; agentId: string }) => string | undefined
  /** What a provider's model can do, as its CLI last said; null when it has not said. */
  modelTraits?: (providerId: string, modelId: string) => Promise<ChatModelTraits | null>
  /**
   * The loosest preset a chat may be switched to, for a sub-agent: its parent's,
   * or for a read-only one the preset it was started on. The cap otherwise
   * applies only when a sub-agent starts, and its record is what says it is one.
   */
  subagentPresetCeiling?: (chat: {
    workspaceId: string
    agentId: string
    current: CliPermissionPreset | undefined
  }) => CliPermissionPreset | undefined
  approvalRules?: ConversationApprovalRuleStore
  /**
   * The chats whose turn may still be open (conversation-outbox.ts), so a
   * start closes the turns the last run left open. Without one, a turn left
   * open is closed when its chat is next opened.
   */
  outbox?: ConversationOutbox
  attachmentStore?: ConversationAttachmentStore
  /**
   * The folders files uploaded from a phone or a browser are kept in. One sent
   * with a turn is noted as the chat's, so it is kept while the chat is
   * (upload-references.ts).
   */
  uploadRoots?: string[]
  /** The values that people gave this server's agents, which no chat's record may hold. */
  secretMask?: SecretMask
  planStore?: ConversationPlanStore
  resolveSkills?: ConversationSkillsResolver
  adapters?: ConversationProviderAdapter[]
  secretStore?: Pick<ProviderSecretStore, 'getStatus'>
  getProviderById?: typeof getConversationProviderById
  stat?: typeof stat
  // How transcript lines reach disk; tests shorten the delta flush or stub the
  // stream. Defaults to one append stream per transcript file.
  eventLog?: ConversationEventLogOptions
  // Read budgets for transcripts; tests shrink them to exercise long chats.
  transcriptLimits?: Partial<ConversationTranscriptLimits>
  now?: () => number
  randomId?: () => string
  // Least time between two running previews of one tool's output; tests shorten it.
  toolPreviewIntervalMs?: number
  // How long a running tool's replaced output waits before its detail file is
  // rewritten (TOOL_DETAIL_WRITE_WINDOW_MS); tests shorten it.
  toolDetailWriteWindowMs?: number
  // The app's own MCP gateway for a CLI chat (Claude Code, Codex, an ACP
  // agent), on this machine, where its CLI runs. Null leaves it out; the chat
  // runs without Studio's tools rather than not at all.
  resolveStudioMcpServer?: () => Promise<ConversationMcpServer | null>
  // What installed extensions hand a CLI chat on this machine: their MCP
  // servers and their skills' plugin folders. Read at each start; the default
  // reads the extensions' projection in this machine's data folder.
  extensionContributions?: () => ChatExtensionContributions
  // The MCP servers that the person added for every project, for every CLI chat.
  // A chat that is already running picks up one added since at its next turn.
  userMcpServers?: () => ConversationMcpServer[]
  // Asked before a session starts and before every turn: brings the chat's
  // folder back when the worktree pool gave it back while the chat sat idle
  // (worktree-pool/chat-folder-guard.ts), so the agent never runs in a folder
  // that is gone or on someone else's branch. A refusal refuses the start or
  // the turn with its reason. Left out (a server with no pool), nothing is asked.
  // `fresh`: a session start with no transcript yet, the chat's (or a new
  // agent's) very first, when a project's checkout may be brought up to date
  // before anything reads it (main-checkout-catch-up.ts).
  prepareChatFolder?: (input: {
    workspaceId: string
    workspaceRoot: string
    fresh?: boolean
  }) => Promise<{ ok: true } | { ok: false; message: string }>
  // Asked before each session's agent starts, with the provider session that
  // it resumes, if any: the server waits there for the one-time import of the
  // person's existing setup, and copies a session that only the runtime's
  // global folder has into BuildDog's folder for it
  // (server/agent-setup-import/). It never refuses. Left out, nothing waits.
  beforeSessionStart?: (input: {
    workspaceId: string
    agentId: string
    providerId: string
    resumeSessionId?: string
  }) => Promise<void>
  // The holds on worktree paths (worktree-leases.ts). A session start, a
  // turn's start and a revert hold the chat's folder shared until the chat
  // shows among the live folders (`liveConversationWorkspaceRoots`), so the
  // pool and the agent worktree cleanup never return or remove it while it
  // starts. The process's own unless given.
  worktreeLeases?: WorktreeLeases
  // The knowledge base of the project a chat runs in, made ready for it
  // (server/agent-setup/knowledge-bases.ts): asked as each session starts, so
  // every chat, from whichever client, is told where it is. Left out, chats
  // start without one.
  knowledgeBaseFor?: (chat: {
    workspaceId: string
    agentId: string
    workspaceRoot: string
  }) => Promise<ChatKnowledgeBase | null>
  // Which knowledge base that is, to compare: asked at each message, so it
  // reads the setting and nothing else. Left out, a chat keeps the one it
  // started with.
  knowledgeBaseKeyFor?: (chat: { workspaceId: string; agentId: string; workspaceRoot: string }) => string | null
  // The sections that installed extensions add to the standing instructions
  // of a chat in a folder (`contributes.agentContext`). They go out on the
  // knowledge base's channel, after its line. This machine's projection unless
  // given.
  agentContextFor?: (workspaceRoot: string) => Promise<readonly string[]>
  // Extensions' agent hooks (server/extensions/hooks/extension-hooks.ts), run
  // on a chat's tool calls as the chat's starter (`chatInvoker`).
  extensionHooks?: ExtensionHooks
  // Who a chat's actions run as, for its hooks: the person, or the paired
  // device or app that started it, as it holds now.
  chatInvoker?: (chat: { workspaceId: string; agentId: string }) => ExtensionInvoker
  // Who a send that names its own starter runs as.
  starterInvoker?: (starter: AgentStarter) => ExtensionInvoker
  /** Why a chat takes no session here, in words: it went to another machine (chat-transfer-domain.ts). */
  chatAway?: (chat: { workspaceId: string; agentId: string }) => Promise<string | null>
}

type ConversationRuntimeListener = (event: ConversationEvent) => void
/** Where a session start's or a revert's wait for its folder is filed: by the chat's transcript. */
function chatWaitKey(kind: 'start' | 'revert', transcriptPath: string): string {
  return `${kind}:${transcriptPath}`
}
/** One running tool's preview cadence: when the last went out, what it showed, and the one waiting. */
type ToolPreviewThrottle = {
  session: RuntimeSession
  sentAt: number
  shown: string | null
  held: { event: ConversationEvent; options: EmitOptions } | null
  timer: NodeJS.Timeout | null
}
type EmitOptions = {
  turnId?: string
  allowCanceledTurnId?: string | null
  prepared?: boolean
  // Lines committed in the same write as the event: a command's receipt.
  records?: ConversationLogRecord[]
  /** Hears an event that went out ahead of the one emitted: text held back until it was known to hold no secret. */
  ahead?: (stamped: ConversationEvent | null) => void
  /**
   * A permission request as the provider sent it. What answers it reads this,
   * since a masked path no longer says where it is. It is never recorded.
   */
  asked?: ConversationEvent['payload']
}

/**
 * A command in flight: its id (the caller's, or one made for a caller that
 * gave none) and what the caller said it was. A turn command commits its
 * receipt with the message that opens its turn.
 */
// A question the agent asked without waiting for the answer. It stays open
// past its turn, so it is kept from the log, and carries what the message that
// answers it runs under when no turn is left to steer.
type OpenQuestion = {
  seq: number
  turnId?: string
  questions: string[]
  mode?: ConversationSendTurnInput['mode']
  reasoningEffort?: string
  answering?: boolean
}
type CommandInFlight = {
  id: string
  // The caller named the id (a message's `commandId` says it, for the caller
  // to know its own message by); one made here is the receipt's only.
  given: boolean
  fingerprint?: string
  // Set by a command that recorded nothing (a message the log never took):
  // its answer is not kept, and the same id may be sent again.
  unrecorded?: boolean
}

function commandKey(path: string, commandId: string): string {
  return `${path}\0${commandId}`
}
/**
 * What a provider stream's emitted events came to, counted as they go by. A
 * long agentic turn is tens of thousands of deltas and tool outputs, and the
 * turn's end needs only these.
 */
type EmittedSummary = {
  approvalsRequested: number
  approvalsResolved: number
  completed: boolean
  failed: boolean
  // The reply's text, gathered only when asked for (a stateless session's history).
  text: string
}

/**
 * A running tool's preview is a tail of up to {@link TOOL_PREVIEW_CHARS} of its
 * output, and every one that is published is also a transcript line, because
 * a client may hold its sequence number. At the log's own cadence a ten-minute
 * build left megabytes of near-identical previews, crowding a reconnecting
 * client out of its catch-up budget. The first preview goes out at once, then
 * at most one every this long, and only when it changed; the full output is in
 * the tool's detail file and its final event regardless.
 */
const DEFAULT_TOOL_PREVIEW_INTERVAL_MS = 5_000
/** How long a send turned away by a running turn waits before it is sent again. */
const TURN_BUSY_RETRY_MS = 1_000
/**
 * How much of the end of the last reply a session keeps: a little more than a
 * launch notice quotes (agent-launch-notices.ts), so a reply cut short there
 * is shown cut.
 */
const LAST_ASSISTANT_TAIL_CHARS = 320

// Cap on how many persisted events a transcript replay returns to the
// renderer; the JSONL on disk keeps everything.
const MAX_TRANSCRIPT_REPLAY_EVENTS = 2000

// Stateful adapters that never read `fallbackHistory`: Claude Code resumes
// its own session and has no use for the conversation replayed as text. The
// history is up to a page of transcript, so it is not built for them.
const ADAPTERS_WITHOUT_FALLBACK_HISTORY: ReadonlySet<string> = new Set([CLAUDE_AGENT_PROVIDER_ID])

// How much of a chat's end the hover card reads for its newest turn. A turn
// longer than this shows its newest part; the card draws a few hundred
// characters of it either way.
const PEEK_TURN_BYTES = 256 * 1024

/** How long a finished MCP sign-in is waited on for its server to connect. */
const MCP_SIGNED_IN_WAIT_MS = 15_000

// Same cadence as the terminal runtime's stale-terminal sweep: often enough
// that an idle child process does not outlive the threshold by much, rare
// enough to be free.
const IDLE_SWEEP_INTERVAL_MS = 3 * 60 * 1000

// How often opening a conversation also expires a workspace's old checkpoint
// refs. A conversation's refs expire after it has been idle for 30 days, so
// looking once a day loses nothing, and each look lists every thread and
// every checkpoint ref of the repository.
const CHECKPOINT_EXPIRY_INTERVAL_MS = 24 * 60 * 60 * 1000

// How a refusal names a request of each kind, when an answer meant for one
// reaches another.
const REQUEST_KIND_NAMES = copy.main.conversationRuntime.requestKindNames

/** The answer to a command id already used for a different command. */
function commandIdConflict(): ConversationSessionActionResult {
  return {
    ok: false,
    code: 'command_id_conflict',
    message: copy.main.conversationRuntime.thatCommandIdWasAlready,
  }
}

/**
 * The answer about a session this runtime does not hold: one it never
 * started, or one held by a server that has since restarted. The caller
 * starts the chat's session again, which resumes it from its transcript, as
 * an app that restarts does.
 */
const sideQuestionKey = (sessionId: string, requestId: string) => `${sessionId}\u0000${requestId}`

function sessionNotFound(): ConversationSessionActionResult {
  return {
    ok: false,
    code: CONVERSATION_SESSION_NOT_FOUND,
    message: copy.main.conversationRuntime.conversationSessionIsInvalid,
  }
}

/**
 * The refusal of a command held to `limit` by a chat that runs looser: on its
 * preset (none passes the CLI no setting, as `none` does), or with tools it
 * may use unasked, which it runs as `bypass` would. Null when it does not.
 */
function beyondLimit(
  session: RuntimeSession,
  held: CallerLimit,
): Extract<ConversationSessionActionResult, { ok: false }> | null {
  const running: ConversationPermissionPreset = session.allowedTools?.length
    ? 'bypass'
    : (session.permissionPreset ?? 'none')
  if (held.limit === undefined || !isBeyondLimit(running, held)) return null
  return {
    ok: false,
    code: 'ceiling_exceeded',
    message: copy.server.callerLimit.chatRunsLooserThanLimit(running, held.limit),
  }
}

const callerLimitOf = ({ limit, strictLimit }: CallerLimit): CallerLimit => ({
  ...(limit ? { limit } : {}),
  ...(strictLimit ? { strictLimit } : {}),
})

/** A turn held to a caller's limit, and what the hand-off to the agent refused it with, if it did. */
type HeldToLimit = CallerLimit & {
  refused: Extract<ConversationSessionActionResult, { ok: false }> | null
}

export class ConversationRuntime {
  private readonly adapters = new Map<string, ConversationProviderAdapter>()
  // The adapter of an agent that the person added, made when a chat first asks for it.
  private readonly createCustomAdapter: (cli: string) => ConversationProviderAdapter
  private readonly agentModelListeners = new Set<() => void>()
  private readonly secretStore: Pick<ProviderSecretStore, 'getStatus'>
  private readonly getProviderById: typeof getConversationProviderById
  private readonly stat: typeof stat
  private readonly eventLog: ConversationEventLog
  private readonly threadIndex: ConversationIndex
  private readonly transcripts: ConversationTranscriptReader
  private readonly transcriptLimits: ConversationTranscriptLimits
  private readonly now: () => number
  private readonly randomId: () => string
  private readonly resolveSkills: ConversationSkillsResolver
  private readonly prepareChatFolder: NonNullable<ConversationRuntimeOptions['prepareChatFolder']>
  private readonly beforeSessionStart: ConversationRuntimeOptions['beforeSessionStart']
  private readonly knowledgeBaseFor: ConversationRuntimeOptions['knowledgeBaseFor']
  private readonly knowledgeBaseKeyFor: ConversationRuntimeOptions['knowledgeBaseKeyFor']
  private readonly agentContextFor: (workspaceRoot: string) => Promise<readonly string[]>
  // The knowledge-base notices each chat has been told, by its transcript.
  private readonly knowledgeNoticesSaid = new Set<string>()
  private readonly heldChatMode: ConversationRuntimeOptions['heldChatMode']
  private readonly hasOpenSubagents: ConversationRuntimeOptions['hasOpenSubagents']
  private readonly personAwaitedSince: ConversationRuntimeOptions['personAwaitedSince']
  private readonly releasableAskHold: ConversationRuntimeOptions['releasableAskHold']
  private readonly fastMode: ConversationRuntimeOptions['fastMode']
  private readonly reasoningEffortOf: ConversationRuntimeOptions['reasoningEffortOf']
  private readonly modelTraits: ConversationRuntimeOptions['modelTraits']
  private readonly subagentPresetCeiling: ConversationRuntimeOptions['subagentPresetCeiling']
  private readonly extensionHooks: ExtensionHooks | undefined
  private readonly chatInvoker: ConversationRuntimeOptions['chatInvoker']
  private readonly starterInvoker: ConversationRuntimeOptions['starterInvoker']
  private readonly chatAway: ConversationRuntimeOptions['chatAway']
  private readonly worktreeLeases: WorktreeLeases
  // Starts waiting for their folder's hold, by session id, or by chat for a
  // session start or a revert (`chatWaitKey`): see `holdChatFolder`.
  private readonly folderWaits = new Map<string, Set<AbortController>>()
  private readonly checkpoints = new ConversationCheckpoints()
  private readonly approvalRules: ConversationApprovalRuleStore
  private readonly attachmentStore: ConversationAttachmentStore
  private readonly uploadRoots: string[]
  private readonly planStore: ConversationPlanStore
  private readonly outbox: ConversationOutbox
  /**
   * While a start closes the turns that the last run left open: the logs it
   * closed one in, each with the time of its last event before the close.
   */
  private closedAtRecovery: Map<string, number | undefined> | null = null
  /** When someone last asked each session to stop: its Stop, or its end. */
  private readonly stopsAsked = new Map<string, number>()
  private readonly sessions = new Map<string, RuntimeSession>()
  private readonly deletingTranscripts = new Set<string>()
  private readonly startingTranscripts = new Set<string>()
  private readonly revertingScopes = new Set<string>()
  // Sessions whose CLI session is being handed to a terminal; a send waits for
  // the terminal rather than respawning the child it was just stopped in.
  private readonly terminalHandoffs = new Set<string>()
  // Chats (workspace and agent) whose CLI session a terminal took over. A
  // terminal now drives that session, so Studio's own sends (a launched
  // agent's notice, a resume after a usage limit) would respawn the chat's
  // child beside it; they are refused until the person writes to the chat
  // again, which is them taking it back.
  private readonly handedToTerminal = new Set<string>()
  // Transcripts being taken back to an earlier message; a send waits for it.
  private readonly rewindingTranscripts = new Set<string>()
  // The MCP servers a fork's session starts with when its start names none:
  // the ones the chat it was forked from was running with. Held for this run
  // only, as a session's own are; they are never written down.
  private readonly forkedMcpServers = new Map<string, ConversationMcpServer[]>()
  // The side questions being answered, by session and the caller's request id.
  private readonly sideQuestions = new Map<string, AbortController>()
  private readonly sequenceInitializations = new Map<string, Promise<boolean>>()
  private readonly listeners = new Set<ConversationRuntimeListener>()
  private readonly secretMask: SecretMask | undefined
  private readonly secretStream: ConversationSecretStream | null
  // The text deltas of one log batch that have been published but not yet
  // handed to listeners, merged into one delta (`notify`).
  private liveDeltaRun: ConversationEvent | null = null
  private readonly idleListeners = new Set<(summary: ConversationSessionSummary) => void>()
  private readonly sequences = new Map<string, number>()
  // Logs a write was refused to this run, whose open turn is closed when the
  // chat is next taken up (`lostCommit`, `initializeSequence`).
  private readonly unclosedLogs = new Set<string>()
  // When each workspace's checkpoint refs were last expired this run.
  private readonly checkpointsExpiredAt = new Map<string, number>()
  // Housekeeping that must not delay the caller but must finish before shutdown.
  private readonly background = new Set<Promise<unknown>>()
  // The index refresh a finished turn runs in the background, per transcript,
  // so stopping or settling the chat can wait for it: a refresh that landed
  // after the workspace was closed or deleted would write its folder back.
  private readonly indexRefreshes = new Map<string, Promise<unknown>>()
  private readonly emissionTails = new Map<string, Promise<unknown>>()
  // Each chat's command receipts, folded from its log once per run and kept
  // up to date as receipts are committed (conversation-command-receipts.ts).
  private readonly receipts = new Map<string, Promise<Map<string, ConversationCommandReceipt>>>()
  private readonly pendingCommands = new Map<string, Promise<ConversationSessionActionResult>>()
  private shutDown = false
  // What each command in flight was, by the same key, so a different command
  // under its id is refused while the first is still running too.
  private readonly pendingFingerprints = new Map<string, string | undefined>()
  // Per tool detail path: the detail being built, its streamed output, and
  // its file's writes, in order, with the one still waiting that later
  // details join.
  private readonly toolDetails = new Map<string, ConversationToolDetail>()
  private readonly toolStreams = new Map<string, ToolOutputStream>()
  private readonly toolDetailWrites: ToolDetailWriteQueue
  private readonly toolDetailStore: ToolDetailStore
  private readonly history: ChatLogs
  private readonly toolPreviews = new Map<string, ToolPreviewThrottle>()
  private readonly toolPreviewIntervalMs: number
  private eventSequence = 0
  // Event ids must stay unique across app restarts: the persisted transcript
  // is replayed into the renderer, which dedupes live pushes against it by id.
  private readonly eventEpoch: string
  private idleThresholdMs = DEFAULT_SUSPEND_IDLE_AFTER_MS
  private idleSweepTimer: NodeJS.Timeout | null = null
  private idleSweepActivity: (() => void) | null = null

  constructor(options: ConversationRuntimeOptions) {
    this.secretStore = options.secretStore ?? new ProviderSecretStore()
    this.secretMask = options.secretMask
    this.secretStream = options.secretMask ? new ConversationSecretStream(options.secretMask) : null
    this.getProviderById = options.getProviderById ?? getConversationProviderById
    // Every CLI chat is handed the app's gateway at launch, whichever agent runs it.
    const studioGateway = options.resolveStudioMcpServer
      ? { resolveStudioMcpServer: options.resolveStudioMcpServer }
      : {}
    // And what the installed extensions hand agents (Claude Code and Codex
    // chats), with the servers that the person added for every project, which
    // an ACP agent is handed too.
    const contributions = options.extensionContributions ?? defaultChatExtensionContributions
    const addedMcpServers = () => options.userMcpServers?.() ?? []
    const extensionContributions = () => withUserMcpServers(contributions(), addedMcpServers())
    const defaultAdapters = [
      createMockConversationProvider(),
      createClaudeAgentProvider({ ...studioGateway, extensionContributions }),
      createCodexConversationProvider({ ...studioGateway, extensionContributions }),
      ...ACP_PROFILES.map((profile) => createAcpConversationProvider(profile, { ...studioGateway, addedMcpServers })),
    ]
    for (const adapter of options.adapters ?? defaultAdapters) {
      this.adapters.set(adapter.id, adapter)
    }
    this.createCustomAdapter = (cli) =>
      createAcpConversationProvider(customAgentProfile(cli), {
        ...studioGateway,
        addedMcpServers,
        buildEnv: () => customAgentEnvironment(cli),
      })
    this.stat = options.stat ?? stat
    this.history = createChatLogs({ database: options.database })
    this.eventLog = new ConversationEventLog({
      history: this.history,
      onError: (filePath, error) => {
        console.warn(
          `[conversation-runtime] transcript write failed for ${filePath}:`,
          error instanceof Error ? error.message : error,
        )
      },
      ...options.eventLog,
    })
    this.transcriptLimits = { ...DEFAULT_TRANSCRIPT_LIMITS, ...options.transcriptLimits }
    this.transcripts = new ConversationTranscriptReader(this.history, this.transcriptLimits)
    this.threadIndex = new ConversationIndex(options.database, this.history, {
      flush: (path) => this.eventLog.flush(path),
      close: (path) => this.eventLog.close(path),
    })
    this.now = options.now ?? Date.now
    this.toolPreviewIntervalMs = options.toolPreviewIntervalMs ?? DEFAULT_TOOL_PREVIEW_INTERVAL_MS
    this.toolDetailStore = new ToolDetailStore(options.database)
    this.toolDetailWrites = new ToolDetailWriteQueue({
      read: (root, path) => this.toolDetailStore.read(root, path),
      write: (root, path, detail) => this.toolDetailStore.write(root, path, detail),
      ...(options.toolDetailWriteWindowMs !== undefined ? { windowMs: options.toolDetailWriteWindowMs } : {}),
    })
    this.randomId = options.randomId ?? (() => Math.random().toString(36).slice(2, 10))
    this.resolveSkills = options.resolveSkills ?? createConversationSkillsResolver()
    this.heldChatMode = options.heldChatMode
    this.hasOpenSubagents = options.hasOpenSubagents
    this.personAwaitedSince = options.personAwaitedSince
    this.releasableAskHold = options.releasableAskHold
    this.fastMode = options.fastMode
    this.reasoningEffortOf = options.reasoningEffortOf
    this.modelTraits = options.modelTraits
    this.subagentPresetCeiling = options.subagentPresetCeiling
    this.extensionHooks = options.extensionHooks
    this.chatInvoker = options.chatInvoker
    this.starterInvoker = options.starterInvoker
    this.chatAway = options.chatAway
    this.prepareChatFolder = options.prepareChatFolder ?? (() => Promise.resolve({ ok: true }))
    this.beforeSessionStart = options.beforeSessionStart
    this.knowledgeBaseFor = options.knowledgeBaseFor
    this.knowledgeBaseKeyFor = options.knowledgeBaseKeyFor
    this.agentContextFor = options.agentContextFor ?? defaultAgentContextFor
    this.worktreeLeases = options.worktreeLeases ?? worktreeLeases
    this.approvalRules = options.approvalRules ?? new ConversationApprovalRuleStore()
    this.attachmentStore = options.attachmentStore ?? new ConversationAttachmentStore()
    this.uploadRoots = options.uploadRoots ?? []
    this.planStore = options.planStore ?? new ConversationPlanStore()
    this.outbox = options.outbox ?? new ConversationOutbox(options.database)
    // Startup-time epoch (not randomId — tests inject deterministic id
    // sequences that must not be consumed by construction).
    this.eventEpoch = this.now().toString(36)
  }

  onEvent(listener: ConversationRuntimeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * A chat that has just let go of its turn: it runs none and waits on no
   * card, so a message sent now is taken rather than refused as busy. Told
   * once per settle, after the state the summary reads is in place. The
   * turn's end event is not that moment: it is published while the turn still
   * holds the session, so a send made on it is refused (main/agent-launch-
   * notices.ts waits for this instead).
   */
  onSessionIdle(listener: (summary: ConversationSessionSummary) => void): () => void {
    this.idleListeners.add(listener)
    return () => this.idleListeners.delete(listener)
  }

  // Tell the idle listeners when `session` has just come to rest. Called after
  // every event and at each place a turn lets go of the session; a check that
  // finds it busy re-arms the announcement for its next rest.
  private noteSettled(session: RuntimeSession): void {
    this.noteWorkingStretch(session)
    // Nothing open in the log any more: the chat leaves the outbox. Not while
    // a write it refused may have left a turn open (`unclosedLogs`).
    if (
      !isSessionBusy(session) &&
      !session.providerTurn &&
      !session.stoppingUnsaved &&
      !this.unclosedLogs.has(this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId))
    )
      this.runInBackground(this.outbox.settle(session))
    const settled =
      this.sessions.get(session.sessionId) === session &&
      (session.status === 'ready' || session.status === 'failed') &&
      !isSessionBusy(session)
    if (!settled) {
      session.idleAnnounced = false
      return
    }
    if (session.idleAnnounced) return
    session.idleAnnounced = true
    if (this.idleListeners.size === 0) return
    const summary = this.toSummary(session)
    for (const listener of [...this.idleListeners]) {
      try {
        listener(summary)
      } catch (error) {
        console.warn('[conversation-runtime] an idle listener failed:', error instanceof Error ? error.message : error)
      }
    }
  }

  // Read whether the chat still has anything in hand, after every event and
  // at each place a turn lets go of the session (the same places as
  // `noteSettled`): a stretch of work stops when nothing is left, background
  // agents and monitors included. Reads the session's own fields, which are
  // its summary's, so a streamed token does not build a summary to ask.
  private noteWorkingStretch(session: RuntimeSession): void {
    session.workingStretch = workingStretchOnReading(session.workingStretch, {
      busy: conversationSessionWorking(session),
      at: this.now(),
      ...(session.activeTurnId !== null && session.turnStartedAt !== undefined
        ? { startedAt: session.turnStartedAt }
        : {}),
    })
  }

  // A turn opened, from a send or by the chat itself: a person's message
  // begins a new stretch, and anything else carries on the one in hand.
  private openWorkingStretch(session: RuntimeSession, at: number, byPerson: boolean): void {
    session.workingStretch = workingStretchOnTurn(session.workingStretch, { at, byPerson })
  }

  // The summary's `workingSince`: only while it reads as working, as the
  // sidebar's count is drawn only then. Read as the next reading will leave
  // the stretch, so a summary taken between a change and that reading says
  // what the one after it does.
  private workingSinceOf(session: RuntimeSession): Pick<ConversationSessionSummary, 'workingSince'> {
    if (session.status === 'stopped' || !conversationPhaseWorking(conversationSummaryPhase(session))) return {}
    const stretch = workingStretchOnReading(session.workingStretch, {
      busy: true,
      at: this.now(),
      ...(session.activeTurnId !== null && session.turnStartedAt !== undefined
        ? { startedAt: session.turnStartedAt }
        : {}),
    })
    const since = workingStretchSince(stretch)
    return since === undefined ? {} : { workingSince: since }
  }
  /** What the provider calls itself (`Cursor`), for a row named after it. */
  getProviderDisplayName(providerId: string): string | undefined {
    return this.getAdapterForProviderId(providerId)?.displayName
  }
  getProviderCapabilities(providerId: string) {
    return this.getAdapterForProviderId(providerId)?.capabilities
  }
  /**
   * The models a provider's agent itself offers in a folder, as it last said
   * there (`capabilities.models`): null when it has not said, undefined for a
   * provider whose models are its CLI's catalog.
   */
  async listAgentModels(input: {
    providerId: string
    cwd?: string
    /** Ask the agent when it has not said, on a bare session of its own; no chat's session is started. */
    probe?: boolean
  }): Promise<ConversationWireModelOption[] | null | undefined> {
    const adapter = this.getAdapterForProviderId(input.providerId)
    if (!adapter?.listAgentModels) return undefined
    return adapter.listAgentModels({
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
      ...(input.probe ? { probe: true } : {}),
    })
  }
  /** Hear that an agent's model list was learned by asking it (`listAgentModels` with `probe`). */
  onAgentModelsChanged(listener: () => void): () => void {
    const stops = Array.from(this.adapters.values(), (adapter) => adapter.onAgentModelsChanged?.(listener))
    this.agentModelListeners.add(listener)
    return () => {
      for (const stop of stops) stop?.()
      this.agentModelListeners.delete(listener)
    }
  }
  getNativeProviderModels(providerId: string) {
    const adapter = this.getAdapterForProviderId(providerId)
    return adapter?.sessions === 'stateful'
      ? adapter
          .listModels()
          .map((id) => ({ id, displayName: id === 'default' ? copy.main.conversationRuntime.cLIDefault : id }))
      : undefined
  }

  async startSession(input: ConversationStartSessionInput): Promise<ConversationStartSessionResult> {
    if (!input.workspaceRoot?.trim() || !input.workspaceId?.trim() || !input.agentId?.trim())
      return { ok: false, message: copy.main.conversationRuntime.conversationIdentityIsRequired }
    // The managed policy of this machine: a CLI that it does not allow starts
    // no chat here, from any client, and a chat starts no looser than its cap.
    const refusedByPolicy = agentPolicyRefusal(cliForConversationProvider(input.providerId))
    if (refusedByPolicy) return { ok: false, message: refusedByPolicy }
    input = withPolicyPermissionCap(input)
    const path = this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId)
    // A rewind writes the marker the next start forks from; a start that read
    // the cursor before it would resume the whole session and undo the rewind.
    if (this.deletingTranscripts.has(path) || this.startingTranscripts.has(path) || this.rewindingTranscripts.has(path))
      return { ok: false, message: copy.main.conversationRuntime.conversationLifecycleOperationIs }
    const inherited = input.mcpServers === undefined ? this.forkedMcpServers.get(path) : undefined
    if (inherited) input = { ...input, mcpServers: inherited }
    const cliRuntimes = chatCliRuntimes(input.cliRuntimes)
    if (cliRuntimes !== input.cliRuntimes) input = { ...input, cliRuntimes }
    this.startingTranscripts.add(path)
    try {
      const away = await this.chatAway?.({ workspaceId: input.workspaceId.trim(), agentId: input.agentId.trim() })
      if (away) return { ok: false, message: away }
      // Held until the session is up: a return or removal of the folder waits
      // for it, and one under way is waited for (worktree-leases.ts).
      const folderHold = await this.holdChatFolder(
        chatWaitKey('start', path),
        input.workspaceRoot,
        copy.main.conversationRuntime.aChatIsStartingIn,
      )
      if ('busy' in folderHold) return { ok: false, message: folderHold.busy }
      try {
        // The chat's worktree, given back while it sat idle, is brought back
        // before anything is spawned in it; a new chat's checkout is brought up
        // to date before its agent reads it.
        // Fresh: no history yet, its transcript from before the database included.
        const fresh = !(await this.history.exists(path, input.workspaceRoot))
        const folder = await this.prepareChatFolder({
          workspaceId: input.workspaceId.trim(),
          workspaceRoot: input.workspaceRoot,
          fresh,
        })
        if (!folder.ok) return { ok: false, message: folder.message }
        const live = await this.adoptLiveSession(input, path)
        if (live) return live
        // A chat's very first session is its agent starting, from whichever
        // launcher: the extensions' `agent.launch.before` decides it here, the
        // one door every new chat comes through. A chat resumed is not new.
        if (fresh) {
          const refused = await this.launchRefusal(input)
          if (refused) return { ok: false, message: refused }
        }
        return await this.startSessionNow(input)
      } finally {
        folderHold.release()
      }
    } finally {
      this.startingTranscripts.delete(path)
    }
  }

  /**
   * One session per chat: the chat's live session, when it has one, rather
   * than a second. A chat view keeps its session in component state, so a
   * remount (a tab moved or reopened, a row snoozed and woken, a window
   * reloaded) asks again for a chat main is still holding, as does a paired
   * device. A second session beside the first was a second agent on the
   * sidebar row with only one tab behind it, and a second CLI child resuming
   * the same provider session. A model or preset asked for that differs is
   * switched to on the live session; one its provider cannot switch, or a
   * different provider or runtime, retires the idle session, and a failed one
   * gives way, so a fresh one starts (`startSessionNow` clears what the chat
   * left behind). A busy session is adopted as it is, so the work it is doing
   * is never cut short.
   */
  private async adoptLiveSession(
    input: ConversationStartSessionInput,
    path: string,
  ): Promise<ConversationStartSessionResult | null> {
    const existing = this.liveSessionFor(path)
    // One being stopped because its log refused a write is not handed out again.
    if (existing?.stoppingUnsaved) return null
    if (!existing) return null
    if (isSessionBusy(existing)) return { ok: true, session: this.toSummary(existing) }
    if (existing.status === 'failed') return null
    const sameProcess =
      existing.providerId === input.providerId.trim() &&
      JSON.stringify(existing.cliRuntimes ?? null) === JSON.stringify(input.cliRuntimes ?? null) &&
      JSON.stringify(existing.allowedTools ?? null) === JSON.stringify(input.allowedTools ?? null) &&
      JSON.stringify(existing.mcpServers ?? null) === JSON.stringify(input.mcpServers ?? null)
    if (sameProcess) {
      const modelId = input.modelId.trim()
      const model =
        modelId && modelId !== existing.modelId
          ? await this.setModelNow({ sessionId: existing.sessionId, modelId })
          : { ok: true }
      const preset =
        model.ok &&
        input.permissionPreset !== undefined &&
        (input.permissionPreset !== existing.permissionPreset || input.permissionMode !== existing.permissionMode)
          ? await this.setPermissionNow({
              sessionId: existing.sessionId,
              permissionPreset: input.permissionPreset,
              ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
            })
          : model
      if (preset.ok && existing.status !== 'stopped') return { ok: true, session: this.toSummary(existing) }
    }
    if (existing.status !== 'stopped' && !isSessionBusy(existing))
      await this.stopSessionNow({ sessionId: existing.sessionId })
    return null
  }

  /**
   * What a session starting now is given of its project's knowledge base and
   * of the extensions' agent context: the standing instructions its adapter
   * hands the agent, the knowledge folder and MCP server it starts with, and
   * what the person is told when part of it cannot be had. Never throws: a
   * knowledge base that cannot be read starts the chat without it.
   */
  private async chatKnowledge(
    session: RuntimeSession,
    adapter: ConversationProviderAdapter,
  ): Promise<{
    input?: ConversationKnowledgeBaseInput
    mcpServer?: ConversationMcpServer
    /** The knowledge base's own line, without what extensions add after it. */
    line?: string
    match?: KnowledgeStepMatch
    notice?: string
  }> {
    const knowledge = await this.projectKnowledge(session, adapter)
    const sections = await this.agentContextFor(session.workspaceRoot).catch(() => [] as readonly string[])
    if (sections.length === 0) return knowledge
    const instruction = [knowledge.input?.instruction ?? '', ...sections].filter(Boolean).join('\n\n')
    return { ...knowledge, input: { ...knowledge.input, instruction } }
  }

  /** The project's knowledge base alone, as `chatKnowledge` gives it. */
  private async projectKnowledge(
    session: RuntimeSession,
    adapter: ConversationProviderAdapter,
  ): Promise<{
    input?: ConversationKnowledgeBaseInput
    mcpServer?: ConversationMcpServer
    /** The knowledge base's own line, without what extensions add after it. */
    line?: string
    match?: KnowledgeStepMatch
    notice?: string
  }> {
    if (!this.knowledgeBaseFor) return {}
    const knowledge = await this.knowledgeBaseFor({
      workspaceId: session.workspaceId,
      agentId: session.agentId,
      workspaceRoot: session.workspaceRoot,
    }).catch(() => null)
    if (!knowledge?.instruction) return knowledge?.notice ? { notice: knowledge.notice } : {}
    if (knowledge.mcpServer && !adapter.acceptsMcpServers)
      return {
        notice: copy.server.knowledgeBases.serverNotTaken(
          knowledge.mcpServer.name || knowledge.mcpServer.id,
          adapter.displayName ?? session.providerId,
        ),
      }
    // A server the chat already runs with is not started twice.
    const mcpServer =
      knowledge.mcpServer && !(session.mcpServers ?? []).some((server) => server.id === knowledge.mcpServer!.id)
        ? knowledge.mcpServer
        : undefined
    const server = knowledge.mcpServer
    return {
      ...(knowledge.folder || server ? { line: knowledge.instruction } : {}),
      input: { instruction: knowledge.instruction, ...(knowledge.folder ? { folder: knowledge.folder } : {}) },
      ...(mcpServer ? { mcpServer } : {}),
      match: {
        ...(knowledge.folder ? { folder: knowledge.folder } : {}),
        ...(server ? { server: { id: server.id, name: server.name || server.id } } : {}),
      },
      ...(knowledge.notice ? { notice: knowledge.notice } : {}),
    }
  }

  /**
   * Bring a resting session up to its project's knowledge base when it was
   * set, changed or removed since the session was told: a person sets it from
   * inside the chat, and expects the chat they set it in to use it. The adapter
   * takes the folder and the MCP server, and the line is owed to the agent's
   * next message (`knowledgeOwed`).
   */
  private async followKnowledgeBase(session: RuntimeSession, adapter: ConversationProviderAdapter): Promise<void> {
    if (!this.knowledgeBaseKeyFor || !adapter.setKnowledgeBase) return
    const key = this.knowledgeBaseKeyFor(session)
    if (key === (session.knowledgeKey ?? null)) return
    const knowledge = await this.chatKnowledge(session, adapter)
    // Another send took the session, or it ended, meanwhile: the next message asks again.
    if (isSessionBusy(session) || this.sessions.get(session.sessionId) !== session) return
    const told = session.knowledge !== undefined
    adapter.setKnowledgeBase(session.sessionId, {
      ...(knowledge.input ? { knowledgeBase: knowledge.input } : {}),
      mcpServers: [...(session.mcpServers ?? []), ...(knowledge.mcpServer ? [knowledge.mcpServer] : [])],
    })
    session.knowledgeKey = key
    if (knowledge.match) session.knowledge = knowledge.match
    else delete session.knowledge
    session.knowledgeTold = knowledge.line
    session.knowledgeOwed = knowledge.line ?? (told ? KNOWLEDGE_BASE_REMOVED_INSTRUCTION : undefined)
    await this.sayKnowledgeNotice(session, knowledge.notice)
  }

  /**
   * Said once a run of the app per chat: a chat that wakes from idle again
   * and again, on a laptop that is offline, is not told it each time.
   */
  private async sayKnowledgeNotice(session: RuntimeSession, notice: string | undefined): Promise<void> {
    if (!notice) return
    const key = `${this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)}\0${notice}`
    if (this.knowledgeNoticesSaid.has(key)) return
    this.knowledgeNoticesSaid.add(key)
    await this.emit(session, this.eventForSession(session, 'session_updated', { notice }), {})
  }

  /** The newest session of a transcript that is not stopped. */
  private liveSessionFor(path: string): RuntimeSession | undefined {
    let live: RuntimeSession | undefined
    for (const session of this.sessions.values())
      if (
        session.status !== 'stopped' &&
        this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId) === path
      )
        live = session
    return live
  }

  private async startSessionNow(input: ConversationStartSessionInput): Promise<ConversationStartSessionResult> {
    // A live session on the same footing was adopted (`adoptLiveSession`);
    // anything else this chat left behind — stopped, failed, or retired —
    // gives way to the new one.
    const previous = Array.from(this.sessions.values()).filter(
      (session) => session.workspaceId === input.workspaceId.trim() && session.agentId === input.agentId.trim(),
    )
    const validation = await this.validateStartInput(input)
    if (!validation.ok) {
      return { ok: false, message: validation.message }
    }
    if (input.mcpServers?.length && !validation.adapter.acceptsMcpServers) {
      const provider = validation.adapter.displayName ?? input.providerId
      return {
        ok: false,
        message: copy.main.conversationRuntime.aChatCannotBeStarted(
          provider,
          input.mcpServers.map((server) => `"${server.name || server.id}"`).join(', '),
        ),
      }
    }
    for (const stale of previous) {
      if (stale.status !== 'stopped') await this.stopSessionNow({ sessionId: stale.sessionId })
      this.sessions.delete(stale.sessionId)
    }

    const sessionId = `conv_${this.randomId()}`
    const now = this.now()
    const stateful = validation.adapter.sessions === 'stateful'
    const fileScope = await this.checkpoints.fileScope(input.workspaceRoot)
    if (this.revertingScopes.has(fileScope))
      return { ok: false, message: copy.main.conversationRuntime.workspaceFilesAreBeingReverted }
    const session: RuntimeSession = {
      sessionId,
      workspaceId: input.workspaceId.trim(),
      agentId: input.agentId.trim(),
      providerId: input.providerId.trim(),
      modelId: input.modelId.trim(),
      status: 'starting',
      phase: 'starting',
      displayName: validation.adapter.displayName ?? input.providerId,
      capabilities: validation.adapter.capabilities
        ? {
            ...validation.adapter.capabilities,
            checkpoints:
              validation.adapter.capabilities.tools && (await this.checkpoints.available(input.workspaceRoot)),
          }
        : undefined,
      createdAt: now,
      updatedAt: now,
      workspaceRoot: input.workspaceRoot,
      fileScope,
      activeTurnId: null,
      pendingRequestId: null,
      activeTurnAbort: null,
      canceledTurnIds: new Set(),
      history: null,
      stateful,
      turnLockRequestId: null,
      pendingApprovalRequestIds: new Set(),
      continuationTail: Promise.resolve(),
      checkpointTurnSeq: null,
      checkpointCapture: null,
      checkpointCaptured: false,
      approvalRequests: new Map(),
      automaticApprovals: new Map(),
      answeredApprovals: new Set(),
      openQuestions: new Map(),
      unpublishedApprovals: new Set(),
      cliRuntimes: input.cliRuntimes,
      permissionPreset: input.permissionPreset,
      ...(input.permissionPreset && input.permissionMode ? { permissionMode: input.permissionMode } : {}),
      allowedTools: input.allowedTools,
      ...(input.mcpServers?.length ? { mcpServers: input.mcpServers } : {}),
      toolDetailPaths: new Set(),
      runningSubagents: new Map(),
      subagentLanes: new Map(),
      providerTurn: null,
    }
    // The agents' lanes come from the transcript's last page, below, and from
    // what this run's earlier sessions of the chat saw, which can reach back
    // further.
    for (const stale of previous)
      for (const [taskId, toolUseId] of stale.subagentLanes)
        if (!session.subagentLanes.has(taskId)) session.subagentLanes.set(taskId, toolUseId)
    await this.initializeSequence(input)
    const previousTranscript = await this.readRecentTranscript(input)
    let fallbackHistory: ConversationMessage[] | undefined
    if (previousTranscript) {
      const first = await this.transcripts
        .findFirst(
          input.workspaceRoot,
          this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId),
          isWordedUserMessage,
        )
        .catch(() => undefined)
      if (first) this.updateExcerpts(session, first)
      for (const event of previousTranscript) this.updateExcerpts(session, event)
      if (!stateful || !ADAPTERS_WITHOUT_FALLBACK_HISTORY.has(validation.adapter.id)) {
        // The turns that a rewind took out can fill the whole of this page.
        const rewound = previousTranscript.some((event) => typeof event.payload?.rewoundFromSeq === 'number')
        const history = rewound ? await this.readHistory(session) : completedHistory(previousTranscript)
        if (stateful) fallbackHistory = history
        else session.history = history
      }
    }
    // The project's knowledge base: one line in the agent's standing
    // instructions, its folder readable, its MCP server started with the
    // chat. Made ready (a repository pulled) before the session is listed, so
    // nothing adopts a session still waiting on it. One that is not there, or
    // not reachable, never fails the start; the chat says so instead.
    // Read first, so one set while this is made ready is seen as a change.
    session.knowledgeKey = this.knowledgeBaseKeyFor?.(session) ?? null
    const knowledge = await this.chatKnowledge(session, validation.adapter)
    if (this.revertingScopes.has(fileScope))
      return { ok: false, message: copy.main.conversationRuntime.workspaceFilesAreBeingReverted }
    // What the session was told is what its steps are matched against. One
    // set since is taken up at the next message (`followKnowledgeBase`).
    if (knowledge.match) session.knowledge = knowledge.match
    else delete session.knowledge
    this.sessions.set(sessionId, session)

    // Stateful providers resume their own durable session; the latest cursor
    // lives in the JSONL transcript this runtime already writes.
    const resume = stateful
      ? await this.readResumeCursor(session.workspaceRoot, session.workspaceId, session.agentId, session.providerId)
      : undefined
    // The knowledge base may have been set since this conversation last ran.
    if (resume?.sessionId && knowledge.line && !validation.adapter.resumeTakesInstructions)
      session.knowledgeOwed = session.knowledgeTold = knowledge.line
    await this.beforeSessionStart?.({
      workspaceId: session.workspaceId,
      agentId: session.agentId,
      providerId: session.providerId,
      ...(resume?.sessionId ? { resumeSessionId: resume.sessionId } : {}),
    }).catch(() => undefined)
    // A chat that moved here from another agent, whose first message has not
    // gone yet: this agent is told what was said, with the file that holds it all.
    const movedFile = resume?.movedFrom ? resume.handoffPath : undefined
    const recap = movedFile ? recapMessages(await this.readHistory(session, { recap: true })) : undefined
    const start = () =>
      this.emitAll(
        session,
        validation.adapter.startSession({
          ...session,
          ...(knowledge.input ? { knowledgeBase: knowledge.input } : {}),
          ...(knowledge.mcpServer ? { mcpServers: [...(session.mcpServers ?? []), knowledge.mcpServer] } : {}),
          resumeSessionId: resume?.sessionId,
          ...(resume?.at ? { resumeSessionAt: resume.at } : {}),
          ...(resume?.seedFromHistory ? { seedFromHistory: true } : {}),
          ...(resume?.handoffPath ? { handoffPath: resume.handoffPath } : {}),
          ...readableAttachments(this.attachmentStore.directoryFor(session)),
          ...(session.history ? { fallbackHistory: session.history } : fallbackHistory ? { fallbackHistory } : {}),
          ...(movedFile && recap
            ? validation.adapter.handoff
              ? { handoffSeed: recapText(movedFile, recap) }
              : {
                  seedFromHistory: true,
                  fallbackHistory: [{ role: 'system' as const, content: recapIntro(movedFile) }, ...recap],
                }
            : {}),
          ...(session.subagentLanes.size > 0 ? { knownSubagentLanes: Array.from(session.subagentLanes) } : {}),
          // Continuation channel: the adapter opens a mirror turn here when its
          // child resumes after a `result` (background subagents completing).
          onSessionEvent: (event) => this.enqueueContinuationEvent(session, event),
          // A child that ends by itself (a crash, or exiting while the chat sat
          // idle) leaves the session holding no process.
          onChildExited: () => this.childExited(session),
          // The provider session is gone from the machine: the messages go to a new one.
          onSessionLost: () => this.handOffLostSession(session),
          onBeforeTool: (name) => this.captureBeforeTool(session, name),
          ...(this.extensionHooks ? { toolHooks: this.toolHooksFor(session) } : {}),
        }),
      )
    try {
      // A runtime that will not start under the chat's permission mode (a flag
      // its CLI no longer takes, a mode it refuses — said in so many words,
      // `isPermissionSettingRefusal`) is started again with no
      // permission setting rather than leaving the person with no chat, and
      // the chat says so. Only when that start works: a runtime that fails
      // either way keeps the mode it was given. It reports the refusal when
      // both starts were refused so, and else what stopped the second one: a
      // sign-in that is missing, say, which choosing another mode cannot help.
      let fellBack: string | null = null
      try {
        await start()
      } catch (error) {
        const preset = session.permissionPreset
        const mode = session.permissionMode
        if (
          !preset ||
          preset === 'none' ||
          this.sessions.get(sessionId) !== session ||
          !isPermissionSettingRefusal(error) ||
          // Starting with no permission setting leaves the CLI to its own
          // configuration, which a managed policy's cap does not reach.
          policyPermissionCap(machinePolicy()) !== null ||
          // Nor does a caller's limit.
          isBeyondLimit('none', { limit: input.limit, strictLimit: true }) ||
          // Nor may a chat that just moved to this agent run looser than it did.
          movedFile !== undefined
        )
          throw error
        validation.adapter.disposeChildProcess?.(sessionId, { reason: 'setting-changed' })
        session.permissionPreset = 'none'
        delete session.permissionMode
        try {
          await start()
        } catch (second) {
          session.permissionPreset = preset
          if (mode) session.permissionMode = mode
          throw isPermissionSettingRefusal(second) ? error : second
        }
        fellBack = permissionFallbackNotice(
          session.displayName ?? session.providerId,
          preset,
          error instanceof Error ? error.message : String(error),
        )
      }
      if (fellBack)
        await this.emit(
          session,
          this.eventForSession(session, 'session_updated', { permissionPreset: 'none', notice: fellBack }),
          {},
        )
      await this.sayKnowledgeNotice(session, knowledge.notice)
      // Shells and monitors the transcript left running belonged to a process
      // that is gone, and so did its agents.
      for (const task of session.backgroundTasks ?? [])
        if (task.toolUseId)
          await this.emit(
            session,
            this.eventForSession(session, 'tool_output', {
              toolUseId: task.toolUseId,
              output: '',
              outputMode: 'append',
              status: 'stopped',
            }),
            {},
          )
      if (session.backgroundTasks)
        await this.emit(session, this.eventForSession(session, 'session_updated', { backgroundTasks: [] }), {})
      for (const agent of Array.from(session.runningSubagents.values()))
        await this.emit(
          session,
          this.eventForSession(session, 'subagent_status', {
            ...agent,
            status: 'stopped',
            error: copy.main.conversationRuntime.theAgentStoppedWhenThe,
          }),
          {},
        )
      session.status = 'ready'
      const awaitedSince = this.personAwaitedSince?.(session)
      session.phase = session.openQuestions.size > 0 || awaitedSince !== undefined ? 'waiting_for_input' : 'idle'
      if (awaitedSince !== undefined) session.waitingSince ??= awaitedSince
      session.updatedAt = this.now()
      return { ok: true, session: this.toSummary(session) }
    } catch (error) {
      this.sessions.delete(sessionId)
      validation.adapter.disposeChildProcess?.(sessionId, { reason: 'start-failed' })
      return {
        ok: false,
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.conversationCouldNotStart,
        // An agent that is not signed in says so, so that the chat offers its sign-in.
        ...failurePayload(error),
      }
    }
  }

  /**
   * Send a message: a turn command (`runCommand`). Accepted once its message
   * and receipt are committed together; the provider turn is what it does
   * then, and the send is answered when that turn ends, as every caller of it
   * (the protocol, the SDK, a module's `send`, the window) is promised.
   */
  sendTurn(input: ConversationSendTurnInput): Promise<ConversationSessionActionResult> {
    return this.runCommand(
      input.sessionId,
      input,
      // A message nobody typed meets the extensions' prompt hooks here, the
      // one door every send to a chat comes through, once a retry of a send
      // that already went has been answered from its receipt; a person's
      // message never does.
      (command) =>
        input.hookAs && this.extensionHooks?.wants('agent.prompt.before')
          ? this.sendHooked(input, input.hookAs, command)
          : this.sendTurnNow(input, command),
      // A send turned away busy runs nothing, so it is answered before
      // anything is written: a phone tries again every second while a turn
      // runs. A stale one is the same: nothing is recorded, and the same id
      // confirmed by the person runs; only a sender that names its command
      // says when it was written for that. Asked after the receipts, so a
      // repeat of a send that already went is answered as it was, however old.
      () => {
        if (input.commandId && isStaleConversationSend(input, this.now())) return staleRefusal()
        const session = this.sessions.get(input.sessionId)
        return session && !input.steer && isSessionBusy(session) ? busyRefusal(session) : null
      },
    )
  }

  private async sendHooked(
    input: ConversationSendTurnInput,
    hookAs: ConversationPromptHookAs,
    command: CommandInFlight,
  ): Promise<ConversationSessionActionResult> {
    const { hookAs: _hooked, ...rest } = input
    const session = this.sessions.get(input.sessionId)
    if (!session) return this.sendTurnNow(rest, command)
    const chat = { workspaceId: session.workspaceId, agentId: session.agentId }
    const outcome = await this.extensionHooks!.run(
      'agent.prompt.before',
      {
        agent: session.providerId,
        where: 'chat',
        ...chat,
        terminalId: null,
        from: hookAs.from,
        inputKind: hookAs.inputKind,
        prompt: input.message,
      },
      activeInvoker() ??
        (hookAs.starter ? this.starterInvoker?.(hookAs.starter) : undefined) ??
        this.chatInvoker?.(chat) ??
        nobodyInvoker(copy.main.conversationRuntime.theChat),
    )
    if (outcome.kind === 'deny')
      return { ok: false, code: 'refused_by_extension', message: extensionHookRefusal(outcome) }
    return this.sendTurnNow({ ...rest, message: outcome.event.prompt }, command, { typed: false })
  }

  private async sendTurnNow(
    input: ConversationSendTurnInput,
    command?: CommandInFlight,
    // `sendHooked` takes `hookAs` off before it sends, so it says here that
    // nobody typed the message.
    sent: { typed: boolean } = { typed: !input.hookAs && thePersonsWords(input.origin) },
  ): Promise<ConversationSessionActionResult> {
    const session = this.sessions.get(input.sessionId)
    if (!session) return sessionNotFound()
    if (this.revertingScopes.has(session.fileScope))
      return { ok: false, message: copy.main.conversationRuntime.workspaceFilesAreBeingReverted }
    if (this.deletingTranscripts.has(this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)))
      return { ok: false, message: copy.main.conversationRuntime.conversationIsBeingDeleted }
    if (this.rewindingTranscripts.has(this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)))
      return { ok: false, message: copy.main.conversationRuntime.conversationIsGoingBackTo }
    // A message queued behind the turn a handoff stopped goes out the moment
    // that turn ends; sent now, it would respawn the chat's child beside the
    // terminal opening the same CLI session.
    if (this.terminalHandoffs.has(session.sessionId))
      return { ok: false, message: copy.main.conversationRuntime.thisConversationIsMovingTo }
    const chat = `${session.workspaceId}\0${session.agentId}`
    if (readConversationMessageOrigin(input.origin)) {
      if (this.handedToTerminal.has(chat))
        return {
          ok: false,
          message: copy.main.conversationRuntime.thisConversationContinuesInA,
        }
    } else this.handedToTerminal.delete(chat)
    if (session.status === 'stopped')
      return { ok: false, message: copy.main.conversationRuntime.conversationSessionIsStopped }
    if (isSessionBusy(session) && !input.steer) return busyRefusal(session)
    // One message, whatever separators the text that typed it used.
    //
    // Only what the person typed carries quotes: a message from their own
    // composer, or their message to one of the chat's sub-agents that Studio
    // relays (`thePersonsWords`). A message that they did not type (a
    // sub-agent's result that Studio passes on, a notice, an extension's or an
    // agent's send) can hold a quote's token too,
    // copied from anywhere, and expanded it would set a passage and a comment
    // in front of the agent as the person's own. Its tokens are taken apart
    // here, before the message is recorded, so that neither the agent, nor the
    // history, nor a view of the chat reads them as quotes.
    const typedMessage = plainLineBreaks(input.message).trim()
    const message = sent.typed ? typedMessage : defangQuoteSyntax(typedMessage)
    const attachments = input.attachments ?? []
    // Read again here: a send reaches this from the IPC, the Studio protocol
    // and the backend wire, and only the first parses it on the way in.
    const files = input.files === undefined ? [] : parseConversationAttachedFiles(input.files)
    if (files === null) return { ok: false, message: copy.main.conversationRuntime.attachedFilesMustBeAbsolute }
    // A turn needs some payload: text, an image, a mention, a skill or a file.
    if (!message && attachments.length === 0 && !input.mentions?.length && !input.skills?.length && !files.length)
      return { ok: false, message: copy.main.conversationRuntime.conversationTurnMessageIsRequired }
    // A resting session's folder is held from here until its turn is under
    // way (`activeTurnId`, which puts it among the live folders): a return or
    // removal of the folder waits for the start, and the start for one under
    // way (worktree-leases.ts). Released on every way out, early or not. A
    // busy session's turn already keeps its folder live.
    const held = isSessionBusy(session)
      ? null
      : await this.holdChatFolder(
          session.sessionId,
          session.workspaceRoot,
          copy.main.conversationRuntime.aTurnIsStartingIn,
        )
    if (held && 'busy' in held) return folderBusy(held)
    const folder = { hold: held }
    try {
      return await this.sendTurnInFolder(
        session,
        input,
        command,
        { message, typed: sent.typed, attachments, files },
        folder,
      )
    } finally {
      folder.hold?.release()
    }
  }

  /**
   * The folder's shared hold for a start (worktree-leases.ts), waited for at
   * most the lease's limit. The wait is filed under `waitKey` (a turn's under
   * its session id, a session start's and a revert's under their chat:
   * {@link chatWaitKey}), and abandoning that key (Stop, stopping the session,
   * deleting or rewinding the chat, quitting) abandons the start with it,
   * even one granted the hold a moment before.
   */
  private async holdChatFolder(
    waitKey: string,
    workspaceRoot: string,
    reason: string,
  ): Promise<WorktreeHold | (WorktreeBusy & { abandoned?: true })> {
    const stop = new AbortController()
    let waits = this.folderWaits.get(waitKey)
    if (!waits) this.folderWaits.set(waitKey, (waits = new Set()))
    waits.add(stop)
    try {
      const held = await this.worktreeLeases.acquireShared(workspaceRoot, { reason, signal: stop.signal })
      if ('busy' in held || !stop.signal.aborted) return held
      held.release()
      return { busy: copy.main.conversationRuntime.stoppedBeforeTheWorktreeWas, abandoned: true }
    } finally {
      waits.delete(stop)
      if (waits.size === 0 && this.folderWaits.get(waitKey) === waits) this.folderWaits.delete(waitKey)
    }
  }

  /**
   * Abandon the folder waits filed under `waitKey`, or every one when none is
   * named; how many there were. An abandoned start does nothing more than
   * answer its caller, so whatever abandoned it may go ahead at once.
   */
  private abandonFolderWaits(waitKey?: string): number {
    const keys = waitKey === undefined ? [...this.folderWaits.keys()] : [waitKey]
    let abandoned = 0
    for (const key of keys) {
      for (const stop of this.folderWaits.get(key) ?? []) {
        if (stop.signal.aborted) continue
        stop.abort()
        abandoned += 1
      }
    }
    return abandoned
  }

  /** Abandon a session start and a revert of the chat at `transcriptPath` that wait for its folder; which there were. */
  private abandonChatStarts(transcriptPath: string): { start: boolean; revert: boolean } {
    return {
      start: this.abandonFolderWaits(chatWaitKey('start', transcriptPath)) > 0,
      revert: this.abandonFolderWaits(chatWaitKey('revert', transcriptPath)) > 0,
    }
  }

  /** {@link sendTurn} once its checks have passed, under the folder's hold while the turn starts. */
  private async sendTurnInFolder(
    session: RuntimeSession,
    input: ConversationSendTurnInput,
    command: CommandInFlight | undefined,
    {
      message,
      typed,
      attachments,
      files,
    }: {
      message: string
      /** The person typed it, so what its links ask is asked by them. */
      typed: boolean
      attachments: NonNullable<ConversationSendTurnInput['attachments']>
      files: ConversationAttachedFile[]
    },
    // The folder's hold while the turn starts; set here when a steer turns
    // into an ordinary send, and given up by `sendTurn` on every way out.
    folder: { hold: WorktreeHold | null },
  ): Promise<ConversationSessionActionResult> {
    // A resting session respawns in the chat's folder for this turn: one the
    // worktree pool gave back while the chat sat idle is brought back first,
    // whoever sent the message. A busy session is working in it, so it is there.
    if (!isSessionBusy(session)) {
      const folder = await this.prepareChatFolder({
        workspaceId: session.workspaceId,
        workspaceRoot: session.workspaceRoot,
      })
      if (!folder.ok) return { ok: false, message: folder.message }
    }

    const adapter = this.getAdapterForProviderId(session.providerId)
    if (!adapter) return { ok: false, message: copy.main.conversationRuntime.conversationProviderIsUnavailable }
    if (!isSessionBusy(session) && session.stateful) await this.followKnowledgeBase(session, adapter)

    // A chat held to a mode runs every turn in it, so no sender (a queued
    // message, a paired device, a window that sends `default`) can take the
    // turn out of it.
    const mode = this.heldChatMode?.({ workspaceId: session.workspaceId, agentId: session.agentId }) ?? input.mode
    // A provider without the mode would ignore it and run the turn with its
    // tools live.
    if (!runsTurnMode(session.capabilities, mode))
      return { ok: false, message: copy.main.conversationRuntime.thisProviderDoesNotSupport(mode) }

    // A message that opens with a slash command is run by the CLI, which reads
    // everything after the name as its arguments: skill text would push the
    // command into prose ahead of it or into its arguments after it. So that
    // turn goes without its skills, and they wait on the session for the next
    // message that is not a command. Only a stateful provider is a CLI that
    // runs commands; any other takes `/word` as prose, and its skills ride as a
    // system message beside the text rather than in it.
    const opensWithCommand =
      session.stateful &&
      leadingCommandFor(message, {
        cli: cliForConversationProvider(session.providerId),
        cwd: session.workspaceRoot,
      }) !== null
    // A command is never sent into a running turn: the CLI would run it in
    // place of the work that the turn is on. It is refused as busy, so whoever
    // sent it holds it for a turn of its own.
    if (input.steer && opensWithCommand && isSessionBusy(session))
      return { ...steerBusy(copy.main.conversationRuntime.aCommandGoesInA), untilTurnEnds: true }
    // The request that this message declines, while it still waits. An agent
    // that takes a reason hears the words with the refusal, where the message
    // lands (`steerRunningTurn`). Any other is refused here, and the message
    // then goes as every steer does.
    let declining = input.steer && input.declines && declinable(session, input.declines) ? input.declines : null
    if (
      declining &&
      (!adapter.declineWith ||
        adapter.hearsRefusal?.({ sessionId: session.sessionId, requestId: declining }) === false ||
        attachments.length > 0 ||
        steerRefusal(session, adapter, declining))
    ) {
      await this.respondNow({ sessionId: session.sessionId, requestId: declining, approved: false, decision: 'deny' })
      declining = null
    }
    const steerRefused = isSessionBusy(session) ? steerRefusal(session, adapter, declining) : null
    if (steerRefused) return steerBusy(steerRefused)
    const turnSkills = opensWithCommand ? [] : [...(session.pendingSkills ?? []), ...(input.skills ?? [])]
    let skills: ResolvedConversationSkills
    let mentions: Awaited<ReturnType<typeof resolveConversationMentions>>
    try {
      skills = await this.resolveSkills({
        workspaceRoot: session.workspaceRoot,
        skills: turnSkills,
        mode: adapter.capabilities?.skills ?? 'none',
        cli: cliForConversationProvider(session.providerId),
        ...(session.invokedSkills ? { invoked: session.invokedSkills } : {}),
      })
      mentions = await resolveConversationMentions({
        workspaceRoot: session.workspaceRoot,
        mentions: input.mentions ?? [],
        atMentions: session.capabilities?.atMentions === true,
        tools: session.capabilities?.tools === true,
      })
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.attachedSkillsCouldNotBe,
      }
    }
    // Resolving a skill may await disk or installation; another send can take
    // the session while that happens, so acquire the turn only after rechecking.
    const gone = (): boolean =>
      this.sessions.get(input.sessionId)?.status === 'stopped' ||
      this.sessions.get(input.sessionId) !== session ||
      this.revertingScopes.has(session.fileScope) ||
      this.deletingTranscripts.has(this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)) ||
      this.rewindingTranscripts.has(this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId))
    if (gone()) return { ok: false, message: copy.main.conversationRuntime.conversationIsNoLongerAvailable }
    // A steer is sent only over a turn that is still open; a send made as a
    // steer over a turn that has since ended is an ordinary send.
    if (isSessionBusy(session) && (!input.steer || opensWithCommand)) return busyRefusal(session)
    // An ordinary send now, though it came in over a busy session: it starts
    // its turn as any send to a resting session does, under the folder's hold
    // and after the folder check (`sendTurn`).
    if (!isSessionBusy(session) && !folder.hold) {
      const held = await this.holdChatFolder(
        session.sessionId,
        session.workspaceRoot,
        copy.main.conversationRuntime.aTurnIsStartingIn,
      )
      if ('busy' in held) return folderBusy(held)
      folder.hold = held
      const prepared = await this.prepareChatFolder({
        workspaceId: session.workspaceId,
        workspaceRoot: session.workspaceRoot,
      })
      if (!prepared.ok) return { ok: false, message: prepared.message }
      if (gone()) return { ok: false, message: copy.main.conversationRuntime.conversationIsNoLongerAvailable }
    }
    // The resolver keeps one of each skill, so a skill attached again is sent once.
    if (opensWithCommand) {
      if (input.skills?.length) session.pendingSkills = [...(session.pendingSkills ?? []), ...input.skills]
    } else session.pendingSkills = undefined
    // What the provider is handed: stateful providers own their history, so
    // they get the message with the skill context it needs; others get the
    // history below as well. A command turn goes without the reverted-files
    // note for the reason above; the note stays with the session and rides
    // every later turn.
    // The files attached by path go after the words, where they are, for the
    // agent to read off the disk; the transcript keeps them as a list.
    const filesContext = attachedFilesContext(files)
    if (skills.invocation && session.stateful && !opensWithCommand)
      session.invokedSkills = new Set([...(session.invokedSkills ?? []), ...skills.ids])
    // A skill run by name opens the message: the CLI reads a leading `/name`
    // as the command, and the person's words after it as what it is for.
    //
    // A passage quoted from an earlier reply rides in the message as a token
    // (shared/chat-quotes.ts); the agent reads it expanded — `[quote N]` where
    // it stood and the passages set out after the words — while the transcript
    // keeps the token, so the message is drawn with its chips again. A chat or
    // a model that the person picked with `@` is a link, and what it asks is
    // said after the words (shared/chat-reference.ts).
    const agentMessage = expandQuotesForAgent(message)
    const knowledgeLine = opensWithCommand ? undefined : session.knowledgeOwed
    const providerMessage = [
      session.stateful && !opensWithCommand ? skills.invocation : undefined,
      session.stateful && !opensWithCommand ? skills.context : undefined,
      knowledgeLine,
      opensWithCommand ? undefined : session.revertedNote,
      agentMessage,
      typed ? referencesForAgent(message) : undefined,
      mentions.context,
      filesContext,
    ]
      .filter(Boolean)
      .join('\n\n')
    if (input.steer && isSessionBusy(session))
      return this.steerRunningTurn(session, adapter, {
        message,
        providerMessage,
        attachments,
        localTurnId: input.localTurnId,
        command,
        skillIds: skills.ids,
        mentionRefs: mentions.refs,
        files,
        ...(input.origin ? { origin: input.origin } : {}),
        ...(input.subagentMessage ? { subagentMessage: input.subagentMessage } : {}),
        ...composedAtOf(input),
        ...callerLimitOf(input),
        declining,
      })

    const turnId = `turn_${this.randomId()}`
    const requestId = `approval_${this.randomId()}`
    const turnAbort = new AbortController()
    // What the session was before this turn, to go back to if its message
    // never reaches the log.
    const before = {
      status: session.status,
      phase: session.phase,
      turnStartedAt: session.turnStartedAt,
      workingStretch: session.workingStretch,
      resting: session.resting,
    }
    session.activeTurnId = turnId
    // Live from here (`liveConversationWorkspaceRoots`): the folder's hold has
    // done its part.
    folder.hold?.release()
    session.pendingRequestId = requestId
    session.turnLockRequestId = requestId
    session.activeTurnAbort = turnAbort
    session.status = 'active'
    session.phase = 'running'
    session.updatedAt = this.now()
    session.turnStartedAt = session.updatedAt
    // A message Studio sends the chat itself (a launched agent's notice, a
    // resume after a usage limit) is not the person starting something new.
    this.openWorkingStretch(session, session.turnStartedAt, !input.origin)
    // The provider starts the child again for this turn if it had rested.
    session.resting = undefined
    session.checkpointTurnSeq = null
    session.checkpointCapture = null
    session.checkpointCaptured = false
    const providerTurn = openProviderTurn(turnId, false)
    const result = await (async (): Promise<ConversationSessionActionResult> => {
      // Persist the user's side of the exchange so the JSONL transcript replays
      // as a complete conversation after a restart.
      try {
        await this.enableCheckpointsIfRepository(session)
        const storedAttachments = await this.saveAttachments(session, attachments)
        const imagesContext = this.attachedImagesContext(storedAttachments)
        if (files.length > 0 && this.uploadRoots.length > 0)
          await noteUploadsSent(
            this.uploadRoots,
            files.map((file) => file.path),
            this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId),
          )
        // The turn this opens is the command's effect: the chat is listed
        // before the message commits, so a start after a crash finds the
        // turn and closes it (conversation-outbox.ts). A list that cannot be
        // written is an aid lost, not a refusal: the turn is then closed when
        // its chat is next opened.
        await this.outbox.open(session).catch((error: unknown) => {
          console.warn(
            '[conversation-runtime] a turn starts unlisted in the outbox:',
            error instanceof Error ? error.message : error,
          )
        })
        // The command is accepted here: its message and its receipt are one
        // write. A message the log does not take opened no turn, and nothing
        // of the command is recorded, so the same id may be sent again.
        const opened = await this.emit(
          session,
          this.eventForSession(session, 'user_message', {
            turnId,
            text: message,
            ...(storedAttachments.length ? { attachments: storedAttachments } : {}),
            ...(input.localTurnId ? { localTurnId: input.localTurnId } : {}),
            ...(command?.given ? { commandId: command.id } : {}),
            ...(skills.ids.length ? { skills: skills.ids } : {}),
            ...(mentions.refs.length ? { mentions: mentions.refs } : {}),
            ...(files.length ? { files } : {}),
            ...(input.origin ? { origin: input.origin } : {}),
            ...(input.subagentMessage ? { subagentMessage: input.subagentMessage } : {}),
            ...composedAtOf(input),
          }),
          { turnId, records: this.acceptTurn(command, turnId) },
        )
        if (!opened) {
          // Nothing of the command reached the log: the same id may come again.
          if (command) command.unrecorded = true
          // Stopped while its message waited to be written (a Stop, the
          // session ending): that stop has already settled the session.
          if (session.activeTurnId !== turnId || session.canceledTurnIds.has(turnId))
            return { ok: false, message: copy.main.conversationRuntime.theMessageWasNotSent }
          // The log refused it: the turn never began, and the session is as it was.
          session.activeTurnId = null
          session.pendingRequestId = null
          session.turnLockRequestId = null
          session.activeTurnAbort = null
          session.status = before.status
          session.phase = before.phase
          session.turnStartedAt = before.turnStartedAt
          session.workingStretch = before.workingStretch
          session.resting = before.resting
          session.updatedAt = this.now()
          return { ok: false, message: copy.main.conversationRuntime.theMessageWasNotSent2 }
        }
        // The model sees prior completed turns plus this message, so it has memory.
        // Stateful providers own their history natively — replaying ours would
        // duplicate context and defeat resume, so they get only the new message.
        if (!session.stateful && !session.history) session.history = await this.readHistory(session)
        const messages: ConversationMessage[] | undefined = session.stateful
          ? undefined
          : [
              ...(skills.context ? [{ role: 'system' as const, content: skills.context }] : []),
              ...(session.revertedNote ? [{ role: 'system' as const, content: session.revertedNote }] : []),
              ...(session.history ?? []),
              {
                role: 'user',
                content: [agentMessage, mentions.context, filesContext, imagesContext].filter(Boolean).join('\n\n'),
              },
            ]
        const traits = await this.modelTraits?.(session.providerId, session.modelId).catch(() => null)
        const fast = this.turnSpeed(session, traits)
        // The chat's effort, as the model that this turn runs on can take it.
        const reasoningEffort = fitEffort(
          input.reasoningEffort ?? (input.origin ? this.reasoningEffortOf?.(session) : undefined),
          modelEfforts(session.capabilities?.reasoningEfforts, traits?.effortLevels),
        )
        // Held to the caller's limit where the turn is handed to the agent
        // (`turnWithoutFlagOnFailure`), which says here what it refused it with.
        const held: HeldToLimit | undefined = input.limit ? { ...callerLimitOf(input), refused: null } : undefined
        // From here a steer can join this turn: the provider is being handed it.
        if (session.activeTurnId === turnId) session.providerTurn = providerTurn
        session.lastTurnRan = {
          ...(mode ? { mode } : {}),
          ...(reasoningEffort ? { reasoningEffort } : {}),
        }
        // Attachments are carried live into the turn call; only vision-capable
        // adapters read them. The model's history stays text-only: a later turn
        // does not re-send earlier images, and the transcript keeps references
        // for the bubbles, not the bytes.
        // Taken off before the turn, so a compaction within it owes the line again.
        if (knowledgeLine) session.knowledgeOwed = undefined
        const emitted = await this.emitAll(
          session,
          this.turnWithoutFlagOnFailure(
            session,
            adapter,
            {
              ...session,
              turnId,
              requestId,
              message: [providerMessage, imagesContext].filter(Boolean).join('\n\n'),
              skills: skills.ids,
              reasoningEffort,
              ...(fast === undefined ? {} : { fast }),
              mode,
              ...(attachments.length > 0 ? { attachments } : {}),
              messages,
              signal: turnAbort.signal,
            },
            held,
          ),
          { turnId, collectText: !session.stateful },
        )
        // Owed until a turn that carried it ends well: one that failed may
        // never have reached the agent.
        if (knowledgeLine && (!emitted.completed || emitted.failed)) session.knowledgeOwed ??= knowledgeLine
        // A steer may have moved the stream on to a later turn; the stream's
        // end is that turn's.
        const ownTurnId = providerTurn.turnId
        const ownsTurn = (current: RuntimeSession | undefined): current is RuntimeSession =>
          !!current &&
          current.status !== 'stopped' &&
          current.activeTurnId === ownTurnId &&
          !current.canceledTurnIds.has(ownTurnId)
        let currentSession = this.sessions.get(input.sessionId)
        // A stateful adapter whose stream ended with no end to the turn and no
        // card left open: nothing is running it any more, so it fails here.
        // Leaving it active locked the chat behind a turn nothing was running —
        // no Send, and a Stop with nothing to stop.
        if (
          ownsTurn(currentSession) &&
          currentSession.stateful &&
          !emitted.completed &&
          !emitted.failed &&
          emitted.approvalsRequested <= emitted.approvalsResolved
        ) {
          const ended = await this.emit(
            currentSession,
            this.eventForSession(currentSession, 'turn_failed', {
              turnId: ownTurnId,
              reason: 'provider',
              message: copy.main.conversationRuntime.theAgentsStreamEndedBefore,
            }),
            { turnId: ownTurnId },
          )
          if (ended) emitted.failed = true
          // A Stop that landed while the failure waited to be written settles the turn itself.
          currentSession = this.sessions.get(input.sessionId)
        }
        if (ownsTurn(currentSession)) {
          this.applyTurnState(currentSession, emitted, requestId)
          currentSession.activeTurnAbort = null
          if (emitted.completed && !emitted.failed) await this.followAgentModelCommand(currentSession, message)
          // Record only a cleanly completed turn (no failure) into history, so a
          // failed turn leaves history untouched and a retry re-sends without
          // duplicating the user message. Stateful providers keep their own.
          if (!currentSession.stateful && emitted.completed && !emitted.failed) {
            // Dropped while the send ran (the chat was settled): the next send
            // reads it back from the transcript, this turn included.
            currentSession.history?.push({ role: 'user', content: agentMessage })
            if (emitted.text) currentSession.history?.push({ role: 'assistant', content: emitted.text })
          }
        }
        return held?.refused ?? { ok: true, session: this.toSummary(currentSession ?? session) }
      } catch (error) {
        if (knowledgeLine) session.knowledgeOwed ??= knowledgeLine
        return this.failTurn(session, error)
      }
    })()
    if (session.providerTurn === providerTurn) session.providerTurn = null
    providerTurn.settle(result)
    this.noteSettled(session)
    return result
  }

  /**
   * A turn whose runtime fails before it does anything, under a permission mode
   * that passes the CLI a setting, and says it refused that setting
   * (`isPermissionSettingRefusal`), is sent again with no permission setting:
   * the child a runtime starts for a turn (Claude Code's first message, a
   * relaunch after a mode change) or the turn itself (Codex's approval policy)
   * is where a setting the CLI no longer takes shows up. The retry's events
   * replace the failed attempt's, and the chat says why its mode is No flag
   * now. A retry that fails too puts the mode back and the first failure
   * stands, as it would have without the retry: that was not the setting.
   */
  private async *turnWithoutFlagOnFailure(
    session: RuntimeSession,
    adapter: ConversationProviderAdapter,
    input: MockAdapterTurnInput,
    /** The caller's limit the turn is held to, and what it was refused with here, if it was. */
    held?: HeldToLimit,
  ): AsyncIterable<ConversationEvent> {
    const preset = session.permissionPreset
    const mode = session.permissionMode
    // Checked where the turn is handed to the agent, with nothing awaited in
    // between: this generator starts only once the turn's events are asked
    // for, so a preset raised while the turn was prepared, or after, is
    // refused here, never run past. The message is in the chat already, so
    // the turn ends refused, saying why.
    const beyond = held ? beyondLimit(session, held) : null
    if (held && beyond) {
      held.refused = beyond
      yield this.eventForSession(session, 'turn_failed', {
        turnId: input.turnId,
        message: beyond.message,
        refused: true,
      })
      return
    }
    const first = eventIterator(await adapter.sendTurn(input))
    if (!preset || preset === 'none' || !adapter.setPermissionPreset) {
      for (let next = await first.next(); !next.done; next = await first.next()) yield next.value
      return
    }
    // Everything goes out as it arrives; only a failure that comes before the
    // turn has done anything is held, until the retry says whose it was.
    let failure: ConversationEvent | null = null
    let started = false
    for (let next = await first.next(); !next.done; next = await first.next()) {
      // A message the runtime turned away itself (`refused`) never reached a
      // CLI, so it says nothing about the flag — and a guard that depends on
      // the mode, like refusing a typed command that loosens it, must not be
      // retried under No flag, where it lets the command through.
      if (
        !started &&
        next.value.type === 'turn_failed' &&
        next.value.payload?.refused !== true &&
        isPermissionSettingRefusal(next.value) &&
        !input.signal?.aborted
      ) {
        failure = next.value
        break
      }
      if (!TURN_OPENING_EVENTS.has(next.value.type)) started = true
      yield next.value
    }
    if (!failure) return
    await first.return?.()
    // A mode the person picked while the turn was starting is theirs: the
    // failure was under the old one, and neither No flag nor the old mode put
    // back after a failed retry may replace it. Nor is a turn held to a limit
    // below full access handed to the agent again under No flag, which leaves
    // the agent to its own configuration.
    if (
      session.permissionPreset !== preset ||
      session.permissionMode !== mode ||
      isBeyondLimit('none', { limit: held?.limit, strictLimit: true }) ||
      policyPermissionCap(machinePolicy()) !== null
    ) {
      yield failure
      return
    }
    const noFlag = await adapter
      .setPermissionPreset({ ...session, permissionPreset: 'none', permissionMode: undefined })
      .catch((): { ok: false } => ({ ok: false }))
    if (!noFlag.ok) {
      yield failure
      return
    }
    session.permissionPreset = 'none'
    delete session.permissionMode
    // Still on the No flag set here, or moved on by the person since.
    const untouched = () => session.permissionPreset === 'none' && session.permissionMode === undefined
    const notice = () =>
      this.eventForSession(session, 'session_updated', {
        permissionPreset: 'none',
        notice: permissionFallbackNotice(session.displayName ?? session.providerId, preset, readTurnFailure(failure)),
      })
    const retry = eventIterator(await adapter.sendTurn({ ...input, permissionPreset: 'none' }))
    let retried = false
    for (let next = await retry.next(); !next.done; next = await retry.next()) {
      const event = next.value
      if (!retried && event.type === 'turn_failed') {
        await retry.return?.()
        if (untouched()) {
          await adapter
            .setPermissionPreset({ ...session, permissionPreset: preset, permissionMode: mode })
            .catch(() => undefined)
          session.permissionPreset = preset
          if (mode) session.permissionMode = mode
        }
        yield failure
        return
      }
      // The turn opened with the first attempt; the retry carries it on.
      if (event.type === 'turn_started') continue
      if (!retried && !TURN_OPENING_EVENTS.has(event.type)) {
        retried = true
        if (untouched()) yield notice()
      }
      yield event
    }
    if (!retried && untouched()) yield notice()
  }

  /**
   * Hand a message to the turn that is running (a steer), where the provider
   * takes one. The provider keeps the one stream it is running; no second
   * turn is started there. Here the running turn ends where the message
   * lands — its reply so far stays above the message — and the message opens
   * the next turn, which every event of that stream counts toward from then
   * on: the rest of the reply, tool results, approvals and the stream's own
   * end with its cost. The handover runs in the transcript's emission order,
   * so each event the stream produced before it is the old turn's and each
   * one after it the new turn's, an approval card included. Settles when the
   * stream does, as the send it continues does.
   */
  private async steerRunningTurn(
    session: RuntimeSession,
    adapter: ConversationProviderAdapter,
    input: {
      message: string
      providerMessage: string
      attachments: ConversationImageAttachment[]
      localTurnId?: string
      command?: CommandInFlight
      skillIds: string[]
      mentionRefs: Awaited<ReturnType<typeof resolveConversationMentions>>['refs']
      files: ConversationAttachedFile[]
      origin?: ConversationSendTurnInput['origin']
      subagentMessage?: ConversationSendTurnInput['subagentMessage']
      composedAt?: number
      limit?: ConversationPermissionPreset
      strictLimit?: true
      /** The request that the message declines, answered with it as its reason. */
      declining: string | null
    },
  ): Promise<ConversationSessionActionResult> {
    const path = this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)
    const turnId = `turn_${this.randomId()}`
    // What the agent carried on with has already said goes out ahead of the
    // steer, not under the turn it opens. Waited on before joining the
    // emission queue: those events are written through it.
    await session.continuationTail.catch(() => undefined)
    const handover = (this.emissionTails.get(path) ?? Promise.resolve())
      .catch(() => undefined)
      .then(async (): Promise<ProviderTurn | ConversationSessionActionResult> => {
        if (session.status === 'stopped' || this.sessions.get(session.sessionId) !== session)
          return { ok: false, message: copy.main.conversationRuntime.conversationIsNoLongerAvailable }
        const refused = steerRefusal(session, adapter, input.declining)
        if (refused) return steerBusy(refused)
        // Checked again where the steer is handed to the agent, with nothing
        // awaited in between. Refused, nothing of it was written, so the same
        // command runs once the chat is lowered.
        const beyond = beyondLimit(session, input)
        if (beyond) {
          if (input.command) input.command.unrecorded = true
          return beyond
        }
        const running = session.providerTurn!
        const delivered =
          input.declining !== null
            ? declinedWith(session, adapter, input.declining, input.providerMessage)
            : await adapter.steer!({
                ...session,
                turnId: running.streamTurnId,
                message: input.providerMessage,
                ...(input.attachments.length > 0 ? { attachments: input.attachments } : {}),
              })
        if (!delivered.ok) return steerBusy(delivered.message)
        // Delivered: from here the message is the agent's, whatever becomes of
        // its record. A write below that fails must not answer "not sent":
        // the window would queue the message again and the agent be told it
        // twice. The stream carries on as the new turn either way.
        try {
          const storedAttachments = await this.saveAttachments(session, input.attachments)
          // The work since the running turn's first file change is one change,
          // under that turn's number; a turn with none yet takes the new one.
          const checkpointTurnSeq = session.checkpointCapture ? session.checkpointTurnSeq : null
          const handedOver = await this.emitNow(
            session,
            this.eventForSession(session, 'turn_completed', {
              turnId: running.turnId,
              steered: true,
              ...(delivered.providerCursor ? { providerCursor: delivered.providerCursor } : {}),
            }),
            { turnId: running.turnId },
          )
          // The log refused the running turn's end: the session is being
          // stopped for it (`lostCommit`), and no new turn opens under it.
          if (!handedOver || session.stoppingUnsaved) return running
          running.turnId = turnId
          session.activeTurnId = turnId
          session.updatedAt = this.now()
          await this.emitNow(
            session,
            this.eventForSession(session, 'user_message', {
              turnId,
              text: input.message,
              ...(storedAttachments.length ? { attachments: storedAttachments } : {}),
              ...(input.localTurnId ? { localTurnId: input.localTurnId } : {}),
              ...(input.command?.given ? { commandId: input.command.id } : {}),
              ...(input.skillIds.length ? { skills: input.skillIds } : {}),
              ...(input.mentionRefs.length ? { mentions: input.mentionRefs } : {}),
              ...(input.files.length ? { files: input.files } : {}),
              ...(input.origin ? { origin: input.origin } : {}),
              ...(input.subagentMessage ? { subagentMessage: input.subagentMessage } : {}),
              ...(input.composedAt !== undefined ? { composedAt: input.composedAt } : {}),
            }),
            { turnId, records: this.acceptTurn(input.command, turnId) },
          )
          await this.emitNow(session, this.eventForSession(session, 'turn_started', { turnId }), { turnId })
          if (checkpointTurnSeq !== null) session.checkpointTurnSeq = checkpointTurnSeq
        } catch (error) {
          console.warn(
            '[conversation-runtime] a steered message reached the agent but was not recorded:',
            error instanceof Error ? error.message : error,
          )
          running.turnId = turnId
          session.activeTurnId = turnId
        }
        return running
      })
    this.emissionTails.set(path, handover)
    let outcome: ProviderTurn | ConversationSessionActionResult
    try {
      outcome = await handover
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.theMessageCouldNotBe,
      }
    }
    if ('ok' in outcome) return outcome
    return outcome.ended
  }

  // Where each image sent with a turn is kept, said after the words the way a
  // file attached by path is: the model sees the picture, and the agent can
  // also read its bytes off the disk to do something with it (attach it to a
  // pull request, put it in the repository).
  private attachedImagesContext(stored: ConversationStoredImageAttachment[]): string {
    return stored
      .flatMap((image, index) => {
        const path = this.attachmentStore.pathFor(image.ref)
        if (!path) return []
        const name = image.name?.trim() || `image ${index + 1}`
        // not-copy: this is added to the agent's copy of the message, which it takes as its input, so it is part of a prompt.
        return [`Attached image ${JSON.stringify(name)} (shown above), saved at: ${path}`]
      })
      .join('\n')
  }

  // Keep a turn's attached images in the attachment store; the event names
  // them by reference. One that cannot be kept costs its thumbnail after a
  // restart, never the turn.
  private saveAttachments(session: RuntimeSession, attachments: ConversationImageAttachment[]) {
    return this.attachmentStore.save(session, attachments).catch((error: unknown) => {
      console.warn(
        '[conversation-runtime] attached images were not kept:',
        error instanceof Error ? error.message : error,
      )
      return []
    })
  }

  private async failTurn(session: RuntimeSession, error: unknown): Promise<ConversationSessionActionResult> {
    const turnId = session.activeTurnId
    session.activeTurnAbort?.abort()
    this.closeContinuation(session)
    session.activeTurnId = null
    session.pendingRequestId = null
    session.turnLockRequestId = null
    session.pendingApprovalRequestIds.clear()
    session.activeTurnAbort = null
    session.status = 'failed'
    session.phase = 'failed'
    session.updatedAt = this.now()
    const message = error instanceof Error ? error.message : copy.main.conversationRuntime.conversationTurnFailed
    const event = this.eventForSession(session, 'turn_failed', {
      turnId,
      reason: 'runtime',
      message,
      ...failurePayload(error),
    })
    // Not written, it is not published either (`lostCommit`).
    const stamped = await this.emit(session, event, { allowCanceledTurnId: turnId }).catch(() => null)
    return stamped ? { ok: false, message, event: stamped } : { ok: false, message }
  }

  /**
   * An event the log could not take. It is not published: a client only ever
   * holds what is on disk, so its cursor stays good after a restart. The log
   * is no longer the whole of what the session has done, so the session is
   * stopped (its agent with it) once what it is doing now has let go of the
   * chat's emissions; its open turn is closed, as interrupted, when the chat
   * is next taken up (`initializeSequence`). A send's message that never
   * committed opened nothing: the send says it was not saved, and no session
   * stops.
   */
  private lostCommit(session: RuntimeSession, event: ConversationEvent, options: EmitOptions = {}): void {
    const path = this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)
    // The message a send opens its turn with: nothing runs yet (a steer's
    // message joins a stream that does).
    if (event.type === 'user_message' && !session.providerTurn) return
    const turnId = typeof event.payload?.turnId === 'string' ? event.payload.turnId : (options.turnId ?? null)
    if (!turnId && !session.activeTurnId) return
    // Said before anything else: a quit or a deletion still leaves the turn
    // to be closed when the chat is next taken up, and the chat listed.
    this.unclosedLogs.add(path)
    if (this.shutDown || this.deletingTranscripts.has(path)) return
    if (session.status === 'stopped' || session.stoppingUnsaved) return
    session.stoppingUnsaved = true
    console.warn(
      '[conversation-runtime] a conversation could not be saved to disk; its session is stopped:',
      `${session.workspaceId}/${session.agentId}`,
    )
    // Not awaited: this runs inside the chat's emissions, which the stop
    // waits on.
    this.runInBackground(this.stopSessionNow({ sessionId: session.sessionId }))
  }

  /**
   * Hand a committed event to listeners. One the log did not take is never
   * published, nor is a superseded tool preview (the one that replaced it
   * follows). Whether it was published.
   */
  private publish(event: ConversationEvent, outcome: ConversationAppendOutcome): boolean {
    if (outcome !== 'written') return false
    this.notify(event)
    return true
  }

  /** Append and publish an event outside any session's emissions, or fail saying the log did not take it. */
  private async commitOrThrow(root: string, path: string, event: ConversationEvent): Promise<void> {
    if (this.publish(event, await this.eventLog.append(path, event, root).catch(() => 'failed' as const))) return
    throw new Error(copy.main.conversationRuntime.theConversationCouldNotBe)
  }

  /**
   * Hand an event to listeners. The log writes streamed text in batches, one
   * for each flush window, and the deltas of a batch are published together
   * once it lands. A run of them goes out as one delta, as the log stores it:
   * the first delta's id and time, the last one's sequence number, and all of
   * their text. So a client gets one frame for each window rather than one
   * for each piece, and a reader of the log gets the same event back.
   *
   * Anything else published hands the held run out first, so the order of
   * events is kept. Otherwise the run goes out in a microtask, which runs
   * after the rest of the batch's publications (they were all queued when the
   * batch landed) and before the next batch can land. A run therefore never
   * spans two stored records.
   */
  private notify(event: ConversationEvent): void {
    const run = this.liveDeltaRun
    if (run && event.seq === run.seq! + 1 && joinsDeltaRun(run, event)) {
      run.payload = { ...run.payload, text: String(run.payload!.text) + String(event.payload!.text) }
      run.seq = event.seq
      return
    }
    this.flushLiveDeltaRun()
    if (typeof event.seq === 'number' && isMergeableDelta(event)) {
      this.liveDeltaRun = { ...event }
      queueMicrotask(() => this.flushLiveDeltaRun())
      return
    }
    this.deliver(event)
  }

  private flushLiveDeltaRun(): void {
    const run = this.liveDeltaRun
    if (!run) return
    this.liveDeltaRun = null
    this.deliver(run)
  }

  private deliver(event: ConversationEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch {
        this.listeners.delete(listener)
      }
    }
  }

  /** Answer a request the agent is waiting on: a control command (`runCommand`). */
  respondToRequest(input: ConversationRespondToRequestInput): Promise<ConversationSessionActionResult> {
    return this.runCommand(input.sessionId, input, () => this.respondNow(input))
  }

  private async respondNow(input: ConversationRespondToRequestInput): Promise<ConversationSessionActionResult> {
    const session = this.sessions.get(input.sessionId)
    if (!session) return sessionNotFound()
    const open = session.openQuestions.get(input.requestId)
    if (open) return this.answerOpenQuestion(session, open, input)
    const requestIsPending =
      session.pendingRequestId === input.requestId || session.pendingApprovalRequestIds.has(input.requestId)
    if (!session.activeTurnId || !requestIsPending) {
      return { ok: false, message: copy.main.conversationRuntime.conversationApprovalRequestIsInvalid }
    }
    if (session.answeredApprovals.has(input.requestId))
      return { ok: false, message: copy.main.conversationRuntime.thisRequestHasAlreadyBeen }
    if (input.requestKind) {
      const asked = session.approvalRequests.get(input.requestId)?.requestKind ?? 'tool'
      if (asked !== input.requestKind)
        return {
          ok: false,
          message: copy.main.conversationRuntime.thisRequestIsNot(
            REQUEST_KIND_NAMES[asked],
            REQUEST_KIND_NAMES[input.requestKind],
          ),
        }
    }
    const adapter = this.getAdapterForProviderId(session.providerId)
    if (!adapter) return { ok: false, message: copy.main.conversationRuntime.conversationProviderIsUnavailable }

    // Held to the caller's limit before anything of the answer is kept (a
    // rule it saves), and again where the agent is handed it.
    const early = beyondLimit(session, input)
    if (early) return early
    const held: HeldToLimit | undefined = input.limit ? { ...callerLimitOf(input), refused: null } : undefined
    let remembered: ConversationApprovalRule | null = null
    session.answeredApprovals.add(input.requestId)
    if (input.approved && (input.decision === 'conversation' || input.decision === 'always')) {
      const request = session.approvalRequests.get(input.requestId)
      if (
        !request ||
        (request.requestKind && request.requestKind !== 'tool') ||
        this.keepsSecret(request, session.workspaceRoot)
      ) {
        session.answeredApprovals.delete(input.requestId)
        return { ok: false, message: copy.main.conversationRuntime.thisRequestCanOnlyBe }
      }
      try {
        remembered = await this.approvalRules.remember(
          session.workspaceRoot,
          session.sessionId,
          request,
          input.decision,
        )
      } catch (error) {
        session.answeredApprovals.delete(input.requestId)
        return {
          ok: false,
          message: error instanceof Error ? error.message : copy.main.conversationRuntime.permissionRuleCouldNotBe,
        }
      }
    }

    const turnId = session.activeTurnId
    let emitted: EmittedSummary
    try {
      emitted = await this.emitAll(
        session,
        this.handOff(session, held, () =>
          adapter.resolveApproval({
            ...session,
            turnId,
            requestId: input.requestId,
            approved: input.decision === 'deny' ? false : input.approved,
            answers: input.answers,
          }),
        ),
      )
    } catch (error) {
      session.answeredApprovals.delete(input.requestId)
      throw error
    }
    // Refused where the agent would have been handed it (a preset raised
    // while a rule was saved): the request still waits, and the rule goes.
    if (held?.refused) {
      session.answeredApprovals.delete(input.requestId)
      if (remembered) await this.approvalRules.forget(session.sessionId, remembered).catch(() => undefined)
      return held.refused
    }
    // A stateful adapter that ended the turn in answering (the provider that
    // asked is gone): the session is settled here as a stop settles it.
    // Marking it active again, as the branch below does for a turn that goes
    // on, locked the chat behind a turn nothing was running — no Send, and a
    // Stop with nothing to stop.
    if (session.stateful && (emitted.failed || emitted.completed)) {
      session.activeTurnId = null
      session.pendingRequestId = null
      session.turnLockRequestId = null
      session.activeTurnAbort = null
      session.status = 'ready'
      session.updatedAt = this.now()
      this.noteSettled(session)
      return { ok: true, session: this.toSummary(session) }
    }
    if (session.stateful) {
      // The turn is still streaming inside the adapter (the approval resolved
      // a mid-turn permission callback); restore the turn lock and let the
      // in-flight sendTurn stream carry the resolution + remaining events.
      // Other requests still open keep the session waiting on them.
      // This request counts as answered even before the adapter's stream
      // carries its resolution.
      const remaining = Array.from(session.pendingApprovalRequestIds).filter((id) => id !== input.requestId)
      session.pendingRequestId = remaining.at(-1) ?? session.turnLockRequestId
      session.status = remaining.length > 0 ? 'awaiting_approval' : 'active'
      session.updatedAt = this.now()
      return { ok: true, session: this.toSummary(session) }
    }
    session.activeTurnId = null
    session.pendingRequestId = null
    session.status = input.approved ? 'ready' : 'failed'
    session.updatedAt = this.now()
    this.noteSettled(session)
    return { ok: true, session: this.toSummary(session) }
  }

  /**
   * Answer a question that the agent is not waiting for: the answer goes to it
   * as a message, into the turn that is running or, with none, as the next
   * one. The card closes once the message is in the chat's log, so an answer
   * the chat could not send leaves the question open to answer again.
   */
  private async answerOpenQuestion(
    session: RuntimeSession,
    open: OpenQuestion,
    input: ConversationRespondToRequestInput,
  ): Promise<ConversationSessionActionResult> {
    if (session.status === 'stopped')
      return { ok: false, message: copy.main.conversationRuntime.conversationSessionIsStopped }
    if (open.answering) return { ok: false, message: copy.main.conversationRuntime.thisRequestHasAlreadyBeen }
    if (input.requestKind && input.requestKind !== 'question')
      return {
        ok: false,
        message: copy.main.conversationRuntime.thisRequestIsNot(
          REQUEST_KIND_NAMES.question,
          REQUEST_KIND_NAMES[input.requestKind],
        ),
      }
    const answers = input.approved && input.decision !== 'deny' ? input.answers : undefined
    const answered = open.questions.filter((question) => answers?.[question]?.trim())
    const message =
      open.questions.length === 1
        ? (answers?.[open.questions[0]!]?.trim() ?? '')
        : answered.map((question) => `${question}\n${answers![question]!.trim()}`).join('\n\n')
    open.answering = true
    try {
      if (message) {
        const refused = await this.sendAccepted(session, {
          sessionId: session.sessionId,
          message,
          steer: true,
          ...(open.mode ? { mode: open.mode } : {}),
          ...(open.reasoningEffort ? { reasoningEffort: open.reasoningEffort } : {}),
          ...(input.limit ? { limit: input.limit } : {}),
        })
        if (refused) return refused
      }
      await this.emit(
        session,
        this.eventForSession(session, 'approval_resolved', {
          requestId: input.requestId,
          approved: Boolean(message),
          ...(message ? { answers } : {}),
        }),
        {},
      )
      return { ok: true, session: this.toSummary(session) }
    } finally {
      open.answering = false
    }
  }

  /**
   * Send a message and settle once it is in the chat's log, where `sendTurn`
   * settles with the turn that it opens or joins. Answers with the refusal of
   * a message that was not taken.
   */
  private async sendAccepted(
    session: RuntimeSession,
    input: ConversationSendTurnInput,
  ): Promise<Extract<ConversationSessionActionResult, { ok: false }> | null> {
    const commandId = `cmd_${randomUUID()}`
    let unsubscribe = () => {}
    const accepted = new Promise<null>((resolve) => {
      unsubscribe = this.onEvent((event) => {
        if (
          event.type === 'user_message' &&
          event.sessionId === session.sessionId &&
          event.payload?.commandId === commandId
        )
          resolve(null)
      })
    })
    try {
      const outcome = await Promise.race([accepted, this.sendTurn({ ...input, commandId })])
      return outcome && !outcome.ok ? outcome : null
    } finally {
      unsubscribe()
    }
  }

  // Change tool-permission behavior on a session that is already running. The
  // adapter applies it to its live provider session (taking effect on the next
  // tool call) and only then does the session record the new preset, so a
  // provider that refuses the change never leaves a preset it is not honoring.
  // An adapter that accepted the preset but cannot apply it to the turn already
  // running returns a `notice` — the change is recorded, and the sentence says
  // plainly when it starts applying.
  setPermission(input: ConversationSetPermissionInput): Promise<ConversationSessionActionResult> {
    return this.runCommand(input.sessionId, input, () => this.setPermissionNow(input))
  }

  private async setPermissionNow(input: ConversationSetPermissionInput): Promise<ConversationSessionActionResult> {
    const session = this.sessions.get(input.sessionId)
    if (!session) return sessionNotFound()
    const pending = (session.permissionChangeTail ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => this.applyPermission(session, input))
    session.permissionChangeTail = pending
    return pending
  }

  private async applyPermission(
    session: RuntimeSession,
    input: ConversationSetPermissionInput,
  ): Promise<ConversationSessionActionResult> {
    if (session.status === 'stopped')
      return { ok: false, message: copy.main.conversationRuntime.conversationSessionIsStopped }
    // A change asked for above the managed policy's cap is taken down to it.
    input = withPolicyPermissionCap(input)
    const adapter = this.getAdapterForProviderId(session.providerId)
    if (!adapter) return { ok: false, message: copy.main.conversationRuntime.conversationProviderIsUnavailable }
    if (!adapter.setPermissionPreset) {
      return { ok: false, message: copy.main.conversationRuntime.thisConversationProviderCannotChange }
    }
    const ceiling = this.subagentPresetCeiling?.({
      workspaceId: session.workspaceId,
      agentId: session.agentId,
      current: session.permissionPreset,
    })
    if (ceiling && isLooserCliPermissionPreset(input.permissionPreset, ceiling))
      return { ok: false, message: copy.main.conversationRuntime.aSubagentCannotRunWith }
    // A chat held in Ask leaves it when the person picks a preset, or the
    // picker would show the new preset while every tool call that is not a
    // read is still refused.
    const askHold = this.releasableAskHold?.({ workspaceId: session.workspaceId, agentId: session.agentId }) ?? null
    const applied = await adapter.setPermissionPreset({
      ...session,
      permissionPreset: input.permissionPreset,
      permissionMode: input.permissionMode,
      ...(askHold ? { leaveAskMode: true as const } : {}),
    })
    if (!applied.ok) return { ok: false, message: applied.message }
    askHold?.release()
    session.permissionPreset = input.permissionPreset
    if (input.permissionMode) session.permissionMode = input.permissionMode
    else delete session.permissionMode
    session.updatedAt = this.now()
    this.answerWaitingApprovalsByMode(session)
    // Said on the stream, as a model switch is: a change made from a paired
    // device or an extension reaches every view of the chat, whose chip
    // follows the live session's own report and would otherwise keep the old
    // mode (and offer no way to pick it again).
    await this.emit(
      session,
      this.eventForSession(session, 'session_updated', {
        permissionPreset: input.permissionPreset,
        ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
      }),
    )
    return { ok: true, session: this.toSummary(session), ...(applied.notice ? { notice: applied.notice } : {}) }
  }

  // A mode chosen while requests wait answers the ones it covers, as it would
  // have had it been in force when they were asked; the rest keep waiting for
  // the person. One already answered (a click an instant before the switch,
  // "Allow and switch") is left to that answer. Nothing is ever denied here.
  private answerWaitingApprovalsByMode(session: RuntimeSession): void {
    const mode = session.permissionPreset
    for (const requestId of Array.from(session.pendingApprovalRequestIds)) {
      if (session.answeredApprovals.has(requestId) || session.unpublishedApprovals.has(requestId)) continue
      const request = session.approvalRequests.get(requestId)
      if (!request || !permissionModeAllows(mode, request, session.workspaceRoot)) continue
      const label = permissionModeApprovalLabel(mode!)
      session.automaticApprovals.set(requestId, label)
      // An answer that did not go through leaves no label behind to be pinned
      // on whatever answers the request next.
      const unlabel = () => {
        if (session.automaticApprovals.get(requestId) === label) session.automaticApprovals.delete(requestId)
      }
      void this.respondNow({ sessionId: session.sessionId, requestId, approved: true, decision: 'once' }).then(
        (answered) => {
          if (!answered.ok) unlabel()
        },
        unlabel,
      )
    }
  }

  // Switch a running conversation to another model of the same provider. The
  // adapter records it (and pushes it into a live provider session where it
  // can); only then does the session take it, and a `session_updated` event
  // carrying the new model is written so the transcript, the thread index, a
  // resume and a remote list all name the model the conversation is now on.
  // Gated on the adapter declaring `liveModelSwitch`, never on its id.
  /** Reconnect, switch or sign in to one of a live chat's MCP servers, through its provider. */
  async mcpServerAction(input: ConversationMcpServerActionInput): Promise<ConversationMcpServerActionResult> {
    const session = this.sessions.get(input.sessionId)
    if (!session || session.status === 'stopped')
      return { ok: false, message: copy.main.conversationRuntime.conversationSessionIsNotRunning }
    const adapter = this.getAdapterForProviderId(session.providerId)
    if (!adapter?.mcpServerAction || !session.capabilities?.mcpServerActions?.includes(input.action))
      return { ok: false, message: copy.main.conversationRuntime.thisChatCannotDoThat }
    if (input.callbackUrl !== undefined) return this.finishMcpSignIn(session, input.serverId, input.callbackUrl)
    const done = await adapter.mcpServerAction({ ...session, serverId: input.serverId, action: input.action })
    if (!done.ok || input.action !== 'sign-in') return done
    const { signedIn, ...answer } = done
    const returns = answer.authUrl ? mcpSignInReturnOf(answer.authUrl) : null
    session.mcpSignIns ??= new Map()
    if (!returns) {
      session.mcpSignIns.delete(input.serverId)
      return answer
    }
    session.mcpSignIns.set(input.serverId, { ...returns, ...(signedIn ? { signedIn } : {}) })
    return { ...answer, takesCallbackUrl: true }
  }

  /** Finish a sign-in that this machine started, from the address that a browser on another device ended on. */
  private async finishMcpSignIn(
    session: RuntimeSession,
    serverId: string,
    pasted: string,
  ): Promise<ConversationMcpServerActionResult> {
    const words = copy.main.mcpSignInReturn
    const started = session.mcpSignIns?.get(serverId)
    if (!started) return { ok: false, message: words.notWaiting }
    const url = mcpSignInRequestFor(started, pasted)
    if (!url) return { ok: false, message: words.notThisSignIn }
    const requested = await requestMcpSignInReturn(url)
    // One started again meanwhile is another sign-in, and stays.
    if ((requested.ok || !requested.waiting) && session.mcpSignIns?.get(serverId) === started)
      session.mcpSignIns.delete(serverId)
    if (!requested.ok) return { ok: false, message: requested.message }
    // The CLI still has to trade the code and connect. Waited for a while, so
    // that the client's next read of the servers shows how it went.
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      started.signedIn,
      new Promise<void>((resolve) => (timer = setTimeout(resolve, MCP_SIGNED_IN_WAIT_MS))),
    ])
    clearTimeout(timer)
    return { ok: true }
  }

  setModel(input: ConversationSetModelInput): Promise<ConversationSessionActionResult> {
    return this.runCommand(input.sessionId, input, () => this.setModelNow(input))
  }

  private async setModelNow(input: ConversationSetModelInput): Promise<ConversationSessionActionResult> {
    const session = this.sessions.get(input.sessionId)
    if (!session) return sessionNotFound()
    const pending = (session.modelChangeTail ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => this.applyModel(session, input))
    session.modelChangeTail = pending
    return pending
  }

  /**
   * The agent ran its own `/model <name>` (a chat whose agent runs the
   * commands it lists, `agentCommands`): the chat's recorded model follows, so
   * every client's picker names the model the agent is on, and a child
   * started later starts on it too. Only for a name the CLI's own model list
   * has, as the picker would have sent it; any other name is the agent's to
   * answer and the record stays as it was. Never fails the turn it follows.
   */
  private async followAgentModelCommand(session: RuntimeSession, message: string): Promise<void> {
    if (session.capabilities?.agentCommands !== true || session.capabilities.liveModelSwitch !== true) return
    const wanted = /^\/model\s+(\S+)\s*$/u.exec(message.trim())?.[1]?.toLowerCase()
    if (!wanted) return
    try {
      const cli = cliForConversationProvider(session.providerId)
      const { readDiscoveredCliModelCatalogs } = await import('./model-discovery/service')
      const listed = (cli ? (await readDiscoveredCliModelCatalogs())[cli]?.models : null) ?? []
      const modelId = listed.find((model) => model.id.toLowerCase() === wanted)?.id
      if (modelId && modelId !== session.modelId)
        await this.applyModel(session, { sessionId: session.sessionId, modelId })
    } catch {
      // The agent changed its model either way; only the record is behind.
    }
  }

  /**
   * The speed a turn runs at: true for the model's faster one, false for its
   * standard one, and undefined for a model that has no faster one. The chat's
   * pick is cleared there, so that it is not on again, and costing more, when
   * the chat comes back to a model that has one.
   */
  private turnSpeed(session: RuntimeSession, traits: ChatModelTraits | null | undefined): boolean | undefined {
    const picked = this.fastMode?.({ workspaceId: session.workspaceId, agentId: session.agentId })
    if (!picked) return undefined
    if (traits?.fastMode) return picked.on
    if (picked.on) picked.clear()
    return undefined
  }

  private async applyModel(
    session: RuntimeSession,
    input: ConversationSetModelInput,
  ): Promise<ConversationSessionActionResult> {
    const modelId = input.modelId.trim()
    if (!modelId) return { ok: false, message: copy.main.conversationRuntime.conversationModelIsInvalid }
    if (session.status === 'stopped')
      return { ok: false, message: copy.main.conversationRuntime.conversationSessionIsStopped }
    if (modelId === session.modelId) return { ok: true, session: this.toSummary(session) }
    const adapter = this.getAdapterForProviderId(session.providerId)
    if (!adapter) return { ok: false, message: copy.main.conversationRuntime.conversationProviderIsUnavailable }
    if (!adapter.setModel || session.capabilities?.liveModelSwitch !== true) {
      return { ok: false, message: copy.main.conversationRuntime.thisConversationProviderCannotChange2 }
    }
    // Checked again where the switch is handed to the agent, after the model
    // changes queued before it.
    const beyond = beyondLimit(session, input)
    if (beyond) return beyond
    const applied = await adapter.setModel({ ...session, nextModelId: modelId })
    if (!applied.ok) return { ok: false, message: applied.message }
    session.modelId = modelId
    session.updatedAt = this.now()
    await this.emit(session, this.eventForSession(session, 'session_updated', { modelId }))
    return { ok: true, session: this.toSummary(session), ...(applied.notice ? { notice: applied.notice } : {}) }
  }

  /** Stop: a control command (`runCommand`). */
  interrupt(input: ConversationInterruptInput): Promise<ConversationSessionActionResult> {
    this.noteStopAsked(input.sessionId)
    return this.runCommand(input.sessionId, input, () => this.interruptNow(input))
  }

  /**
   * When someone last asked this session to stop (its Stop, or its end), or
   * undefined when nobody has since it started. The CLI takes a moment to
   * confirm a Stop, and until it does the turn still reads as running: a quit
   * in that moment must not take the turn for one that the app cut short.
   */
  stopAskedAt(sessionId: string): number | undefined {
    return this.stopsAsked.get(sessionId)
  }

  private noteStopAsked(sessionId: string): void {
    if (!this.sessions.has(sessionId)) return
    // Sessions that have gone since are forgotten here, rather than at each
    // place that lets one go.
    for (const known of this.stopsAsked.keys()) if (!this.sessions.has(known)) this.stopsAsked.delete(known)
    this.stopsAsked.set(sessionId, this.now())
  }

  private async interruptNow(
    input: Pick<ConversationInterruptInput, 'sessionId'>,
  ): Promise<ConversationSessionActionResult> {
    const session = this.sessions.get(input.sessionId)
    if (!session) return sessionNotFound()
    const adapter = this.getAdapterForProviderId(session.providerId)
    if (!session.activeTurnId) {
      // A message still waiting for its folder is the turn Stop means: it is
      // abandoned, and never starts.
      const abandoned = this.abandonFolderWaits(session.sessionId) > 0
      // Between turns, Stop is for what the last turn left running: the
      // shells and monitors the chat names above its composer. Each reports
      // its own end, which takes it off that list.
      if (session.backgroundTasks && (await adapter?.stopBackgroundTasks?.(session.sessionId)))
        return { ok: true, session: this.toSummary(session) }
      if (abandoned) return { ok: true, session: this.toSummary(session) }
      return { ok: false, message: copy.main.conversationRuntime.conversationSessionHasNoActive }
    }
    if (!adapter) return { ok: false, message: copy.main.conversationRuntime.conversationProviderIsUnavailable }

    const turnId = session.activeTurnId
    if (turnId) this.cancelActiveTurn(session)
    const emitted = await this.emitAll(session, adapter.interrupt(session), { allowCanceledTurnId: turnId })
    if (!emitted.failed && !emitted.completed)
      await this.emit(
        session,
        this.eventForSession(session, 'turn_failed', {
          turnId,
          reason: 'interrupted',
          message: copy.main.conversationRuntime.conversationInterrupted,
        }),
        { allowCanceledTurnId: turnId },
      )
    session.activeTurnId = null
    session.pendingRequestId = null
    session.turnLockRequestId = null
    session.pendingApprovalRequestIds.clear()
    session.activeTurnAbort = null
    session.status = 'ready'
    session.updatedAt = this.now()
    this.noteSettled(session)
    return { ok: true, session: this.toSummary(session) }
  }

  // Stop one agent the chat spawned, by the call that spawned it, and leave the
  // chat, its turn and its other agents as they are. Between turns too: a
  // background agent works on with no turn open. The agent reports its own
  // end, which is what closes its lane.
  async stopSubagent(input: ConversationStopSubagentInput): Promise<ConversationSessionActionResult> {
    const session = this.sessions.get(input.sessionId)
    if (!session) return sessionNotFound()
    if (session.status === 'stopped')
      return { ok: false, message: copy.main.conversationRuntime.conversationSessionIsStopped }
    const adapter = this.getAdapterForProviderId(session.providerId)
    if (!adapter?.stopSubagent || session.capabilities?.stopSubagent !== true)
      return { ok: false, message: copy.main.conversationRuntime.thisChatCannotStopOne }
    if (!(await adapter.stopSubagent(session.sessionId, input.toolUseId)))
      return { ok: false, message: copy.main.conversationRuntime.thatAgentIsNotRunning }
    return { ok: true, session: this.toSummary(session) }
  }

  // Pass the person's words to one agent the chat spawned. No harness offers a
  // way to reach one directly, and a user message aimed at the agent reaches the
  // parent (tried with the real SDK), so the chat's own model is asked to use
  // its messaging tool, by steering the turn or, with none running, as a turn of
  // its own. The agent's task id is the address that also reaches one that was
  // given no name. What the person typed is recorded for the lane to show.
  async messageSubagent(input: ConversationMessageSubagentInput): Promise<ConversationSessionActionResult> {
    const session = this.sessions.get(input.sessionId)
    if (!session) return sessionNotFound()
    if (session.status === 'stopped')
      return { ok: false, message: copy.main.conversationRuntime.conversationSessionIsStopped }
    const adapter = this.getAdapterForProviderId(session.providerId)
    if (!adapter?.expectSubagentMessage || session.capabilities?.messageSubagent !== true)
      return { ok: false, message: copy.main.conversationRuntime.thisChatCannotPassA }
    const taskId = [...session.subagentLanes].find(([, toolUseId]) => toolUseId === input.toolUseId)?.[0]
    if (!taskId) return { ok: false, message: copy.main.conversationRuntime.thatAgentCannotBeReached }
    const words = plainLineBreaks(input.message).trim()
    if (!words) return { ok: false, message: copy.main.conversationRuntime.conversationTurnMessageIsRequired }
    adapter.expectSubagentMessage(session.sessionId, taskId)
    return this.sendTurn({
      sessionId: session.sessionId,
      message: subagentRelayMessage(taskId, words),
      steer: true,
      origin: { kind: 'studio', reason: 'agent-message' },
      subagentMessage: { toolUseId: input.toolUseId, text: words },
      ...(input.commandId ? { commandId: input.commandId } : {}),
      ...(input.commandFingerprint ? { commandFingerprint: input.commandFingerprint } : {}),
    })
  }

  /**
   * A side question about the chat, answered from what its agent knows and
   * kept out of the agent's conversation: a turn the chat is running goes on
   * as it was, and nothing of it reaches the agent's context. Once answered it
   * is kept in the transcript as a `side_question` event between turns, so
   * the person can open it again from the chat, here or on a paired device;
   * it moves neither the chat's clock nor its sidebar excerpts. A question
   * called off or failed is not kept. Asked again under the same `requestId`
   * while one is out, it is refused; `cancelSideQuestion` calls it off, and
   * it then answers `cancelled`.
   */
  async askSideQuestion(input: ConversationSideQuestionInput): Promise<ConversationSideQuestionResult> {
    const session = this.sessions.get(input.sessionId)
    if (!session) return sessionNotFound() as ConversationSideQuestionResult
    if (session.status === 'stopped')
      return { ok: false, message: copy.main.conversationRuntime.conversationSessionIsStopped }
    const adapter = this.getAdapterForProviderId(session.providerId)
    if (!adapter?.askSideQuestion || session.capabilities?.sideQuestion !== true)
      return { ok: false, message: copy.main.conversationRuntime.thisChatCannotAnswerA }
    const key = sideQuestionKey(input.sessionId, input.requestId)
    if (this.sideQuestions.has(key))
      return { ok: false, message: copy.main.conversationRuntime.thatSideQuestionIsAlready }
    const abort = new AbortController()
    this.sideQuestions.set(key, abort)
    session.sideQuestionsOpen = (session.sideQuestionsOpen ?? 0) + 1
    const cancelled = {
      ok: false,
      cancelled: true,
      message: copy.main.conversationRuntime.sideQuestionCanceled,
    } as const
    try {
      const result = await adapter.askSideQuestion(session.sessionId, {
        question: input.question,
        history: input.history ?? [],
        signal: abort.signal,
      })
      if (abort.signal.aborted) return cancelled
      if (result.ok) await this.recordSideQuestion(session, input, result.answer)
      return result
    } catch (error) {
      if (abort.signal.aborted) return cancelled
      return {
        ok: false,
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.theSideQuestionWasNot,
      }
    } finally {
      this.sideQuestions.delete(key)
      session.sideQuestionsOpen = Math.max(0, (session.sideQuestionsOpen ?? 1) - 1)
      session.sideQuestionAt = this.now()
    }
  }

  /**
   * Keep an answered side question in the chat's transcript. A failure to
   * write it costs the person the marker, never the answer they are reading.
   */
  private async recordSideQuestion(
    session: RuntimeSession,
    input: ConversationSideQuestionInput,
    answer: string,
  ): Promise<void> {
    const question = input.question.trim()
    if (!question || !answer.trim() || session.status === 'stopped') return
    const truncated = answer.length > CONVERSATION_SIDE_QUESTION_MAX_ANSWER
    const payload: ConversationSideQuestionPayload = {
      question,
      answer: truncated ? answer.slice(0, CONVERSATION_SIDE_QUESTION_MAX_ANSWER) : answer,
      requestId: input.requestId,
      ...(truncated ? { truncated: true as const } : {}),
    }
    await this.emit(session, this.eventForSession(session, 'side_question', payload)).catch(() => null)
  }

  /** Call off a side question being answered; one already answered, or never asked, is nothing to call off. */
  async cancelSideQuestion(
    input: ConversationCancelSideQuestionInput,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    const abort = this.sideQuestions.get(sideQuestionKey(input.sessionId, input.requestId))
    if (!abort) return { ok: false, message: copy.main.conversationRuntime.thatSideQuestionIsNot }
    abort.abort()
    return { ok: true }
  }

  /**
   * What fills the chat's context window, as its agent measures it
   * (`capabilities.contextBreakdown`). A reading touches nothing: not the
   * transcript, not the session's clocks, not the idle sweep's — opening the
   * breakdown is not activity, and must not keep a child alive.
   */
  async readContextBreakdown(input: ConversationContextBreakdownInput): Promise<ConversationContextBreakdownResult> {
    const session = this.sessions.get(input.sessionId)
    if (!session)
      return { ok: false, reason: 'failed', message: copy.main.conversationRuntime.conversationSessionNotFound }
    const adapter = this.getAdapterForProviderId(session.providerId)
    if (!adapter?.readContextBreakdown || session.capabilities?.contextBreakdown !== true)
      return { ok: false, reason: 'unsupported', message: copy.main.conversationRuntime.thisChatsAgentDoesNot }
    try {
      return await adapter.readContextBreakdown(session.sessionId)
    } catch (error) {
      return {
        ok: false,
        reason: 'failed',
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.theBreakdownCouldNotBe,
      }
    }
  }

  /** End a chat's session: a control command (`runCommand`). */
  stopSession(input: ConversationStopSessionInput): Promise<ConversationSessionActionResult> {
    this.noteStopAsked(input.sessionId)
    return this.runCommand(input.sessionId, input, () => this.stopSessionNow(input))
  }

  private async stopSessionNow(
    input: Pick<ConversationStopSessionInput, 'sessionId'>,
    options?: { chatGoesOn?: boolean },
  ): Promise<ConversationSessionActionResult> {
    const session = this.sessions.get(input.sessionId)
    if (!session) return sessionNotFound()
    // A turn (or a start of the same chat) still waiting for its folder is not started at all.
    this.abandonFolderWaits(session.sessionId)
    this.abandonFolderWaits(
      chatWaitKey('start', this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)),
    )
    const adapter = this.getAdapterForProviderId(session.providerId)
    if (!adapter) return { ok: false, message: copy.main.conversationRuntime.conversationProviderIsUnavailable }

    const turnId = session.activeTurnId
    if (turnId) {
      this.cancelActiveTurn(session)
      await this.emit(
        session,
        this.eventForSession(session, 'turn_failed', {
          turnId,
          reason: 'interrupted',
          message: copy.main.conversationRuntime.conversationStopped,
        }),
        { allowCanceledTurnId: turnId },
      )
    }
    const stopping = this.shutDown ? { reason: 'shutdown' as const } : undefined
    const closing = adapter.stopSession(session, stopping)
    await this.emitAll(session, options?.chatGoesOn ? closedForNewSession(closing) : closing, {
      allowCanceledTurnId: turnId,
    })
    // A child still being spawned when the stop came is cancelled, not left behind.
    adapter.disposeChildProcess?.(session.sessionId)
    const path = this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)
    await this.eventLog.close(path)
    await this.indexRefreshes.get(path)
    await this.closeToolStreams(session)
    session.activeTurnId = null
    session.pendingRequestId = null
    session.turnLockRequestId = null
    session.pendingApprovalRequestIds.clear()
    session.activeTurnAbort = null
    session.status = 'stopped'
    this.approvalRules.dropSession(session.sessionId)
    session.approvalRequests.clear()
    session.automaticApprovals.clear()
    session.answeredApprovals.clear()
    // Kept only to be listed until the chat's next session supersedes it, so
    // it holds nothing a turn would need.
    session.history = null
    session.canceledTurnIds.clear()
    session.runningSubagents.clear()
    session.backgroundAgents = 0
    session.backgroundTasks = undefined
    session.pendingSkills = undefined
    session.invokedSkills = undefined
    session.updatedAt = this.now()
    // Nothing of it runs any more: the chat leaves the outbox, if its log holds no turn open.
    this.noteSettled(session)
    this.releaseTranscript(session)
    return { ok: true, session: this.toSummary(session) }
  }

  // Settle and Snooze: whatever the session is doing ends now. A running turn
  // is interrupted and the child process disposed, as the idle sweep does, so
  // the session and its resume cursor stay and the next message respawns the
  // child. Not `stopSession`: a stopped session refuses every later turn, and
  // a settled chat can be un-settled and typed into.
  async suspendSession(input: ConversationSuspendSessionInput): Promise<ConversationSessionActionResult> {
    const session = this.sessions.get(input.sessionId)
    if (!session) return sessionNotFound()
    if (session.status === 'stopped') return { ok: true, session: this.toSummary(session) }
    if (session.activeTurnId) {
      const interrupted = await this.interruptNow({ sessionId: session.sessionId })
      if (!interrupted.ok) return interrupted
    }
    // Also while the session is still starting, or a send is spawning its
    // child: disposing cancels a spawn in flight, which would otherwise leave
    // a child running that nothing is waiting for.
    // Forced: Settle and Snooze end the child even while an agent it spawned
    // is working, which the idle sweep never does.
    if (
      this.getAdapterForProviderId(session.providerId)?.disposeChildProcess?.(session.sessionId, {
        force: true,
        reason: 'rest',
      })
    )
      // No child is left to send events for a turn it was told to cancel.
      session.canceledTurnIds.clear()
    const path = this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)
    void this.eventLog.close(path)
    await this.indexRefreshes.get(path)
    // A settled chat drops what it holds, as a settled terminal agent does; a
    // send after it is woken reads back what it needs.
    if (!isSessionBusy(session)) {
      session.history = null
      session.approvalRequests.clear()
      session.automaticApprovals.clear()
      session.answeredApprovals.clear()
    }
    this.releaseTranscript(session)
    this.markResting(session)
    return { ok: true, session: this.toSummary(session) }
  }

  // Resume in terminal, the chat's half: what a terminal needs to take this
  // chat's CLI session over. A running turn or agent does not refuse it: the
  // caller stops those (`stopForTerminalHandoff`) before the terminal starts,
  // since the terminal and the chat's child would both write to the one
  // session. Everything that does refuse is checked here first, so a handoff
  // that cannot happen never stops anything.
  async terminalHandoffTarget(input: {
    sessionId: string
  }): Promise<{ ok: true; target: ConversationTerminalHandoffTarget } | { ok: false; message: string; code?: string }> {
    const session = this.sessions.get(input.sessionId)
    if (!session)
      return {
        ok: false,
        code: CONVERSATION_SESSION_NOT_FOUND,
        message: copy.main.conversationRuntime.conversationSessionIsInvalid,
      }
    // One handoff at a time: a second would open a second terminal on the session.
    if (this.terminalHandoffs.has(session.sessionId))
      return { ok: false, message: copy.main.conversationRuntime.thisChatIsAlreadyMoving }
    if (!session.stateful) return { ok: false, message: copy.main.conversationRuntime.thisChatHasNoCLI }
    // Still opening, it has no settled CLI session to hand over yet.
    if (session.status === 'starting')
      return { ok: false, message: copy.main.conversationRuntime.theChatIsStillStarting }
    const cursor = await this.readResumeCursor(
      session.workspaceRoot,
      session.workspaceId,
      session.agentId,
      session.providerId,
    )
    // A turn that is running reports where the CLI session stands once it
    // reaches the CLI: its first turn names the session, and the turn after
    // Edit from here names the fork. Until then there is nothing to hand over.
    if (isSessionBusy(session) && (!cursor?.sessionId || cursor.at))
      return { ok: false, message: copy.main.conversationRuntime.theAgentHasNotOpened }
    if (!cursor?.sessionId) return { ok: false, message: copy.main.conversationRuntime.thisChatHasNoCLI2 }
    // A fork's CLI session is made by its first turn. Until then the id is
    // the chat it was forked from, and a terminal resuming it would carry
    // that chat on instead of this one.
    if (cursor.forked && cursor.at)
      return {
        ok: false,
        message: copy.main.conversationRuntime.thisChatWasForkedFrom,
      }
    // After Edit from here the chat's next turn forks the CLI session at an
    // earlier point. A terminal resuming the id would load the turns the
    // person edited away.
    if (cursor.at)
      return {
        ok: false,
        message: copy.main.conversationRuntime.thisChatWasTakenBack,
      }
    return {
      ok: true,
      target: {
        workspaceId: session.workspaceId,
        agentId: session.agentId,
        providerId: session.providerId,
        modelId: session.modelId,
        workspaceRoot: session.workspaceRoot,
        providerSessionId: cursor.sessionId,
        ...(session.permissionPreset ? { permissionPreset: session.permissionPreset } : {}),
        ...(session.permissionPreset && session.permissionMode ? { permissionMode: session.permissionMode } : {}),
        ...(session.cliRuntimes ? { cliRuntimes: session.cliRuntimes } : {}),
      },
    }
  }

  // Resume in terminal, when the chat is still working: the agent is stopped
  // first, by the composer's Stop (`interrupt`), which answers no to whatever
  // card it was waiting on, and once that has settled the chat is suspended,
  // so its child is gone before the terminal opens the session. Agents the
  // chat started live in that child and end with it; their cards are closed
  // here rather than left showing agents nothing is running. Until
  // `endTerminalHandoff`, a send is refused (see `sendTurn`).
  async stopForTerminalHandoff(input: {
    sessionId: string
  }): Promise<
    { ok: true; stopped: { turn: boolean; agents: number } } | { ok: false; message: string; code?: string }
  > {
    const session = this.sessions.get(input.sessionId)
    if (!session)
      return {
        ok: false,
        code: CONVERSATION_SESSION_NOT_FOUND,
        message: copy.main.conversationRuntime.conversationSessionIsInvalid,
      }
    this.terminalHandoffs.add(session.sessionId)
    const turn = isSessionBusy(session)
    if (session.activeTurnId) {
      const interrupted = await this.interruptNow({ sessionId: session.sessionId })
      // The turn can end by itself while it is being stopped; that is no failure.
      if (!interrupted.ok && session.activeTurnId) return interrupted
    }
    const suspended = await this.suspendSession({ sessionId: session.sessionId })
    if (!suspended.ok) return suspended
    const agents = Array.from(session.runningSubagents.values())
    for (const agent of agents)
      await this.emit(
        session,
        this.eventForSession(session, 'subagent_status', {
          ...agent,
          status: 'stopped',
          error: copy.main.conversationRuntime.theAgentStoppedWhenThe2,
        }),
      )
    return { ok: true, stopped: { turn, agents: agents.length } }
  }

  endTerminalHandoff(input: { sessionId: string }): void {
    this.terminalHandoffs.delete(input.sessionId)
  }

  // Tell the chat where its conversation went, in its own tray. Said only of
  // a handoff that happened: from here the terminal drives the session.
  async noteTerminalHandoff(input: { sessionId: string; notice: string }): Promise<void> {
    const session = this.sessions.get(input.sessionId)
    if (!session) return
    this.handedToTerminal.add(`${session.workspaceId}\0${session.agentId}`)
    await this.emit(session, this.eventForSession(session, 'session_updated', { notice: input.notice }))
  }

  /** The folder a session works in (a run's worktree when it has one), or null for a session not here. */
  sessionWorkspaceRoot(sessionId: string): string | null {
    return this.sessions.get(sessionId)?.workspaceRoot ?? null
  }

  listSessions(input: ConversationListSessionsInput = {}): ConversationListSessionsResult {
    const sessions = Array.from(this.sessions.values())
      .filter((session) => !input.workspaceId || session.workspaceId === input.workspaceId)
      .filter((session) => !input.agentId || session.agentId === input.agentId)
      .map((session) => this.toSummary(session))
    return { ok: true, sessions }
  }

  // ── Lifecycle parity (idle disposal, quit disposal, process inventory) ────

  setIdleThresholdMs(value: unknown): void {
    this.idleThresholdMs = clampSuspendIdleAfterMs(value)
  }

  /**
   * Sweep for idle children every few minutes. With the machine's activity it
   * rests while the machine sleeps, as the app's other pollers do, and picks
   * up again on waking: nothing on a sleeping machine is worth a wakeup.
   */
  startIdleSweep(activity?: Pick<PowerActivity, 'isSuspended' | 'onSuspend' | 'onResume'>): void {
    if (activity && !this.idleSweepActivity) {
      const disposers = [
        activity.onSuspend(() => this.clearIdleSweepTimer()),
        activity.onResume(() => this.armIdleSweepTimer()),
      ]
      this.idleSweepActivity = () => {
        for (const dispose of disposers) dispose()
      }
    }
    if (!activity?.isSuspended()) this.armIdleSweepTimer()
  }

  stopIdleSweep(): void {
    this.idleSweepActivity?.()
    this.idleSweepActivity = null
    this.clearIdleSweepTimer()
  }

  private armIdleSweepTimer(): void {
    if (this.idleSweepTimer) return
    this.idleSweepTimer = setInterval(() => {
      this.sweepIdleSessions()
    }, IDLE_SWEEP_INTERVAL_MS)
    this.idleSweepTimer.unref?.()
  }

  private clearIdleSweepTimer(): void {
    if (!this.idleSweepTimer) return
    clearInterval(this.idleSweepTimer)
    this.idleSweepTimer = null
  }

  // Dispose the child process of every idle stateful session, keeping the
  // session (and its resume cursor) so the next turn transparently respawns.
  // Never disposes mid-turn, while an approval/question card is pending, or
  // while an agent, shell or monitor the chat started is still running: each
  // outlives the turn that launched it and works without moving `updatedAt`,
  // and each lives in the child this would end. A monitor ended this way
  // never wakes the agent it was set for, and a dev server just stops.
  sweepIdleSessions(now: number = this.now()): string[] {
    const disposed: string[] = []
    for (const session of this.sessions.values()) {
      if (isSessionBusy(session) || session.runningSubagents.size > 0 || session.backgroundTasks) continue
      if (session.sideQuestionsOpen) continue
      if (now - Math.max(session.updatedAt, session.sideQuestionAt ?? 0) < this.idleThresholdMs) continue
      // An idle chat does not hold a file handle open for the rest of the run;
      // its next event reopens the stream.
      void this.eventLog.close(this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId))
      if (!session.stateful) continue
      if (session.status !== 'ready' && session.status !== 'failed') continue
      const adapter = this.getAdapterForProviderId(session.providerId)
      if (adapter?.disposeChildProcess?.(session.sessionId, { reason: 'idle' })) {
        disposed.push(session.sessionId)
        this.markResting(session)
      } else if (adapter && this.holdsNoChild(adapter, session)) {
        // Nothing to dispose: the child never started (a chat opened and
        // never sent to), or ended without its adapter saying so. The
        // session already holds no process, and its summary says so now.
        this.markResting(session)
      }
    }
    return disposed
  }

  /** Whether the adapter's own inventory says this session has no child; false when it keeps none. */
  private holdsNoChild(adapter: ConversationProviderAdapter, session: RuntimeSession): boolean {
    if (!adapter.listLiveSessions) return false
    const live = adapter.listLiveSessions().find((entry) => entry.sessionId === session.sessionId)
    return !live?.hasChildProcess
  }

  /**
   * The session's child ended by itself (`onChildExited`). The session stays,
   * as after the idle sweep, and the next message respawns the child; until
   * then it holds no process, which the summary says. A turn the child was
   * running fails on its own stream, and the session reads `failed` once that
   * lands, resting too. A session already replaced or removed is left alone.
   */
  private childExited(session: RuntimeSession): void {
    if (this.sessions.get(session.sessionId) !== session) return
    this.markResting(session)
  }

  /**
   * A chat removed from the registry (deleted, or rolled back after a failed
   * start or import) takes its sessions with it: each is stopped, its child
   * with it, and dropped from the list, so none lingers as a session no chat
   * claims. The stop's own `session_closed` tells the lists to read again,
   * and a stopped session is not listed as running by any of them.
   *
   * An agent dragged into another chat keeps the session it was started
   * with, under the chat it left; `followedElsewhere` names those, and they
   * are kept.
   */
  async forgetWorkspaceSessions(
    workspaceId: string,
    options: { followedElsewhere?: (agentId: string) => boolean } = {},
  ): Promise<string[]> {
    const matching = Array.from(this.sessions.values()).filter(
      (session) => session.workspaceId === workspaceId && !options.followedElsewhere?.(session.agentId),
    )
    const forgotten: string[] = []
    for (const session of matching) {
      if (session.status !== 'stopped') await this.stopSessionNow({ sessionId: session.sessionId }).catch(() => null)
      await session.continuationTail.catch(() => undefined)
      // A chat started again under the same id meanwhile keeps its new session.
      if (this.sessions.get(session.sessionId) !== session) continue
      this.sessions.delete(session.sessionId)
      forgotten.push(session.sessionId)
    }
    return forgotten
  }

  /**
   * The session's child is gone and the session stays: its summary says so,
   * and every window's session list is told to read it again. Nothing is
   * written to the transcript, since nothing happened in the chat; the event
   * has no sequence number, so a chat reading its own events drops it.
   */
  private markResting(session: RuntimeSession): void {
    if (session.resting || session.status === 'stopped') return
    session.resting = true
    const event = this.eventForSession(session, 'session_updated', { resting: true })
    event.id = `conv_evt_${this.eventEpoch}_${++this.eventSequence}`
    event.createdAt = this.now()
    this.notify(event)
  }

  /**
   * What `personAwaitedSince` says of a chat has changed: its live session's
   * phase follows, and every listener hears it. Not written to the transcript,
   * for the reasons `markResting` gives.
   */
  personAwaitedChanged(chat: { workspaceId: string; agentId: string }): void {
    for (const session of this.sessions.values()) {
      if (session.workspaceId !== chat.workspaceId || session.agentId !== chat.agentId) continue
      if (session.status === 'stopped') continue
      const awaitingPerson = this.personAwaitedSince?.(session) !== undefined
      const event = this.eventForSession(session, 'session_updated', { awaitingPerson })
      event.id = `conv_evt_${this.eventEpoch}_${++this.eventSequence}`
      event.createdAt = this.now()
      this.updateExcerpts(session, event)
      this.notify(event)
    }
  }

  // Live child processes across all adapters, shaped like terminal roots so
  // workspace-memory attribution and the process tree can consume them as-is.
  listLiveConversationRoots(): TerminalRootInfo[] {
    const roots: TerminalRootInfo[] = []
    for (const adapter of this.adapters.values()) {
      for (const live of adapter.listLiveSessions?.() ?? []) {
        if (!live.childPid) continue
        // The CLI the chat runs, for the process tree and memory attribution;
        // an adapter id names no CLI.
        const providerId = this.sessions.get(live.sessionId)?.providerId ?? adapter.id
        roots.push({
          sessionId: live.sessionId,
          rootPid: live.childPid,
          workspaceId: live.workspaceId || null,
          agentId: live.agentId || null,
          terminalId: null,
          kind: 'agent',
          cli: cliForConversationProvider(providerId),
          activityKind: live.turnActive ? 'working' : 'idle',
          processAlive: true,
          startedAt: live.spawnedAt ?? live.lastActivityAt,
        })
      }
    }
    return roots
  }

  /**
   * The folders chats are working in right now: a live provider child's
   * working directory, or a running turn's. The agent worktree cleanup never
   * removes one from under it, as it never does a live terminal's. A resting
   * session (no child, no turn) is not here: its next turn waits on the
   * chat's worktree being on disk before it respawns there. A promise because
   * the shell asks it of an out-of-process server the same way.
   */
  liveConversationWorkspaceRoots(): Promise<string[]> {
    const roots = new Set<string>()
    for (const adapter of this.adapters.values()) {
      for (const live of adapter.listLiveSessions?.() ?? []) {
        if ((live.hasChildProcess || live.turnActive) && live.workspaceRoot) roots.add(live.workspaceRoot)
      }
    }
    for (const session of this.sessions.values()) {
      if (session.activeTurnId && session.workspaceRoot) roots.add(session.workspaceRoot)
    }
    return Promise.resolve([...roots])
  }

  // App-quit disposal: stop every live session so no headless child outlives
  // the app. Sessions keep their resume cursors in the JSONL transcripts.
  /**
   * Put every chat's buffered transcript on disk without stopping anything.
   * The first thing quit does for chats: the streamed text is what a person
   * would miss, and stopping each session (the rest of `shutdown`) can take
   * longer than a quit that is being cut short allows.
   */
  async flushTranscripts(): Promise<void> {
    await this.eventLog.flush()
  }

  async shutdown(): Promise<void> {
    // A command still running when the logs close writes no answer after
    // them: a retry finds its turn's receipt, or acts again.
    this.shutDown = true
    this.stopIdleSweep()
    this.abandonFolderWaits()
    // All at once: each stop waits on its own child to go, and one after
    // another, a quit with many chats open outran any budget its caller has.
    // Best-effort each: adapter disposeAll below is the backstop.
    await Promise.allSettled(
      Array.from(this.sessions.values())
        .filter((session) => session.status !== 'stopped')
        .map((session) => this.stopSessionNow({ sessionId: session.sessionId })),
    )
    await Promise.allSettled(Array.from(this.adapters.values(), async (adapter) => adapter.disposeAll?.()))
    this.dropToolPreviews()
    // A running tool's newest output still waiting out its write's window.
    await this.toolDetailWrites.flushAll()
    // Housekeeping can queue more of itself as it settles (the end of a turn
    // the log lost, tried again), so drain until none is left.
    while (this.background.size) await Promise.allSettled(this.background)
    await this.eventLog.closeAll()
    while (this.background.size) await Promise.allSettled(this.background)
  }

  private runInBackground(task: Promise<unknown>): void {
    const tracked = task.catch(() => undefined).finally(() => this.background.delete(tracked))
    this.background.add(tracked)
  }

  private async validateStartInput(
    input: ConversationStartSessionInput,
  ): Promise<{ ok: true; adapter: ConversationProviderAdapter } | { ok: false; message: string }> {
    if (!input.workspaceRoot?.trim())
      return { ok: false, message: copy.main.conversationRuntime.workspaceRootIsRequired }
    try {
      const stats = await this.stat(input.workspaceRoot)
      if (!stats.isDirectory()) return { ok: false, message: copy.main.conversationRuntime.workspacePathIsUnavailable }
    } catch {
      return { ok: false, message: copy.main.conversationRuntime.workspacePathIsUnavailable }
    }

    const providerId = input.providerId.trim()
    const registryProvider = this.getProviderById(providerId)
    const adapter = this.getAdapterForProviderId(providerId)
    // Read off its id: an agent that was removed, or a chat brought from another computer.
    const customCli = customAgentCli(providerId)
    if (customCli && !customAgentOfProvider(providerId))
      return { ok: false, message: copy.main.conversationRuntime.addedAgentIsNotHere(customAgentNameFromId(customCli)) }
    if (!adapter && !registryProvider)
      return { ok: false, message: copy.main.conversationRuntime.conversationProviderIsNotInstalled }

    if (registryProvider?.adapter.execution === 'blocked') {
      return {
        ok: false,
        message: registryProvider.adapter.trustError ?? copy.main.conversationRuntime.conversationProviderAdapterIsNot,
      }
    }

    // Agent-harness providers ride a local CLI whose model vocabulary (aliases
    // like 'opus[1m]', full model ids, custom ids) is far wider than the
    // manifest seed, so the CLI is the validator there. A truly invalid model
    // is surfaced by the provider as a `turn_failed` model error at call time.
    // Seed membership is enforced only for a provider with a fixed list.
    const supportsDynamicModels = registryProvider?.manifest.providerType === 'agent-harness'
    if (!input.modelId.trim()) return { ok: false, message: copy.main.conversationRuntime.conversationModelIsInvalid }
    if (!supportsDynamicModels) {
      const models = registryProvider?.manifest.models.map((model) => model.id) ?? adapter?.listModels() ?? []
      if (!models.includes(input.modelId.trim()))
        return { ok: false, message: copy.main.conversationRuntime.conversationModelIsInvalid }
    }

    if (registryProvider?.manifest.auth) {
      const secretStatus = await this.secretStore.getStatus(providerId)
      if (!secretStatus.ok) return { ok: false, message: secretStatus.message }
      if (!secretStatus.status.configured)
        return { ok: false, message: copy.main.conversationRuntime.conversationProviderSecretIsNot }
    }

    if (!adapter) return { ok: false, message: copy.main.conversationRuntime.conversationProviderAdapterIs }

    return { ok: true, adapter }
  }

  /** Why an extension refused a new chat's agent, or null to start it. */
  private async launchRefusal(input: ConversationStartSessionInput): Promise<string | null> {
    const hooks = this.extensionHooks
    if (!hooks?.wants('agent.launch.before')) return null
    const chat = { workspaceId: input.workspaceId, agentId: input.agentId }
    const outcome = await hooks.run(
      'agent.launch.before',
      {
        agent: input.providerId,
        where: 'chat',
        workspaceId: input.workspaceId,
        model: input.modelId === CONVERSATION_DEFAULT_MODEL_ID ? null : input.modelId,
        permission: input.permissionPreset ?? null,
        prompt: input.openingPrompt?.trim() || null,
      },
      activeInvoker() ?? this.chatInvoker?.(chat) ?? nobodyInvoker(copy.main.conversationRuntime.theChat),
    )
    return outcome.kind === 'deny' ? extensionHookRefusal(outcome) : null
  }

  /** Extensions' hooks on a chat's tool calls, run as whoever started the chat. */
  private toolHooksFor(session: {
    providerId: string
    workspaceId: string
    agentId: string
  }): ConversationToolHooks | undefined {
    const hooks = this.extensionHooks
    if (!hooks) return undefined
    const chat = () => ({ agent: session.providerId, workspaceId: session.workspaceId, agentId: session.agentId })
    const invoker = () =>
      this.chatInvoker?.({ workspaceId: session.workspaceId, agentId: session.agentId }) ??
      nobodyInvoker(copy.main.conversationRuntime.theChat)
    return {
      before: (call) => {
        if (!hooks.wants('agent.tool.before')) return null
        return hooks
          .run('agent.tool.before', { ...chat(), ...call }, invoker(), { budgetMs: EXTENSION_HOOK_TOOL_BUDGET_MS })
          .then((outcome) =>
            outcome.kind === 'deny'
              ? { kind: 'deny' as const, reason: extensionHookRefusal(outcome) }
              : { kind: 'continue' as const, input: outcome.event.input },
          )
      },
      after: (call) => {
        if (hooks.wants('agent.tool.after')) hooks.notify('agent.tool.after', { ...chat(), ...call }, invoker())
      },
    }
  }

  private getAdapterForProviderId(providerId: string): ConversationProviderAdapter | undefined {
    const known = this.adapters.get(providerId)
    const agent = known ? null : customAgentOfProvider(providerId)
    if (!agent) return known
    const adapter = this.createCustomAdapter(agent.id)
    adapter.onAgentModelsChanged?.(() => {
      for (const listener of this.agentModelListeners) listener()
    })
    this.adapters.set(providerId, adapter)
    return adapter
  }

  /** The person changed an agent that they added: its next process starts from what is saved now. */
  customAgentChanged(providerId: string): void {
    this.adapters.get(providerId)?.launchChanged?.()
    // Kept in a file as well, which outlives the adapter and the app's run.
    void createAcpModelMemory().write(providerId, null)
  }

  /**
   * The person removed an agent that they added: its running chats stop, and
   * stay to be read. Their sessions are forgotten, as an app restart forgets
   * them, so the next message starts one, which says that the agent is gone or
   * runs it once it has been added again.
   */
  async customAgentRemoved(providerId: string): Promise<void> {
    const running = this.sessionsOf(providerId)
    await Promise.allSettled(running.map((session) => this.stopSessionNow({ sessionId: session.sessionId })))
    for (const session of running) this.sessions.delete(session.sessionId)
    await this.adapters.get(providerId)?.disposeAll?.()
    this.adapters.delete(providerId)
    await createAcpModelMemory().write(providerId, null)
  }

  /** How many chats have a session with a provider now. */
  runningChatsOf(providerId: string): number {
    return this.sessionsOf(providerId).length
  }

  private sessionsOf(providerId: string): RuntimeSession[] {
    return [...this.sessions.values()].filter(
      (session) => session.providerId === providerId && session.status !== 'stopped',
    )
  }

  private cancelActiveTurn(session: RuntimeSession): void {
    const turnId = session.activeTurnId
    if (!turnId) return
    session.canceledTurnIds.add(turnId)
    session.activeTurnAbort?.abort()
    // A send's stream settles when the send returns; a continuation's has no
    // send to return, and its adapter may end it without another event.
    this.closeContinuation(session)
  }

  private closeContinuation(session: RuntimeSession): void {
    const running = session.providerTurn
    if (!running?.continuation) return
    session.providerTurn = null
    running.settle({ ok: true, session: this.toSummary(session) })
  }

  private async emitAll(
    session: RuntimeSession,
    events: ConversationProviderEventStream,
    options: { turnId?: string; allowCanceledTurnId?: string | null; collectText?: boolean } = {},
  ): Promise<EmittedSummary> {
    const { collectText, ...emitting } = options
    const emitted: EmittedSummary = {
      approvalsRequested: 0,
      approvalsResolved: 0,
      completed: false,
      failed: false,
      text: '',
    }
    const count = (stamped: ConversationEvent | null): void => {
      if (stamped?.type === 'approval_requested') emitted.approvalsRequested++
      else if (stamped?.type === 'approval_resolved') emitted.approvalsResolved++
      else if (stamped?.type === 'turn_completed') emitted.completed = true
      else if (stamped?.type === 'turn_failed') emitted.failed = true
      else if (collectText && stamped?.type === 'content_delta' && typeof stamped.payload?.text === 'string')
        emitted.text += stamped.payload.text
    }
    const emitOptions: EmitOptions = { ...emitting, ahead: count }
    const resolved = await events
    if (isAsyncIterable(resolved)) {
      for await (const event of resolved) count(await this.emit(session, event, emitOptions))
      return emitted
    }
    for (const event of resolved) count(await this.emit(session, event, emitOptions))
    return emitted
  }

  private async emit(
    session: RuntimeSession,
    event: ConversationEvent,
    options: EmitOptions = {},
  ): Promise<ConversationEvent | null> {
    const path = this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)
    const result = (this.emissionTails.get(path) ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        const events = this.secretStream?.take(path, event) ?? [event]
        let last: ConversationEvent | null = null
        for (const [index, each] of events.entries()) {
          const isLast = index === events.length - 1
          const asked = isLast && event.type === 'approval_requested' ? { asked: event.payload } : {}
          const stamped = await this.emitNow(session, each, { ...options, ...asked })
          if (isLast) last = stamped
          else options.ahead?.(stamped)
        }
        return last
      })
      .finally(() => this.noteSettled(session))
    this.emissionTails.set(path, result)
    return result
  }

  private async emitNow(
    session: RuntimeSession,
    event: ConversationEvent,
    options: EmitOptions,
  ): Promise<ConversationEvent | null> {
    // A provider stream a steer moved on: what it still sends as the turn it
    // was sent for is the turn the steer opened.
    const moved = session.providerTurn
    if (moved && moved.turnId !== moved.streamTurnId) {
      const payloadTurnId = typeof event.payload?.turnId === 'string' ? event.payload.turnId : undefined
      if ((payloadTurnId ?? options.turnId) === moved.streamTurnId) {
        if (payloadTurnId) event = { ...event, payload: { ...event.payload, turnId: moved.turnId } }
        options = { ...options, turnId: moved.turnId }
      }
    }
    if (this.shouldSuppressEvent(session, event, options)) return null
    // A turn a steer ended goes on as the next one: its tools keep running, its
    // cards stay open, and nothing is settled until the stream really ends.
    const steered = event.type === 'turn_completed' && event.payload?.steered === true
    const ends = (event.type === 'turn_completed' || event.type === 'turn_failed') && !steered
    const eventTurnId = typeof event.payload?.turnId === 'string' ? event.payload.turnId : options.turnId
    if (ends && session.providerTurn && eventTurnId === session.providerTurn.turnId)
      session.providerTurn.finished = true
    // A preview still waiting when its turn ends is the newest output of a
    // tool that never sent a final one: it goes out ahead of the turn's end.
    if (ends) await this.flushToolPreviews(session)
    // Nor can a request outlive the turn: nobody can answer one that is still
    // open once its agent has stopped. A failed turn takes the cards of its own
    // with it in every reader, so those go unsaid.
    if (ends) {
      const failedTurnId = event.type === 'turn_failed' ? (eventTurnId ?? session.activeTurnId) : null
      for (const [requestId, request] of [...session.approvalRequests])
        if (failedTurnId === null || request.turnId !== failedTurnId)
          await this.emitNow(
            session,
            this.eventForSession(session, 'approval_resolved', {
              requestId,
              approved: false,
              cancelled: true,
              ...(eventTurnId ? { turnId: eventTurnId } : {}),
            }),
            { turnId: options.turnId, allowCanceledTurnId: options.allowCanceledTurnId },
          )
      session.approvalRequests.clear()
    }
    const path = this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)
    // Preparing stores the output in the tool's detail file, so it happens for
    // every event, including a preview that is then held back.
    const prepared = options.prepared ? event : await this.prepareToolEvent(session, event)
    if (!options.prepared && this.holdToolPreview(session, prepared, options)) return null
    const stamped: ConversationEvent = {
      ...prepared,
      id: `conv_evt_${this.eventEpoch}_${++this.eventSequence}`,
      seq: (this.sequences.get(path) ?? 0) + 1,
      createdAt: this.now(),
    }
    this.sequences.set(path, stamped.seq!)
    if (stamped.type === 'context_compacted' && session.knowledgeTold) session.knowledgeOwed = session.knowledgeTold
    if (stamped.type === 'tool_started' && session.knowledge) this.markKnowledgeStep(session, stamped)
    if (stamped.type === 'user_message' || (stamped.type === 'turn_started' && session.checkpointTurnSeq === null))
      session.checkpointTurnSeq = stamped.seq!
    if (stamped.type === 'tool_started')
      await this.captureBeforeTool(session, String(stamped.payload?.name ?? stamped.payload?.tool ?? ''))
    if (ends && session.checkpointCaptured && session.checkpointTurnSeq) {
      const checkpoint = await this.checkpoints.capture(session, session.checkpointTurnSeq, 'post')
      stamped.payload = {
        ...stamped.payload,
        checkpointTurnSeq: session.checkpointTurnSeq,
        checkpointAvailable: checkpoint.ok,
      }
      if (checkpoint.ok) {
        const diff = await this.checkpoints.getTurnDiff({ key: session, turnSeq: session.checkpointTurnSeq })
        if (diff.ok)
          stamped.payload.checkpointSummary = {
            files: diff.diff.files.length,
            addedLines: diff.diff.files.reduce((sum, file) => sum + file.addedLines, 0),
            removedLines: diff.diff.files.reduce((sum, file) => sum + file.removedLines, 0),
          }
      }
    }
    this.trackStatefulSessionEvent(session, stamped)
    let automaticRequestId: string | undefined
    if (isOpenQuestion(stamped)) stamped.payload = { ...stamped.payload, ...session.lastTurnRan }
    else if (stamped.type === 'approval_requested' && typeof stamped.payload?.requestId === 'string') {
      const asked = options.asked ?? stamped.payload
      // Unmasked, so nothing made from it is recorded or published unmasked.
      const request: PermissionModeRequest & { turnId?: string } = {
        turnId: eventTurnId,
        action: String(asked.action ?? ''),
        input: asked.input,
        toolKind: asked.toolKind as PermissionModeRequest['toolKind'],
        requestKind: String(asked.kind ?? 'tool'),
        defaultToNo: asked.defaultToNo === true,
        suppressAlwaysAllowRule: asked.suppressAlwaysAllowRule === true,
        mustAsk: asked.mustAsk === true,
      }
      const requestId = stamped.payload.requestId
      session.approvalRequests.set(requestId, request)
      // Whether "allow for this conversation" can be remembered, in the words
      // this app's own menu uses: a client on another machine has no
      // workspace root to work either out from.
      if (request.requestKind === 'tool') {
        const candidate = this.rememberable(request, session.workspaceRoot)
        stamped.payload = {
          ...stamped.payload,
          rememberable: candidate !== null,
          ...(candidate ? { rememberLabel: this.masked(approvalRememberLabels(candidate).conversation) } : {}),
        }
      }
      // Decide whether a human is needed before publication, so remembered
      // grants never briefly trigger OS attention.
      // Resolution starts only after this request has persisted and published.
      // A remembered rule first, then the chat's permission mode: a request
      // either one answers never reaches the person.
      session.unpublishedApprovals.add(requestId)
      const rule = await this.approvalRules
        .match(session.workspaceRoot, session.sessionId, request)
        .catch(() => null)
        .finally(() => session.unpublishedApprovals.delete(requestId))
      const mode = session.permissionPreset
      const label =
        (rule && this.masked(rule.label)) ??
        (permissionModeAllows(mode, request, session.workspaceRoot) ? permissionModeApprovalLabel(mode!) : null)
      if (
        label &&
        session.approvalRequests.has(requestId) &&
        !session.answeredApprovals.has(requestId) &&
        session.status !== 'stopped'
      ) {
        session.automaticApprovals.set(requestId, label)
        stamped.payload = { ...stamped.payload, autoApproved: true, ruleLabel: label }
        automaticRequestId = requestId
      }
    } else if (stamped.type === 'approval_resolved' && typeof stamped.payload?.requestId === 'string') {
      const requestId = stamped.payload.requestId
      const ruleLabel = session.automaticApprovals.get(requestId)
      if (ruleLabel) stamped.payload = { ...stamped.payload, autoApproved: true, ruleLabel }
      session.approvalRequests.delete(requestId)
      session.automaticApprovals.delete(requestId)
    }
    this.updateExcerpts(session, stamped)
    // Streamed events join the transcript's write batch and are published when
    // it lands, without holding the emission queue for the disk: the next token
    // is stamped while this one waits. Batches resolve in order and each
    // publication is registered before the next event is stamped, so listeners
    // still see sequence order. One the log does not take is never published.
    if (isStreamedEvent(stamped)) {
      this.persistEvent(session, stamped).then(
        (outcome) => {
          if (outcome === 'failed') this.lostCommit(session, stamped, options)
          else this.publish(stamped, outcome)
        },
        () => this.lostCommit(session, stamped, options),
      )
      return stamped
    }
    // A log that throws (its error reporter did) has not taken the event either.
    const outcome = await this.persistEvent(session, stamped, options.records).catch(
      (): ConversationAppendOutcome => 'failed',
    )
    if (ends) await this.closeToolStreams(session)
    if (outcome === 'failed') {
      this.lostCommit(session, stamped, options)
      return null
    }
    if (options.records?.length) this.noteReceipts(path, options.records)
    // Publish status at the same boundary as the terminal notification, after
    // persistence. Pollers and event-driven consumers must observe one state.
    if (session.status !== 'stopped' && ends) {
      session.status = stamped.type === 'turn_completed' ? 'ready' : 'failed'
      session.updatedAt = this.now()
    }
    this.publish(stamped, outcome)
    // The thread index is a cache, and a listing brings a stale row up to date
    // itself: refreshing it after the turn's end is out never holds that end,
    // or the events queued behind it, back from the chat.
    if (ends && stamped.type === 'turn_completed' && session.status !== 'stopped') {
      const refresh = this.threadIndex
        .refresh(session)
        .catch(() => undefined)
        .finally(() => {
          if (this.indexRefreshes.get(path) === refresh) this.indexRefreshes.delete(path)
        })
      this.indexRefreshes.set(path, refresh)
      this.runInBackground(refresh)
    }
    if (automaticRequestId)
      void this.respondNow({
        sessionId: session.sessionId,
        requestId: automaticRequestId,
        approved: true,
        decision: 'once',
      }).catch(() => undefined)
    return stamped
  }

  private masked<T>(value: T): T {
    return this.secretMask?.deep(value) ?? value
  }

  /** Whether a rule for `request` would write a saved secret to disk, as a command's first word or a tool's name. */
  private keepsSecret(request: PermissionModeRequest, workspaceRoot: string): boolean {
    const rule = approvalRuleCandidate(request, workspaceRoot)
    if (!rule) return false
    // The tool's name can be a whole command, and the label is made from these
    // two. A rule for files matches the chat's own folder, which is no secret.
    const written = [rule.toolName, rule.matcher.type === 'path' ? null : rule.matcher]
    return this.masked(written) !== written
  }

  /** The rule that "allow for this conversation" would keep, or null when there is none. */
  private rememberable(request: PermissionModeRequest, workspaceRoot: string) {
    return this.keepsSecret(request, workspaceRoot) ? null : approvalRuleCandidate(request, workspaceRoot)
  }

  private updateExcerpts(session: RuntimeSession, event: ConversationEvent): void {
    // The prompt cache, from the requests the provider saw start (and reset by
    // a compaction) — the same fold the chat's own projection makes.
    const promptCache = applyPromptCacheEvent(session.promptCache ?? null, event)
    if (promptCache) session.promptCache = promptCache
    if ((event.type === 'session_started' || event.type === 'session_updated') && event.payload?.capabilities)
      session.capabilities = {
        ...session.capabilities,
        ...(event.payload.capabilities as import('../shared/conversation-runtime').ConversationCapabilities),
      }
    // The provider reports the whole list each time it changes; an empty one
    // says nothing runs any more.
    if (event.type === 'session_updated') {
      const backgroundTasks = readBackgroundTasks(event.payload)
      if (backgroundTasks) session.backgroundTasks = backgroundTasks.length > 0 ? backgroundTasks : undefined
    }
    // not-copy: The note is sent to the agent as a system message before its next turn, so it is a prompt.
    if (event.type === 'session_updated' && typeof event.payload?.revertedAfterSeq === 'number')
      session.revertedNote = `Files were ${event.payload.undo ? 'restored from the undo checkpoint' : `reverted to before conversation turn ${event.payload.revertedAfterSeq}`}. Inspect the current files before continuing; later transcript messages describe the previous file state.`
    // The files its tool calls touch, a background agent's included: the Files
    // tree marks where the work is, whoever in the conversation is doing it.
    const fileActivity = applyFileActivityEvent(session.fileActivity ?? [], event, session.workspaceRoot)
    if (fileActivity) session.fileActivity = fileActivity.length > 0 ? fileActivity : undefined
    // A background agent's step between turns is not what the conversation is
    // doing: it would name a tool while the conversation sits idle.
    const ownStep = !isTurnlessSubagentStep(event)
    if (ownStep && event.type === 'tool_started')
      session.currentToolTitle = presentToolItem({
        kind: event.payload?.kind as import('../shared/conversation-runtime').ConversationToolKind,
        name: String(event.payload?.name ?? event.payload?.tool ?? ''),
        input: event.payload?.input as ConversationJsonValue | undefined,
        status: 'running',
        ...(typeof event.payload?.displayTitle === 'string' ? { displayTitle: event.payload.displayTitle } : {}),
        ...(typeof event.payload?.serverName === 'string' ? { serverName: event.payload.serverName } : {}),
      }).title
    // Summarising the conversation is the step, until the summary lands.
    else if (event.type === 'context_compacting') session.currentToolTitle = copy.main.conversationRuntime.compacting
    // Streamed output (`partial`) arrives while the tool is still running.
    else if (
      event.type === 'context_compacted' ||
      (ownStep && event.type === 'tool_output' && event.payload?.partial !== true) ||
      (event.type === 'turn_completed' && event.payload?.steered !== true) ||
      event.type === 'turn_failed'
    )
      session.currentToolTitle = undefined
    // A steered turn's end is not the session's: the work goes on.
    if (event.type === 'turn_completed' && event.payload?.steered === true) return
    // When the last turn ended, read off the event rather than the clock so
    // the transcript replay on resume restores the true time, not the resume.
    // Studio's own compaction before a cache expired is not the agent
    // finishing anything: a chat that sat idle stays as read as it was.
    const endedTurnId = typeof event.payload?.turnId === 'string' ? event.payload.turnId : undefined
    if (
      event.type === 'user_message' &&
      endedTurnId &&
      isStudioCompactionReason(readConversationMessageOrigin(event.payload?.origin)?.reason)
    )
      (session.quietTurnIds ??= new Set()).add(endedTurnId)
    if (
      (event.type === 'turn_completed' || event.type === 'turn_failed') &&
      !(endedTurnId && session.quietTurnIds?.has(endedTurnId))
    )
      session.lastTurnEndedAt = event.createdAt
    const wasWaiting = isWaitingPhase(session.phase)
    // A turn the person stopped ended where they asked it to: the chat reads as
    // done, as its own transcript does, not as failed and needing a look.
    if (event.type === 'turn_completed' || (event.type === 'turn_failed' && isInterruptedTurn(event)))
      session.phase = 'completed'
    else if (event.type === 'turn_failed') session.phase = 'failed'
    else if (event.type === 'approval_resolved' && session.pendingApprovalRequestIds.size > 0) {
      // Another card is still up: the turn is still waiting on a person.
      const remaining = session.approvalRequests.get(Array.from(session.pendingApprovalRequestIds).at(-1)!)
      session.phase = remaining?.requestKind === 'question' ? 'waiting_for_input' : 'waiting_for_approval'
    } else if (
      event.type === 'approval_resolved' &&
      !session.activeTurnId &&
      session.openQuestions.has(String(event.payload?.requestId))
    )
      // Answered or dismissed once its turn was over.
      session.phase = 'completed'
    else if (event.type === 'turn_started' || event.type === 'user_message' || event.type === 'approval_resolved')
      session.phase = 'running'
    else if (event.type === 'approval_requested')
      session.phase = event.payload?.kind === 'question' ? 'waiting_for_input' : 'waiting_for_approval'
    else if (
      event.type === 'session_updated' &&
      event.payload?.awaitingPerson === false &&
      session.phase === 'waiting_for_input' &&
      session.pendingApprovalRequestIds.size === 0
    )
      session.phase = session.activeTurnId ? 'running' : 'completed'
    this.trackOpenQuestions(session, event)
    // A question nobody has answered yet still waits on the person, whatever
    // the agent goes on to do meanwhile.
    const awaitedSince = this.personAwaitedSince?.(session)
    if (
      (session.openQuestions.size > 0 || awaitedSince !== undefined) &&
      (session.phase === 'running' || session.phase === 'completed' || session.phase === 'idle')
    )
      session.phase = 'waiting_for_input'
    // When it started waiting on the person, for "the next chat that needs
    // you" to visit the longest-waiting first.
    if (!isWaitingPhase(session.phase)) session.waitingSince = undefined
    else if (!wasWaiting || session.waitingSince === undefined)
      session.waitingSince = awaitedSince ?? (event.createdAt > 0 ? event.createdAt : this.now())
    if (event.type === 'subagent_status') {
      const status = readSubagentStatus(event.payload)
      if (status?.status === 'running')
        session.runningSubagents.set(status.toolUseId, {
          ...session.runningSubagents.get(status.toolUseId),
          ...status,
        })
      else if (status) session.runningSubagents.delete(status.toolUseId)
      if (status?.taskId && !session.subagentLanes.has(status.taskId))
        session.subagentLanes.set(status.taskId, status.toolUseId)
      session.backgroundAgents = Array.from(session.runningSubagents.values()).filter(
        (agent) => agent.background,
      ).length
    }
    // Read off the event, as the turn's end is, so a resume restores it. An
    // image-only message is the person's input too; one Studio sent (a
    // launched agent's notice, a resume after a usage limit) is not, and
    // neither moves the clock nor becomes the chat's first or last words.
    const fromPerson = event.type === 'user_message' && !readConversationMessageOrigin(event.payload?.origin)
    // A turn the agent started straight after the last one (Codex working
    // toward its goal) has a reply of its own, with no message to start it.
    const followsTurn = event.type === 'turn_started' && typeof event.payload?.follows === 'string'
    if ((event.type === 'user_message' && !fromPerson) || followsTurn) {
      session.lastAssistantText = ''
      session.lastAssistantTail = ''
    }
    if (fromPerson && event.createdAt > 0)
      session.lastUserMessageAt = Math.max(session.lastUserMessageAt ?? 0, event.createdAt)
    if (fromPerson && typeof event.payload?.text === 'string') {
      // An image-only turn carries no text, and an empty excerpt would pin the
      // chat's "first message" to nothing: the first turn with words keeps it.
      // Excerpts are shown as words, so a quote is read as its passage, and
      // cut after that: a cut token would leave its address half-written.
      const said = quotesToInlineText(event.payload.text)
      if (!session.firstUserText && said.trim()) session.firstUserText = said.slice(0, 240)
      session.lastUserText = said.slice(0, 240)
      session.lastAssistantText = ''
      session.lastAssistantTail = ''
    } else if (event.type === 'content_delta' && typeof event.payload?.text === 'string') {
      // The opening is the sidebar's preview; the end is where an agent puts
      // its conclusion, which a launch notice quotes.
      session.lastAssistantText = ((session.lastAssistantText ?? '') + event.payload.text).slice(0, 240)
      session.lastAssistantTail = ((session.lastAssistantTail ?? '') + event.payload.text).slice(
        -LAST_ASSISTANT_TAIL_CHARS,
      )
    }
  }

  // The questions that no turn waits on, read off the events so that a session
  // started again still knows them. A turn that failed or was stopped takes its
  // own with it, as the chat's cards do, and a rewind takes those it hides.
  private trackOpenQuestions(session: Pick<RuntimeSession, 'openQuestions'>, event: ConversationEvent): void {
    const payload = event.payload
    const requestId = typeof payload?.requestId === 'string' ? payload.requestId : null
    if (requestId && isOpenQuestion(event))
      session.openQuestions.set(requestId, {
        seq: event.seq ?? 0,
        ...(typeof payload?.turnId === 'string' ? { turnId: payload.turnId } : {}),
        questions: Array.isArray(payload?.questions)
          ? payload.questions.flatMap((asked: { question?: unknown }) =>
              typeof asked?.question === 'string' ? [asked.question] : [],
            )
          : [],
        ...(payload?.mode === 'ask' || payload?.mode === 'plan' ? { mode: payload.mode } : {}),
        ...(typeof payload?.reasoningEffort === 'string' ? { reasoningEffort: payload.reasoningEffort } : {}),
      })
    else if (requestId && event.type === 'approval_resolved') session.openQuestions.delete(requestId)
    else if (event.type === 'turn_failed') {
      for (const [id, open] of session.openQuestions)
        if (open.turnId === payload?.turnId) session.openQuestions.delete(id)
    } else if (typeof payload?.rewoundFromSeq === 'number') {
      for (const [id, open] of session.openQuestions)
        if (open.seq >= payload.rewoundFromSeq) session.openQuestions.delete(id)
    }
  }

  /**
   * Whether a session's command id has a receipt, or is being carried out
   * now: a repeat of it is answered from that receipt rather than run. A
   * caller that would otherwise need what the first attempt carried (a
   * picture it staged and has since let go of) asks this first. A session
   * this runtime does not hold (its server restarted since, or the chat
   * started another) is said as such, not as a command never seen: the
   * caller is answered "session not found", starts the chat again, and asks
   * again on that session, where the chat's log has the receipt.
   */
  async commandReceipt(sessionId: string, commandId: string): Promise<ConversationCommandReceiptState> {
    const session = this.sessions.get(sessionId)
    if (!session) return 'no_session'
    return (await this.hasChatCommandReceipt(session, commandId)) ? 'kept' : 'none'
  }

  /**
   * Whether a chat's log holds a receipt for a command id, or that command is
   * being carried out now, live session or none: a server restarted since the
   * command went still finds it.
   */
  async hasChatCommandReceipt(key: ConversationKey, commandId: string): Promise<boolean> {
    if (!key?.workspaceRoot?.trim() || !key.workspaceId?.trim() || !key.agentId?.trim()) return false
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    if (this.pendingCommands.has(commandKey(path, commandId))) return true
    try {
      return (await this.loadReceipts(key.workspaceRoot, path)).has(commandId)
    } catch {
      return false
    }
  }

  /**
   * Every command a client sends a chat comes through here, whichever way it
   * came (the window, the Studio protocol, a paired device, an agent's tool, a
   * module, a schedule, a pull-request wake): under the caller's id, or one
   * made for a caller that gave none. A command id names one command: met
   * again, it is answered from the chat's log (its receipt) or joins the
   * attempt still running, and never runs twice; another command under it
   * (by `fingerprint`) is refused.
   *
   * What the log keeps (conversation-command-receipts.ts): a turn command
   * commits its receipt with the message that opens its turn, in one write
   * (`acceptTurn`); every command's answer is written once it has one. A
   * crash before a turn command's message is committed leaves no trace, and
   * a retry runs it; after, a retry is answered without running it again. A
   * control command acts on the live agent process, which goes with Studio: a
   * retry after a crash that came before its answer was written acts again,
   * on the chat as it is then.
   *
   * A command held to a `limit` (the ceiling of whoever it is carried out
   * for) is checked here against the chat as it stands once every preset
   * change asked of it before has landed, after the receipts and before it
   * runs. A refusal here writes nothing, so the same id runs once the chat
   * is lowered. The command is checked again where the agent is handed it
   * (`handOff`, `turnWithoutFlagOnFailure`, a steer's hand-over), since it
   * awaits on its way there. A send refused that late has its message in
   * the chat already: its turn ends refused, and that answer is kept.
   */
  private runCommand(
    sessionId: string,
    input: { commandId?: string; commandFingerprint?: string } & CallerLimit,
    action: (command: CommandInFlight) => Promise<ConversationSessionActionResult>,
    /**
     * A refusal known before anything runs, asked once a retry of a command
     * already carried out has been answered from its receipt: a command it
     * turns away is answered without anything written for it.
     */
    refuseEarly?: () => ConversationSessionActionResult | null,
  ): Promise<ConversationSessionActionResult> {
    const session = this.sessions.get(sessionId)
    if (!session) return Promise.resolve(sessionNotFound())
    const command: CommandInFlight = {
      id: input.commandId || `cmd_${randomUUID()}`,
      given: Boolean(input.commandId),
      ...(input.commandFingerprint ? { fingerprint: input.commandFingerprint } : {}),
    }
    const path = this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)
    const key = commandKey(path, command.id)
    // A command id is the client's promise that it names one command. The
    // same id for a different command (by its fingerprint, where the caller
    // gave one) is refused, never answered with the first command's result.
    const conflict = (known: string | undefined) =>
      Boolean(command.fingerprint && known && known !== command.fingerprint)
    const pending = this.pendingCommands.get(key)
    if (pending) return conflict(this.pendingFingerprints.get(key)) ? Promise.resolve(commandIdConflict()) : pending
    const result = (async (): Promise<ConversationSessionActionResult> => {
      let receipts: Map<string, ConversationCommandReceipt>
      try {
        receipts = await this.loadReceipts(session.workspaceRoot, path)
      } catch (error) {
        return {
          ok: false,
          message: error instanceof Error ? error.message : copy.main.conversationRuntime.commandReceiptsAreUnavailable,
        }
      }
      const prior = receipts.get(command.id)
      if (prior) return conflict(prior.fingerprint) ? commandIdConflict() : this.answerFromReceipt(session, prior)
      if (input.limit) {
        await this.permissionSettled(session)
        const beyond = beyondLimit(session, input)
        if (beyond) return beyond
      }
      const refused = refuseEarly?.()
      if (refused) return refused
      // A command that throws has still finished, so its failure is its answer.
      let answer: ConversationSessionActionResult
      try {
        answer = JSON.parse(JSON.stringify(await action(command))) as ConversationSessionActionResult
      } catch (error) {
        answer = {
          ok: false,
          message: error instanceof Error ? error.message : copy.main.conversationRuntime.conversationCommandFailed,
        }
      }
      // A `busy` refusal ran nothing, and is no answer to keep: a retry under
      // the same id, once the turn in its way is over, runs the command. Nor
      // is a message the log never took: nothing of it was recorded.
      if ((!answer.ok && answer.code === 'busy') || command.unrecorded) return answer
      const record = receiptRecord(command.id, this.now(), {
        ...(command.fingerprint ? { fingerprint: command.fingerprint } : {}),
        answer,
      })
      // The answer stands whether or not its line is written: a retry finds
      // the turn's own receipt, or, for a control command, acts again.
      // Nor once the logs are closing, or the chat is gone: an answer written
      // after a deletion would bring its transcript back.
      if (this.shutDown || this.sessions.get(sessionId) !== session || this.deletingTranscripts.has(path)) return answer
      if ((await this.eventLog.appendRecord(path, record, session.workspaceRoot).catch(() => 'failed')) === 'written')
        this.noteReceipts(path, [record])
      // A chat the command stopped, or one at rest, keeps no stream open: the
      // answer was its last write until it is spoken to again.
      const live = this.liveSessionFor(path)
      if (!live || live.resting) await this.eventLog.close(path)
      return answer
    })()
    this.pendingCommands.set(key, result)
    this.pendingFingerprints.set(key, command.fingerprint)
    void result
      .finally(() => {
        this.pendingCommands.delete(key)
        this.pendingFingerprints.delete(key)
      })
      .catch(() => undefined)
    return result
  }

  /**
   * Once every preset change asked of the session so far has landed or
   * failed (`permissionChangeTail`): a change records its preset only once
   * the agent took it, so until then the session reads as the preset before.
   */
  private async permissionSettled(session: RuntimeSession): Promise<void> {
    for (let tail = session.permissionChangeTail; tail; tail = session.permissionChangeTail) {
      await tail.catch(() => undefined)
      if (session.permissionChangeTail === tail) return
    }
  }

  /**
   * What `start` hands the agent, held to the caller's limit: checked as its
   * events are first asked for, immediately before `start` runs, with nothing
   * awaited in between. Refused, the agent is handed nothing, and `held`
   * says why.
   */
  private async *handOff(
    session: RuntimeSession,
    held: HeldToLimit | undefined,
    start: () => ConversationProviderEventStream,
  ): AsyncIterable<ConversationEvent> {
    const beyond = held ? beyondLimit(session, held) : null
    if (held && beyond) {
      held.refused = beyond
      return
    }
    yield* await start()
  }

  /** The receipt line a turn command commits with the message that opens `turnId`. */
  private acceptTurn(command: CommandInFlight | undefined, turnId: string): ConversationLogRecord[] {
    if (!command) return []
    return [
      receiptRecord(command.id, this.now(), {
        ...(command.fingerprint ? { fingerprint: command.fingerprint } : {}),
        turnId,
      }),
    ]
  }

  /**
   * A repeat of a command the log has a receipt for. A turn command whose
   * answer was never written was running its turn when the process that ran
   * it stopped: its message is in the chat, and reopening the chat closed the
   * turn, so it is answered as sent.
   */
  private answerFromReceipt(
    session: RuntimeSession,
    receipt: ConversationCommandReceipt,
  ): ConversationSessionActionResult {
    const answer = receipt.answer ?? { ok: true }
    if (!answer.ok) return { ...answer }
    return { ok: true, session: this.toSummary(session), ...(answer.notice ? { notice: answer.notice } : {}) }
  }

  /** Receipts the log has just taken, folded into the chat's receipts if they have been read this run. */
  private noteReceipts(path: string, records: ConversationLogRecord[]): void {
    const loaded = this.receipts.get(path)
    if (!loaded) return
    void loaded.then(
      (receipts) => {
        for (const record of records) foldReceiptRecord(receipts, record)
      },
      () => undefined,
    )
  }

  /**
   * One chat's receipts, folded from its log once per run. A failed read is
   * not remembered, so the next command tries again instead of every command
   * failing until restart. Read after the writes queued for the log have
   * landed, so a receipt still in a batch is not missed.
   */
  private loadReceipts(root: string, path: string): Promise<Map<string, ConversationCommandReceipt>> {
    const cached = this.receipts.get(path)
    if (cached) return cached
    const loading = this.eventLog.flush(path).then(() => readConversationReceipts(this.history, root, path))
    this.receipts.set(path, loading)
    loading.catch(() => {
      if (this.receipts.get(path) === loading) this.receipts.delete(path)
    })
    return loading
  }

  // Stateful adapters surface approvals mid-stream (the provider turn blocks
  // inside a permission callback while its event stream stays open), so the
  // pending-request cursor has to follow the events rather than the
  // end-of-stream summary that stateless turns use.
  private trackStatefulSessionEvent(session: RuntimeSession, event: ConversationEvent): void {
    if (!session.stateful || isOpenQuestion(event) || session.openQuestions.has(String(event.payload?.requestId)))
      return
    if (event.type === 'approval_requested') {
      const requestId = typeof event.payload?.requestId === 'string' ? event.payload.requestId : null
      if (requestId) {
        session.pendingApprovalRequestIds.add(requestId)
        session.pendingRequestId = requestId
        session.status = 'awaiting_approval'
        session.updatedAt = this.now()
      }
    } else if (event.type === 'approval_resolved') {
      const requestId = typeof event.payload?.requestId === 'string' ? event.payload.requestId : null
      if (requestId) {
        session.pendingApprovalRequestIds.delete(requestId)
        session.answeredApprovals.delete(requestId)
      }
      const remaining = Array.from(session.pendingApprovalRequestIds)
      if (remaining.length > 0) {
        session.pendingRequestId = remaining[remaining.length - 1]
        session.status = 'awaiting_approval'
      } else {
        session.pendingRequestId = session.turnLockRequestId
        if (session.status === 'awaiting_approval') session.status = 'active'
      }
      session.updatedAt = this.now()
    } else if (event.type === 'turn_failed' || (event.type === 'turn_completed' && event.payload?.steered !== true)) {
      session.pendingApprovalRequestIds.clear()
      session.answeredApprovals.clear()
    }
  }

  // The session-scoped continuation channel: a stateful adapter pushes events
  // here when its child resumes after a `result` with no open sendTurn (e.g. a
  // background subagent completed and the model issued another tool call). Runs
  // outside any sendTurn IPC, so the composer stays free to end the prior turn.
  // Serialized through session.continuationTail to keep persistence ordered.
  private enqueueContinuationEvent(session: RuntimeSession, event: ConversationEvent): void {
    session.continuationTail = session.continuationTail
      .catch(() => undefined)
      .then(() => this.processContinuationEvent(session, event))
      .catch(async (error) => {
        await this.failTurn(session, error)
      })
  }

  private async processContinuationEvent(session: RuntimeSession, event: ConversationEvent): Promise<void> {
    if (session.status === 'stopped') return
    const streamTurnId = typeof event.payload?.turnId === 'string' ? event.payload.turnId : null
    // A steer may have moved the continuation on to a later turn; its events
    // are that turn's (emitNow restamps them).
    const continuing = streamTurnId && session.providerTurn?.streamTurnId === streamTurnId ? session.providerTurn : null
    const turnId = continuing ? continuing.turnId : streamTurnId
    if (turnId && session.canceledTurnIds.has(turnId)) return
    // First sight of a continuation turn: open a mirror in session state so its
    // events survive suppression and its approvals track through the normal
    // pendingRequestId path. A concurrently-completing sendTurn will see its own
    // turnId no longer active and skip its post-loop reset, so this stands.
    if (event.type === 'turn_started' && turnId && turnId !== session.activeTurnId) {
      // A turn the agent starts the moment the one before it ended (Codex
      // carrying on toward its goal) names that turn. When that is a send
      // still letting go of the session, its end is already on the way: the
      // new turn waits for it, rather than being taken for a race it lost.
      const follows = typeof event.payload?.follows === 'string' ? event.payload.follows : null
      const before = session.providerTurn
      if (
        follows &&
        before &&
        !before.continuation &&
        // By the turn it was sent as: a steer has moved the chat on to a later
        // one, which the provider knows by the first one's id.
        session.activeTurnId === before.turnId &&
        before.streamTurnId === follows
      ) {
        await before.ended
        const current = this.sessions.get(session.sessionId)
        if (current !== session || current.status === 'stopped') return
      }
      // A live turn owns the session. The continuation raced a send that the
      // busy guard could not see yet (the channel is serialized off the send
      // path), and the adapter has since taken the turn over — so this mirror
      // would only blank the live turn by suppressing every event it has left.
      if (isSessionBusy(session)) return
      session.activeTurnId = turnId
      session.activeTurnAbort = null
      session.turnLockRequestId = null
      session.pendingRequestId = null
      session.pendingApprovalRequestIds.clear()
      session.status = 'active'
      session.checkpointTurnSeq = null
      session.checkpointCapture = null
      session.checkpointCaptured = false
      session.updatedAt = this.now()
      session.turnStartedAt = session.updatedAt
      // The same stretch of work, if the chat is still in one: what woke it
      // was its own background agent or monitor, not the person.
      this.openWorkingStretch(session, session.turnStartedAt, false)
      // Only a live child carries on by itself.
      session.resting = undefined
      // From here a steer can join it, as it joins a send's turn.
      session.providerTurn = openProviderTurn(turnId, true)
      // Listed before its start is written, as a send's turn is; the agent
      // already began it, so a list that cannot be written does not stop it.
      await this.outbox.open(session).catch(() => undefined)
    }
    await this.emit(session, event, streamTurnId ? { turnId: streamTurnId } : {})
    // Looked up again: a steer can have landed while the event waited its turn to be written.
    const stream = streamTurnId && session.providerTurn?.streamTurnId === streamTurnId ? session.providerTurn : null
    const ownTurnId = stream ? stream.turnId : streamTurnId
    const ends = event.type === 'turn_completed' || event.type === 'turn_failed'
    if (ends && stream) this.closeContinuation(session)
    if (ownTurnId && session.activeTurnId === ownTurnId && ends) {
      session.activeTurnId = null
      session.activeTurnAbort = null
      session.turnLockRequestId = null
      session.pendingRequestId = null
      session.pendingApprovalRequestIds.clear()
      session.status = event.type === 'turn_completed' ? 'ready' : 'failed'
      session.updatedAt = this.now()
      this.noteSettled(session)
    }
  }

  private shouldSuppressEvent(
    session: RuntimeSession,
    event: ConversationEvent,
    options: { turnId?: string; allowCanceledTurnId?: string | null },
  ): boolean {
    const eventTurnId =
      event.payload && typeof event.payload.turnId === 'string' ? event.payload.turnId : options.turnId
    if (!eventTurnId) return false
    if (eventTurnId === options.allowCanceledTurnId) return false
    if (session.status === 'stopped') return true
    if (session.canceledTurnIds.has(eventTurnId)) return true
    return session.activeTurnId !== eventTurnId
  }

  /**
   * Marks a step that is starting as the knowledge base's, where it is: a read
   * of files inside its folder, or a call to its MCP server. Read against the
   * folder the agent runs in and this machine's home, as the agent named it.
   * A step reported again (its input filled in) is marked again.
   */
  private markKnowledgeStep(session: RuntimeSession, event: ConversationEvent): void {
    const payload = event.payload ?? {}
    const step = classifyKnowledgeStep(
      {
        name: String(payload.name ?? payload.tool ?? ''),
        kind: payload.kind as import('../shared/conversation-runtime').ConversationToolKind | undefined,
        input: payload.input as ConversationJsonValue | undefined,
        ...(typeof payload.serverName === 'string' ? { serverName: payload.serverName } : {}),
      },
      session.knowledge!,
      { cwd: session.workspaceRoot, home: homedir() },
    )
    if (step) event.payload = { ...payload, knowledge: step }
  }

  private eventForSession(
    session: RuntimeSession,
    type: ConversationEvent['type'],
    payload?: Record<string, unknown>,
  ): ConversationEvent {
    return {
      id: '',
      sessionId: session.sessionId,
      workspaceId: session.workspaceId,
      agentId: session.agentId,
      providerId: session.providerId,
      modelId: session.modelId,
      type,
      createdAt: 0,
      payload,
    }
  }

  private applyTurnState(session: RuntimeSession, emitted: EmittedSummary, requestId: string): void {
    // A terminal event always wins: a dead turn cannot keep an approval
    // pending (e.g. the provider child crashed while a card was up — leaving
    // the session in awaiting_approval would wedge it forever, since the
    // adapter-side permission no longer exists to resolve).
    const { failed, completed } = emitted
    if (failed || completed) {
      session.pendingRequestId = null
      session.pendingApprovalRequestIds.clear()
      session.status = failed ? 'failed' : 'ready'
      session.activeTurnId = null
      session.turnLockRequestId = null
      session.updatedAt = this.now()
      return
    }
    // An approval is pending at end-of-stream only when a request was never
    // resolved. Stateless turns end their stream at the request; stateful
    // turns resolve requests mid-stream and keep going.
    if (emitted.approvalsRequested > emitted.approvalsResolved) {
      session.pendingRequestId = session.stateful ? session.pendingRequestId : requestId
      session.status = 'awaiting_approval'
    } else {
      session.pendingRequestId = null
      session.status = 'active'
    }
    session.updatedAt = this.now()
  }

  private persistEvent(
    session: RuntimeSession,
    event: ConversationEvent,
    records?: ConversationLogRecord[],
  ): Promise<ConversationAppendOutcome> {
    return this.eventLog.append(
      this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId),
      redactEvent(event),
      session.workspaceRoot,
      records,
    )
  }

  private toolDetailPath(input: ConversationToolDetailInput): string {
    return workspaceStorePath(
      input.workspaceRoot,
      'conversations',
      safeSegment(input.workspaceId),
      `${safeSegment(input.agentId)}.tools`,
      `${safeSegment(input.toolUseId)}.json`,
    )
  }

  async getToolDetail(input: ConversationToolDetailInput): Promise<ConversationToolDetailResult> {
    if (
      !input.workspaceRoot?.trim() ||
      !input.workspaceId?.trim() ||
      !input.agentId?.trim() ||
      !input.toolUseId?.trim()
    ) {
      return { ok: false, code: 'invalid_input', message: copy.main.conversationRuntime.conversationAndToolIdentityAre }
    }
    const path = this.toolDetailPath(input)
    // A detail asked for mid-stream includes every chunk published so far,
    // and the newest output, which may still be waiting out its write's window.
    await this.toolStreams.get(path)?.settled()
    await this.toolDetailWrites.flush(path)
    return this.toolDetailStore.read(input.workspaceRoot, path)
  }

  /**
   * One event as the chat's log stores it, by the sequence and id a wire sent
   * it under (`ConversationEventReadInput`): the whole of one that crossed
   * cut to fit. Events still waiting in the log's buffer are written first.
   */
  async readConversationEvent(input: ConversationEventReadInput): Promise<ConversationEventReadResult> {
    if (
      !input.workspaceRoot?.trim() ||
      !input.workspaceId?.trim() ||
      !input.agentId?.trim() ||
      !Number.isSafeInteger(input.seq) ||
      input.seq < 1 ||
      typeof input.id !== 'string' ||
      !input.id
    )
      return {
        ok: false,
        code: 'invalid_input',
        message: copy.main.conversationRuntime.conversationAndEventIdentityAre,
      }
    const path = this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId)
    try {
      await this.eventLog.flush(path)
      const event = await this.transcripts.eventAt(input.workspaceRoot, path, input.seq, input.id)
      return event
        ? { ok: true, event }
        : { ok: false, code: 'not_found', message: copy.main.conversationRuntime.thisChatHasNoSuch }
    } catch (error) {
      return {
        ok: false,
        code: 'unavailable',
        message:
          error instanceof Error ? error.message : copy.main.conversationRuntime.conversationTranscriptIsUnavailable,
      }
    }
  }

  /**
   * The tool call a transcript recorded under one id, as its newest
   * `tool_started` says: a step can be announced again once more is known (a
   * generated picture's path arrives with its completion), and the last word
   * is the one that stands. Null when the transcript has no such call.
   */
  async findToolCall(input: ConversationToolDetailInput): Promise<{
    name: string
    kind: unknown
    input: ConversationJsonValue | undefined
    /** How the step ended, as its newest `tool_output` says; absent while it has not. */
    status?: ConversationToolStatus
    /**
     * Whether the step has ended at all (any `tool_output`, with a status or
     * from before steps carried one). Absent from a backend older than this.
     */
    ended?: boolean
    /** Where the pictures it returned were kept, as its newest `tool_output` names them. */
    images?: string[]
  } | null> {
    if (
      !input.workspaceRoot?.trim() ||
      !input.workspaceId?.trim() ||
      !input.agentId?.trim() ||
      !input.toolUseId?.trim()
    )
      return null
    const path = this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId)
    try {
      await this.eventLog.flush(path)
      // Found however far back it lies, by the log's type index.
      const started = await this.history.findTool(path, input.workspaceRoot, 'tool_started', input.toolUseId)
      const event = started ? (JSON.parse(started) as ConversationEvent) : undefined
      if (!event?.payload) return null
      const name = event.payload.name ?? event.payload.tool
      // A step announces itself before it is approved, so its end is read as
      // well: a declined read showed nothing, and must not serve its file.
      const ended = await this.history.findTool(path, input.workspaceRoot, 'tool_output', input.toolUseId)
      const output = ended ? (JSON.parse(ended) as ConversationEvent) : undefined
      const status = output?.payload?.status
      const images: unknown = output?.payload?.images
      return {
        name: typeof name === 'string' ? name : '',
        kind: event.payload.kind,
        input: event.payload.input as ConversationJsonValue | undefined,
        ...(status === 'ok' || status === 'error' || status === 'declined' || status === 'stopped' ? { status } : {}),
        ended: output !== null && output !== undefined,
        ...(Array.isArray(images) ? { images: images.map(String) } : {}),
      }
    } catch {
      return null
    }
  }

  /** The bytes of an image a turn carried, by the reference its `user_message` recorded. */
  readAttachment(ref: unknown): Promise<ConversationAttachmentResult> {
    return this.attachmentStore.read(ref)
  }

  /** A proposed plan as a file the workspace pane can open (conversation-plan-store). */
  planDocument(input: ConversationPlanDocumentInput): Promise<ConversationPlanDocumentResult> {
    return this.planStore.document(input)
  }

  /** Explicit deletion removes the paired detail store as well as the transcript. */
  async listThreads(input: ConversationWorkspaceKey) {
    // The index flushes each transcript of the workspace before it reads it,
    // so chats in other workspaces keep their write batches.
    try {
      return { ok: true as const, threads: await this.threadIndex.list(input) }
    } catch (error) {
      return { ok: false as const, message: String(error) }
    }
  }

  async searchThreads(
    input: ConversationSearchInput,
    options: { signal?: AbortSignal; onBatch?: (hits: ConversationSearchHit[]) => void } = {},
  ) {
    try {
      return { ok: true as const, hits: await this.threadIndex.search(input, options) }
    } catch (error) {
      return { ok: false as const, message: String(error) }
    }
  }

  async renameThread(input: ConversationRenameInput, titleSource: 'user' | 'generated' = 'user') {
    if (this.deletingTranscripts.has(this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId)))
      return { ok: false as const, message: copy.main.conversationRuntime.conversationIsBeingDeleted }
    const title = input.title.trim().slice(0, 200)
    if (!title) return { ok: false as const, message: copy.main.conversationRuntime.aConversationTitleIsRequired }
    try {
      const threads = await this.threadIndex.list(input)
      const thread = threads.find((entry) => entry.agentId === input.agentId)
      if (!thread) return { ok: false as const, message: copy.main.conversationRuntime.conversationWasNotFound }
      if (titleSource === 'generated' && thread.titleSource === 'user') return { ok: true as const }
      const path = this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId)
      const pending = (this.emissionTails.get(path) ?? Promise.resolve())
        .catch(() => undefined)
        .then(async () => {
          const previous = (await this.transcripts.tail(input.workspaceRoot, path, { events: 1 })).at(-1)
          if (!previous) throw new Error(copy.main.conversationRuntime.conversationWasNotFound)
          // The source event is authoritative even if another rename raced the index lookup.
          if (
            titleSource === 'generated' &&
            (await this.transcripts.findLast(
              input.workspaceRoot,
              path,
              (event) => event.payload?.titleSource === 'user',
            ))
          )
            return
          const event: ConversationEvent = {
            ...previous,
            id: `conv_evt_${this.eventEpoch}_${++this.eventSequence}`,
            seq: Math.max(this.sequences.get(path) ?? 0, previous.seq ?? 0) + 1,
            createdAt: this.now(),
            type: 'session_updated',
            payload: { conversationTitle: title, titleSource },
          }
          this.sequences.set(path, event.seq!)
          await this.commitOrThrow(input.workspaceRoot, path, event)
        })
      this.emissionTails.set(path, pending)
      await pending
      await this.threadIndex.refresh(input)
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: String(error) }
    }
  }

  async deleteTranscript(input: ConversationTranscriptInput): Promise<ConversationTranscriptResult> {
    if (!input.workspaceRoot?.trim() || !input.workspaceId?.trim() || !input.agentId?.trim())
      return { ok: false, message: copy.main.conversationRuntime.conversationIdentityIsRequired }
    const path = this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId)
    const fileScope = await this.checkpoints.fileScope(input.workspaceRoot)
    // A start or revert of this chat still waiting for its folder gives way.
    const { start, revert } = this.abandonChatStarts(path)
    if (this.revertingScopes.has(fileScope) && !revert)
      return { ok: false, message: copy.main.conversationRuntime.workspaceFilesAreBeingReverted }
    if (this.deletingTranscripts.has(path) || (this.startingTranscripts.has(path) && !start))
      return { ok: false, message: copy.main.conversationRuntime.conversationLifecycleOperationIs }
    const matching = Array.from(this.sessions.values()).filter(
      (session) =>
        session.workspaceRoot === input.workspaceRoot &&
        session.workspaceId === input.workspaceId &&
        session.agentId === input.agentId,
    )
    if (matching.some((session) => isSessionBusy(session) || session.status === 'starting'))
      return { ok: false, message: copy.main.conversationRuntime.stopTheActiveConversationTurn }
    this.deletingTranscripts.add(path)
    try {
      for (const session of matching)
        if (session.status !== 'stopped') await this.stopSessionNow({ sessionId: session.sessionId })
      await this.emissionTails.get(path)
      for (const session of matching) await session.continuationTail
      await this.threadIndex.delete(input)
      await this.checkpoints.deleteConversation(input)
      await this.attachmentStore.deleteConversation(input)
      await this.planStore.deleteConversation(input)
      await this.deleteHandoffFiles(input)
      this.receipts.delete(path)
      this.sequences.delete(path)
      this.unclosedLogs.delete(path)
      this.emissionTails.delete(path)
      this.forkedMcpServers.delete(path)
      for (const session of matching) this.sessions.delete(session.sessionId)
      return { ok: true, events: [] }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    } finally {
      this.deletingTranscripts.delete(path)
    }
  }

  /**
   * Store a tool event's full input or output in its detail file and leave the
   * transcript event a bounded preview. Partial output never blocks the
   * emission queue on the detail file: appended text goes to the tool's output
   * file and replaced output is rewritten in the background, in order per
   * tool. The final output waits for all of it, so a finished tool's detail is
   * complete by the time its event is published.
   */
  private async prepareToolEvent(session: RuntimeSession, event: ConversationEvent): Promise<ConversationEvent> {
    if (event.type !== 'tool_started' && event.type !== 'tool_output') return event
    const payload = redactToolPayload(event.payload)
    const toolUseId =
      typeof payload.toolUseId === 'string'
        ? payload.toolUseId
        : typeof payload.toolCallId === 'string'
          ? payload.toolCallId
          : undefined
    const append = payload.outputMode === 'append'
    delete payload.outputMode
    if (!toolUseId) return { ...event, payload }
    payload.toolUseId = toolUseId
    const path = this.toolDetailPath({ ...session, toolUseId })
    if (event.type === 'tool_started') {
      // A step announced again mid-stream reads the output it has so far.
      await this.toolDetailWrites.flush(path)
      const previous = await this.toolDetailStore.read(session.workspaceRoot, path)
      const detail: ConversationToolDetail = previous.ok
        ? previous.detail
        : { input: {}, output: '', status: 'ok', clipped: false }
      const name =
        typeof payload.name === 'string' ? payload.name : typeof payload.tool === 'string' ? payload.tool : ''
      payload.name = name
      payload.kind = payload.kind ?? inferConversationToolKind(name)
      detail.input = (payload.input ?? {}) as ConversationJsonValue
      if (Buffer.byteLength(JSON.stringify(detail.input)) > 64 * 1024) {
        payload.input = {}
        payload.inputTruncated = true
      }
      this.toolDetails.set(path, detail)
      session.toolDetailPaths.add(path)
      await this.toolDetailWrites.queue(session.workspaceRoot, path, detail)
      return { ...event, payload }
    }

    const partial = payload.partial === true
    const output = (payload.output ?? payload.preview ?? '') as ConversationJsonValue
    const text = typeof output === 'string' ? output : JSON.stringify(output)
    let stream = this.toolStreams.get(path)
    if (append && !stream) {
      stream = this.toolDetailStore.stream(path)
      this.toolStreams.set(path, stream)
      session.toolDetailPaths.add(path)
    }
    const mime = typeof payload.mime === 'string' ? payload.mime : undefined
    const binary = mime !== undefined && !/^(text\/|application\/(json|xml))/.test(mime)
    let totalBytes: number
    if (append) {
      stream!.append(text)
      payload.preview = binary ? '' : stream!.tail
      payload.truncated = binary || stream!.chars > TOOL_PREVIEW_CHARS
      totalBytes = stream!.totalBytes
    } else {
      // Output that streamed is read from its end, where the new lines are;
      // a one-shot result (a file read) from its beginning.
      const streamed = partial || stream !== undefined
      payload.preview = binary ? '' : streamed ? text.slice(-TOOL_PREVIEW_CHARS) : text.slice(0, TOOL_PREVIEW_CHARS)
      payload.truncated = binary || text.length > TOOL_PREVIEW_CHARS
      totalBytes = Buffer.byteLength(text)
    }
    if (typeof payload.totalBytes === 'number') totalBytes = Math.max(totalBytes, payload.totalBytes)
    const status =
      payload.status === 'declined' || payload.status === 'stopped' || payload.status === 'error'
        ? payload.status
        : payload.isError
          ? 'error'
          : 'ok'
    payload.output = payload.preview
    // The end of a step whose stream closed with the turn it outlived, with
    // nothing new to say: the row keeps the preview it has.
    if (append && !partial && stream!.chars === 0) {
      delete payload.output
      delete payload.preview
      delete payload.truncated
    }
    payload.totalBytes = totalBytes
    payload.status = status

    if (partial && append) return { ...event, payload }
    const known = this.toolDetails.get(path)
    const detail: ConversationToolDetail = known ?? {
      input: {},
      output: '',
      status: 'ok' as const,
      clipped: false,
    }
    detail.status = status
    detail.totalBytes = totalBytes
    if (payload.clipped === true) detail.clipped = true
    if (typeof payload.exitCode === 'number') detail.exitCode = payload.exitCode
    if (mime !== undefined) detail.mime = mime
    if (append) detail.output = ''
    else detail.output = binary ? '' : output
    if (partial) {
      // Replaced output mid-stream: the latest version, written behind the queue.
      this.toolDetails.set(path, detail)
      // The cached detail itself: a later write serializes the latest output,
      // and an input merged from disk by the first write stays for the rest.
      // Updates close together share one write (`coalesce`).
      void this.toolDetailWrites.queue(session.workspaceRoot, path, detail, { mergeInput: !known, coalesce: true })
      return { ...event, payload }
    }
    this.toolDetails.delete(path)
    this.toolStreams.delete(path)
    if (stream) {
      await stream.finish()
      if (stream.clipped) detail.clipped = true
      // A final output that carries everything supersedes what streamed.
      if (!append) await this.toolDetailStore.removeOutput(path).catch(() => undefined)
    }
    await this.toolDetailWrites.queue(session.workspaceRoot, path, detail, { mergeInput: !known })
    session.toolDetailPaths.delete(path)
    return { ...event, payload }
  }

  /** Close the output files of tools a turn left unfinished. */
  /**
   * Hold a running tool's preview back when one went out less than the
   * preview interval ago, keeping only the latest for when it has passed; drop
   * one that shows nothing new. True when the event is not to be emitted now.
   * A final output ends the tool's throttle and always goes out.
   */
  private holdToolPreview(session: RuntimeSession, event: ConversationEvent, options: EmitOptions): boolean {
    const toolUseId = event.type === 'tool_output' ? event.payload?.toolUseId : undefined
    if (typeof toolUseId !== 'string') return false
    const key = `${session.sessionId}\0${toolUseId}`
    const throttle = this.toolPreviews.get(key)
    if (event.payload?.partial !== true) {
      if (throttle?.timer) clearTimeout(throttle.timer)
      this.toolPreviews.delete(key)
      return false
    }
    const shown = `${String(event.payload.totalBytes ?? '')}:${String(event.payload.preview ?? '')}`
    const now = Date.now()
    if (!throttle) {
      this.toolPreviews.set(key, { session, sentAt: now, shown, held: null, timer: null })
      return false
    }
    if (shown === throttle.shown) {
      throttle.held = null
      return true
    }
    const wait = throttle.sentAt + this.toolPreviewIntervalMs - now
    if (wait <= 0 && !throttle.timer) {
      throttle.sentAt = now
      throttle.shown = shown
      return false
    }
    throttle.held = { event, options }
    if (!throttle.timer) {
      throttle.timer = setTimeout(() => this.releaseToolPreview(key), Math.max(0, wait))
      throttle.timer.unref?.()
    }
    return true
  }

  private releaseToolPreview(key: string): void {
    const throttle = this.toolPreviews.get(key)
    if (!throttle) return
    throttle.timer = null
    if (throttle.session.status === 'stopped') {
      this.toolPreviews.delete(key)
      return
    }
    if (!throttle.held) return
    // Decide in the emission queue, not here: the tool's final output may
    // already be queued ahead of this preview, and a preview released after
    // it would show stale output over the finished tool.
    const session = throttle.session
    const path = this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)
    const release = (this.emissionTails.get(path) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => {
        const held = throttle.held
        if (this.toolPreviews.get(key) !== throttle || !held || session.status === 'stopped') return null
        throttle.held = null
        throttle.sentAt = Date.now()
        throttle.shown = `${String(held.event.payload?.totalBytes ?? '')}:${String(held.event.payload?.preview ?? '')}`
        return this.emitNow(session, held.event, { ...held.options, prepared: true })
      })
    this.emissionTails.set(path, release)
    this.runInBackground(release)
  }

  /** Emit a session's waiting previews now, from inside the emission queue, and end their throttles. */
  private async flushToolPreviews(session: RuntimeSession): Promise<void> {
    for (const [key, throttle] of Array.from(this.toolPreviews)) {
      if (throttle.session !== session) continue
      if (throttle.timer) clearTimeout(throttle.timer)
      this.toolPreviews.delete(key)
      if (throttle.held) await this.emitNow(session, throttle.held.event, { ...throttle.held.options, prepared: true })
    }
  }

  private dropToolPreviews(): void {
    for (const throttle of this.toolPreviews.values()) if (throttle.timer) clearTimeout(throttle.timer)
    this.toolPreviews.clear()
  }

  private async closeToolStreams(session: RuntimeSession): Promise<void> {
    for (const path of Array.from(session.toolDetailPaths)) {
      const stream = this.toolStreams.get(path)
      this.toolStreams.delete(path)
      this.toolDetails.delete(path)
      session.toolDetailPaths.delete(path)
      await stream?.finish().catch(() => undefined)
      await this.toolDetailWrites.flush(path)
    }
  }

  private transcriptPath(workspaceRoot: string, workspaceId: string, agentId: string): string {
    return workspaceStorePath(workspaceRoot, 'conversations', safeSegment(workspaceId), `${safeSegment(agentId)}.jsonl`)
  }

  // Replay the persisted transcript for one agent, bounded to the most recent
  // events so a long-lived chat cannot flood the renderer. `all` lifts the
  // event count but not the byte budget: a transcript longer than that comes
  // back as its newest part rather than as an error.
  async readTranscript(
    input: ConversationTranscriptInput,
    options: { all?: boolean; closeOpenTurns?: boolean; maxBytes?: number } = {},
  ): Promise<ConversationTranscriptResult> {
    if (!input.workspaceRoot?.trim() || !input.workspaceId?.trim() || !input.agentId?.trim()) {
      return { ok: false, message: copy.main.conversationRuntime.conversationTranscriptRequestIs }
    }
    const filePath = this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId)
    // Buffered deltas first, so a reload mid-stream sees everything emitted.
    await this.eventLog.flush(filePath)
    let bounded: ConversationEvent[]
    try {
      // A merged run of deltas as one event, as it was published live.
      bounded = await this.transcripts.tail(input.workspaceRoot, filePath, {
        events: options.all ? undefined : MAX_TRANSCRIPT_REPLAY_EVENTS,
        bytes: options.maxBytes,
        compact: true,
      })
    } catch (error) {
      return {
        ok: false,
        message:
          error instanceof Error ? error.message : copy.main.conversationRuntime.conversationTranscriptIsUnavailable,
      }
    }
    const live = Array.from(this.sessions.values()).some(
      (session) =>
        session.workspaceRoot === input.workspaceRoot &&
        session.workspaceId === input.workspaceId &&
        session.agentId === input.agentId &&
        session.status !== 'stopped',
    )
    return {
      ok: true,
      events: [
        ...bounded,
        ...(options.closeOpenTurns !== false && !live ? syntheticTurnClosures(bounded, bounded.at(-1)?.seq ?? 0) : []),
      ],
    }
  }

  /**
   * The end of a chat as stored, bounded like a page (a model's context holds
   * far less than a long transcript): what a session's excerpts, and the
   * history a provider replays, are rebuilt from. Merged deltas stay merged;
   * both only fold their text. Null when the transcript cannot be read.
   */
  private async readRecentTranscript(input: ConversationTranscriptInput): Promise<ConversationEvent[] | null> {
    const path = this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId)
    await this.eventLog.flush(path)
    try {
      return await this.transcripts.tail(input.workspaceRoot, path, {
        bytes: this.transcriptLimits.pageBytes,
        compact: true,
      })
    } catch {
      return null
    }
  }

  private async readHistory(session: RuntimeSession, options?: { recap?: boolean }): Promise<ConversationMessage[]> {
    const standing = await this.readStanding(session).catch(() => null)
    return completedHistory(standing?.events ?? [], options)
  }

  /** The end of a chat without what a rewind took out of it, or what stands before `beforeSeq`, bounded like a page. */
  private async readStanding(key: ConversationTranscriptInput, beforeSeq?: number) {
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    await this.eventLog.flush(path)
    return this.transcripts.standing(key.workspaceRoot, path, { bytes: this.transcriptLimits.pageBytes, beforeSeq })
  }

  /**
   * Let go of what this run keeps for a transcript between writes: its cached
   * page offsets and, once the writes queued for it have settled, the tail of
   * its emission queue, which holds its last event. With no live session left
   * on it, its command receipts go too; a later command reads them back from
   * disk. Its sequence number stays: a session starting on it may already
   * have read it.
   */
  private releaseTranscript(session: RuntimeSession): void {
    const path = this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)
    const tail = this.emissionTails.get(path)
    this.runInBackground(
      Promise.allSettled([tail, session.continuationTail]).then(() => {
        if (this.emissionTails.get(path) === tail) this.emissionTails.delete(path)
        if (this.liveSessionFor(path) === undefined && this.commandsPendingOn(path).length === 0)
          this.receipts.delete(path)
      }),
    )
  }

  /** The commands in flight on one chat's log. */
  private commandsPendingOn(path: string): Promise<ConversationSessionActionResult>[] {
    const prefix = commandKey(path, '')
    return [...this.pendingCommands].filter(([key]) => key.startsWith(prefix)).map(([, pending]) => pending)
  }

  /**
   * What the hover card over a chat shows, read from the transcript's two
   * ends: the first message with words, and the newest turn within a small
   * budget. The chat between is never read, however long it has run.
   */
  async readPeekTranscript(input: ConversationTranscriptInput): Promise<ConversationEvent[]> {
    const path = this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId)
    await this.eventLog.flush(path)
    const [first, latest] = await Promise.all([
      this.transcripts.findFirst(input.workspaceRoot, path, isWordedUserMessage),
      this.transcripts.lastTurn(input.workspaceRoot, path, PEEK_TURN_BYTES),
    ])
    return first && !latest.some((event) => event.id === first.id) ? [first, ...latest] : latest
  }

  /**
   * What a subscriber needs to join: the events after its cursor when the
   * cursor provably belongs to this log, otherwise a snapshot of the last
   * turns. Only published events are ever on disk ahead of a reader, so
   * nothing read here can be missing from, or repeated by, the live stream a
   * subscriber attached before calling this.
   */
  async readConversationSync(
    key: ConversationTranscriptInput,
    input: { afterSeq?: number; generation?: string; turnLimit?: number },
  ): Promise<({ ok: true } & TranscriptSyncResult) | { ok: false; message: string }> {
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    try {
      const result = await this.transcripts.sync(key.workspaceRoot, path, input)
      return { ok: true, ...result }
    } catch (error) {
      return {
        ok: false,
        message:
          error instanceof Error ? error.message : copy.main.conversationRuntime.conversationTranscriptIsUnavailable,
      }
    }
  }

  async readConversationPage(
    key: ConversationTranscriptInput,
    beforeCursor: number,
    turnLimit?: number,
  ): Promise<ConversationPageResult> {
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    try {
      return { ok: true, page: await this.transcripts.before(key.workspaceRoot, path, beforeCursor, turnLimit) }
    } catch (error) {
      return {
        ok: false,
        message:
          error instanceof Error ? error.message : copy.main.conversationRuntime.conversationTranscriptIsUnavailable,
      }
    }
  }

  /**
   * Close every turn the last run left open, at start: the turns of the
   * chats the outbox lists, each ended in its log as interrupted
   * (`initializeSequence`), so a client waiting on a send, a schedule's run
   * and the chat list hear the end without anyone opening the chat. A chat
   * stays listed while its log cannot be written, for the next start.
   *
   * Answers the chats whose log had a turn left open, which this closed: the
   * turns that the last run stopped part way without anyone asking, which
   * Studio sends on again (usage-limits/resume.ts). Each says when its log's
   * last event before the close was written, so that a turn left open long
   * ago is not taken for recent work.
   */
  recoverInterruptedTurns(): Promise<Array<ConversationKey & { lastEventAt?: number }>> {
    // Waited for by a quit, so nothing is appended after the logs close.
    const recovering = this.recoverInterruptedTurnsNow()
    this.runInBackground(recovering)
    return recovering
  }

  private async recoverInterruptedTurnsNow(): Promise<Array<ConversationKey & { lastEventAt?: number }>> {
    const ended: Array<ConversationKey & { lastEventAt?: number }> = []
    this.closedAtRecovery = new Map()
    try {
      await this.closeTurnsLeftOpen(ended)
    } finally {
      this.closedAtRecovery = null
    }
    return ended
  }

  private async closeTurnsLeftOpen(ended: Array<ConversationKey & { lastEventAt?: number }>): Promise<void> {
    for (const chat of await this.outbox.pending()) {
      if (this.shutDown) return
      const path = this.transcriptPath(chat.workspaceRoot, chat.workspaceId, chat.agentId)
      if (this.liveSessionFor(path)) continue
      const closed = await this.initializeSequence(chat).catch((error: unknown) => {
        console.warn(
          '[conversation-runtime] a turn left open could not be closed:',
          error instanceof Error ? error.message : error,
        )
        return false
      })
      if (closed) await this.outbox.settle(chat)
      if (this.closedAtRecovery?.has(path)) {
        const lastEventAt = this.closedAtRecovery.get(path)
        ended.push({ ...chat, ...(lastEventAt !== undefined ? { lastEventAt } : {}) })
      }
    }
  }

  async recoverTranscript(input: ConversationTranscriptInput): Promise<void> {
    if (this.deletingTranscripts.has(this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId)))
      throw new Error(copy.main.conversationRuntime.conversationIsBeingDeleted)
    await this.initializeSequence(input)
  }

  /**
   * Take up a chat's log for this run: its last sequence number, and an end
   * written for any turn the last run left open, unless a session here is
   * running it. Whether the log now leaves no turn open that nothing runs.
   */
  private async initializeSequence(input: ConversationTranscriptInput): Promise<boolean> {
    const path = this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId)
    const existing = this.sequenceInitializations.get(path)
    if (existing) return existing
    const pending = this.initializeSequenceNow(input)
    this.sequenceInitializations.set(path, pending)
    try {
      return await pending
    } finally {
      if (this.sequenceInitializations.get(path) === pending) this.sequenceInitializations.delete(path)
    }
  }

  private async initializeSequenceNow(input: ConversationTranscriptInput): Promise<boolean> {
    const path = this.transcriptPath(input.workspaceRoot, input.workspaceId, input.agentId)
    const known = this.sequences.get(path)
    // Taken up already this run, unless a write it refused may have left a
    // turn open in it since (`lostCommit`).
    if (known !== undefined && !this.unclosedLogs.has(path)) return true
    await this.eventLog.flush(path)
    // Only the last turn can still be open, so the end of the log is all this
    // needs: its last sequence number and any turn it left unfinished.
    const sync = await this.transcripts.sync(input.workspaceRoot, path, { turnLimit: 1 })
    const live = Array.from(this.sessions.values()).some(
      (session) =>
        session.workspaceRoot === input.workspaceRoot &&
        session.workspaceId === input.workspaceId &&
        session.agentId === input.agentId &&
        session.status !== 'stopped',
    )
    const floor = Math.max(sync.head, known ?? 0)
    const closures = (sync.kind === 'snapshot' && !live ? syntheticTurnClosures(sync.page.events, floor) : []).map(
      (event) => ({ ...event, id: `conv_evt_${this.eventEpoch}_${++this.eventSequence}` }),
    )
    let closed = true
    for (const event of closures)
      closed =
        this.publish(
          event,
          await this.eventLog.append(path, event, input.workspaceRoot).catch(() => 'failed' as const),
        ) && closed
    if (closures.length > 0 && closed)
      this.closedAtRecovery?.set(path, sync.kind === 'snapshot' ? lastEventTime(sync.page.events) : undefined)
    if (closed && !live) this.unclosedLogs.delete(path)
    // A session here still running the log (one being stopped included) is
    // what ends its turn; this took up nothing it could close.
    if (live) closed = false
    this.sequences.set(path, closures.at(-1)?.seq ?? floor)
    // Expiry lists every thread in the workspace; opening a conversation must not wait on it.
    const expiredAt = this.checkpointsExpiredAt.get(input.workspaceRoot)
    if (expiredAt !== undefined && this.now() - expiredAt < CHECKPOINT_EXPIRY_INTERVAL_MS) return closed
    this.checkpointsExpiredAt.set(input.workspaceRoot, this.now())
    this.runInBackground(
      this.threadIndex
        .list(input)
        .catch(() => [])
        .then((threads) =>
          this.checkpoints.collectExpired(input.workspaceRoot, this.now(), [
            { key: input, updatedAt: this.now() },
            ...threads.map((thread) => ({ key: { ...input, agentId: thread.agentId }, updatedAt: thread.updatedAt })),
          ]),
        ),
    )
    return closed
  }

  /**
   * Checkpoints for a chat whose folder was not a repository when it started
   * and is one now (`git init` since): whether a chat keeps them was decided
   * once, at its start, so it would otherwise never offer Revert. Asked at
   * each turn's start only while the chat has none, and that is one
   * `rev-parse`; a chat that has them, or runs no tools, asks nothing. The
   * chat's file scope moves to the repository too, so a revert there counts
   * this chat among those sharing its files.
   */
  private async enableCheckpointsIfRepository(session: RuntimeSession): Promise<void> {
    if (!session.capabilities?.tools || session.capabilities.checkpoints) return
    if (!(await this.checkpoints.available(session.workspaceRoot))) return
    session.fileScope = await this.checkpoints.fileScope(session.workspaceRoot)
    await this.emit(session, this.eventForSession(session, 'session_updated', { capabilities: { checkpoints: true } }))
  }

  private async captureBeforeTool(session: RuntimeSession, name: string): Promise<void> {
    if (!session.capabilities?.checkpoints || !session.checkpointTurnSeq) return
    if (['file_read', 'search', 'list', 'web', 'todo'].includes(inferConversationToolKind(name))) return
    if (!session.checkpointCapture) {
      session.checkpointCapture = (async () => {
        const result = await this.checkpoints.capture(session, session.checkpointTurnSeq!, 'pre')
        session.checkpointCaptured = result.ok
        // Said nowhere in the chat (owner ruling 2026-10-01): a turn with no
        // checkpoint offers no Revert, so there is nothing for a notice to
        // explain, and the line came back on every session that had one.
        if (!result.ok && !result.skipped)
          console.warn(`[conversation-runtime] checkpoint before a tool failed: ${result.message}`)
      })()
    }
    await session.checkpointCapture
  }

  getTurnDiff(input: ConversationTurnDiffInput): Promise<ConversationTurnDiffResult> {
    return this.checkpoints.getTurnDiff(input)
  }
  getConversationDiff(input: ConversationDiffInput): Promise<ConversationDiffResult> {
    return this.checkpoints.getConversationDiff(input)
  }
  async listApprovalRules() {
    try {
      // The id and the folder are what a client names a rule by.
      const rules = (await this.approvalRules.list()).map((rule) => {
        const { id, workspaceRoot } = rule
        return { ...this.masked(rule), id, workspaceRoot }
      })
      return { ok: true as const, rules }
    } catch (error) {
      return {
        ok: false as const,
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.permissionRulesAreUnavailable,
      }
    }
  }
  async revokeApprovalRule(ruleId: string) {
    try {
      await this.approvalRules.revoke(ruleId)
      return { ok: true as const }
    } catch (error) {
      return {
        ok: false as const,
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.permissionRuleCouldNotBe2,
      }
    }
  }

  async revertToTurn(input: ConversationRevertInput): Promise<ConversationRevertResult> {
    const scope = await this.checkpoints.fileScope(input.key.workspaceRoot)
    const path = this.transcriptPath(input.key.workspaceRoot, input.key.workspaceId, input.key.agentId)
    if (this.revertingScopes.has(scope) || this.deletingTranscripts.has(path) || this.startingTranscripts.has(path))
      return { ok: false, message: copy.main.conversationRuntime.aWorkspaceLifecycleOperationIs }
    const sharingFiles = Array.from(this.sessions.values()).filter((session) => session.fileScope === scope)
    if (sharingFiles.some((session) => isSessionBusy(session) || session.status === 'starting'))
      return { ok: false, message: copy.main.conversationRuntime.stopTheRunningTurnBefore }
    this.revertingScopes.add(scope)
    let folderHold: WorktreeHold | null = null
    try {
      // The chat's children are stopped below, so nothing shows the folder as
      // live while its files are written: held for the whole revert, so the
      // pool and the cleanup leave it alone (worktree-leases.ts).
      const held = await this.holdChatFolder(
        chatWaitKey('revert', path),
        input.key.workspaceRoot,
        copy.main.conversationRuntime.itsChatIsRevertingFiles,
      )
      if ('busy' in held) return { ok: false, message: held.busy }
      folderHold = held
      await this.initializeSequence(input.key)
      // Idle native children may produce background continuations. Resume their
      // durable cursors on the next send after the file transaction has finished.
      for (const session of sharingFiles)
        this.getAdapterForProviderId(session.providerId)?.disposeChildProcess?.(session.sessionId, {
          reason: 'revert',
        })
      const result = await this.checkpoints.revert(input)
      if (result.ok && result.reverted) {
        const pending = (this.emissionTails.get(path) ?? Promise.resolve())
          .catch(() => undefined)
          .then(async () => {
            await this.eventLog.flush(path)
            const previous = (await this.transcripts.tail(input.key.workspaceRoot, path, { events: 1 })).at(-1)
            const event: ConversationEvent = {
              id: `conv_evt_${this.eventEpoch}_${++this.eventSequence}`,
              seq: (this.sequences.get(path) ?? 0) + 1,
              createdAt: this.now(),
              workspaceId: input.key.workspaceId,
              agentId: input.key.agentId,
              sessionId: previous?.sessionId ?? 'recovered',
              providerId: previous?.providerId ?? '',
              modelId: previous?.modelId ?? '',
              type: 'session_updated',
              payload: { revertedAfterSeq: input.turnSeq, undo: input.undo === true },
            }
            this.sequences.set(path, event.seq!)
            const outcome = await this.eventLog.append(path, event, input.key.workspaceRoot)
            for (const session of sharingFiles) {
              if (session.workspaceId === input.key.workspaceId && session.agentId === input.key.agentId)
                this.updateExcerpts(session, event)
            }
            this.publish(event, outcome)
          })
        this.emissionTails.set(path, pending)
        await pending
      }
      return result
    } finally {
      this.revertingScopes.delete(scope)
      folderHold?.release()
    }
  }

  /**
   * "Edit from here": take the conversation back to before the user message
   * at `turnSeq`. The provider forgets that message and every turn after it,
   * and a `session_updated` carrying `rewoundFromSeq` takes them out of the
   * transcript's view; the JSONL keeps them, as it keeps everything. Files
   * are not touched: a caller that wants them back reverts the turn's
   * checkpoint once this has succeeded. Gated on the adapter declaring `rewind`.
   * A message steered into a turn before the provider had a point within it
   * to go back to takes that turn's own message with it (findRewindTarget).
   */
  async rewindToTurn(input: ConversationRewindInput): Promise<ConversationRewindResult> {
    const { key, turnSeq } = input
    if (!key?.workspaceRoot?.trim() || !key.workspaceId?.trim() || !key.agentId?.trim())
      return { ok: false, message: copy.main.conversationRuntime.conversationIdentityIsRequired }
    if (!Number.isSafeInteger(turnSeq) || turnSeq < 1)
      return { ok: false, message: copy.main.conversationRuntime.theMessageToEditIs }
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    const scope = await this.checkpoints.fileScope(key.workspaceRoot)
    // A start or revert of this chat still waiting for its folder gives way.
    const abandoned = this.abandonChatStarts(path)
    if (
      (this.revertingScopes.has(scope) && !abandoned.revert) ||
      this.deletingTranscripts.has(path) ||
      (this.startingTranscripts.has(path) && !abandoned.start) ||
      this.rewindingTranscripts.has(path)
    )
      return { ok: false, message: copy.main.conversationRuntime.aWorkspaceLifecycleOperationIs }
    const live = Array.from(this.sessions.values()).filter(
      (session) =>
        session.workspaceRoot === key.workspaceRoot &&
        session.workspaceId === key.workspaceId &&
        session.agentId === key.agentId &&
        session.status !== 'stopped',
    )
    if (live.some((session) => isSessionBusy(session) || session.status === 'starting'))
      return { ok: false, message: copy.main.conversationRuntime.stopTheRunningTurnBefore2 }
    this.rewindingTranscripts.add(path)
    try {
      await this.initializeSequence(key)
      await this.eventLog.flush(path)
      // The agent that the chat is with now, which another may have been before.
      const current = live[0] ?? (await this.transcripts.tail(key.workspaceRoot, path, { events: 1 })).at(-1)
      const providerId = current?.providerId ?? ''
      const modelId = current?.modelId ?? ''
      const target = await this.findRewindTarget(key, turnSeq, providerId)
      if (!target.ok) return target
      const adapter = this.getAdapterForProviderId(providerId)
      if (target.moved) {
        if (adapter?.capabilities?.rewind !== true)
          return { ok: false, message: copy.main.conversationRuntime.thisAgentCannotGoBack }
        return await this.rewindPastMove(key, live, adapter, modelId, target)
      }
      const standing = adapter?.rewindsFromHistory ? await this.readStanding(key, target.fromSeq) : undefined
      const history = standing && completedHistory(standing.events)
      // More came before than could be read, and none of it is a whole turn:
      // the agent would go on knowing nothing of what stays on the screen.
      if (standing?.cut && !history?.length)
        return { ok: false, message: copy.main.conversationRuntime.theMessagesBeforeThisOne }
      if (target.uncharted && !history) return { ok: false, message: copy.main.conversationRuntime.thereIsNoRecordOf }
      if (!adapter?.rewind || adapter.capabilities?.rewind !== true)
        return { ok: false, message: copy.main.conversationRuntime.thisAgentCannotGoBack }
      // A live session drops its child now; without one, the next session
      // starts from the cursor the event below records.
      for (const session of live) {
        const rewound = await adapter.rewind({
          ...session,
          cursor: target.cursor,
          ...(target.handoffPath ? { handoffPath: target.handoffPath } : {}),
          ...(history ? { keptHistory: history } : {}),
        })
        if (!rewound.ok) return rewound
      }
      await this.commitMark(key, {
        sessionId: live[0]?.sessionId ?? target.event.sessionId,
        providerId,
        modelId,
        type: 'session_updated',
        // Also the resume cursor (readResumeCursor): no provider session
        // before the first turn, else the kept turn's end as a fork point.
        payload: {
          rewoundFromSeq: target.fromSeq,
          providerSessionId: target.cursor?.sessionId ?? null,
          ...(target.cursor?.at ? { providerResumeAt: target.cursor.at } : {}),
          // Back to the start of a handed-off session: its next message
          // points it at the file again.
          ...(target.handoffPath ? { handoffSeedOwed: target.handoffPath } : {}),
          // Whether the new session is owed the conversation, as a fork's
          // is: said either way, so that an older mark is not asked.
          ...(history ? { seedFromHistory: history.length > 0 } : {}),
        },
      })
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.theConversationCouldNotGo,
      }
    } finally {
      this.rewindingTranscripts.delete(path)
    }
  }

  /**
   * "Edit from here" back to where another agent had the chat, or to where it
   * moved. The agent it is with now has no session that ends there, so it
   * starts another, told what stays as it was told when the chat moved.
   */
  private async rewindPastMove(
    key: ConversationTranscriptInput,
    live: readonly RuntimeSession[],
    adapter: ConversationProviderAdapter,
    modelId: string,
    target: { event: ConversationEvent; fromSeq: number },
  ): Promise<ConversationRewindResult> {
    const kept = (await this.readStanding(key, target.fromSeq)).events
    const last = kept.at(-1)
    const from = last && { providerId: last.providerId, modelId: last.modelId }
    const engine = from && this.getAdapterForProviderId(from.providerId)?.displayName
    const file = await this.writeHandoffFile(key, kept, engine, from?.modelId ?? '', this.now(), { moved: true })
    if (this.hasOpenSubagents?.(key))
      return { ok: false, message: copy.main.conversationRuntime.anAgentOfThisChatStillWorksBeforeEdit }
    for (const session of live) {
      const stopped = await this.stopSessionNow({ sessionId: session.sessionId }, { chatGoesOn: true })
      if (!stopped.ok) return stopped
      this.sessions.delete(session.sessionId)
    }
    const mark = { sessionId: target.event.sessionId, providerId: adapter.id, modelId }
    await this.commitMark(key, {
      ...mark,
      type: 'session_updated',
      payload: { rewoundFromSeq: target.fromSeq, providerSessionId: null, seedFromHistory: false },
    })
    if (file)
      await this.commitMark(key, {
        ...mark,
        type: 'context_handed_off',
        payload: movePayload(file, from, adapter.displayName),
      })
    return { ok: true }
  }

  /**
   * Handoff: let the chat's provider session go and start the next one afresh,
   * pointed at a file of the conversation's messages, instead of compacting a
   * conversation whose cache has gone cold (re-reading it uncached costs as
   * much as the compaction saves). The file is written first, beside the
   * transcript in the project's store on the machine the agent runs on, so a
   * file that cannot be written leaves the chat as it was. Then the live
   * child goes, and a `context_handed_off` records the file: the resume
   * cursor of a session that does not exist yet, which the next message that
   * is not a command starts, carrying the pointer (readResumeCursor).
   *
   * The locks are a rewind's, and more: everything the chat still has
   * running lives in the child this ends, so an agent, a shell or a monitor
   * refuses it as a turn or a card does. Gated on the adapter's `handoff`.
   */
  async handoffConversation(input: ConversationHandoffInput): Promise<ConversationHandoffResult> {
    const { key } = input
    if (!key?.workspaceRoot?.trim() || !key.workspaceId?.trim() || !key.agentId?.trim())
      return { ok: false, message: copy.main.conversationRuntime.conversationIdentityIsRequired }
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    const scope = await this.checkpoints.fileScope(key.workspaceRoot)
    // A start or revert of this chat still waiting for its folder gives way.
    const abandoned = this.abandonChatStarts(path)
    if (
      (this.revertingScopes.has(scope) && !abandoned.revert) ||
      this.deletingTranscripts.has(path) ||
      (this.startingTranscripts.has(path) && !abandoned.start) ||
      this.rewindingTranscripts.has(path)
    )
      return { ok: false, message: copy.main.conversationRuntime.aWorkspaceLifecycleOperationIs }
    const live = Array.from(this.sessions.values()).filter(
      (session) =>
        session.workspaceRoot === key.workspaceRoot &&
        session.workspaceId === key.workspaceId &&
        session.agentId === key.agentId &&
        session.status !== 'stopped',
    )
    const refused = live.map(handoffRefusal).find((reason) => reason !== null)
    if (refused) return { ok: false, message: refused }
    this.rewindingTranscripts.add(path)
    try {
      await this.initializeSequence(key)
      await this.eventLog.flush(path)
      const stored = await this.transcripts.tail(key.workspaceRoot, path)
      const providerId = live[0]?.providerId ?? stored.at(-1)?.providerId ?? ''
      const modelId = live[0]?.modelId ?? stored.at(-1)?.modelId ?? ''
      const adapter = this.getAdapterForProviderId(providerId)
      if (!adapter?.handoff || adapter.capabilities?.handoff !== true)
        return { ok: false, message: copy.main.conversationRuntime.thisAgentCannotHandA }
      const cursor = await this.readResumeCursor(key.workspaceRoot, key.workspaceId, key.agentId, providerId)
      if (cursor?.handoffPath && !cursor.sessionId)
        return { ok: false, message: copy.main.conversationRuntime.thisChatIsHandedOff }
      const at = this.now()
      const file = await this.writeHandoffFile(key, stored, adapter.displayName, modelId, at)
      if (!file) return { ok: false, message: copy.main.conversationRuntime.thisChatHasNoMessages }
      // Only now, with the file on disk, does the session go.
      for (const session of live) {
        const handed = await adapter.handoff({ ...session, handoffPath: file })
        if (!handed.ok) return handed
      }
      const preTokens = handoffContextTokens(live[0], stored)
      const payload = {
        path: file,
        ...(preTokens !== undefined ? { preTokens } : {}),
        seedOwed: true,
        providerSessionId: null,
      }
      const session = live[0]
      if (session) {
        await this.emit(session, this.eventForSession(session, 'context_handed_off', payload))
      } else {
        await this.commitMark(key, {
          sessionId: stored.at(-1)?.sessionId ?? 'handed-off',
          providerId,
          modelId,
          type: 'context_handed_off',
          payload,
        })
      }
      return { ok: true, path: file }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.theConversationCouldNotBe2,
      }
    } finally {
      this.rewindingTranscripts.delete(path)
    }
  }

  /**
   * Move a chat to another agent. The transcript goes on as one chat, and the
   * new agent starts a session of its own, so this is a handoff whose
   * `context_handed_off` carries the new provider and model, with the one it
   * left as `from`: the new provider's cursor to no session, whose first
   * message carries what was said (readResumeCursor, startSessionNow). Nothing
   * is sent, or started, before the person's next message.
   *
   * A chat that moves again before any message went has not been anywhere:
   * the first move is taken back, and with it the line that showed it. Moved
   * back to the agent it had, it goes on in that agent's own session. Only a
   * line written here says so (`undo`): one that an edit or a fork wrote stands
   * where the old agent's session does not end.
   *
   * `permit` is asked once it is known whether the move is such an undo, and
   * answers what the next move's undo puts back, or why the chat stays.
   */
  async switchAgent(
    input: ConversationSwitchAgentInput,
    permit?: (undo: ConversationSwitchUndo | undefined, back: boolean) => ConversationSwitchUndo | string,
  ): Promise<ConversationSwitchAgentResult> {
    const { key, providerId, modelId } = input
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    const adapter = this.getAdapterForProviderId(providerId)
    if (adapter?.sessions !== 'stateful')
      return { ok: false, message: copy.main.conversationRuntime.conversationProviderIsUnavailable }
    const mode = this.heldChatMode?.({ workspaceId: key.workspaceId, agentId: key.agentId }) ?? input.mode
    if (!runsTurnMode(adapter.capabilities, mode))
      return { ok: false, message: copy.main.conversationRuntime.thisProviderDoesNotSupport(mode) }
    const scope = await this.checkpoints.fileScope(key.workspaceRoot)
    if (
      this.revertingScopes.has(scope) ||
      this.deletingTranscripts.has(path) ||
      this.startingTranscripts.has(path) ||
      this.rewindingTranscripts.has(path)
    )
      return { ok: false, message: copy.main.conversationRuntime.aWorkspaceLifecycleOperationIs }
    this.rewindingTranscripts.add(path)
    try {
      await this.initializeSequence(key)
      await this.eventLog.flush(path)
      const stored = await this.transcripts.tail(key.workspaceRoot, path, { compact: true })
      const live = this.liveSessionFor(path)
      // Read here, with nothing awaited before the session is let go.
      const refusal = () =>
        (live ? switchRefusal(live) : this.asksOpenQuestion(stored) ? switchWaits() : null) ??
        (this.hasOpenSubagents?.(key) ? copy.main.conversationRuntime.anAgentOfThisChatStillWorks : null)
      const refused = refusal()
      if (refused) return { ok: false, message: refused }
      const visible = withoutRewound(stored)
      const current = live ?? stored.at(-1)
      // The newest move, when no message has gone since.
      const unsent = visible.findLast((event) => event.type === 'user_message' || switchedFrom(event) !== undefined)
      const left = unsent && switchedFrom(unsent)
      const from = left ?? (current ? { providerId: current.providerId, modelId: current.modelId } : input.from)
      if (current?.providerId === providerId)
        return { ok: false, message: copy.main.conversationRuntime.thisChatIsWithThatAgent }
      const undo = unsent && switchUndo(unsent)
      const returns = undo !== undefined && left?.providerId === providerId
      // With nothing said yet there is no session to go on in, only the chat's settings to put back.
      const unspoken = returns && unsent?.type === 'session_updated'
      const resume =
        returns && !unspoken
          ? await this.readResumeCursor(key.workspaceRoot, key.workspaceId, key.agentId, providerId)
          : undefined
      const back = unspoken || resume?.sessionId !== undefined
      const permitted = permit?.(undo, back) ?? {}
      if (typeof permitted === 'string') return { ok: false, message: permitted }
      const file = back
        ? null
        : await this.writeHandoffFile(
            key,
            stored,
            from && this.getAdapterForProviderId(from.providerId)?.displayName,
            from?.modelId ?? '',
            this.now(),
            { moved: true },
          )
      if (live) {
        const refusedSince = refusal()
        if (refusedSince) return { ok: false, message: refusedSince }
        const stopped = await this.stopSessionNow({ sessionId: live.sessionId }, { chatGoesOn: true })
        if (!stopped.ok) return stopped
      }
      // A stopped session is listed with the preset it ran at, which is not the new agent's.
      for (const session of [...this.sessions.values()])
        if (this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId) === path)
          this.sessions.delete(session.sessionId)
      const mark = { sessionId: current?.sessionId ?? 'handed-off', providerId, modelId }
      if (left || !file)
        await this.commitMark(key, {
          ...mark,
          type: 'session_updated',
          payload: {
            ...(left ? { rewoundFromSeq: unsent?.seq } : {}),
            providerSessionId: resume?.sessionId ?? null,
            ...(resume?.at ? { providerResumeAt: resume.at } : {}),
            // No line shows a move of a chat with no messages, so this mark holds what takes it back.
            ...(!file && !back && from && (!left || undo) ? { from, undo: permitted } : {}),
          },
        })
      if (file)
        await this.commitMark(key, {
          ...mark,
          type: 'context_handed_off',
          payload: {
            ...movePayload(file, from, adapter.displayName),
            ...(!left || undo ? { undo: permitted } : {}),
          },
        })
      await this.threadIndex.refresh(key).catch(() => undefined)
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.theConversationCouldNotBe2,
      }
    } finally {
      this.rewindingTranscripts.delete(path)
    }
  }

  /** Whether a chat at rest still asks the person something that no turn waits on. */
  private asksOpenQuestion(events: readonly ConversationEvent[]): boolean {
    const asked: Pick<RuntimeSession, 'openQuestions'> = { openQuestions: new Map() }
    for (const event of events) this.trackOpenQuestions(asked, event)
    return asked.openQuestions.size > 0
  }

  /** Write an event of the runtime's own into a chat, after whatever is on its way there. */
  private async commitMark(
    key: ConversationTranscriptInput,
    mark: Pick<ConversationEvent, 'sessionId' | 'providerId' | 'modelId' | 'type' | 'payload'>,
  ): Promise<void> {
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    const pending = (this.emissionTails.get(path) ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        const event: ConversationEvent = {
          id: `conv_evt_${this.eventEpoch}_${++this.eventSequence}`,
          seq: (this.sequences.get(path) ?? 0) + 1,
          createdAt: this.now(),
          workspaceId: key.workspaceId,
          agentId: key.agentId,
          ...mark,
        }
        this.sequences.set(path, event.seq!)
        await this.commitOrThrow(key.workspaceRoot, path, event)
      })
    this.emissionTails.set(path, pending)
    await pending
  }

  // The file of a chat's messages that a new provider session is pointed at.
  // Null when the chat has none.
  private async writeHandoffFile(
    key: ConversationTranscriptInput,
    stored: readonly ConversationEvent[],
    engine: string | undefined,
    modelId: string,
    at: number,
    options?: { moved?: boolean },
  ): Promise<string | null> {
    // Loaded when a chat is handed off, not with the runtime: it reads
    // replies with the export's Markdown parser, which a server checks for
    // only once it is serving.
    const { writeHandoffMarkdown } = await import('./chat-export/chat-export-handoff')
    const written = writeHandoffMarkdown(
      stored,
      {
        title: latestConversationTitle(stored) ?? copy.main.conversationRuntime.chat,
        project: basename(key.workspaceRoot) || null,
        engine: engine ?? null,
        model: modelId || null,
        workspaceRoot: key.workspaceRoot,
        exportedAt: at,
        ...handoffClock(),
      },
      // The tail is the newest part of a transcript longer than its budget
      // when it does not open on the transcript's first event.
      { truncated: (stored[0]?.seq ?? 1) > 1, maxBytes: MAX_CONVERSATION_METADATA_BYTES, ...options },
    )
    if (written.messages === 0) return null
    const file = this.handoffFilePath(key, at)
    await writeConversationStorage(key.workspaceRoot, file, written.markdown)
    return file
  }

  // A provider about to resume a session found it gone from the machine. The
  // chat's messages are saved as a handoff saves them, without the message
  // whose turn asked (the new session is sent that one), and the same event
  // replaces the resume cursor, so the next start resumes the new session.
  private async handOffLostSession(session: RuntimeSession): Promise<{ handoffPath: string } | null> {
    const path = this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId)
    const turnId = session.activeTurnId
    try {
      await this.eventLog.flush(path)
      const stored = await this.transcripts.tail(session.workspaceRoot, path)
      const earlier = turnId ? stored.filter((event) => event.payload?.turnId !== turnId) : stored
      const adapter = this.getAdapterForProviderId(session.providerId)
      const file = await this.writeHandoffFile(session, earlier, adapter?.displayName, session.modelId, this.now())
      if (!file) return null
      await this.emit(
        session,
        this.eventForSession(session, 'context_handed_off', {
          path: file,
          seedOwed: true,
          providerSessionId: null,
          sessionLost: true,
          ...(turnId ? { turnId } : {}),
        }),
      )
      return { handoffPath: file }
    } catch (error) {
      console.warn(
        `[conversation-runtime] a lost session's messages could not be saved: ${error instanceof Error ? error.message : String(error)}`,
      )
      return null
    }
  }

  // Beside the chat's transcript, in its workspace's store: one file per
  // handoff, named by the chat and the minute it was handed off.
  private handoffFilePath(key: ConversationTranscriptInput, at: number): string {
    return workspaceStorePath(
      key.workspaceRoot,
      'conversations',
      safeSegment(key.workspaceId),
      HANDOFFS_FOLDER,
      `${safeSegment(key.agentId)}-${handoffStamp(at)}.md`,
    )
  }

  // A chat's handoff files go with it. The folder is the workspace's, shared
  // by its chats, so only this chat's are taken.
  private async deleteHandoffFiles(key: ConversationTranscriptInput): Promise<void> {
    const folder = workspaceStorePath(key.workspaceRoot, 'conversations', safeSegment(key.workspaceId), HANDOFFS_FOLDER)
    const prefix = `${safeSegment(key.agentId)}-`
    const names = await readdir(folder).catch(() => [] as string[])
    for (const name of names)
      if (name.startsWith(prefix) && name.endsWith('.md') && isHandoffStamp(name.slice(prefix.length, -3)))
        await removeConversationStorage(key.workspaceRoot, join(folder, name)).catch(() => undefined)
  }

  /**
   * The user message at `turnSeq` and where the provider stood before it: the
   * cursor on the end of the newest turn still in view before it, or null when
   * it is the conversation's first. Read from the end back, so rewinds already
   * made (each after the turns it hid) are known before the turns they hid.
   * A handoff before it, with no turn's end between, is where the session it
   * goes back to began: none yet, owing the handoff's pointer (`handoffPath`)
   * again. Past a turn's end the pointer is still owed when a handoff comes
   * before any message that carried it, read on back as readResumeCursor
   * reads it.
   */
  private async findRewindTarget(
    key: ConversationTranscriptInput,
    turnSeq: number,
    providerId: string,
  ): Promise<
    | {
        ok: true
        event: ConversationEvent
        cursor: ConversationProviderCursor | null
        fromSeq: number
        handoffPath?: string
        // The message comes after others, and the provider left no point between them.
        uncharted?: true
        // The point is in another agent's part of the chat, or where the chat
        // moved from it: the move is taken back with what follows it.
        moved?: true
      }
    | { ok: false; message: string }
  > {
    const hidden: Array<{ from: number; before: number }> = []
    // Turns that failed before reaching the provider left nothing in its
    // session, so the turn before them is as good a point as any.
    const unreached = new Set<string>()
    // Turns a steer ended before the provider had a point within them to go
    // back to. The steered message went into that turn's work, so going back
    // before it goes back before that turn's own message as well, and both
    // leave the view: what stays on screen is what the agent still knows.
    const joined = new Set<string>()
    const completed = new Set<string>()
    const walk: {
      target?: ConversationEvent
      cursor: ConversationProviderCursor | null
      cursorKnown: boolean
      uncharted: boolean
      moved?: true
      fromSeq: number
      handoff?: string
      handoffKnown: boolean
    } = {
      cursor: null,
      cursorKnown: false,
      uncharted: false,
      fromSeq: turnSeq,
      handoffKnown: false,
    }
    await this.transcripts.findLast(
      key.workspaceRoot,
      this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId),
      (event) => {
        const seq = event.seq ?? 0
        const rewoundFrom = event.type === 'session_updated' ? event.payload?.rewoundFromSeq : undefined
        if (typeof rewoundFrom === 'number') {
          hidden.push({ from: rewoundFrom, before: seq })
          return false
        }
        if (hidden.some((range) => seq >= range.from && seq < range.before)) return false
        if (!walk.target) {
          if (seq === turnSeq) {
            walk.target = event
            if (event.providerId !== providerId) walk.moved = true
            return event.type !== 'user_message' || walk.moved === true
          }
          // Past it without meeting it: hidden by a rewind, or never there.
          return seq < turnSeq
        }
        const turnId = typeof event.payload?.turnId === 'string' ? event.payload.turnId : undefined
        if (event.type === 'turn_completed' && turnId) completed.add(turnId)
        const owed = handoffMarkPath(event, providerId)
        if (!walk.cursorKnown) {
          if (movedFrom(event)) {
            walk.moved = true
            walk.fromSeq = seq
            return true
          }
          if (owed) {
            // The session the handoff began: nothing in it yet.
            walk.cursorKnown = true
            walk.handoff = owed
            walk.handoffKnown = true
            return true
          }
          if (event.type === 'turn_completed' || event.type === 'turn_failed') {
            const found = readProviderCursor(event.payload?.providerCursor)
            if (found?.at) {
              walk.cursor = found
              walk.cursorKnown = true
            } else {
              if (turnId && event.payload?.steered === true) joined.add(turnId)
              const reason = event.payload?.reason
              if (turnId && !found && (reason === 'runtime' || reason === 'spawn')) unreached.add(turnId)
            }
          } else if (event.type === 'user_message' && turnId && joined.has(turnId)) {
            walk.fromSeq = seq
          } else if (event.type === 'user_message' && !(turnId && unreached.has(turnId))) {
            walk.uncharted = true
            return true
          }
        }
        if (!walk.handoffKnown) {
          if (owed) walk.handoff = owed
          const completedMessage = event.type === 'user_message' && turnId !== undefined && completed.has(turnId)
          if (owed || event.payload?.historySeeded === true || (completedMessage && !opensWithSlash(event)))
            walk.handoffKnown = true
        }
        return walk.cursorKnown && walk.handoffKnown
      },
    )
    const { target, cursor, uncharted, fromSeq, handoff, moved } = walk
    if (target?.type !== 'user_message')
      return { ok: false, message: copy.main.conversationRuntime.thatMessageIsNoLonger }
    return {
      ok: true,
      event: target,
      cursor,
      fromSeq,
      ...(handoff ? { handoffPath: handoff } : {}),
      ...(!cursor && uncharted ? { uncharted: true as const } : {}),
      ...(moved ? { moved } : {}),
    }
  }

  /**
   * "Fork from here": a new chat, `newAgentId`, holding this one up to a point
   * and carrying on from there by itself. Forked at a reply, it holds that
   * turn; forked at a user message, everything before it. This chat is not
   * touched, and both work in the same files.
   *
   * The fork's transcript is this one's events up to the point, as the view
   * shows them (turns a rewind hid are left out), then a mark saying where it
   * came from that is also its resume cursor (readResumeCursor). The adapter
   * says what that cursor is (`fork`): the parent's provider session at the
   * point, which the fork's first child branches from; a session it branched
   * already; or none, and the fork's first message carries the conversation
   * as text. A stateless provider replays the transcript and needs none.
   * Refused while this chat is working: a point inside a turn is no point.
   */
  async forkAtTurn(input: ConversationForkInput): Promise<ConversationForkResult> {
    const { key } = input
    const newAgentId = typeof input.newAgentId === 'string' ? input.newAgentId.trim() : ''
    if (!key?.workspaceRoot?.trim() || !key.workspaceId?.trim() || !key.agentId?.trim() || !newAgentId)
      return { ok: false, message: copy.main.conversationRuntime.conversationIdentityIsRequired }
    if (newAgentId === key.agentId) return { ok: false, message: copy.main.conversationRuntime.aForkNeedsAChat }
    if (
      input.side === 'user'
        ? !Number.isSafeInteger(input.turnSeq) || input.turnSeq < 1
        : input.side !== 'assistant' || typeof input.turnId !== 'string' || !input.turnId
    )
      return { ok: false, message: copy.main.conversationRuntime.theMessageToForkFrom }
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    const forkPath = this.transcriptPath(key.workspaceRoot, key.workspaceId, newAgentId)
    const scope = await this.checkpoints.fileScope(key.workspaceRoot)
    if (
      this.revertingScopes.has(scope) ||
      [path, forkPath].some(
        (busy) =>
          this.deletingTranscripts.has(busy) ||
          this.startingTranscripts.has(busy) ||
          this.rewindingTranscripts.has(busy),
      )
    )
      return { ok: false, message: copy.main.conversationRuntime.aWorkspaceLifecycleOperationIs }
    const live = this.liveSessionFor(path)
    if (live && (isSessionBusy(live) || live.status === 'starting'))
      return { ok: false, message: copy.main.conversationRuntime.stopTheRunningTurnBefore3 }
    // The fork's transcript is held the way a start holds it, so nothing
    // starts a session on it while it is being written.
    this.startingTranscripts.add(forkPath)
    try {
      await this.initializeSequence(key)
      await this.eventLog.flush(path)
      if (
        this.liveSessionFor(forkPath) ||
        (await this.transcripts.tail(key.workspaceRoot, forkPath, { events: 1 })).length
      )
        return { ok: false, message: copy.main.conversationRuntime.theChatToForkInto }
      const stored = await this.transcripts.tail(key.workspaceRoot, path, { compact: true })
      const providerId = live?.providerId ?? stored.at(-1)?.providerId ?? ''
      const modelId = live?.modelId ?? stored.at(-1)?.modelId ?? ''
      const plan = planFork(stored, input, providerId)
      if (!plan.ok) return plan
      const adapter = this.getAdapterForProviderId(providerId)
      if (!adapter || adapter.capabilities?.fork !== true)
        return { ok: false, message: copy.main.conversationRuntime.thisAgentCannotBeForked }

      let cursor: ConversationProviderCursor | null = null
      const forkKey = { ...key, agentId: newAgentId }
      // Forked in another agent's part of the chat, there is no session to
      // branch: the fork is moved to the agent that the chat is with now.
      const file = plan.movedFrom
        ? await this.writeHandoffFile(
            forkKey,
            plan.kept,
            this.getAdapterForProviderId(plan.movedFrom.providerId)?.displayName,
            plan.movedFrom.modelId,
            this.now(),
            { moved: true },
          )
        : null
      if (adapter.sessions === 'stateful' && !plan.movedFrom) {
        const resume = await this.readResumeCursor(key.workspaceRoot, key.workspaceId, key.agentId, providerId)
        const parent = live ?? { ...key, sessionId: '', providerId, modelId }
        const forked = adapter.fork
          ? await adapter.fork({
              ...parent,
              ...(resume?.sessionId ? { resumeSessionId: resume.sessionId } : {}),
              cursor: plan.cursor,
              exact: plan.exact,
              latest: plan.latest,
            })
          : ({ ok: true, cursor: null } as const)
        if (!forked.ok) return forked
        cursor = forked.cursor
      }
      // Without a session to branch, the fork's first message hands the new
      // one what came before; a fork with nothing before it needs nothing.
      const seed = adapter.sessions === 'stateful' && !cursor && !file && completedHistory(plan.kept).length > 0

      const createdAt = this.now()
      const events: ConversationEvent[] = []
      for (const [index, event] of plan.kept.entries()) {
        const payload = forkedPayload(event)
        // The images a message carried, copied into the fork's own folder, so
        // deleting the chat it came from leaves the fork's bubbles whole.
        const attachments = event.type === 'user_message' ? payload?.attachments : undefined
        events.push({
          ...event,
          agentId: newAgentId,
          workspaceId: key.workspaceId,
          seq: index + 1,
          payload: Array.isArray(attachments)
            ? { ...payload, attachments: await this.attachmentStore.copy(attachments, forkKey) }
            : payload,
        })
      }
      const mark = {
        createdAt,
        workspaceId: key.workspaceId,
        agentId: newAgentId,
        sessionId: live?.sessionId ?? stored.at(-1)?.sessionId ?? 'forked',
        providerId,
        modelId,
      }
      events.push({
        ...mark,
        id: `conv_evt_${this.eventEpoch}_${++this.eventSequence}`,
        seq: events.length + 1,
        type: 'session_updated',
        payload: {
          forkedFrom: { agentId: key.agentId, turnSeq: plan.fromSeq },
          providerSessionId: cursor?.sessionId ?? null,
          ...(cursor?.at ? { providerResumeAt: cursor.at } : {}),
          ...(seed ? { seedFromHistory: true } : {}),
          ...(input.title?.trim() ? { conversationTitle: input.title.trim().slice(0, 200), titleSource: 'user' } : {}),
        },
      })
      if (file)
        events.push({
          ...mark,
          id: `conv_evt_${this.eventEpoch}_${++this.eventSequence}`,
          seq: events.length + 1,
          type: 'context_handed_off',
          payload: movePayload(file, plan.movedFrom, adapter.displayName),
        })
      const appended = events.map((event) => this.eventLog.append(forkPath, event, key.workspaceRoot))
      await this.eventLog.flush(forkPath)
      if ((await Promise.all(appended)).includes('failed')) {
        await this.eventLog.close(forkPath)
        await this.history.remove(forkPath, key.workspaceRoot).catch(() => undefined)
        return { ok: false, message: copy.main.conversationRuntime.theForkCouldNotBe }
      }
      this.sequences.set(forkPath, events.length)
      await this.eventLog.close(forkPath)
      await this.copyToolDetails(key, newAgentId, plan.kept)
      if (live?.mcpServers?.length) this.forkedMcpServers.set(forkPath, live.mcpServers)
      this.runInBackground(this.threadIndex.refresh(forkKey).catch(() => undefined))
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.theConversationCouldNotBe3,
      }
    } finally {
      this.startingTranscripts.delete(forkPath)
    }
  }

  /**
   * Write a new chat's history from a session an agent CLI saved by itself,
   * the way a fork writes its own: the events as given, each step's full
   * input and output in its detail file and a bounded preview in the
   * transcript, then a mark naming the CLI's session as the resume cursor
   * (readResumeCursor). The chat's next message resumes that session, so the
   * agent remembers everything the history shows. Refused for a chat that
   * already has a conversation.
   */
  async importTranscript(input: ConversationImportTranscriptInput): Promise<ConversationImportTranscriptResult> {
    const { key } = input
    if (!key?.workspaceRoot?.trim() || !key.workspaceId?.trim() || !key.agentId?.trim())
      return { ok: false, message: copy.main.conversationRuntime.conversationIdentityIsRequired }
    const providerSessionId = input.providerSessionId?.trim()
    if (!providerSessionId || !input.providerId?.trim())
      return { ok: false, message: copy.main.conversationRuntime.theSessionToImportIs }
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    if (this.deletingTranscripts.has(path) || this.startingTranscripts.has(path) || this.liveSessionFor(path))
      return { ok: false, message: copy.main.conversationRuntime.theChatToImportInto }
    this.startingTranscripts.add(path)
    try {
      if ((await this.transcripts.tail(key.workspaceRoot, path, { events: 1 })).length)
        return { ok: false, message: copy.main.conversationRuntime.theChatToImportInto2 }
      const envelope = {
        sessionId: 'imported',
        workspaceId: key.workspaceId,
        agentId: key.agentId,
        providerId: input.providerId,
        modelId: input.modelId,
      }
      const details = new Map<string, ConversationToolDetail>()
      const events: ConversationEvent[] = input.events.map((draft, index) => ({
        ...envelope,
        id: `conv_evt_${this.eventEpoch}_${++this.eventSequence}`,
        seq: index + 1,
        type: draft.type,
        createdAt: draft.createdAt,
        payload: importedToolPayload(draft.type, draft.payload, details),
      }))
      events.push({
        ...envelope,
        id: `conv_evt_${this.eventEpoch}_${++this.eventSequence}`,
        seq: events.length + 1,
        createdAt: events.at(-1)?.createdAt ?? this.now(),
        type: 'session_updated',
        payload: {
          providerSessionId,
          importedFrom: input.importedFrom,
          ...(input.title?.trim() ? { conversationTitle: input.title.trim().slice(0, 200), titleSource: 'user' } : {}),
        },
      })
      const appended = events.map((event) =>
        this.eventLog.append(path, redactEvent(this.secretMask?.deep(event) ?? event), key.workspaceRoot),
      )
      await this.eventLog.flush(path)
      if ((await Promise.all(appended)).includes('failed')) {
        await this.eventLog.close(path)
        await this.history.remove(path, key.workspaceRoot).catch(() => undefined)
        return { ok: false, message: copy.main.conversationRuntime.theImportedConversationCouldNot }
      }
      this.sequences.set(path, events.length)
      await this.eventLog.close(path)
      for (const [toolUseId, detail] of details)
        await this.toolDetailStore
          .write(key.workspaceRoot, this.toolDetailPath({ ...key, toolUseId }), detail)
          .catch(() => undefined)
      this.runInBackground(this.threadIndex.refresh(key).catch(() => undefined))
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.theConversationCouldNotBe4,
      }
    } finally {
      this.startingTranscripts.delete(path)
    }
  }

  /**
   * Let a chat go to another machine: once nothing of it runs, its session
   * ends, `hold` records that it takes no more messages here, and the
   * transcript says so. Answers its events. `busy` while anything still runs
   * or asks the person something. The chat's lock is held throughout, so no
   * message slips in between.
   */
  async departChat(
    key: ConversationKey,
    transfer: ConversationTransferPayload,
    hold: () => Promise<void>,
  ): Promise<{ ok: true; events: ConversationEvent[] } | { ok: false; busy?: true; message: string }> {
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    if (this.deletingTranscripts.has(path) || this.startingTranscripts.has(path) || this.rewindingTranscripts.has(path))
      return { ok: false, busy: true, message: copy.main.conversationRuntime.aWorkspaceLifecycleOperationIs }
    this.rewindingTranscripts.add(path)
    try {
      await this.initializeSequence(key)
      await this.eventLog.flush(path)
      const read = await this.transcripts.tail(key.workspaceRoot, path, { compact: true })
      const live = this.liveSessionFor(path)
      const waits =
        (live ? handoffRefusal(live) : null) ??
        (live?.openQuestions.size || (!live && this.asksOpenQuestion(read))
          ? copy.main.conversationRuntime.answerWhatTheAgentIs
          : null) ??
        (this.hasOpenSubagents?.(key) ? copy.main.conversationRuntime.anAgentOfThisChatStillWorks : null)
      if (waits) return { ok: false, busy: true, message: waits }
      if (!completedHistory(read).length)
        return { ok: false, message: copy.main.conversationRuntime.thisChatHasNoMessages }
      if (live) {
        const stopped = await this.stopSessionNow({ sessionId: live.sessionId }, { chatGoesOn: true })
        if (!stopped.ok) return { ok: false, message: stopped.message }
      }
      for (const session of [...this.sessions.values()])
        if (this.transcriptPath(session.workspaceRoot, session.workspaceId, session.agentId) === path)
          this.sessions.delete(session.sessionId)
      await hold()
      await this.markTransfer(key, transfer)
      await this.eventLog.flush(path)
      const stored = await this.readTranscript(key, { all: true })
      return stored.ok ? { ok: true, events: stored.events } : stored
    } finally {
      this.rewindingTranscripts.delete(path)
    }
  }

  /** Say in a chat's transcript where the chat stands between two machines. */
  async markTransfer(key: ConversationKey, transfer: ConversationTransferPayload): Promise<void> {
    await this.initializeSequence(key)
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    const last = (await this.transcripts.tail(key.workspaceRoot, path, { events: 1 })).at(-1)
    await this.commitMark(key, {
      sessionId: last?.sessionId ?? 'transferred',
      providerId: last?.providerId ?? '',
      modelId: last?.modelId ?? '',
      type: 'chat_transferred',
      payload: transfer,
    })
  }

  /**
   * Write the history of a chat that came from another machine into a new
   * chat here, ending in a handoff to a new session of the same agent: the
   * session it had is on the machine that it left. Its pictures are kept
   * here, and what belongs to that machine's repository (each turn's
   * checkpoint) is left out.
   */
  async receiveTranscript(input: {
    key: ConversationKey
    providerId: string
    modelId: string
    events: ConversationEvent[]
    attachments: Record<string, { mediaType: string; dataBase64: string }>
    fromMachine: string
  }): Promise<{ ok: true } | { ok: false; message: string }> {
    const { key, providerId, modelId } = input
    const path = this.transcriptPath(key.workspaceRoot, key.workspaceId, key.agentId)
    if (this.deletingTranscripts.has(path) || this.startingTranscripts.has(path) || this.liveSessionFor(path))
      return { ok: false, message: copy.main.conversationRuntime.theChatToImportInto }
    this.startingTranscripts.add(path)
    try {
      const events: ConversationEvent[] = []
      // The numbers stay as they were, because a rewind names the messages it took back by them.
      let seq = 0
      for (const event of input.events) {
        if (event.type === 'chat_transferred') continue
        const payload = forkedPayload(event)
        const pictures = event.type === 'user_message' ? payload?.attachments : undefined
        events.push({
          ...event,
          workspaceId: key.workspaceId,
          agentId: key.agentId,
          seq: (seq = Math.max(event.seq ?? 0, seq + 1)),
          payload: Array.isArray(pictures)
            ? { ...payload, attachments: await this.keepPictures(key, pictures, input.attachments) }
            : payload,
        })
      }
      const at = this.now()
      const file = await this.writeHandoffFile(
        key,
        events,
        this.getAdapterForProviderId(providerId)?.displayName,
        modelId,
        at,
        { moved: true },
      )
      if (!file) return { ok: false, message: copy.main.conversationRuntime.thisChatHasNoMessages }
      events.push({
        id: `conv_evt_${this.eventEpoch}_${++this.eventSequence}`,
        seq: ++seq,
        createdAt: at,
        workspaceId: key.workspaceId,
        agentId: key.agentId,
        sessionId: 'transferred',
        providerId,
        modelId,
        type: 'context_handed_off',
        payload: { ...movePayload(file, { providerId, modelId }, undefined), fromMachine: input.fromMachine },
      })
      const appended = events.map((event) =>
        this.eventLog.append(path, redactEvent(this.secretMask?.deep(event) ?? event), key.workspaceRoot),
      )
      await this.eventLog.flush(path)
      const failed = (await Promise.all(appended)).includes('failed')
      await this.eventLog.close(path)
      if (failed) {
        await this.history.remove(path, key.workspaceRoot).catch(() => undefined)
        return { ok: false, message: copy.main.conversationRuntime.theImportedConversationCouldNot }
      }
      this.sequences.set(path, seq)
      this.runInBackground(this.threadIndex.refresh(key).catch(() => undefined))
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : copy.main.conversationRuntime.theConversationCouldNotBe4,
      }
    } finally {
      this.startingTranscripts.delete(path)
    }
  }

  /** A message's pictures kept for this chat; one that did not come along still says that it was there. */
  private async keepPictures(
    key: ConversationKey,
    pictures: unknown[],
    carried: Record<string, { mediaType: string; dataBase64: string }>,
  ): Promise<unknown[]> {
    const kept: unknown[] = []
    for (const stored of parseStoredAttachments(pictures) ?? []) {
      const bytes = Object.hasOwn(carried, stored.ref) ? carried[stored.ref] : undefined
      const [saved] = bytes
        ? await this.attachmentStore.save(key, [{ ...stored, dataBase64: bytes.dataBase64 }]).catch(() => [])
        : []
      kept.push(saved ?? stored)
    }
    return kept
  }

  // The details of the steps a fork holds, so its tool rows open as the
  // parent's do. Best effort: a step whose detail is missing shows its
  // preview, as one whose detail was never written does.
  private async copyToolDetails(
    key: ConversationTranscriptInput,
    newAgentId: string,
    events: ConversationEvent[],
  ): Promise<void> {
    const ids = new Set<string>()
    for (const event of events)
      if (event.type === 'tool_started' && typeof event.payload?.toolUseId === 'string' && event.payload.toolUseId)
        ids.add(event.payload.toolUseId)
    for (const toolUseId of ids) {
      const from = this.toolDetailPath({ ...key, toolUseId })
      const to = this.toolDetailPath({ ...key, agentId: newAgentId, toolUseId })
      await this.toolDetailWrites.flush(from)
      // Read first, so a detail kept as a file before the database is brought in to be copied.
      await this.toolDetailStore.read(key.workspaceRoot, from).catch(() => undefined)
      await this.toolDetailStore.copy(from, to).catch(() => undefined)
    }
  }

  // The latest provider-session cursor recorded in the transcript; stateful
  // providers use it to natively resume after a restart. A rewind is a cursor
  // too: to no session at all when it went back past the first turn, else to a
  // point inside one (`providerResumeAt`) that the next child forks at. So is
  // the mark a fork's transcript starts from (`forkedFrom`); until a turn of
  // the fork has completed, the cursor says so (`forked`), and whether its
  // next message carries the conversation as text (`seedFromHistory`): owed
  // until the adapter says a message carried it (`historySeeded`), so a first
  // send that never reached the provider (signed out, a CLI that would not
  // start) owes it still. A handoff is a cursor to no session as well, owing
  // its file's pointer (`handoffPath`) the same way: until a message carries
  // it, which a completed message that was a command does not, and never once
  // a rewind took the conversation back before it. A rewind to where no session
  // ends (`rewindsFromHistory`) owes the conversation as a fork does.
  /**
   * The provider session that a chat's next start would resume, read from its
   * transcript, or null for a chat with none. For the one-time import, which
   * copies the sessions of the last week's chats before any agent starts.
   */
  async resumeSessionOf(input: {
    workspaceRoot: string
    workspaceId: string
    agentId: string
    providerId: string
  }): Promise<string | null> {
    const cursor = await this.readResumeCursor(input.workspaceRoot, input.workspaceId, input.agentId, input.providerId)
    return cursor?.sessionId ?? null
  }

  private async readResumeCursor(
    workspaceRoot: string,
    workspaceId: string,
    agentId: string,
    providerId: string,
  ): Promise<
    | {
        sessionId?: string
        at?: string
        forked?: true
        seedFromHistory?: true
        handoffPath?: string
        // The handoff is a move from another agent, which this one was.
        movedFrom?: ConversationAgent
      }
    | undefined
  > {
    const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)
    // Only a cursor this provider wrote: a transcript restarted on another
    // provider holds that one's cursors too, and a session id means nothing to
    // any provider but the one that issued it (a Claude session id handed to
    // Codex, or a Codex thread id to Claude, fails every turn).
    const isCursor = (event: ConversationEvent) =>
      event.providerId === providerId &&
      (((event.type === 'session_updated' || event.type === 'session_started') &&
        (text(event.payload?.providerSessionId) !== undefined ||
          typeof event.payload?.rewoundFromSeq === 'number' ||
          isForkMark(event))) ||
        event.type === 'context_handed_off')
    // The newest cursor, read on back to a message whose turn completed, a
    // seed's delivery or a fork's mark, whichever comes first: only a mark
    // read before either still speaks for the next start. A handoff's
    // pointer is read on past messages that were commands, which carry none.
    const walk: {
      found?: ConversationEvent
      settled: boolean
      completed: Set<string>
      forked: boolean
      // Whether the conversation is owed: unset until the newest event that says.
      seed?: boolean
      handoff?: string
      movedFrom?: ConversationAgent
      handoffKnown: boolean
      hidden: Array<{ from: number; before: number }>
    } = { settled: false, completed: new Set(), forked: false, handoffKnown: false, hidden: [] }
    try {
      await this.eventLog.flush(this.transcriptPath(workspaceRoot, workspaceId, agentId))
      await this.transcripts.findLast(
        workspaceRoot,
        this.transcriptPath(workspaceRoot, workspaceId, agentId),
        (event) => {
          const turnId = typeof event.payload?.turnId === 'string' ? event.payload.turnId : undefined
          if (event.type === 'turn_completed' && turnId) walk.completed.add(turnId)
          const completedMessage = event.type === 'user_message' && turnId !== undefined && walk.completed.has(turnId)
          const seeded = event.payload?.historySeeded === true
          if (completedMessage || seeded) walk.settled = true
          // The newest of these says what is owed, whatever older marks said: a
          // message that carried the conversation (a command carries none), a
          // rewind to where no provider session ends, or the fork below.
          if (seeded || (completedMessage && !opensWithSlash(event))) walk.seed ??= false
          else if (
            typeof event.payload?.rewoundFromSeq === 'number' &&
            typeof event.payload.seedFromHistory === 'boolean'
          )
            walk.seed ??= event.payload.seedFromHistory
          if (!walk.found && isCursor(event)) walk.found = event
          // A rewind takes the turns from its message on out of the
          // conversation, and a handoff among them with them.
          const seq = event.seq ?? 0
          const rewoundFrom = event.type === 'session_updated' ? event.payload?.rewoundFromSeq : undefined
          if (typeof rewoundFrom === 'number') walk.hidden.push({ from: rewoundFrom, before: seq })
          if (!walk.handoffKnown && !walk.hidden.some((range) => seq >= range.from && seq < range.before)) {
            const owed = handoffMarkPath(event, providerId)
            if (owed) {
              walk.handoff = owed
              walk.movedFrom = movedFrom(event)
            }
            if (owed || event.payload?.historySeeded === true || (completedMessage && !opensWithSlash(event)))
              walk.handoffKnown = true
          }
          if (isForkMark(event)) {
            walk.forked = !walk.settled
            walk.seed ??= event.payload?.seedFromHistory === true
            return true
          }
          return walk.found !== undefined && walk.settled && walk.seed !== undefined && walk.handoffKnown
        },
      )
      const sessionId = text(walk.found?.payload?.providerSessionId)
      const at = sessionId ? text(walk.found?.payload?.providerResumeAt) : undefined
      const cursor = {
        ...(sessionId ? { sessionId } : {}),
        ...(at ? { at } : {}),
        ...(walk.forked ? { forked: true as const } : {}),
        ...(walk.seed ? { seedFromHistory: true as const } : {}),
        ...(walk.handoff ? { handoffPath: walk.handoff } : {}),
        ...(walk.movedFrom ? { movedFrom: walk.movedFrom } : {}),
      }
      return Object.keys(cursor).length > 0 ? cursor : undefined
    } catch {
      return undefined
    }
  }

  private toSummary(session: RuntimeSession): ConversationSessionSummary {
    const { sessionId, workspaceId, agentId, providerId, modelId, status, createdAt, updatedAt, permissionPreset } =
      session
    return {
      sessionId,
      workspaceId,
      agentId,
      providerId,
      modelId,
      status,
      createdAt,
      updatedAt,
      displayName: session.displayName,
      capabilities: session.capabilities,
      phase: session.phase,
      currentToolTitle: session.currentToolTitle,
      firstUserText: session.firstUserText,
      lastUserText: session.lastUserText,
      lastAssistantText: session.lastAssistantText,
      lastAssistantTail: session.lastAssistantTail,
      ...(session.backgroundAgents ? { backgroundAgents: session.backgroundAgents } : {}),
      ...(session.backgroundTasks ? { backgroundTasks: session.backgroundTasks } : {}),
      ...(session.lastTurnEndedAt !== undefined ? { lastTurnEndedAt: session.lastTurnEndedAt } : {}),
      ...(session.lastUserMessageAt !== undefined ? { lastUserMessageAt: session.lastUserMessageAt } : {}),
      // Only while it is waiting: a turn can also leave the wait by a path
      // that sets the phase without an event (a send, a stop).
      ...(isWaitingPhase(session.phase) && session.waitingSince !== undefined
        ? { waitingSince: session.waitingSince }
        : {}),
      ...(session.resting && status !== 'stopped' ? { resting: true as const } : {}),
      // Only while a turn is open: every way a turn closes clears `activeTurnId`.
      ...(session.activeTurnId !== null && session.turnStartedAt !== undefined
        ? { turnStartedAt: session.turnStartedAt }
        : {}),
      ...this.workingSinceOf(session),
      ...(session.promptCache ? { promptCache: session.promptCache } : {}),
      ...(session.fileActivity?.length ? { fileActivity: session.fileActivity } : {}),
      // Only when the session carries one, so a session that never chose a
      // preset reports absence rather than an invented 'default'.
      ...(permissionPreset ? { permissionPreset } : {}),
      ...(permissionPreset && session.permissionMode ? { permissionMode: session.permissionMode } : {}),
      ...(session.allowedTools?.length ? { allowsUnaskedTools: true as const } : {}),
    }
  }
}

/** A question that the agent asked and did not wait for. */
function isOpenQuestion(event: ConversationEvent): boolean {
  return event.type === 'approval_requested' && event.payload?.blocking === false
}

function isWaitingPhase(phase: ConversationSessionSummary['phase']): boolean {
  return phase === 'waiting_for_approval' || phase === 'waiting_for_input'
}

// The one busy predicate: a session is busy while any turn is open, whether it
// came from `sendTurn` or from the adapter's continuation channel. A
// continuation turn clears `pendingRequestId`, so that field alone would report
// an occupied session as free and let a second turn take it over.
// Whose words a message holds, by its recorded `origin`, as far as quotes go.
// A message with none is the person's. Of the messages Studio sends, only its
// relay of what the person wrote to one of the chat's sub-agents
// (`agent-message`, from `messageSubagent`) holds the person's words, and the
// quotes in them are the person's. Every other origin (a notice that passes on
// a sub-agent's result, a resume, a wake, a compaction) holds words that the
// person did not type. A send made on someone's behalf (`hookAs`) is not the
// person's either, but that is known only at the send.
const ORIGINS_WITH_THE_PERSONS_WORDS: ReadonlySet<ConversationStudioMessageReason> = new Set(['agent-message'])

function thePersonsWords(value: unknown): boolean {
  const origin = readConversationMessageOrigin(value)
  return !origin || (origin.reason !== undefined && ORIGINS_WITH_THE_PERSONS_WORDS.has(origin.reason))
}

/** The events of the conversation as it stands: without the turns that a rewind took out of it. */
function withoutRewound(events: ConversationEvent[]): ConversationEvent[] {
  const hidden = events.flatMap(({ type, seq, payload }) =>
    type === 'session_updated' && typeof payload?.rewoundFromSeq === 'number'
      ? [{ from: payload.rewoundFromSeq, before: seq ?? 0 }]
      : [],
  )
  if (!hidden.length) return events
  return events.filter(({ seq = 0 }) => !hidden.some((range) => seq >= range.from && seq < range.before))
}

/**
 * The finished exchanges of `events`, which no longer hold any turn that a
 * rewind took out. A `recap` has those that failed or were stopped too, and
 * the replies that no message asked for, as when background work finished.
 */
function completedHistory(events: ConversationEvent[], options?: { recap?: boolean }): ConversationMessage[] {
  const history: ConversationMessage[] = []
  let user: string | undefined
  let assistant = ''
  for (const event of events) {
    if (event.type === 'user_message') {
      // The files a message attached ride beside its words in the transcript;
      // the history hands them back to the model as it first read them, and
      // its quotes expanded as they were when it was sent.
      //
      // A message that Studio sent with words that were not the person's
      // stays unexpanded, for a quote in it that was recorded before such
      // quotes were taken apart.
      const text = event.payload?.text
      user =
        typeof text === 'string'
          ? [
              thePersonsWords(event.payload?.origin) ? expandQuotesForAgent(text) : text,
              thePersonsWords(event.payload?.origin) ? referencesForAgent(text) : null,
              attachedFilesContext(parseConversationAttachedFiles(event.payload?.files) ?? []),
            ]
              .filter(Boolean)
              .join('\n\n')
          : undefined
      assistant = ''
    } else if (event.type === 'content_delta' && typeof event.payload?.text === 'string')
      assistant += event.payload.text
    else if (
      (event.type === 'turn_completed' || (options?.recap && event.type === 'turn_failed')) &&
      (user !== undefined || options?.recap)
    ) {
      if (user !== undefined) history.push({ role: 'user', content: user })
      if (assistant) history.push({ role: 'assistant', content: assistant })
      user = undefined
      assistant = ''
    } else if (event.type === 'turn_failed') {
      user = undefined
      assistant = ''
    }
  }
  return history
}

// The first message with words: an image-only opener names nothing.
function isWordedUserMessage(event: ConversationEvent): boolean {
  return (
    event.type === 'user_message' && typeof event.payload?.text === 'string' && event.payload.text.trim().length > 0
  )
}

// How each runtime says a turn was stopped: the reason, or (an ACP agent
// cancelled mid-prompt) the bare word as its message.
function isInterruptedTurn(event: ConversationEvent): boolean {
  return event.payload?.reason === 'interrupted' || event.payload?.message === 'interrupted'
}

/**
 * Busy, not failed: a send from another device (a phone, while a turn started
 * here runs) is held there and sent again once the turn is over.
 */
function busyRefusal(session: RuntimeSession): ConversationSessionActionResult {
  return {
    ok: false,
    code: 'busy',
    retryAfterMs: TURN_BUSY_RETRY_MS,
    message: session.pendingRequestId
      ? copy.main.conversationRuntime.conversationTurnIsAwaitingApproval
      : copy.main.conversationRuntime.conversationTurnIsAlreadyIn,
  }
}

/**
 * A send written longer ago than a paired device sends without asking, and
 * not confirmed since: nothing ran, and nothing is kept for its id, so the
 * person's Send now under the same id goes.
 */
function staleRefusal(): ConversationSessionActionResult {
  return {
    ok: false,
    code: 'stale',
    message: copy.main.conversationRuntime.thisMessageWasWrittenA,
  }
}

/**
 * When the person wrote the message, for its `user_message`: kept where the
 * sending device said, so the transcript can tell a message written long
 * before it went from one sent as it was typed.
 */
function composedAtOf(input: ConversationSendTurnInput): { composedAt?: number } {
  return typeof input.composedAt === 'number' && Number.isSafeInteger(input.composedAt) && input.composedAt > 0
    ? { composedAt: input.composedAt }
    : {}
}

// A steer the running turn could not take ran nothing: it is answered as busy,
// as a send that met a turn is, so a retry under the same command id is run
// again rather than answered from a receipt of the refusal. Once the turn is
// over that retry goes as the next turn, so a client sending again cannot
// meet the same refusal for ever.
function steerBusy(message: string) {
  return { ok: false as const, code: 'busy', retryAfterMs: TURN_BUSY_RETRY_MS, message }
}

// A send that found the chat's folder held (a worktree being put back, a
// revert, another start) ran nothing either: busy, so a retry under the same
// command id runs once the folder is free, rather than being answered from a
// receipt of this refusal and the message lost. One the person stopped while
// it waited is answered as stopped, and kept so: a retry does not send it.
function folderBusy(held: WorktreeBusy & { abandoned?: true }): ConversationSessionActionResult {
  if (held.abandoned) return { ok: false, message: held.busy }
  return { ok: false, code: 'busy', retryAfterMs: TURN_BUSY_RETRY_MS, message: held.busy }
}

function isSessionBusy(session: RuntimeSession): boolean {
  return session.activeTurnId !== null || session.pendingRequestId !== null
}

// Why a busy session cannot take a steer, or null when it can: the provider
// has to take messages mid-turn, a turn has to be running to take it, and a
// card the agent is blocked on is answered first — a message would only queue
// behind it. The running turn must have reached the provider, which is what
// the message joins, and must not have ended there: a message sent then goes
// as the next turn once this one is over.
// What the chat's model is asked, in words shown to work on the real SDK.
function subagentRelayMessage(taskId: string, words: string): string {
  // not-copy: this is the instruction that the chat's model takes as its input, so it is a prompt.
  return `${STUDIO_NOTICE_PREFIX} The person wrote to one of your subagents. Pass it on now with the SendMessage tool, to: '${taskId}', summary: 'a message from the person', and the message below word for word. Do nothing else, and answer only with one short line saying it went or why it could not.\n\nMessage:\n${words}`
}

function steerRefusal(
  session: RuntimeSession,
  adapter: ConversationProviderAdapter,
  // The request that the message answers, which so does not keep it out.
  declining: string | null = null,
): string | null {
  if (session.capabilities?.steer !== true || !adapter.steer) return copy.main.conversationRuntime.thisAgentCannotTakeA
  // No turn running: the one the message was aimed at ended on its way here
  // (a handover that waited behind the turn's last events, or Stop).
  if (!session.activeTurnId) return copy.main.conversationRuntime.theAgentHasJustFinished
  // One answered a moment ago waits only for the agent's stream to say so.
  const waiting = Array.from(session.pendingApprovalRequestIds).some((id) => !session.answeredApprovals.has(id))
  if (declining === null ? waiting : !declinable(session, declining))
    return copy.main.conversationRuntime.conversationTurnIsAwaitingApproval
  const running = session.providerTurn
  if (!running || running.turnId !== session.activeTurnId)
    return session.turnLockRequestId
      ? copy.main.conversationRuntime.theAgentHasNotStarted
      : copy.main.conversationRuntime.theAgentIsCarryingOn
  if (running.finished) return copy.main.conversationRuntime.theAgentHasJustFinished
  return null
}

/**
 * Whether `requestId` is a request that the agent still waits on. A question
 * is skipped by the words as a permission is declined. One that the agent asked
 * without waiting is not here (`openQuestions`): a message leaves it open.
 */
function declinable(session: RuntimeSession, requestId: string): boolean {
  return session.pendingApprovalRequestIds.has(requestId) && !session.answeredApprovals.has(requestId)
}

/** Decline a request with the message as its reason: how a message that declines one reaches the agent. */
function declinedWith(
  session: RuntimeSession,
  adapter: ConversationProviderAdapter,
  requestId: string,
  reason: string,
): ConversationProviderSteerResult {
  if (!adapter.declineWith!({ sessionId: session.sessionId, requestId, reason }))
    return { ok: false, message: copy.main.conversationRuntime.conversationApprovalRequestIsInvalid }
  session.answeredApprovals.add(requestId)
  return { ok: true }
}

function safeSegment(value: string): string {
  const encoded = encodeURIComponent(value.trim().replace(/[\\/]/g, '-'))
  return encoded === '.' || encoded === '..' ? encoded.replace(/\./g, '%2E') : encoded
}

// A transcript can end mid-turn (the app died while streaming). Replaying it
// verbatim would leave the projection permanently "streaming" and block the
// composer, so unfinished turns are closed with synthetic interrupt events —
// not persisted, only appended to the replay result.
/** When a log's last event was written, as the end of a read of it has it. */
function lastEventTime(events: readonly ConversationEvent[]): number | undefined {
  const last = events.at(-1)?.createdAt
  return typeof last === 'number' && Number.isFinite(last) ? last : undefined
}

function syntheticTurnClosures(events: ConversationEvent[], after: number): ConversationEvent[] {
  const openTurns = new Map<string, ConversationEvent>()
  for (const event of events) {
    const turnId = typeof event.payload?.turnId === 'string' ? event.payload.turnId : null
    if (!turnId) continue
    if (event.type === 'turn_started' || event.type === 'user_message') {
      if (!openTurns.has(turnId)) openTurns.set(turnId, event)
    } else if (event.type === 'turn_completed' || event.type === 'turn_failed') {
      openTurns.delete(turnId)
    }
  }
  let sequence = 0
  return Array.from(openTurns.entries()).map(([turnId, source]) => ({
    id: `conv_evt_replay_close_${++sequence}`,
    seq: after + sequence,
    sessionId: source.sessionId,
    workspaceId: source.workspaceId,
    agentId: source.agentId,
    providerId: source.providerId,
    modelId: source.modelId,
    type: 'turn_failed',
    createdAt: source.createdAt,
    payload: { turnId, reason: 'interrupted', message: copy.main.conversationRuntime.theAppClosedWhileThis },
  }))
}

/** A turn end's `providerCursor`, as the adapter recorded it; null when absent or malformed. */
function readProviderCursor(value: unknown): ConversationProviderCursor | null {
  if (!value || typeof value !== 'object') return null
  const { sessionId, at } = value as Record<string, unknown>
  if (typeof sessionId !== 'string' || !sessionId.trim()) return null
  return { sessionId, at: typeof at === 'string' && at ? at : null }
}

/** An agent as a chat's events name it. */
type ConversationAgent = { providerId: string; modelId: string }

/** Where a chat's handoff files are kept, beside its workspace's transcripts. */
const HANDOFFS_FOLDER = 'handoffs'

/**
 * Why a live session cannot be handed off now, or null when it can. Everything
 * still running lives in the child a handoff ends: a turn, a card waiting on
 * the person, an agent, a shell or a monitor, a side question.
 */
function handoffRefusal(session: RuntimeSession): string | null {
  if (session.status === 'starting') return copy.main.conversationRuntime.theChatIsStillStarting
  if (session.pendingApprovalRequestIds.size > 0) return copy.main.conversationRuntime.answerWhatTheAgentIs
  if (session.activeTurnId !== null || session.pendingRequestId !== null)
    return copy.main.conversationRuntime.stopTheRunningTurnBefore4
  if (session.runningSubagents.size > 0) return copy.main.conversationRuntime.anAgentThisChatStarted
  if (session.backgroundTasks?.length) return copy.main.conversationRuntime.aShellOrMonitorThis
  if (session.sideQuestionsOpen) return copy.main.conversationRuntime.aSideQuestionAboutThis
  return null
}

/** What a chat still asking its person something says to a move to another agent. */
const switchWaits = (): string => copy.main.conversationRuntime.answerBeforeYouChangeAgent

/**
 * Why a live session's chat cannot move to another agent now, or null when it
 * can: what holds a handoff back, a question left open, and a session started
 * with tools or servers of its own, which the new agent would not be given.
 */
function switchRefusal(session: RuntimeSession): string | null {
  if (session.pendingApprovalRequestIds.size > 0 || session.openQuestions.size > 0) return switchWaits()
  if (session.activeTurnId !== null || session.pendingRequestId !== null)
    return copy.main.conversationRuntime.stopBeforeYouChangeAgent
  if (session.allowedTools || session.mcpServers?.length) return copy.main.conversationRuntime.thisChatStaysWithItsAgent
  if (session.runningSubagents.size > 0) return copy.main.conversationRuntime.anAgentOfThisChatStillWorks
  if (session.backgroundTasks?.length) return copy.main.conversationRuntime.aShellOfThisChatStillRuns
  return handoffRefusal(session)
}

/** A `context_handed_off` that moves the chat to the agent it is stamped with. */
function movePayload(
  path: string,
  from: ConversationAgent | undefined,
  agentName: string | undefined,
): Record<string, unknown> {
  return {
    path,
    seedOwed: true,
    providerSessionId: null,
    ...(from ? { from } : {}),
    ...(agentName ? { agentName } : {}),
  }
}

/** What a move to another agent that nothing has been sent to yet puts back, when the event is one that can be undone. */
function switchUndo(event: ConversationEvent): ConversationSwitchUndo | undefined {
  const undo = event.payload?.undo
  return switchedFrom(event) && typeof undo === 'object' && undo !== null ? undo : undefined
}

/** `movedFrom`, or the agent that a chat with no messages left, which no line shows. */
function switchedFrom(event: ConversationEvent): ConversationAgent | undefined {
  return movedFrom(event) ?? (event.type === 'session_updated' ? agentLeft(event) : undefined)
}

/** A stop's events, with the close marked as one that the chat goes on after, in a new session. */
async function* closedForNewSession(events: ConversationProviderEventStream): AsyncGenerator<ConversationEvent> {
  for await (const event of await events)
    yield event.type === 'session_closed' ? { ...event, payload: { ...event.payload, chatGoesOn: true } } : event
}

/** The chat's title as its transcript last named it, when it did. */
function latestConversationTitle(events: readonly ConversationEvent[]): string | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const title = events[index]?.payload?.conversationTitle
    if (typeof title === 'string' && title.trim()) return title.trim()
  }
  return null
}

/** How a handoff file writes its dates: this machine's own way, as a person would read them here. */
function handoffClock(): { locale: string; timeZone: string } {
  const options = new Intl.DateTimeFormat().resolvedOptions()
  return { locale: options.locale || 'en', timeZone: options.timeZone || 'UTC' }
}

/**
 * What the old session held when it was handed off: the size the prompt
 * cache would re-read, else the context the last request reported.
 */
function handoffContextTokens(
  session: RuntimeSession | undefined,
  events: readonly ConversationEvent[],
): number | undefined {
  let reading = session?.promptCache ?? null
  let contextUsed: number | undefined
  if (!reading)
    for (const event of events) {
      reading = applyPromptCacheEvent(reading, event)
      const used = event.type === 'usage_updated' ? event.payload?.contextUsed : undefined
      if (typeof used === 'number' && Number.isFinite(used) && used >= 0) contextUsed = Math.floor(used)
      else if (event.type === 'context_compacted' || event.type === 'context_handed_off') contextUsed = undefined
    }
  return reading?.recacheTokens ?? contextUsed
}

// `20261021-0942`, in this machine's time: when, at a glance, in a name that
// sorts.
function handoffStamp(at: number): string {
  const date = new Date(at)
  const two = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}`
}

function isHandoffStamp(value: string): boolean {
  return /^\d{8}-\d{4}$/u.test(value)
}

/**
 * The file a handoff mark owes the next message, when the event is one: the
 * handoff itself, or a rewind back to the start of the session it began
 * (`handoffSeedOwed`), before any message carried the pointer.
 */
function handoffMarkPath(event: ConversationEvent, providerId: string): string | undefined {
  if (event.providerId !== providerId) return undefined
  const path =
    event.type === 'context_handed_off'
      ? event.payload?.path
      : event.type === 'session_updated'
        ? event.payload?.handoffSeedOwed
        : undefined
  return typeof path === 'string' && path.trim() ? path : undefined
}

/** The agent that a chat left, when the event is its move to another one (`switchAgent`). */
function movedFrom(event: ConversationEvent): ConversationAgent | undefined {
  return event.type === 'context_handed_off' ? agentLeft(event) : undefined
}

function agentLeft(event: ConversationEvent): ConversationAgent | undefined {
  const from = event.payload?.from as Partial<ConversationAgent> | undefined
  return typeof from?.providerId === 'string' && typeof from.modelId === 'string'
    ? { providerId: from.providerId, modelId: from.modelId }
    : undefined
}

/**
 * Whether a stored message opened with a slash command, which the CLI runs
 * rather than reads, so it carries no handoff's pointer (the provider keeps
 * it for the next message).
 */
function opensWithSlash(event: ConversationEvent): boolean {
  const text = event.payload?.text
  return typeof text === 'string' && text.trimStart().startsWith('/')
}

/** The mark a fork's transcript starts from (`forkAtTurn`). */
function isForkMark(event: ConversationEvent): boolean {
  const from = event.payload?.forkedFrom
  return event.type === 'session_updated' && Boolean(from) && typeof from === 'object'
}

type ForkPlan = {
  ok: true
  // What the fork holds, oldest first, as stored (a run of deltas is one event).
  kept: ConversationEvent[]
  // The parent's message the fork was made at: the one it stops before, or
  // the one that opened the turn it ends with.
  fromSeq: number
  cursor: ConversationProviderCursor | null
  exact: boolean
  latest: boolean
  // Whose part of the chat it was forked in, when another agent has it now.
  movedFrom?: ConversationAgent
}

/**
 * Where a fork cuts the parent's transcript and where the provider stood
 * there, from the stored events read oldest first. The view's turns only:
 * those a rewind hid stay behind, and so do the marks that refer to the
 * parent's numbering (rewinds, reverts) and its title. Forked at a user
 * message, the cut is before it; at a reply, after that turn's end. The
 * cursor is read back from the cut as a rewind reads it (findRewindTarget):
 * the newest turn end that recorded one, past turns that never reached the
 * provider; a message joined to the turn before it by a steer goes back with
 * that turn's own message, and a reply that was joined has no point of its
 * own (`exact` false). The copy keeps the newest events up to
 * MAX_TRANSCRIPT_REPLAY_EVENTS, from a turn's start.
 */
function planFork(
  stored: ConversationEvent[],
  input: ConversationForkInput,
  providerId: string,
): ForkPlan | { ok: false; message: string } {
  const visible = withoutRewound(stored).filter((event) => {
    const payload = event.payload ?? {}
    return !(
      event.type === 'session_updated' &&
      (typeof payload.rewoundFromSeq === 'number' ||
        typeof payload.revertedAfterSeq === 'number' ||
        typeof payload.conversationTitle === 'string')
    )
  })
  const turnOf = (event: ConversationEvent) =>
    typeof event.payload?.turnId === 'string' ? event.payload.turnId : undefined
  const isTurnEnd = (event: ConversationEvent) => event.type === 'turn_completed' || event.type === 'turn_failed'
  let cut: number
  let fromSeq: number
  if (input.side === 'user') {
    cut = visible.findIndex((event) => event.type === 'user_message' && event.seq === input.turnSeq)
    if (cut === -1) return { ok: false, message: copy.main.conversationRuntime.thatMessageIsNoLonger }
    fromSeq = input.turnSeq
  } else {
    const end = visible.findLastIndex((event) => isTurnEnd(event) && turnOf(event) === input.turnId)
    if (end === -1)
      return {
        ok: false,
        message: visible.some((event) => turnOf(event) === input.turnId)
          ? copy.main.conversationRuntime.onlyAReplyThatHas
          : copy.main.conversationRuntime.thatReplyIsNoLonger,
      }
    cut = end + 1
    const opened = visible.find((event) => event.type === 'user_message' && turnOf(event) === input.turnId)
    fromSeq = opened?.seq ?? visible[end].seq ?? 0
  }

  const joined = new Set<string>()
  const unreached = new Set<string>()
  let cursor: ConversationProviderCursor | null = null
  let uncharted = false
  let moved: ConversationAgent | undefined
  for (let index = cut - 1; index >= 0; index--) {
    const event = visible[index]
    const turnId = turnOf(event)
    moved = movedFrom(event)
    if (!moved && event.providerId !== providerId && (isTurnEnd(event) || event.type === 'user_message'))
      moved = { providerId: event.providerId, modelId: event.modelId }
    if (moved) break
    if (isTurnEnd(event)) {
      // Only a cursor the fork's own provider wrote: a transcript that moved
      // between runtimes holds the other one's too, which means nothing here.
      const found = event.providerId === providerId ? readProviderCursor(event.payload?.providerCursor) : null
      if (found?.at) {
        cursor = found
        break
      }
      if (turnId && event.payload?.steered === true) joined.add(turnId)
      const reason = event.payload?.reason
      if (turnId && !found && (reason === 'runtime' || reason === 'spawn')) unreached.add(turnId)
      continue
    }
    if (event.type !== 'user_message') continue
    if (turnId && joined.has(turnId)) {
      // Forked at a reply a steer ended, there is no point between it and the
      // message that joined it to go back to.
      if (input.side === 'assistant') {
        uncharted = true
        break
      }
      cut = index
      continue
    }
    if (!(turnId && unreached.has(turnId))) {
      uncharted = true
      break
    }
  }

  // Nothing the provider has seen comes after the cut: no message, and no
  // turn it opened by itself.
  const latest = !visible.slice(cut).some((event) => event.type === 'user_message' || event.type === 'turn_started')
  let kept = visible.slice(0, cut)
  if (kept.length > MAX_TRANSCRIPT_REPLAY_EVENTS) {
    const from = kept.length - MAX_TRANSCRIPT_REPLAY_EVENTS
    const start = kept.findIndex((event, index) => index >= from && event.type === 'user_message')
    kept = kept.slice(start === -1 ? from : start)
  }
  // A handoff no kept message came after says nothing about the fork: it
  // starts from the session before it, where the cursor above points.
  const handoff = kept.findLastIndex((event) => event.type === 'context_handed_off')
  if (handoff >= 0 && !kept.slice(handoff + 1).some((event) => event.type === 'user_message'))
    kept = kept.filter((_, index) => index !== handoff)
  return {
    ok: true,
    kept,
    fromSeq,
    cursor,
    exact: cursor !== null || !uncharted,
    latest,
    ...(moved ? { movedFrom: moved } : {}),
  }
}

// A parent's event as its fork keeps it. A turn's checkpoint belongs to the
// parent, whose refs the fork has none of, so its changed-files card and
// revert stay with the parent.
function forkedPayload(event: ConversationEvent): ConversationEvent['payload'] {
  if (!event.payload || (event.type !== 'turn_completed' && event.type !== 'turn_failed')) return event.payload
  const {
    checkpointTurnSeq: _seq,
    checkpointAvailable: _available,
    checkpointSummary: _summary,
    ...rest
  } = event.payload
  return rest
}

// Events a turn opens with before its runtime has done anything with it. A
// turn that fails after only these never got as far as the model: its child
// did not start, or the runtime refused the turn's settings.
const TURN_OPENING_EVENTS: ReadonlySet<ConversationEvent['type']> = new Set([
  'turn_started',
  'session_started',
  'session_ready',
  'session_updated',
])

function eventIterator(
  stream: ConversationEvent[] | AsyncIterable<ConversationEvent>,
): AsyncIterator<ConversationEvent> {
  return (isAsyncIterable(stream) ? stream : fromArray(stream))[Symbol.asyncIterator]()
}

async function* fromArray(events: ConversationEvent[]): AsyncIterable<ConversationEvent> {
  yield* events
}

// Whether a failure is the runtime refusing the permission setting it was
// started or sent with: the provider says so (`permissionRefused`), or its
// message does (`looksLikePermissionSettingRefusal`), and the provider has not
// marked the refusal final (`permissionRefusedFinal`). Only then is a retry
// with no flag worth it. A timeout or a crash retried under No flag could
// work by luck and leave the chat on the CLI's own default, which may skip
// every prompt, while blaming a flag that was never the problem.
function isPermissionSettingRefusal(failure: unknown): boolean {
  // A refusal the provider marks final is a preset that it cannot honour
  // safely (Antigravity's Manual): No flag would be looser, so it is never
  // retried, whatever its words say.
  if (isRecord(failure) && failure.permissionRefusedFinal === true) return false
  if (isRecord(failure) && isRecord(failure.payload) && failure.payload.permissionRefusedFinal === true) return false
  if (isRecord(failure) && failure.permissionRefused === true) return true
  if (isRecord(failure) && isRecord(failure.payload)) {
    if (failure.payload.permissionRefused === true) return true
    return looksLikePermissionSettingRefusal(readTurnFailure(failure as ConversationEvent))
  }
  return looksLikePermissionSettingRefusal(failure instanceof Error ? failure.message : String(failure))
}

function readTurnFailure(event: ConversationEvent | null): string {
  const message = event?.payload?.message
  return typeof message === 'string' ? message : ''
}

function isAsyncIterable(
  value: ConversationEvent[] | AsyncIterable<ConversationEvent>,
): value is AsyncIterable<ConversationEvent> {
  return typeof (value as AsyncIterable<ConversationEvent>)[Symbol.asyncIterator] === 'function'
}

/**
 * An imported step's event as prepareToolEvent leaves a live one's: the call's
 * input and its whole result go to the detail kept under `details`, and the
 * transcript holds the opening of the result, as a one-shot result's preview
 * is read.
 */
function importedToolPayload(
  type: ConversationEvent['type'],
  source: Record<string, unknown>,
  details: Map<string, ConversationToolDetail>,
): Record<string, unknown> {
  const toolUseId = typeof source.toolUseId === 'string' ? source.toolUseId : undefined
  if ((type !== 'tool_started' && type !== 'tool_output') || !toolUseId) return source
  const payload = { ...source }
  const detail: ConversationToolDetail = details.get(toolUseId) ?? {
    input: {},
    output: '',
    status: 'ok',
    clipped: false,
  }
  details.set(toolUseId, detail)
  if (type === 'tool_started') {
    const name = typeof payload.name === 'string' ? payload.name : typeof payload.tool === 'string' ? payload.tool : ''
    payload.name = name
    payload.kind = payload.kind ?? inferConversationToolKind(name)
    detail.input = (payload.input ?? {}) as ConversationJsonValue
    if (Buffer.byteLength(JSON.stringify(detail.input)) > 64 * 1024) {
      payload.input = {}
      payload.inputTruncated = true
    }
    return payload
  }
  const output = (payload.output ?? '') as ConversationJsonValue
  const text = typeof output === 'string' ? output : JSON.stringify(output)
  const mime = typeof payload.mime === 'string' ? payload.mime : undefined
  const binary = mime !== undefined && !/^(text\/|application\/(json|xml))/.test(mime)
  const status =
    payload.status === 'declined' || payload.status === 'stopped' || payload.status === 'error'
      ? payload.status
      : payload.isError
        ? 'error'
        : 'ok'
  payload.preview = binary ? '' : text.slice(0, TOOL_PREVIEW_CHARS)
  payload.truncated = binary || text.length > TOOL_PREVIEW_CHARS
  payload.totalBytes = Math.max(
    Buffer.byteLength(text),
    typeof payload.totalBytes === 'number' ? payload.totalBytes : 0,
  )
  payload.output = payload.preview
  payload.status = status
  detail.status = status
  detail.totalBytes = payload.totalBytes as number
  detail.output = binary ? '' : output
  if (typeof payload.exitCode === 'number') detail.exitCode = payload.exitCode
  if (mime !== undefined) detail.mime = mime
  return payload
}

/**
 * A tool event's payload, redacted. Redaction goes by key, so output that is
 * only text (a string, or the list of text blocks some providers send) has
 * nothing in it to redact; it is set aside and put back rather than taken
 * through a JSON round trip, which a provider re-sending the whole output on
 * every update would pay again for each one.
 */
function redactToolPayload(payload: ConversationEvent['payload']): Record<string, unknown> {
  const output = payload?.output
  const plainText =
    typeof output === 'string' || (Array.isArray(output) && output.every((entry) => typeof entry === 'string'))
  if (!plainText) return redactConversationValue({ ...payload })
  const redacted: Record<string, unknown> = redactConversationValue({ ...payload, output: '' })
  redacted.output = output
  return redacted
}

function redactEvent(event: ConversationEvent): ConversationEvent {
  return isPlainDelta(event) ? event : redactConversationValue(event)
}

const ENVELOPE_KEYS = new Set([
  'id',
  'seq',
  'sessionId',
  'workspaceId',
  'agentId',
  'providerId',
  'modelId',
  'type',
  'createdAt',
  'payload',
])

/**
 * A reply or reasoning delta that is only its text: every token of a reply is
 * one, and redaction goes by key, so none of its keys has anything to redact.
 * Skipping it spares a JSON round trip per token. A delta carrying anything
 * else is redacted like any event.
 */
function isPlainDelta(event: ConversationEvent): boolean {
  if (event.type !== 'content_delta' && event.type !== 'reasoning_delta') return false
  for (const key in event) if (!ENVELOPE_KEYS.has(key)) return false
  for (const key in event.payload ?? {}) if (key !== 'text' && key !== 'turnId') return false
  return true
}

/** Events that ride the log's short batch instead of forcing a write. */
function isStreamedEvent(event: ConversationEvent): boolean {
  return (
    event.type === 'content_delta' ||
    event.type === 'reasoning_delta' ||
    (event.type === 'tool_output' && event.payload?.partial === true)
  )
}

/** The folder a conversation's sent images are kept in, for the agent to read them (`readableDirectories`). */
function readableAttachments(directory: string | null): { readableDirectories?: string[] } {
  return directory ? { readableDirectories: [directory] } : {}
}
