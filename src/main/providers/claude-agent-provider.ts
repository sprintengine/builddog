// Stateful conversation provider backed by the Claude Agent SDK.
//
// Spawns the user's own installed Claude Code CLI headlessly (subscription
// auth — whatever `claude auth login` already holds; no API key touches this
// path) and maps the SDK's message stream onto the studio's canonical
// ConversationEvents. One long-lived child process per session, kept across
// turns via the SDK's streaming-input mode; the CLI session id is surfaced as
// `session_updated` events so the runtime can resume natively after the
// process (or the whole app) goes away.
//
// All Claude Agent SDK types are confined to this file on purpose — the SDK
// moves fast, so version churn must not leak past this adapter. The package
// is ESM-only and the main bundle is CJS, so the SDK is loaded via dynamic
// import on first use.
import {
  handedExtensionServers,
  handedToSession,
  restartedExtensionServers,
  withdrawnExtensionServers,
  type HandedExtensionServers,
} from './extension-mcp-servers'
import type { ChatExtensionContributions } from '../../server/extensions/agent-contributions/projection'
import { withPolicyAgentEnv } from '../agent-policy'
import { claudeSettingsOption } from '../claude-pinned-settings'
import {
  saveToolResultImages,
  toolImagesNotShown,
  toolResultImages,
  type SaveToolResultImages,
} from './tool-result-images'
import {
  applyClaudeTaskTool,
  claudeTaskResultFromText,
  claudeTaskTodos,
  isClaudeTaskTool,
  readStoredClaudeTasks,
  type ClaudeTaskList,
} from './claude-task-list'
import type { ChildProcess } from 'child_process'
import { spawnClaudeLocalProcess } from './claude-local-process'
import { PushStream } from './push-stream'
import { longContextCreditsRefusal } from '../../../packages/conversation-timeline/src/agentFailure'
import { answerWithin } from './answer-within'
import { watchMcpSignIn } from './mcp-sign-in-watch'
import { randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CliAvailability } from '../../shared/electron-api'
import { compareSemver } from '../../shared/semver'
import { readProjectInstructions } from './claude-project-instructions'
import { claudeSlowMcpStart, createSlowMcpServers, mcpServerDigest, mcpServerTimedOut } from './claude-slow-mcp-servers'
import { startsDraft, writeDraft, type DraftedTool } from './claude-drafted-tools'
import { keptSchedules, readClaudeSchedules, type ClaudeSchedule } from './claude-schedules'
import {
  projectCommandsFingerprint,
  readProjectCommands,
  skillWithoutPermissionKeys,
  makeStagedPluginFolder,
  stageProjectCommands,
  stagedPluginsDirectory,
  writeProjectCommandsPlugin,
  type StagedProjectCommands,
} from '../claude-project-commands'
import { builtinSkillSourceRoot, findBuiltinSkill } from '../builtin-skills'
import { isOwnSkillEntry, skillDirStaysInRoot } from '../skills/skill-dir-containment'
import { asRecord } from '../../shared/records'
import { EXTENSION_HOOK_TOOL_BUDGET_MS } from '../../../packages/extension-sdk/src/hooks'
import { CONVERSATION_DEFAULT_MODEL_ID, conversationPermissionModes } from '../../shared/conversation-harness'
import { isLooserCliPermissionPreset } from '../../shared/cli-permission-preset'
import { AGENT_IDENTITY_ENV_KEYS, MCP_CHANNEL_TOKEN_ENV, MCP_SECRET_ENV_PREFIX } from '../../shared/studio-env'
import { inferConversationToolKind } from '../../shared/conversation/toolKind'
import { ClaudeWorkflows, type WorkflowEventSpec } from './claude-workflows'
import { SURFACES_INSTRUCTION, VISUALS_INSTRUCTION } from './visuals-guidance'
import {
  CLAUDE_WORKTREE_LEASE_TOOLS,
  isInGitCheckout,
  runsGitWorktreeAdd,
  worktreeLeaseInstruction,
  worktreeLeaseRedirect,
} from './worktree-lease-guidance'
import { summarizeToolInput } from '../../shared/conversation/approvalSummary'
import { normalizeApiKeySource } from '../../shared/conversation/apiKeySource'
import { usageLimitsStore } from '../usage-limits/store'
import {
  claudeBillingOf,
  claudeBillingOfAccount,
  isClaudeUsageLimitResult,
  readClaudeRateLimitInfo,
  useClaudeUsageLimitPrefixes,
} from '../usage-limits/sources'
import type { PromptCacheTtl } from '../../shared/prompt-cache'
import { leadingCommandFor } from '../conversation-commands/leading-command'
import { leadingSlashCommand } from '../../shared/conversation/commands'
import {
  conversationCommandsFor,
  publishConversationCommands,
  touchConversationCommands,
} from '../conversation-commands/registry'
import { raiseChildOomScore } from '../agent-oom-score'
import { localLaunchToken, startWithToken } from './cli-host-child'
import { launchIdentityOfEnv } from '../../server/core/gateway-launch-tokens'
import { processIsRunning } from '../../server/platform/process-alive'
import {
  CLAUDE_COMMANDS_CLI,
  claudeCommandsFromInit,
  initSkillNames,
  mapClaudeCommands,
  sameCommandNames,
} from '../conversation-commands/claude'
import { isBackgroundLaunchAck, isSubagentStep } from '../../shared/conversation/subagents'

import { cliStderrSummary, LOOKUP_TOOL_KINDS } from '../../shared/conversation/permissionModes'
import { withMacosPrivacyFolderHint } from '../../shared/conversation/macosPrivacyFolders'
import { wslShareSafeDirectoryEnv } from '../git-run'
import {
  globalAgentConfigDir,
  localAgentConfigContext,
  prepareAgentConfigLaunchEnv,
} from '../../server/platform/agent-config-dirs'
import { chatAgentSetup, machineAgentSetup } from '../../server/platform/agent-setup-mode'
import type { AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import { contextBreakdownFromSdk } from './claude-context-usage'
import { ensureResumableTranscript, transcriptCheckNote } from './claude-transcript-integrity'
import { claudeTaskOutputRoot, createClaudeCommandOutput, type ClaudeCommandOutput } from './claude-command-output'
import { isMcpServerStatus, mcpServerStatusFor, publishMcpServerStatus } from '../mcp-server-status/registry'
import type { AgentMcpServerStatus } from '../../shared/skills'

import type {
  EffortLevel,
  HookCallback,
  HookJSONOutput,
  Options,
  PermissionResult,
  Query,
  SDKUserMessage,
  SpawnedProcess,
  SpawnOptions,
} from '@anthropic-ai/claude-agent-sdk'

import type {
  ConversationBackgroundTask,
  ConversationBackgroundTaskKind,
  ConversationCliRuntimeOverrides,
  ConversationContextBreakdown,
  ConversationContextBreakdownResult,
  ConversationEvent,
  ConversationImageAttachment,
  ConversationMcpServer,
  ConversationPermissionPreset,
  ConversationQuestion,
  ConversationSideQuestionResult,
  ConversationSubagentMessagePayload,
  ConversationSubagentState,
  ConversationSubagentStatusPayload,
  ConversationToolOutputPayload,
  ConversationToolStartedPayload,
  ConversationTurnRetryingPayload,
  ConversationTurnUsage,
} from '../../shared/conversation-runtime'
import { CONVERSATION_SESSION_NOT_FOUND } from '../../shared/conversation-runtime'
import { addTurnUsage, turnUsageOf } from '../../shared/conversation/turn-usage'
import type { AgentFailure } from '../../../packages/conversation-protocol/src/failure'
import { countEditLines } from '../../../packages/conversation-timeline/src/editLineCounts'
import { AgentFailureError, failurePayload } from './agent-failure-error'
import { answerMcpElicitation } from './mcp-elicitation'
import type {
  ConversationProviderAdapter,
  ConversationProviderForkResult,
  ConversationProviderLiveSession,
  ConversationProviderPermissionResult,
  ConversationSessionEventSink,
  MockAdapterApprovalInput,
  MockAdapterForkInput,
  MockAdapterHandoffInput,
  MockAdapterModelInput,
  MockAdapterPermissionInput,
  MockAdapterRewindInput,
  MockAdapterSessionInput,
  MockAdapterSteerInput,
  MockAdapterTurnInput,
  ConversationProviderSteerResult,
  ConversationChildEndReason,
  ConversationDisposeOptions,
  ConversationProviderSideQuestionInput,
  ConversationToolHooks,
  ConversationKnowledgeBaseInput,
} from './conversation-provider-adapter'
import { CLAUDE_AGENT_REASONING_EFFORTS } from '../../shared/chat-reasoning-efforts'
import { copy } from '../../shared/copy'

/** How long Claude Code waits on Studio's PreToolUse hook, in seconds: four times the hooks' whole budget. */
export const CLAUDE_PRE_TOOL_HOOK_TIMEOUT_S = (EXTENSION_HOOK_TOOL_BUDGET_MS / 1000) * 4

export const CLAUDE_AGENT_PROVIDER_ID = 'claude-agent'
// The CLI accepts these on --model regardless of account tier; they track the
// CLI's own vocabulary rather than a remote catalog. Tier aliases float to
// whatever that tier currently resolves to; a full model id pins one release.
// Keep in sync with resources/plugins/claude-agent/plugin.json `models`.
const CLAUDE_AGENT_MODELS = ['claude-opus-5-5', 'claude-opus-5', 'sonnet', 'opus', 'haiku'] as const

// Env marker so process-tree diagnostics can attribute the headless child to
// its conversation session (the SDK exposes no child PID).
export const CLAUDE_AGENT_SESSION_ENV_KEY = 'BUILDDOG_CONVERSATION_SESSION_ID'

type SdkQueryFunction = typeof import('@anthropic-ai/claude-agent-sdk').query

type InstalledClaude = Pick<CliAvailability, 'resolvedPath' | 'version'>

type ClaudeAgentProviderOptions = {
  // What installed extensions hand the chat: their MCP servers beside the
  // session's own, and their skills as plugin folders. Read at each start.
  extensionContributions?: () => ChatExtensionContributions
  // Injectable seams for tests; defaults wire the real SDK + CLI detection.
  loadQuery?: () => Promise<SdkQueryFunction>
  resolveExecutable?: (cliRuntimes?: ConversationCliRuntimeOverrides) => Promise<string>
  // What detection already knows of the installed Claude Code, never waited
  // for. With an executable of the caller's own, nothing is known of it.
  installedCli?: (cliRuntimes?: ConversationCliRuntimeOverrides) => Promise<InstalledClaude | null>
  buildEnv?: (input: {
    workspaceId: string
    agentId: string
    sessionId: string
  }) => Record<string, string> | Promise<Record<string, string>>
  now?: () => number
  // Where attached-skill plugins are staged; tests point it at their own folder.
  tempDir?: string
  // How long a child has to answer a stop or a mode switch before it is taken
  // to be wedged. Tests shorten it.
  childAnswerTimeoutMs?: number
  // And how long it has to answer the registration of its MCP servers.
  mcpRegistrationTimeoutMs?: number
  // Where a local child writes its task output, from its environment; tests
  // point it at their own folder. Null turns live command output off.
  claudeTaskOutputRoot?: (env: Record<string, string>) => string | null
  // How often a running command's output file is read. Tests shorten it.
  commandOutputPollMs?: number
  // The app's own MCP gateway on this machine, handed to every child. Null or
  // absent leaves it out.
  resolveStudioMcpServer?: () => Promise<ConversationMcpServer | null>
}

export type ClaudeAgentProviderAdapter = ConversationProviderAdapter & {
  listLiveSessions(): ConversationProviderLiveSession[]
  // Claude's child is always disposed; `force` changes nothing here.
  disposeChildProcess(sessionId: string, options?: ConversationDisposeOptions): boolean
  stopBackgroundTasks(sessionId: string): Promise<boolean>
  stopSubagent(sessionId: string, toolUseId: string): Promise<boolean>
  askSideQuestion(
    sessionId: string,
    input: ConversationProviderSideQuestionInput,
  ): Promise<ConversationSideQuestionResult>
  readContextBreakdown(sessionId: string): Promise<ConversationContextBreakdownResult>
  disposeAll(): Promise<void>
  setPermissionPreset(input: MockAdapterPermissionInput): Promise<ConversationProviderPermissionResult>
  setModel(input: MockAdapterModelInput): Promise<ConversationProviderPermissionResult>
  rewind(input: MockAdapterRewindInput): Promise<ConversationProviderPermissionResult>
  fork(input: MockAdapterForkInput): Promise<ConversationProviderForkResult>
  steer(input: MockAdapterSteerInput): Promise<ConversationProviderSteerResult>
}

type PermissionDecision = {
  approved: boolean
  /** What the person wrote as they declined it. */
  reason?: string
  answers?: Record<string, string>
}

type PendingPermissionResolve = (decision: PermissionDecision) => void

// A permission callback the child is blocked on, tagged with the turn whose
// card carries it — ending that turn must resolve it, or the child waits
// forever on a card nobody can answer.
type PendingPermission = {
  turnId: string
  resolve: PendingPermissionResolve
  // Whether bypass would have answered it without asking: switching to bypass
  // while it waits answers it the same way.
  bypassable: boolean
  // An MCP server asked it, not Claude.
  fromServer?: boolean
}

// A spawned agent the child reported through its task messages, keyed by the
// tool call that spawned it.
type TrackedSubagent = {
  taskId: string
  toolUseId: string
  background: boolean
  subagentType?: string
  description?: string
  // The agent's latest text: its answer, once it has finished.
  lastText?: string
  endedAt?: number
  error?: string
  // False once the child says it cannot be sent another message.
  canContinue?: boolean
}

// A task the child reported that is not an agent: a shell, a monitor, a
// workflow. `background` once it runs on past the call that started it; a
// foreground one is the turn's own work and is not listed.
type TrackedTask = {
  task: ConversationBackgroundTask
  background: boolean
  // The call that started it, and whether a steer has asked for it to be moved.
  toolUseId?: string
  moving?: boolean
}

/** The names Claude Code runs `/clear` under. */
const CLEAR_COMMAND_NAMES: ReadonlySet<string> = new Set(['clear', 'reset', 'new'])

type ActiveTurn = {
  turnId: string
  requestId: string
  approvalSequence: number
  queue: PushStream<ConversationEvent>
}

// Why a child ended, for the line that the log keeps about it: what the
// runtime asks for, and what the adapter decides on its own.
type ChildEndReason =
  | ConversationChildEndReason
  | 'runtime-asked'
  | 'stop-unanswered'
  | 'rewind'
  | 'handoff'
  | 'schedule-stopped'
  | 'cli-exited'

// not-copy-block: these words go only to the server's log, which no window shows.
const CHILD_END_WORDS: Record<ChildEndReason, string> = {
  idle: 'it was idle',
  rest: 'the chat was put to rest',
  'network-changed': "the machine's network changed",
  'setting-changed': 'a setting changed',
  'session-stopped': 'the session was stopped',
  shutdown: 'the server is shutting down',
  revert: "the chat's files were reverted",
  'start-failed': 'the session did not start',
  'runtime-asked': 'the runtime asked',
  'stop-unanswered': 'it did not answer a stop',
  rewind: 'the chat was rewound',
  handoff: 'the chat was handed off',
  'schedule-stopped': 'what Claude had scheduled was stopped',
  'cli-exited': 'the CLI exited by itself',
}

type SessionState = {
  sessionId: string
  workspaceId: string
  agentId: string
  providerId: string
  modelId: string
  workspaceRoot: string
  // Pictures being written for the steps of the message being read (mapSdkMessage).
  toolImageWrites?: Promise<void>[]
  cliRuntimes?: ConversationCliRuntimeOverrides
  permissionPreset: ConversationPermissionPreset
  // Claude Code's own mode at that preset (Accept edits, Don't ask), when one
  // other than the preset's own was chosen.
  permissionMode?: string
  allowedTools?: string[]
  // The session's own MCP servers (a connector run's), on every child it spawns.
  mcpServers?: ConversationMcpServer[]
  skillIds?: string[]
  // The per-child plugin directory that carries the attached skills; removed
  // with the child that loaded it.
  skillPluginDir: string | null
  // The per-child plugin carrying the project's own `.claude/commands`, and
  // which files it was written from; removed with the child that loaded it.
  projectCommands: StagedProjectCommands | null
  mode?: 'default' | 'plan' | 'ask'
  reasoningEffort?: string
  // Whether the live child was put on its model's faster speed, or undefined
  // while it was told nothing. Belongs to the child, so a new one starts over.
  fast?: boolean
  // Why the faster speed last did not run, as the chat was told, so that it is said once.
  fastRefusal?: string
  onBeforeTool?: (name: string) => Promise<void>
  toolHooks?: ConversationToolHooks
  providerSessionId: string | null
  // The newest entry of the provider session's main chain this process has
  // seen; each turn end carries it as the point a rewind can go back to.
  lastChainUuid: string | null
  // The newest main-chain entry that leaves no tool call waiting for its
  // result, and the calls still waiting. Mid-turn this is the point a rewind
  // can fork at: one taken at a tool call would resume a call with no answer.
  settledChainUuid: string | null
  openToolUseIds: Set<string>
  // Set by a rewind: the next child resumes `providerSessionId` only up to
  // this entry, as a fork. Cleared once a child has started from it.
  resumeAt: string | null
  // The file a handoff saved the conversation's messages to, for as long as
  // this session is the one the handoff began: every child it spawns may read
  // it unasked. `owed` until a message has pointed the session at it
  // (handoffSeedText); a message that is a command does not.
  // `seed` is what that message opens with, for a chat that another agent had.
  handoff: { path: string; owed: boolean; seed?: string } | null
  // Folders outside the workspace the agent is handed files in, read without
  // asking (`readableDirectories`, the images sent with its turns).
  readableDirectories?: string[]
  // The project's knowledge base: its line, appended to the system prompt,
  // and its folder, an extra directory the agent reads without asking.
  knowledgeBase?: ConversationKnowledgeBaseInput
  /** BuildDog compacts the chat itself (`compactedByStudio`). */
  compactedByStudio?: boolean
  // It changed since the live child started, which takes the change at its
  // next turn (followKnowledgeBase).
  knowledgeChanged?: { servers: boolean }
  query: Query | null
  // The installed extensions' MCP servers the live child was handed, and
  // which of them ride its command line (claudeMcpLaunch), which only a new
  // child can drop (followExtensionServers).
  extensionServers: { handed: HandedExtensionServers; commandLine: ReadonlySet<string> } | null
  // What each server the live child was given is remembered by when it does
  // not answer in time (claude-slow-mcp-servers.ts), null for the app's own
  // gateway, which every chat waits for; the ones that were left connecting
  // when it started; and the ones whose timeout is already noted, since the
  // child goes on listing it.
  mcpDigests?: ReadonlyMap<string, string | null>
  mcpConnectingBeside?: ReadonlySet<string>
  mcpTimeoutsNoted?: Set<string>
  inputQueue: PushStream<SDKUserMessage> | null
  abort: AbortController | null
  childPid: number | null
  // How the live child exited, once it has: read when the CLI ends by itself.
  childExit: { code: number | null; signal: NodeJS.Signals | null } | null
  spawnedAt: number | null
  turn: ActiveTurn | null
  // Claude Code can hold several permission callbacks open at once (parallel
  // tool_use blocks), so pending permissions are keyed by requestId.
  pendingPermissions: Map<string, PendingPermission>
  // The preset the live child runs under: the one it was spawned with, or
  // the one a live switch moved it to. Null when it runs under neither — a
  // bypass child switched back mid-reply is on 'default', which is not
  // necessarily the CLI's own default that `none` means — so the next turn
  // respawns it (resumed) under the preset the session recorded.
  childPreset: ConversationPermissionPreset | null
  // And the mode of Claude Code's own it runs at that preset, null for the
  // preset's own.
  childMode: string | null
  // The permission mode the live child reports itself in, and the one it
  // first reported (mapSdkMessage). Null until its first init.
  cliMode: string | null
  cliSpawnMode: string | null
  // The permission mode the live child was spawned with, and whether its
  // first init named another where that was bypass: Claude Code's own
  // settings (`permissions.disableBypassPermissionsMode`) can refuse it, and
  // the child then starts in a mode that asks.
  requestedSpawnMode: string | null
  bypassRefused: boolean
  // That refusal has been said in this chat once already.
  bypassRefusalNoted?: boolean
  // Claude Code's task list as this app has read it (mapSdkMessage).
  claudeTasks?: ClaudeTaskList
  // Session-level events (resume cursor updates) that arrived while no turn
  // stream was open to carry them; flushed at the next turn start.
  pendingSessionEvents: ConversationEvent[]
  // Session-scoped continuation channel (set at startSession). When the child
  // resumes after a `result` with no open `sendTurn`, post-`result` events —
  // and any approval they raise — flow to the runtime over this sink via a
  // lazily opened continuation turn instead of being dropped/denied.
  onSessionEvent: ConversationSessionEventSink | null
  // Told when the child ends by itself (pump's end), so the runtime stops
  // counting the session as holding a process.
  onChildExited?: () => void
  onSessionLost?: MockAdapterSessionInput['onSessionLost']
  // Monotonic counter for continuation-turn ids, unique within the session.
  continuationSequence: number
  lastActivityAt: number
  stderrTail: string
  // The last breakdown of the context window the child gave, answered (as
  // old) once the child is gone; see readContextBreakdown.
  lastContextBreakdown?: ConversationContextBreakdown
  // The SDK reports cost as a running total for the life of one query() call;
  // the total already attributed to earlier turns of the live child.
  queryCostUsd: number
  // What starting the child found that the conversation should be told (a
  // repaired session file, instructions left out for their size), shown at
  // the start of the turn that spawned it.
  startNotes: string[]
  // The project instructions the chat has been told were left out for their
  // size, so that each new child does not say so again.
  instructionsLeftOut?: string
  // What Claude scheduled in the live child, as its last turn's end listed
  // it, and the ones of them the child is kept for (claude-schedules.ts).
  schedules: ClaudeSchedule[]
  keptSchedules: ConversationBackgroundTask[]
  scheduleTimer: ReturnType<typeof setTimeout> | null
  // Schedules the chat was told are too far off to be kept for, and whether
  // it was told that its last message is too long ago.
  farSchedulesTold: Set<string>
  scheduleLapseTold: boolean
  // Stop was pressed on a schedule while the child could not be ended
  // (endStoppedSchedules), and the wait for what follows an agent's end.
  schedulesToStop: boolean
  stopSchedulesTimer: ReturnType<typeof setTimeout> | null
  // When the chat was last sent a message.
  lastMessageAt: number
  // A steered message waits for the turn's next tool round to end.
  steerWaiting: boolean
  // The live child's running Bash commands, read from the files it writes
  // their output to (claude-command-output.ts). Null for a child whose files
  // this machine cannot read.
  commandOutputTails?: ClaudeCommandOutput | null
  // The child being spawned, while it is; see ensureQuery.
  spawning: Promise<void> | null
  // Bumped when the session is stopped or its child disposed from outside
  // (suspend, the idle sweep, quit). A spawn that began before the bump gives
  // up instead of starting a child nothing tracks any more.
  spawnGeneration: number
  // Ids of the user messages handed to the child that no `result` has
  // answered yet. A turn is over only once every one has been: a message
  // steered in after the CLI's last tool round is answered by a result of
  // its own, after the one for the message the turn started with.
  pendingSendUuids: Set<string>
  // Ids of the messages a Stop cut off. The CLI still plays out the tail of
  // that exchange after the interrupt — partial text, its own "interrupted"
  // note, and a failed result naming these ids — and none of it belongs to a
  // turn any more: the one it was for has already ended as stopped, and the
  // next one must not end on that result.
  interruptedSendUuids: Set<string>
  // A result answered part of what the child was sent and the next exchange
  // answers the rest in the same turn: its first text starts a paragraph of
  // its own instead of running on from the last sentence of the reply before.
  textSeam: boolean
  // Tool calls this app refused, so their results read as declined rather
  // than as tools that failed on their own.
  declinedToolUseIds: Set<string>
  // The chat's first `git worktree add` was pointed at the worktree pool's
  // tool; the next one goes through (worktree-lease-guidance.ts).
  worktreeLeaseRedirected?: boolean
  // Agents the child has running, by spawning tool call.
  subagents: Map<string, TrackedSubagent>
  // Agents a person just wrote to, by task id: the call that passes each
  // message on was asked for by them (relayedCall).
  expectedAgentMessages?: Set<string>
  // The turn's foreground agents on their way to the background ahead of a
  // Stop or a steer (moveWaitedOnAgentsToBackground); null when none are.
  agentsMoving: Promise<void> | null
  // The tool call that first spawned each agent this chat has seen, by task.
  // Kept across children: an agent resumed later (SendMessage, after the
  // child that ran it ended) reports under the resuming call, and its lane is
  // still the one that spawned it. Seeded from the ones the runtime knows, so
  // that holds across a restart too.
  agentLanes: Map<string, string>
  // Shells, monitors and workflows the child runs, by task. The background
  // ones are what `session_updated` lists as `backgroundTasks`.
  tasks: Map<string, TrackedTask>
  // The newest run of each task the live child has reported (isLateTaskMessage).
  taskRuns: Map<string, string>
  // The workflows the child runs (claude-workflows.ts), and the timer that
  // reads on in their agents' transcripts while any has something to read.
  workflows: ClaudeWorkflows
  workflowPoll: ReturnType<typeof setInterval> | null
  // Monitor calls whose task has not started yet, by tool call. A monitor
  // runs as a shell, so only the call that started it tells the two apart.
  monitorCalls: Map<string, { persistent: boolean }>
  // What the child's last init said about its commands: which names are
  // skills and which are bound to the terminal, so a later `commands_changed`
  // push is read the same way. Null until an init has said.
  commandSkills: string[] | null
  // The exchange has already shown a local command's output (the CLI reports
  // it more than one way), and whether it compacted, whose divider already
  // says what `/compact` printed. Both reset when the exchange ends.
  commandOutputShown: boolean
  compactedInExchange: boolean
  // The message in hand is the CLI's own `/clear`: the new session its next
  // init names is the cleared one, and the transcript marks where.
  clearing: boolean
  // How the session bills, once its init or its account has said (see
  // mapSdkMessage's state and `reportAccount`).
  usageBilling?: 'subscription' | 'api' | null
}

// Event types that belong to a turn (carry a turnId and must be suppressed by
// the runtime when they do not match the active turn). Everything else is
// session-scoped and needs no turn to be delivered.
const SESSION_SCOPED_EVENT_TYPES = new Set<ConversationEvent['type']>([
  'session_started',
  'session_ready',
  'session_closed',
  'session_updated',
  'user_message',
  'subagent_status',
  'subagent_message',
  'workflow_updated',
])

// A background agent's result belongs to no turn: it closes a lane opened by a
// turn that has usually ended, so it must not open a continuation turn.
function isSessionScopedEvent(event: ConversationEvent): boolean {
  return (
    SESSION_SCOPED_EVENT_TYPES.has(event.type) ||
    (event.type === 'tool_output' && event.payload?.backgroundResult === true)
  )
}

// Session-scoped events that still matter between turns and ride the session
// channel when no turn is open to carry them. A background agent's own steps
// ride it too: the agent works on after the turn that launched it has ended,
// and its steps belong to its lane, not to a turn of the conversation.
function ridesSessionChannel(event: ConversationEvent): boolean {
  return (
    event.type === 'session_updated' ||
    event.type === 'subagent_status' ||
    event.type === 'workflow_updated' ||
    event.type === 'subagent_message' ||
    (event.type === 'tool_output' && event.payload?.backgroundResult === true) ||
    isSubagentStep(event)
  )
}

// Activity after the turn's `result` that means the model itself is working
// again, so it needs a continuation turn. A background agent's steps do not:
// opened for them, the turn would hold the conversation busy, refuse the
// person's next send, and end in a "done" notice and a diff for a turn nobody
// sent. An approval the agent raises still opens one, from the permission
// callback, because the agent is then waiting on the person.
function opensContinuationTurn(event: ConversationEvent): boolean {
  return !isSessionScopedEvent(event) && !isSubagentStep(event)
}

export function createClaudeAgentProvider(options: ClaudeAgentProviderOptions = {}): ClaudeAgentProviderAdapter {
  const loadQuery = options.loadQuery ?? defaultLoadQuery
  const resolveExecutable = options.resolveExecutable ?? defaultResolveExecutable
  const installedCli = options.installedCli ?? (options.resolveExecutable ? async () => null : knownInstalledClaude)
  const buildEnv = options.buildEnv ?? defaultBuildEnv
  const now = options.now ?? Date.now
  const tempDir = options.tempDir ?? tmpdir()
  const childAnswerTimeoutMs = options.childAnswerTimeoutMs ?? UNRESPONSIVE_CHILD_MS
  const mcpRegistrationTimeoutMs = options.mcpRegistrationTimeoutMs ?? MCP_REGISTRATION_TIMEOUT_MS
  const sessions = new Map<string, SessionState>()
  const slowMcpServers = createSlowMcpServers(now)
  // Staged plugin folders still being removed, so shutdown can wait for them.
  const removals = new Set<Promise<void>>()
  // A quit that never finished removing (a crash, a force-quit) leaves plugin
  // folders behind; the next start clears those, then stages anything new.
  const swept = sweepStaleSkillPlugins(tempDir).catch(() => undefined)

  function removeSkillPlugin(dir: string): void {
    const removal = rm(dir, { recursive: true, force: true })
      .catch(() => undefined)
      .finally(() => removals.delete(removal))
    removals.add(removal)
  }

  // The turn still taking events. One whose stream has closed (its result
  // arrived, or its reader stopped) takes none: pushed there, they are lost.
  function openTurn(state: SessionState): ActiveTurn | null {
    return state.turn && !state.turn.queue.closed ? state.turn : null
  }

  // On the session channel if it is open, else kept for the next turn's start.
  function tellSession(state: SessionState, event: ConversationEvent): void {
    if (state.onSessionEvent) state.onSessionEvent(event)
    else state.pendingSessionEvents.push(event)
  }

  function deliver(state: SessionState, events: ConversationEvent[]): void {
    for (const event of events) {
      // Post-`result` turn-scoped activity with no open `sendTurn`: open a
      // continuation turn so the event (and any approval it raises) reaches the
      // runtime instead of being dropped. Requires the session channel.
      if (!openTurn(state) && state.onSessionEvent && opensContinuationTurn(event)) {
        ensureContinuationTurn(state)
      }
      const turn = openTurn(state)
      if (turn) {
        // Events mapped before the continuation turn existed carry no turnId;
        // stamp the continuation id so the runtime attaches them to its mirror.
        turn.queue.push(withContinuationTurnId(event, turn.turnId))
      } else if (ridesSessionChannel(event)) {
        // A resume-cursor update or a background agent's progress or steps
        // between turns: ride the session channel if it is open, else buffer
        // for the next turn start.
        tellSession(state, event)
      }
      // Non-session events with no open turn and no channel have nowhere to go
      // (the turn they belonged to was interrupted); drop them.
    }
  }

  // Lazily open a continuation turn for post-`result` activity. Reuses the
  // per-turn machinery (queue, approval sequencing) so handleCanUseTool and
  // deliver are unchanged; a background drain forwards the queue to the session
  // channel. Returns null when no session channel is available.
  function ensureContinuationTurn(state: SessionState): ActiveTurn | null {
    const open = openTurn(state)
    if (open) return open
    if (!state.onSessionEvent) return null
    state.continuationSequence += 1
    const turnId = `${state.sessionId}_cont_${state.continuationSequence}`
    const turn: ActiveTurn = {
      turnId,
      requestId: `approval_${turnId}`,
      approvalSequence: 0,
      queue: new PushStream<ConversationEvent>(),
    }
    state.turn = turn
    state.lastActivityAt = now()
    // Announce the turn first so the runtime opens its mirror before any
    // content or approval events arrive over the channel.
    turn.queue.push(eventFor(state, 'turn_started', { turnId }))
    void drainContinuationTurn(state, turn)
    return turn
  }

  async function drainContinuationTurn(state: SessionState, turn: ActiveTurn): Promise<void> {
    try {
      for await (const event of turn.queue) state.onSessionEvent?.(event)
    } finally {
      if (state.turn === turn) state.turn = null
      // A permission still open when the continuation ends must not leave the
      // child blocked forever — including when the turn ended because a send
      // took the session over.
      resolvePendingPermissionsForTurn(state, turn.turnId, { approved: false })
      state.lastActivityAt = now()
    }
  }

  // The turn is over once its stream ends, so nothing more is pushed there:
  // activity after it opens a continuation turn instead.
  function endTurn(state: SessionState): void {
    state.turn?.queue.end()
    state.turn = null
    state.steerWaiting = false
    state.lastActivityAt = now()
  }

  // Hand the child a user message, stamped with an id of our own so the
  // results can say which messages they answered.
  function pushUserMessage(state: SessionState, content: SDKUserMessage['message']['content']): void {
    const uuid = randomUUID()
    state.pendingSendUuids.add(uuid)
    state.inputQueue?.push({
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
      session_id: state.providerSessionId ?? '',
      uuid,
    })
  }

  // Stop the child's turn, and with it any message steered in that the CLI
  // had not folded in yet: without `cancelQueued` such a message survives the
  // interrupt and runs by itself afterwards. The option is honored from the
  // CLI that advertises `interrupt_cancel_queued_v1`; the SDK passes it
  // through although its typed signature does not declare it yet. An older
  // CLI ignores it, and the message it still runs arrives as a continuation
  // turn rather than being lost.
  //
  // The agents the turn is waiting on go to the background first, and the
  // interrupt follows once they are there: an agent is stopped by its own
  // Stop and by nothing else (owner ruling 2026-10-24, after a Stop sent to
  // carry a follow-up in ended a helper half an hour into its work). The
  // child spares background agents on an interrupt because the session
  // declares `perTaskStopAffordance`.
  function interruptChild(state: SessionState): Promise<boolean> {
    for (const uuid of state.pendingSendUuids) state.interruptedSendUuids.add(uuid)
    state.pendingSendUuids.clear()
    state.textSeam = false
    const query = state.query
    const interrupt = query?.interrupt as ((options?: { cancelQueued?: boolean }) => Promise<unknown>) | undefined
    if (!interrupt) return Promise.resolve(true)
    return moveWaitedOnAgentsToBackground(state).then(() =>
      // A child ended meanwhile has nothing left to stop.
      state.query !== query
        ? true
        : // A refusal is still an answer: the child is alive to give it.
          answeredWithin(
            interrupt.call(query, { cancelQueued: true }).catch(() => undefined),
            childAnswerTimeoutMs,
          ),
    )
  }

  // The agents the running turn waits on — spawned in the foreground, their
  // call still open — moved to the background, as Ctrl+B does in a terminal.
  // Each one's call returns at once and the agent works on, reporting its end
  // as a background agent does. Done ahead of a Stop, which would otherwise
  // end them with the turn, and of a steer, which the child reads only at its
  // next tool round and so not until they finish. An agent is marked as moved
  // here, and its lane told, rather than when the child's own update arrives:
  // the turn's end must find it in the background, or its row closes with the
  // turn. Bounded per agent, as every request to the child is; a child that
  // refuses (background tasks turned off) or never answers leaves it where it
  // was. Both a Stop's paths ask for the move; they share one.
  function moveWaitedOnAgentsToBackground(state: SessionState): Promise<void> {
    if (state.agentsMoving) return state.agentsMoving
    const query = state.query
    if (!query || typeof query.backgroundTasks !== 'function') return Promise.resolve()
    const waitedOn = Array.from(state.subagents.values()).filter(
      (agent) => !agent.background && state.openToolUseIds.has(agent.toolUseId),
    )
    if (waitedOn.length === 0) return Promise.resolve()
    const moveOne = async (agent: TrackedSubagent): Promise<void> => {
      let moved = false
      const asked = Promise.resolve()
        .then(() => query.backgroundTasks(agent.toolUseId))
        .then((answer) => {
          moved = answer === true
        })
      if (!(await answeredWithin(asked, childAnswerTimeoutMs, { rejectAsUnanswered: true })) || !moved) return
      if (state.query !== query || state.subagents.get(agent.toolUseId) !== agent || agent.background) return
      agent.background = true
      deliver(state, [eventFor(state, 'subagent_status', subagentStatusFields(agent, 'running'))])
    }
    const moving = Promise.all(waitedOn.map(moveOne)).then(() => {
      if (state.agentsMoving === moving) state.agentsMoving = null
    })
    state.agentsMoving = moving
    return moving
  }

  // A steered message is read once the running tool round ends, so a command
  // that the turn waits on, a build or a long test run, held it back for as
  // long as it ran. It goes to the background, as Ctrl+B does in a terminal:
  // its call returns at once, the message is read, and Claude hears of the
  // command's end as of any background one. Claude Code reports a command only
  // once it has run for a few seconds, and can move it only then, so one that
  // is reported while the message still waits is moved as it is, and a short
  // one never is. A child that refuses leaves the command where it was.
  function moveWaitedOnCommandsToBackground(state: SessionState): void {
    const query = state.query
    if (!state.steerWaiting || !query || typeof query.backgroundTasks !== 'function') return
    for (const tracked of state.tasks.values()) {
      const { toolUseId } = tracked
      if (tracked.background || tracked.moving || tracked.task.kind !== 'command') continue
      if (!toolUseId || !state.openToolUseIds.has(toolUseId)) continue
      tracked.moving = true
      void Promise.resolve()
        .then(() => query.backgroundTasks(toolUseId))
        .catch(() => undefined)
    }
  }

  // Stop, on a child that never acknowledges it, ends the child. A process
  // wedged inside WSL — or anywhere — holds the turn's permission callback and
  // reads none of what it is sent, so the card's Allow and the composer's Stop
  // both landed in a process that would never act on them, and the chat had no
  // way out but closing it. Ended, the next message respawns the child on the
  // same session (resumed), which is what a person retrying expects.
  function endUnresponsiveChildAfterStop(state: SessionState, acknowledged: Promise<boolean>): void {
    const query = state.query
    if (!query) return
    void acknowledged.then((answered) => {
      if (!answered && state.query === query) disposeChild(state, 'stop-unanswered')
    })
  }

  function resolveAllPendingPermissions(state: SessionState, decision: PermissionDecision): void {
    const pending = Array.from(state.pendingPermissions.values())
    state.pendingPermissions.clear()
    for (const { resolve } of pending) resolve(decision)
  }

  function resolvePendingPermissionsForTurn(state: SessionState, turnId: string, decision: PermissionDecision): void {
    for (const [requestId, pending] of Array.from(state.pendingPermissions)) {
      if (pending.turnId !== turnId) continue
      state.pendingPermissions.delete(requestId)
      pending.resolve(decision)
    }
  }

  function disposeChild(state: SessionState, reason: ChildEndReason): boolean {
    const hadChild = state.query !== null
    if (hadChild) logChildEnd(state, reason)
    stopTrackedSubagents(state)
    stopTrackedTasks(state)
    stopTrackedWorkflows(state)
    resolveAllPendingPermissions(state, { approved: false })
    endTurn(state)
    state.pendingSendUuids.clear()
    state.interruptedSendUuids.clear()
    state.textSeam = false
    state.openToolUseIds.clear()
    state.inputQueue?.end()
    state.inputQueue = null
    state.abort?.abort()
    state.abort = null
    state.query = null
    state.extensionServers = null
    state.childPreset = null
    state.childMode = null
    state.cliMode = null
    state.cliSpawnMode = null
    state.requestedSpawnMode = null
    state.bypassRefused = false
    state.childPid = null
    state.spawnedAt = null
    state.commandOutputTails?.stopAll()
    state.commandOutputTails = null
    if (state.skillPluginDir) removeSkillPlugin(state.skillPluginDir)
    state.skillPluginDir = null
    if (state.projectCommands) removeSkillPlugin(state.projectCommands.dir)
    state.projectCommands = null
    return hadChild
  }

  // One line in the log each time a child ends, with why and with the
  // background work that ended with it, so that a loss of that work can be
  // traced to its cause. It carries no message content, prompts or paths.
  function logChildEnd(state: SessionState, reason: ChildEndReason): void {
    let agents = 0
    for (const agent of state.subagents.values()) if (agent.background) agents++
    let shells = 0
    for (const tracked of state.tasks.values()) if (tracked.background) shells++
    // not-copy: this goes only to the server's log, which no window shows.
    const exit =
      reason !== 'cli-exited'
        ? ''
        : state.childExit
          ? ` with exit code ${state.childExit.code ?? 'none'} and signal ${state.childExit.signal ?? 'none'}`
          : ' before its exit code was known'
    console.info(
      `[claude-agent] The agent process of session ${state.sessionId} ended because ${CHILD_END_WORDS[reason]}${exit}. ` +
        `${agents} background agents and ${shells} background shells or monitors were running in it.`,
    )
  }

  // Background agents run inside the child: when it goes, they go with it. Say
  // so, or their lanes would read as working forever.
  function stopTrackedSubagents(state: SessionState): void {
    const stopped = Array.from(state.subagents.values())
    state.subagents.clear()
    const error = copy.main.providers.claudeAgentProvider.theAgentStoppedWhenIts
    for (const agent of stopped)
      tellSession(state, eventFor(state, 'subagent_status', { ...subagentStatusFields(agent, 'stopped'), error }))
  }

  // Whether the live child runs under the session's recorded preset.
  function childHonorsPreset(state: SessionState): boolean {
    return state.childPreset === state.permissionPreset && state.childMode === ownSdkMode(state)
  }

  // Shells and monitors run inside the child too, and end with it. The list
  // the chat shows is emptied, so it does not go on waiting on a monitor that
  // will never report.
  function stopTrackedTasks(state: SessionState): void {
    const listed = backgroundWorkList(state)
    state.tasks.clear()
    state.taskRuns.clear()
    forgetScheduleStop(state)
    state.schedules = []
    state.keptSchedules = []
    if (state.scheduleTimer) clearTimeout(state.scheduleTimer)
    state.scheduleTimer = null
    state.monitorCalls.clear()
    if (listed.length === 0) return
    tellSession(state, eventFor(state, 'session_updated', { backgroundTasks: [] }))
  }

  // Brings the schedules the child is kept for up to date: at each turn's end,
  // and again when time alone changes them. They join the background work the
  // chat lists, which is what keeps an idle child, and never wake a chat that
  // rests, so the chat does not read as working. What is not kept is said.
  function followSchedules(state: SessionState): void {
    if (state.scheduleTimer) clearTimeout(state.scheduleTimer)
    state.scheduleTimer = null
    const at = now()
    const { kept, far, lapsed, changesAt } = keptSchedules(state.schedules, state.lastMessageAt, at)
    const changed = JSON.stringify(kept) !== JSON.stringify(state.keptSchedules)
    state.keptSchedules = kept
    const words = copy.main.providers.claudeAgentProvider
    const newlyFar = far.filter((id) => !state.farSchedulesTold.has(id))
    for (const id of newlyFar) state.farSchedulesTold.add(id)
    const notices = [
      ...(newlyFar.length > 0 ? [words.scheduleTooFarOff] : []),
      ...(lapsed && !state.scheduleLapseTold ? [words.schedulesLapsed] : []),
    ]
    if (lapsed) state.scheduleLapseTold = true
    if (changed) deliver(state, [eventFor(state, 'session_updated', { backgroundTasks: backgroundWorkList(state) })])
    for (const notice of notices) deliver(state, [eventFor(state, 'session_updated', { notice })])
    if (changesAt === null) return
    // A timer cannot be set further off than this; it only looks again.
    const wait = Math.min(Math.max(changesAt - at, 1000), 2 ** 31 - 1)
    state.scheduleTimer = setTimeout(() => followSchedules(state), wait)
    state.scheduleTimer.unref?.()
  }

  // Claude Code has no request that ends a schedule (`stopTask` answers and
  // leaves it), so a Stop ends the child that would run it, once no turn and no
  // background agent, which has a Stop of its own, is left in it. Until then
  // the schedule stays listed, since it can still run.
  function endStoppedSchedules(state: SessionState): void {
    if (!state.schedulesToStop || state.turn) return
    for (const agent of state.subagents.values()) if (agent.background) return
    if (state.keptSchedules.length > 0) disposeChild(state, 'schedule-stopped')
    else forgetScheduleStop(state)
  }

  // A background agent's end is followed by the exchange in which Claude reads
  // its answer, so the child is ended after that one: its init calls the wait
  // off, and its result asks again. The wait is for an end that nothing follows.
  function followStoppedSchedules(state: SessionState, message: Record<string, unknown>): void {
    if (!state.schedulesToStop) return
    if (message.type === 'result') return endStoppedSchedules(state)
    if (message.type !== 'system') return
    if (message.subtype !== 'init' && message.subtype !== 'task_notification') return
    if (state.stopSchedulesTimer) clearTimeout(state.stopSchedulesTimer)
    state.stopSchedulesTimer = null
    if (message.subtype === 'init') return
    state.stopSchedulesTimer = setTimeout(() => endStoppedSchedules(state), STOPPED_SCHEDULE_WAIT_MS)
    state.stopSchedulesTimer.unref?.()
  }

  function forgetScheduleStop(state: SessionState): void {
    state.schedulesToStop = false
    if (state.stopSchedulesTimer) clearTimeout(state.stopSchedulesTimer)
    state.stopSchedulesTimer = null
  }

  function noteMessageSent(state: SessionState): void {
    forgetScheduleStop(state)
    state.lastMessageAt = now()
    state.scheduleLapseTold = false
  }

  // A workflow ends with the child that runs it: each still running is told
  // stopped, its agents' lanes closed, and its transcripts no longer read.
  function stopTrackedWorkflows(state: SessionState): void {
    if (state.workflowPoll) clearInterval(state.workflowPoll)
    state.workflowPoll = null
    for (const event of workflowEvents(state, state.workflows.endAll())) tellSession(state, event)
  }

  // While a workflow has an agent whose transcript has more to say, read on
  // in it every so often, and stop once none has.
  function followWorkflows(state: SessionState): void {
    if (state.workflowPoll || !state.workflows.busy) return
    let reading = false
    state.workflowPoll = setInterval(() => {
      if (reading) return
      reading = true
      void state.workflows
        .poll()
        .then((specs) => deliver(state, workflowEvents(state, specs)))
        .catch(() => undefined)
        .finally(() => {
          reading = false
          if (!state.workflows.busy && state.workflowPoll) {
            clearInterval(state.workflowPoll)
            state.workflowPoll = null
          }
        })
    }, WORKFLOW_POLL_MS)
    state.workflowPoll.unref?.()
  }

  // Whether the child can be replaced now without ending anything. A
  // background agent, shell or monitor works inside the child with no turn
  // open, so an idle turn alone does not say the child is free.
  function childIsIdle(state: SessionState): boolean {
    return !state.turn && !backgroundWorkRunning(state)
  }

  // A background agent, shell, monitor or schedule the live child has: work that ends
  // with the child, so a setting that would replace it waits for it instead.
  function backgroundWorkRunning(state: SessionState): boolean {
    if (!state.query) return false
    for (const agent of state.subagents.values()) if (agent.background) return true
    for (const tracked of state.tasks.values()) if (tracked.background) return true
    return state.keptSchedules.length > 0
  }

  // Move the live child to another effort over the control channel, as
  // /effort does, rather than respawning it. False when it cannot: no child,
  // or a Claude Code that refuses or does not answer the request (one older
  // than `apply_flag_settings`). No effort is the model's own default, which
  // a null effortLevel goes back to.
  async function applyEffortLive(state: SessionState, effort: string | undefined): Promise<boolean> {
    const query = state.query
    if (!query || typeof query.applyFlagSettings !== 'function') return false
    const applied = await answeredWithin(
      query.applyFlagSettings({ effortLevel: (effort ?? null) as EffortLevel | null }),
      childAnswerTimeoutMs,
      { rejectAsUnanswered: true },
    )
    return applied && state.query === query
  }

  // Put the live child on its model's faster speed, or back on the standard
  // one. A model that has none (undefined) is told only to leave it. False
  // when Claude Code did not take it (one older than `apply_flag_settings`),
  // and the turn then runs at the speed that the child was on.
  async function applyFastLive(state: SessionState, fast: boolean | undefined): Promise<boolean> {
    if (state.fast === (fast ?? false) || (fast === undefined && state.fast === undefined)) return true
    const query = state.query
    if (!query || typeof query.applyFlagSettings !== 'function') return false
    const applied = await answeredWithin(query.applyFlagSettings({ fastMode: fast === true }), childAnswerTimeoutMs, {
      rejectAsUnanswered: true,
    })
    if (!applied || state.query !== query) return false
    state.fast = fast === true
    if (fast !== true) delete state.fastRefusal
    return true
  }

  // Claude Code takes the faster speed and then runs at the standard one where
  // the account cannot pay for it, or while it is resting after a limit. The
  // chat says so, once for each reason, since its switch reads as on.
  function fastRefusalEvents(
    state: SessionState,
    message: { type?: unknown; fast_mode_state?: unknown; fast_mode_disabled_reason?: unknown },
  ): ConversationEvent[] {
    if (message.type !== 'result' || !state.fast || !message.fast_mode_state) return []
    if (message.fast_mode_state === 'on') {
      delete state.fastRefusal
      return []
    }
    const reason =
      message.fast_mode_state === 'cooldown' ? 'cooldown' : String(message.fast_mode_disabled_reason ?? 'unknown')
    if (state.fastRefusal === reason) return []
    state.fastRefusal = reason
    const words = copy.main.providers.claudeAgentProvider.fastDidNotRun
    return [
      eventFor(state, 'session_updated', {
        notice:
          reason === 'cooldown'
            ? words.cooldown
            : reason === 'extra_usage_disabled'
              ? words.extraUsageOff
              : words.unavailable,
      }),
    ]
  }

  // A child that does not run under the session's recorded preset is replaced
  // before the next message (ensureQuery), unless background work runs in it.
  // Then it is moved over the control channel instead: to the preset's own
  // mode, or under `none`, whose mode no request names, to 'default', which
  // asks before anything that changes something, until the work drains and
  // the next message can respawn it. A child that will not move is replaced
  // all the same: running a message under looser permissions than the person
  // chose is worse than ending the work.
  async function reconcilePresetWhileBusy(state: SessionState): Promise<void> {
    const query = state.query
    if (!query || childHonorsPreset(state) || !backgroundWorkRunning(state)) return
    const target = nativePermissionMode(state, state.mode)
    const moved = await answeredWithin(query.setPermissionMode(target ?? 'default'), childAnswerTimeoutMs, {
      rejectAsUnanswered: true,
    })
    if (state.query !== query) return
    if (!moved) {
      disposeChild(state, 'setting-changed')
      return
    }
    if (target !== undefined) {
      state.childPreset = state.permissionPreset
      state.childMode = ownSdkMode(state)
    }
  }

  async function pump(state: SessionState, q: Query): Promise<void> {
    try {
      for await (const message of q as AsyncIterable<Record<string, unknown>>) {
        if (state.query !== q) return
        // A command's last output goes out ahead of its result, which replaces it.
        const commandEnded = state.commandOutputTails?.observe(message)
        if (commandEnded) await commandEnded
        if (state.query !== q) return
        if (state.interruptedSendUuids.size > 0) {
          // A new child exchange has begun, so whatever the stopped one left
          // unsaid will not come any more: an older CLI that ends an
          // interrupted exchange without a result cannot hold the next one up.
          if (message.type === 'system' && message.subtype === 'init') state.interruptedSendUuids.clear()
          else if (message.type !== 'system') {
            if (message.type !== 'result' || answersOnlyInterrupted(state.interruptedSendUuids, message)) {
              // Still read for where the session stands and what it cost —
              // the cost stays in the running total, so the next result
              // carries it — but shown nowhere.
              mapSdkMessage(state, message, { interrupted: true })
              if (message.type === 'result') state.interruptedSendUuids.clear()
              followStoppedSchedules(state, message)
              continue
            }
            // A result that also answers a message sent since: the stopped
            // exchange and the new one ended as one, and it is the new turn's.
            state.interruptedSendUuids.clear()
          }
        }
        if (message.type === 'system') {
          noteCommandList(state, message)
          noteMcpServers(state, message)
        }
        const forking = state.resumeAt !== null
        const ends = message.type === 'result' && resultEndsExchange(state.pendingSendUuids, message)
        const events = mapSdkMessage(state, message, { exchangeContinues: message.type === 'result' && !ends })
        // A step's pictures are on disk before the step says where they are.
        if (state.toolImageWrites?.length) await Promise.all(state.toolImageWrites.splice(0))
        deliver(state, [...fastRefusalEvents(state, message), ...events])
        if (message.type === 'user' && state.openToolUseIds.size === 0) state.steerWaiting = false
        moveWaitedOnCommandsToBackground(state)
        followWorkflows(state)
        if (ends) endTurn(state)
        followStoppedSchedules(state, message)
        // The fork point a rewind asked for is not in the session: this child
        // runs a session of its own nobody recorded. The next send starts a
        // child on the session as it was.
        if (forking && message.type === 'result' && state.resumeAt === null) {
          disposeChild(state, 'rewind')
          return
        }
      }
    } catch (error) {
      if (state.query !== q) return
      if (state.turn) {
        deliver(state, [
          eventFor(state, 'turn_failed', {
            turnId: state.turn.turnId,
            reason: 'provider',
            message: describeSpawnFailure(error, state.stderrTail, state.workspaceRoot),
            ...providerCursorPayload(state),
          }),
        ])
      }
    } finally {
      if (state.query === q) {
        // Child process ended (crash, auth failure, natural exit): close the
        // turn stream so a pending sendTurn resolves, keep the resume cursor.
        if (state.turn) {
          deliver(state, [
            eventFor(state, 'turn_failed', {
              turnId: state.turn.turnId,
              reason: 'provider',
              message: describeSpawnFailure(null, state.stderrTail, state.workspaceRoot),
              ...providerCursorPayload(state),
            }),
          ])
        }
        disposeChild(state, 'cli-exited')
        state.onChildExited?.()
      }
    }
  }

  // What the live child says its commands are, for the composer's `/` menu.
  // The init (sent at the start of every exchange) names them; a
  // `commands_changed` push replaces them whole. Published only when the list
  // changed, and never into the transcript: it is the folder's list, not
  // something that happened in the chat. A chat with skills attached runs its
  // child on those skills alone (the `skills` option) plus a plugin of its
  // own, so its list is not the folder's and is kept out of it.
  function noteCommandList(state: SessionState, message: Record<string, unknown>): void {
    if (message.subtype !== 'init' && message.subtype !== 'commands_changed') return
    if (message.subtype === 'init') {
      state.commandSkills = initSkillNames(message) ?? state.commandSkills
    }
    if (state.skillIds?.length || !state.workspaceRoot) return
    const known = conversationCommandsFor(CLAUDE_COMMANDS_CLI, state.workspaceRoot)
    const next =
      message.subtype === 'init'
        ? claudeCommandsFromInit(message, known.commands)
        : Array.isArray(message.commands)
          ? mapClaudeCommands(message.commands, { skills: state.commandSkills })
          : null
    if (!next) return
    // An init repeats the same names every exchange; only a change is news.
    // The repeat still says the list is current, so it is marked fresh: a `/`
    // typed later then reads it instead of starting a Claude process to ask
    // again. A push carries descriptions too, so it is taken whenever it arrives.
    if (message.subtype === 'init' && known.fetchedAt > 0 && !known.error && sameCommandNames(next, known.commands)) {
      touchConversationCommands(CLAUDE_COMMANDS_CLI, state.workspaceRoot)
      return
    }
    publishConversationCommands({ cli: CLAUDE_COMMANDS_CLI, cwd: state.workspaceRoot, commands: next })
  }

  // Every server the CLI loaded, from its own settings and plugins as well as
  // the ones this app gave it, with whether each connected: the init names
  // them all at the start of every exchange.
  function noteMcpServers(state: SessionState, message: Record<string, unknown>): void {
    if (message.subtype !== 'init' || !state.workspaceRoot || !Array.isArray(message.mcp_servers)) return
    const servers = message.mcp_servers.flatMap((entry: unknown) => {
      const { name, status } = (entry ?? {}) as { name?: unknown; status?: unknown }
      if (typeof name !== 'string' || !name || !isMcpServerStatus(status)) return []
      return [{ id: name, status }]
    })
    publishMcpServerStatus({ cli: CLAUDE_COMMANDS_CLI, cwd: state.workspaceRoot, servers, replace: true })
    // The init names each server's state; the child's own status adds why one
    // failed and how many tools a connected one brought.
    void refreshMcpServers(state)
  }

  // What a server is remembered by when it does not answer in time.
  function mcpDigestOf(state: SessionState, name: string): string | null {
    const given = state.mcpDigests?.get(name)
    return given === undefined ? mcpServerDigest(name, state.workspaceRoot) : given
  }

  // A server that timed out is not waited for at the next start; one that
  // connected is again.
  function noteMcpServerSpeed(state: SessionState, server: { name: string; status: string; error?: unknown }): void {
    const digest = mcpDigestOf(state, server.name)
    if (!digest) return
    if (server.status === 'connected') slowMcpServers.forget(digest)
    else if (server.status === 'failed' && mcpServerTimedOut(server.error) && !state.mcpTimeoutsNoted?.has(digest)) {
      ;(state.mcpTimeoutsNoted ??= new Set()).add(digest)
      slowMcpServers.timedOut(digest)
    }
  }

  // The person asked for this server themselves (Retry, Sign in, on or off),
  // so the next start waits for it like any other.
  function forgetSlowMcpServer(state: SessionState, name: string): void {
    const digest = mcpDigestOf(state, name)
    if (!digest) return
    slowMcpServers.forget(digest)
    state.mcpTimeoutsNoted?.delete(digest)
  }

  // Waits for every server but the ones left connecting beside the chat: the
  // child was told to wait for none of them, and the first message needs the
  // rest. Then follows the slow ones until each has connected or failed, so
  // that the chat's list of servers says so.
  async function settleOtherMcpServers(
    state: SessionState,
    q: Query,
    beside: (name: string) => boolean,
  ): Promise<void> {
    const until = now() + Math.min(mcpRegistrationTimeoutMs, MCP_FIRST_TURN_WAIT_MS)
    const pending = (statuses: ReadonlyMap<string, AgentMcpServerStatus>, of: (name: string) => boolean): boolean =>
      [...statuses].some(([name, status]) => status === 'pending' && of(name))
    let statuses = await answerWithin(refreshMcpServers(state), until - now(), new Map())
    while (state.query === q && pending(statuses, (name) => !beside(name)) && now() < until) {
      await sleep(MCP_SETTLE_POLL_MS)
      statuses = await answerWithin(refreshMcpServers(state), until - now(), statuses)
    }
    const followUntil = now() + MCP_REGISTRATION_TIMEOUT_MS
    const follow = async (): Promise<void> => {
      while (state.query === q && pending(statuses, () => true) && now() < followUntil) {
        await sleep(MCP_FOLLOW_POLL_MS)
        if (state.query === q) statuses = await refreshMcpServers(state)
      }
    }
    void follow()
  }

  // The state of each server the child lists, by name, published for the picker.
  async function refreshMcpServers(state: SessionState): Promise<Map<string, AgentMcpServerStatus>> {
    const q = state.query
    if (!q || !state.workspaceRoot || typeof q.mcpServerStatus !== 'function') return new Map()
    const listed = await q.mcpServerStatus().catch(() => null)
    if (!listed || state.query !== q) return new Map()
    for (const server of listed) noteMcpServerSpeed(state, server)
    publishMcpServerStatus({
      cli: CLAUDE_COMMANDS_CLI,
      cwd: state.workspaceRoot,
      replace: true,
      servers: listed.flatMap((server) =>
        isMcpServerStatus(server.status)
          ? [
              {
                id: server.name,
                status: server.status,
                ...(server.error ? { error: server.error } : {}),
                ...(Array.isArray(server.tools)
                  ? {
                      toolCount: server.tools.length,
                      // Its tools, for the MCP card: the registry cuts their
                      // words to size, as they are the server's own.
                      tools: server.tools.map((tool) => ({
                        name: tool.name,
                        description: tool.description,
                        readOnly: tool.annotations?.readOnly === true,
                        destructive: tool.annotations?.destructive === true,
                      })),
                    }
                  : {}),
              },
            ]
          : [],
      ),
    })
    return new Map(
      listed.flatMap((server) => (isMcpServerStatus(server.status) ? [[server.name, server.status] as const] : [])),
    )
  }

  function ensureQuery(state: SessionState): Promise<void> {
    // A preset the live child does not run under (changed after it spawned) is
    // reconciled here, so the turn about to start runs under the preset the
    // session actually recorded. The respawn below resumes the same provider
    // session, so the conversation continues rather than restarting.
    // One with background work in it was moved instead, or replaced, by
    // reconcilePresetWhileBusy before the turn came here.
    if (state.query && !childHonorsPreset(state) && !backgroundWorkRunning(state))
      disposeChild(state, 'setting-changed')
    // A child still registering its servers is not ready for a message yet.
    if (state.query) return state.spawning ?? Promise.resolve()
    // Two callers racing past the check above would each stage a plugin folder
    // and spawn a child, and only one of either would ever be cleaned up.
    state.spawning ??= spawnQuery(state).finally(() => {
      state.spawning = null
    })
    return state.spawning
  }

  // A spawn awaits several steps before the child starts. The session may be
  // stopped or suspended during any of them, and a child started after that
  // would belong to no session: invisible to the idle sweep and to quit.
  function assertSpawnWanted(state: SessionState, generation: number): void {
    if (state.spawnGeneration !== generation || sessions.get(state.sessionId) !== state)
      throw new Error(copy.main.providers.claudeAgentProvider.theConversationWasClosedBefore)
  }

  async function spawnQuery(state: SessionState): Promise<void> {
    const generation = state.spawnGeneration
    const executablePath = await resolveExecutable(state.cliRuntimes)
    assertSpawnWanted(state, generation)
    const sdkQuery = await loadQuery()
    // The managed policy's variables go last, over the person's own (agent-policy.ts).
    const env = withPolicyAgentEnv(
      'claude-code',
      await buildEnv({
        workspaceId: state.workspaceId,
        agentId: state.agentId,
        sessionId: state.sessionId,
      }),
    )
    assertSpawnWanted(state, generation)
    const instructions = await readProjectInstructions(state.workspaceRoot)
    const leftOut = instructions.tooLarge.join('\n')
    if (leftOut && leftOut !== state.instructionsLeftOut)
      state.startNotes.push(copy.main.providers.claudeAgentProvider.projectInstructionsTooLarge(instructions.tooLarge))
    state.instructionsLeftOut = leftOut
    const studioGateway = await options.resolveStudioMcpServer?.().catch(() => null)
    const extensions = options.extensionContributions?.() ?? { mcpServers: [], pluginDirs: [] }
    const launch = claudeMcpLaunch(
      studioGateway ? withAgentIdentity(studioGateway, env) : null,
      state.mcpServers ?? [],
      extensions.mcpServers,
    )
    // Only a chat that has the gateway has the pool's tools, and only one in a
    // git checkout has a repository to lease a worktree of.
    const leasesWorktrees = Boolean(studioGateway) && (await isInGitCheckout(state.workspaceRoot))
    // Studio's own lines first, so a project's instructions after them have
    // the last word on how that project wants its worktrees made. Every chat
    // is told how to show a chart: its replies are drawn by the app.
    const systemAppend = [
      leasesWorktrees ? worktreeLeaseInstruction(CLAUDE_WORKTREE_LEASE_TOOLS) : '',
      VISUALS_INSTRUCTION,
      studioGateway ? SURFACES_INSTRUCTION : '',
      state.knowledgeBase?.instruction ?? '',
      instructions.text,
    ]
      .filter(Boolean)
      .join('\n\n')
    const installed = await installedCli(state.cliRuntimes).catch(() => null)
    const claudeVersion = installed?.resolvedPath === executablePath ? installed.version : null
    // A server that did not answer last time is not waited for again.
    const mcpDigests = new Map<string, string | null>([
      ...(studioGateway ? [[studioGateway.id, null] as const] : []),
      ...Object.entries(
        claudeMcpServers([
          ...(state.mcpServers ?? []),
          ...handedToSession(state.mcpServers ?? [], extensions.mcpServers),
        ]),
      ).map(([name, server]) => [name, mcpServerDigest(name, server)] as const),
    ])
    const isSlow = (name: string): boolean => {
      const digest = mcpDigests.get(name)
      return digest === null
        ? false
        : slowMcpServers.has(digest === undefined ? mcpServerDigest(name, state.workspaceRoot) : digest)
    }
    const slowStart = claudeSlowMcpStart(
      launch,
      isSlow,
      [...mcpServerStatusFor(CLAUDE_COMMANDS_CLI, state.workspaceRoot).keys()].some(isSlow),
      claudeVersion,
    )
    const mcpServers = {
      atStart: slowStart?.mcpServers ?? launch.commandLine,
      control: slowStart?.control ?? launch.control,
      // Under the person's own setting of the same variable.
      env: { ...slowStart?.env },
    }
    await swept
    assertSpawnWanted(state, generation)
    // A resume walks the session file back from its newest entry; a gap a
    // crash left in it would bring back only the messages after the gap.
    let savedCostUsd = 0
    if (state.providerSessionId) {
      // The folder that this child's own environment names: BuildDog's,
      // which `claudeChatBaseEnv` set, or the volume folder in a container.
      const configDir = globalAgentConfigDir('claude', localAgentConfigContext(homedir(), env))
      const check = await ensureResumableTranscript(configDir, state.workspaceRoot, state.providerSessionId)
      const note = transcriptCheckNote(check)
      if (note) state.startNotes.push(note)
      if ((check.kind === 'ok' || check.kind === 'repaired') && check.savedCostUsd) savedCostUsd = check.savedCostUsd
      // Claude Code deletes a session's file after a while (30 days, unless
      // the person set another time), and a resume of one that is gone fails
      // on every message. The chat's own messages are handed to a new session.
      const lost = check.kind === 'missing' ? await state.onSessionLost?.() : null
      if (lost) {
        state.providerSessionId = null
        state.resumeAt = null
        state.lastChainUuid = null
        state.settledChainUuid = null
        state.handoff = { path: lost.handoffPath, owed: true }
      }
      // The chat's task list is held in memory, so a chat resumed after the
      // app restarted would start its next task tool row from an empty list:
      // a new task shown alone, an update shown as no list at all. It starts
      // from the list the CLI left on disk instead, the one the resumed
      // session goes on writing. Shown only; one that cannot be read is
      // left as before.
      if (state.claudeTasks === undefined && state.providerSessionId) {
        const listId = env.CLAUDE_CODE_TASK_LIST_ID?.trim() || state.providerSessionId
        const stored = await readStoredClaudeTasks(configDir, listId)
        if (stored && state.claudeTasks === undefined) state.claudeTasks = stored
      }
      assertSpawnWanted(state, generation)
    }
    // Claude Code refuses to start as root while bypass is allowed at all, the
    // opt-in included, and exits before the first message. A machine that
    // runs it as root (a container whose user is uid 0) gets no opt-in, and a
    // chat set to Bypass there says why it cannot run, instead of the CLI's
    // own message about a flag that the person never chose.
    const asRoot = runsAsRoot()
    const skillPlugin = state.skillIds?.length
      ? await stageAttachedSkills(tempDir, state.workspaceRoot, state.skillIds)
      : null
    // A project whose commands cannot be read starts its chat without them.
    const projectCommands = await stageProjectCommands(tempDir, state.workspaceRoot).catch(() => null)
    const permissionMode = nativePermissionMode(state, state.mode)
    // The last that can refuse the start. Nothing waits from here until the
    // child has these folders, so one refused is one to remove them for.
    try {
      assertSpawnWanted(state, generation)
      if (asRoot && permissionMode === 'bypassPermissions')
        throw new Error(copy.main.providers.claudeAgentProvider.bypassCannotRunAsRoot)
    } catch (error) {
      if (skillPlugin) removeSkillPlugin(skillPlugin)
      if (projectCommands) removeSkillPlugin(projectCommands.dir)
      throw error
    }
    state.skillPluginDir = skillPlugin
    state.projectCommands = projectCommands
    const plugins = [skillPlugin, projectCommands?.dir, ...extensions.pluginDirs].filter((dir): dir is string =>
      Boolean(dir),
    )
    const inputQueue = new PushStream<SDKUserMessage>()
    const abort = new AbortController()
    const handoffRule = handoffReadRule(state)
    const allowedTools = [
      ...(state.allowedTools ?? []),
      ...(handoffRule ? [handoffRule] : []),
      ...readableDirectoryRules(state),
    ]
    const heardAfterTool: HookCallback = async (input) => {
      if (input.hook_event_name !== 'PostToolUse' && input.hook_event_name !== 'PostToolUseFailure') return {}
      const failed = input.hook_event_name === 'PostToolUseFailure'
      state.toolHooks?.after({
        tool: input.tool_name,
        input: asRecord(input.tool_input) ?? {},
        callId: input.tool_use_id || null,
        output: failed ? input.error : input.tool_response,
        failed,
      })
      return {}
    }
    const queryOptions: Options = {
      cwd: state.workspaceRoot,
      pathToClaudeCodeExecutable: executablePath,
      // The CLI's own default row passes no model, as a terminal launch without
      // `--model` does.
      ...(state.modelId !== CONVERSATION_DEFAULT_MODEL_ID ? { model: state.modelId } : {}),
      ...(state.reasoningEffort ? { effort: state.reasoningEffort as Options['effort'] } : {}),
      includePartialMessages: true,
      // Current models answer with thinking blocks that hold no text unless
      // the summary is asked for. Asked with the flag alone: the SDK's
      // `thinking` option carries the same flag but also turns thinking on,
      // over a person who turned it off in their settings. A Claude Code that
      // does not know the flag exits on it, so it has to be known to be new
      // enough, and to be the one that this chat runs.
      ...(takesThinkingDisplay(claudeVersion) ? { extraArgs: { 'thinking-display': 'summarized' } } : {}),
      // A one-line "what it is doing now" for each running agent, forked from
      // the agent's own context about every 30s; shown on its lane and card.
      agentProgressSummaries: true,
      // Each running agent has a Stop of its own (stopSubagent, on its card
      // and its lane), so the turn's Stop need not end them: declared, an
      // interrupt spares the background agents and workflows and aborts the
      // turn alone. Without it the child kills them all, since it cannot know
      // they could be stopped one at a time, and an agent it killed so is
      // marked stopped by the person, which its own resume then refuses. A
      // Claude Code older than the option ignores it and kills them as before.
      perTaskStopAffordance: true,
      // Where auto mode's safety check cannot run, the call comes to canUseTool
      // as an approval card instead of being refused. Refused, a run that met
      // one ends in an error. Every chat asks: nothing tells a chat that
      // nobody watches apart, and a scheduled run's or an agent's chat already
      // waits on its cards for a person like any other.
      askWhenAutoModeCannotCheck: true,
      permissionMode,
      // Every child may be switched into bypass while it runs: the CLI takes
      // `setPermissionMode('bypassPermissions')` only from a child started with
      // this opt-in. The opt-in itself bypasses nothing; the mode does. It
      // also lets a `defaultMode` of bypassPermissions in the user's own
      // settings stand under `none`, which is that CLI's own default. Not as
      // root, where the CLI refuses to start with it (above).
      allowDangerouslySkipPermissions: !asRoot,
      ...(allowedTools.length ? { allowedTools } : {}),
      systemPrompt: { type: 'preset', preset: 'claude_code', ...(systemAppend ? { append: systemAppend } : {}) },
      // The knowledge base's folder, which is usually outside the project:
      // a directory of the session's own, so the agent reads it as it reads
      // the project, and Read allowed there (readableDirectoryRules).
      ...(state.knowledgeBase?.folder ? { additionalDirectories: [state.knowledgeBase.folder] } : {}),
      // Claude Code compacts an idle chat too, and one resumed after its cache
      // went cold. A chat that BuildDog compacts has the one alone. A version
      // that does not know the setting passes it over.
      // The managed policy's variables ride in the same settings, above the
      // person's own (claude-pinned-settings.ts).
      ...claudeSettingsOption(state.compactedByStudio ? { idleCompaction: false } : undefined),
      // Never the repository's own settings. `.claude/settings.json` and
      // `settings.local.json` can carry allow rules, which would answer tool
      // permissions before canUseTool is asked and so skip the approvals a
      // session on the CLI's default would show here, and hooks, which run
      // commands on this machine as soon as the session starts. Omitting the option loads every source,
      // so the list is always explicit. What the project contributes that the
      // agent does need arrives another way: its CLAUDE.md, with what that
      // imports and its rules, through the system prompt above
      // (claude-project-instructions.ts), attached skills as a plugin of their own, and the
      // project's `.claude/commands` as another (claude-project-commands.ts).
      settingSources: ['user'],
      // Which is also why the app's MCP gateway is passed here rather than
      // read from the workspace's `.mcp.json`: a project's MCP servers are
      // project settings, and this child loads none. The session's own servers
      // (a connector run's) are handed over once the child runs, most of them
      // (claudeMcpLaunch says which); the person's user-scoped servers still
      // load from their own configuration.
      //
      // On the command line, not in the SDK's first request, which is its
      // default: that starts Claude Code with a flag that versions before
      // 2.1.326 exit on, so every chat on one failed. `ps` learns nothing from
      // it, since claudeMcpLaunch leaves only references to values there.
      // A server left to connect beside the chat carries its secrets, so then
      // they all go in that request, on a version known to read it.
      ...(Object.keys(mcpServers.atStart).length > 0
        ? { mcpServers: mcpServers.atStart, mcpServersDelivery: slowStart?.delivery ?? ('argv' as const) }
        : {}),
      // Plain `--plugin-dir`, never `skipMcpDiscovery`: the SDK spells that
      // `--plugin-dir-no-mcp`, which a Claude Code older than the SDK does not
      // know, and the child exits on it. There is nothing to skip anyway: the
      // staged plugins are written here with no `.mcp.json` and no
      // `mcpServers`, so they carry skills and commands and nothing else.
      ...(plugins.length ? { plugins: plugins.map((dir) => ({ type: 'local' as const, path: dir })) } : {}),
      ...(state.skillIds?.length ? { skills: state.skillIds.map(attachedSkillName) } : {}),
      // The values the command line's MCP servers name by reference (claudeMcpLaunch).
      env: withClaudeTaskTools({ ...mcpServers.env, ...env, ...launch.env }),
      abortController: abort,
      canUseTool: (toolName, toolInput, callbackOptions) =>
        handleCanUseTool(state, toolName, toolInput, callbackOptions?.signal, callbackOptions),
      // An MCP server's own question. Without this the CLI declines each one,
      // and nobody is told that the server asked.
      onElicitation: (request, { signal }) =>
        answerMcpElicitation(request, (questions) => askOnCard(state, questions, signal)),
      hooks: {
        PreToolUse: [
          {
            // Seconds, well beyond the six extensions' hooks may take in all
            // (EXTENSION_HOOK_TOOL_BUDGET_MS): a CLI that gave up on the hook
            // would run the call, past a guard that refuses when it fails.
            timeout: CLAUDE_PRE_TOOL_HOOK_TIMEOUT_S,
            hooks: [
              async (input) => {
                if (input.hook_event_name === 'PreToolUse') {
                  if (relayedCall(state, input.tool_name, input.tool_input)) return {}
                  if (
                    state.mode === 'ask' &&
                    !['file_read', 'search', 'list', 'web'].includes(inferConversationToolKind(input.tool_name))
                  ) {
                    state.declinedToolUseIds.add(input.tool_use_id)
                    return beforeTool('deny', copy.main.providers.claudeAgentProvider.askModePermitsReadOnly)
                  }
                  if (leasesWorktrees && redirectsToWorktreeLease(state, input.tool_name, input.tool_input)) {
                    state.declinedToolUseIds.add(input.tool_use_id)
                    return beforeTool('deny', worktreeLeaseRedirect(CLAUDE_WORKTREE_LEASE_TOOLS))
                  }
                  // Extensions' hooks decide next: a refusal names the
                  // extension to the agent, and changed input still goes on
                  // to whatever the chat's permission mode does with it.
                  const hooked = await extensionToolHooks(state, input.tool_name, input.tool_input, input.tool_use_id)
                  // Not marked declined: the step shows the refusal's words, which
                  // name the extension, where a declined one says only that.
                  if (hooked?.kind === 'deny') return beforeTool('deny', hooked.reason)
                  const updatedInput = hooked?.kind === 'change' ? { updatedInput: hooked.input } : {}
                  if (manualAsks(state, input.tool_name)) {
                    await state.onBeforeTool?.(input.tool_name)
                    return beforeTool(
                      'ask',
                      copy.main.providers.claudeAgentProvider.manualModeAsksBeforeEvery,
                      updatedInput,
                    )
                  }
                  await state.onBeforeTool?.(input.tool_name)
                  if (hooked?.kind === 'change')
                    return { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, ...updatedInput } }
                }
                return {}
              },
            ],
          },
        ],
        // The only place Claude Code lists what Claude scheduled for later.
        Stop: [
          {
            hooks: [
              async (input) => {
                if (input.hook_event_name === 'Stop' && state.abort === abort) {
                  state.schedules = readClaudeSchedules(input.session_crons)
                  followSchedules(state)
                }
                return {}
              },
            ],
          },
        ],
        // Extensions hear each finished call; nothing waits for them.
        PostToolUse: [{ hooks: [heardAfterTool] }],
        PostToolUseFailure: [{ hooks: [heardAfterTool] }],
      },
      // Spawn the child ourselves (same command/args the SDK computed) so the
      // PID is known: process-tree diagnostics attribute the headless child to
      // this session, and the SDK exposes no PID of its own.
      spawnClaudeCodeProcess: (spawnInput: SpawnOptions): SpawnedProcess =>
        spawnTrackedChild(state, () => spawnLocalChild(spawnInput), now),
      ...(state.providerSessionId ? { resume: state.providerSessionId } : {}),
      // After a rewind the child forks the session at the kept turn's last
      // entry, so the turns after it leave the context and the session they
      // were in stays as it was.
      ...(state.providerSessionId && state.resumeAt ? { resumeSessionAt: state.resumeAt, forkSession: true } : {}),
    }
    const q = sdkQuery({ prompt: inputQueue, options: queryOptions })
    state.query = q
    delete state.fast
    const taskOutputRoot = (options.claudeTaskOutputRoot ?? claudeTaskOutputRoot)(env)
    state.commandOutputTails?.stopAll()
    state.commandOutputTails = taskOutputRoot
      ? createClaudeCommandOutput({
          root: taskOutputRoot,
          cwd: state.workspaceRoot,
          ...(options.commandOutputPollMs !== undefined ? { pollMs: options.commandOutputPollMs } : {}),
          emit: (chunk) => {
            // Only into the turn the command runs in: a partial step must not
            // open a turn of its own.
            const turn = openTurn(state)
            if (state.query !== q || !turn) return
            deliver(state, [
              eventFor(state, 'tool_output', {
                turnId: turn.turnId,
                toolCallId: chunk.toolUseId,
                toolUseId: chunk.toolUseId,
                output: chunk.output,
                outputMode: 'append',
                totalBytes: chunk.totalBytes,
                partial: true,
                status: 'ok',
                isError: false,
              } satisfies ConversationToolOutputPayload),
            ])
          },
        })
      : null
    // A resumed child restores the session's saved cost total and reports it
    // in its first result; only what it adds from here is this turn's.
    state.queryCostUsd = savedCostUsd
    const handedServers = handedToSession(state.mcpServers ?? [], extensions.mcpServers)
    state.extensionServers = {
      handed: handedExtensionServers(handedServers),
      commandLine: new Set(handedServers.flatMap((server) => (server.id in mcpServers.atStart ? [server.id] : []))),
    }
    state.mcpDigests = mcpDigests
    state.mcpConnectingBeside = new Set(Object.keys(mcpServers.atStart).filter((name) => !(name in launch.commandLine)))
    state.mcpTimeoutsNoted = new Set()
    state.childPreset = state.permissionPreset
    state.childMode = ownSdkMode(state)
    state.requestedSpawnMode = permissionMode ?? null
    state.bypassRefused = false
    state.inputQueue = inputQueue
    state.abort = abort
    void pump(state, q)
    void reportSupportedAgents(state, q)
    void reportAccount(state, q)
    if (Object.keys(mcpServers.control).length === 0 && !slowStart) return
    if (Object.keys(mcpServers.control).length > 0) await registerMcpServers(state, q, mcpServers.control)
    if (slowStart) await settleOtherMcpServers(state, q, isSlow)
    // Stopped or replaced while the servers connected: the turn that asked
    // for this child has nothing to send its message to.
    if (state.query !== q) throw new Error(copy.main.providers.claudeAgentProvider.theConversationWasClosedBefore)
  }

  // The servers a live child takes over its control channel: all but the ones
  // it was started with because they were slow, which it already has. Set
  // again there, one would hold the child until it answered.
  function overControlChannel(
    state: SessionState,
    servers: NonNullable<Options['mcpServers']>,
  ): NonNullable<Options['mcpServers']> {
    return Object.fromEntries(Object.entries(servers).filter(([id]) => !state.mcpConnectingBeside?.has(id)))
  }

  // What the installed extensions hand chats follows them into a live child
  // at each turn's start (extension-mcp-servers.ts): the servers it takes over
  // its control channel are set again there, so a server of an extension
  // killed, switched off, uninstalled or no longer approved since is
  // disconnected (and its local process stopped by the CLI) before the turn
  // runs, and one added since connects. One on the child's command line can
  // only go with the child, so then the child is replaced and the next one
  // resumes the session. A server whose extension's code changed under the
  // same launch is started again in place. Neither waits for background
  // work: a withdrawn server must not serve this turn.
  async function followExtensionServers(state: SessionState): Promise<void> {
    const q = state.query
    const started = state.extensionServers
    if (!q || !started || state.spawning) return
    const change = claudeExtensionServerChange(
      started,
      state.mcpServers ?? [],
      options.extensionContributions?.().mcpServers ?? [],
    )
    if (change.kind === 'unchanged') return
    if (change.kind === 'reconfigure') {
      // Set again, then each one whose code changed under the same launch is
      // started again: setting a server as it was leaves its old process.
      const answered = await answeredWithin(
        Promise.resolve()
          .then(() => q.setMcpServers(overControlChannel(state, change.control)))
          .then(async () => {
            for (const id of change.reconnect) await q.reconnectMcpServer(id)
          }),
        mcpRegistrationTimeoutMs,
        { rejectAsUnanswered: true },
      )
      if (state.query !== q) return
      if (answered) {
        state.extensionServers = { handed: change.handed, commandLine: started.commandLine }
        return
      }
    }
    disposeChild(state, 'setting-changed')
  }

  // A knowledge base set while the chat is open reaches the live child over
  // its control channel: its folder becomes readable without asking, and its
  // MCP server connects. The child goes on, with its background work and its
  // cached context; the runtime's message tells the agent. A child that will
  // not take it is replaced, unless background work runs in it: then a read of
  // the folder asks, and the next child has it all.
  async function followKnowledgeBase(state: SessionState): Promise<void> {
    const changed = state.knowledgeChanged
    if (!changed) return
    delete state.knowledgeChanged
    const q = state.query
    if (!q) return
    const extensionServers = options.extensionContributions?.().mcpServers ?? []
    const launch = claudeMcpLaunch(null, state.mcpServers ?? [], extensionServers)
    const onCommandLine = state.extensionServers?.commandLine
    let taken =
      typeof q.applyFlagSettings === 'function' &&
      (!changed.servers ||
        (Object.keys(launch.commandLine).every((id) => onCommandLine?.has(id) === true) &&
          [...(state.mcpConnectingBeside ?? [])].every(
            (id) => id in launch.control && mcpServerDigest(id, launch.control[id]) === state.mcpDigests?.get(id),
          )))
    if (taken)
      taken = await answeredWithin(
        Promise.resolve()
          .then(() => q.applyFlagSettings({ permissions: { allow: readableDirectoryRules(state) } }))
          .then(() => (changed.servers ? q.setMcpServers(overControlChannel(state, launch.control)) : undefined)),
        mcpRegistrationTimeoutMs,
        { rejectAsUnanswered: true },
      )
    if (state.query !== q || taken) return
    if (!backgroundWorkRunning(state)) disposeChild(state, 'setting-changed')
  }

  // The SDK would put these on the child's command line, one `--mcp-config`
  // argument that every user of the machine can read (`ps`). A connector's
  // server carries its secrets there: an API key in its `env`, a token in its
  // `headers` or its `args`. So they
  // go over the child's stdin, before its first message is sent; the CLI
  // answers once each has connected or given up, so their tools are there
  // from the first turn. One that fails is left out, as a failed connect was
  // under `--mcp-config`, and is named in the log by name alone: the CLI's
  // error text can repeat what the server was started with.
  async function registerMcpServers(
    state: SessionState,
    q: Query,
    servers: NonNullable<Options['mcpServers']>,
  ): Promise<void> {
    let failed = Object.keys(servers)
    const answered = await answeredWithin(
      Promise.resolve()
        .then(() => q.setMcpServers(servers))
        .then((result) => {
          failed = Object.keys(result?.errors ?? {})
        }),
      mcpRegistrationTimeoutMs,
    )
    // One of them held it to the end, and nothing says which: none is waited
    // for next time, until each has been seen to connect.
    if (!answered && state.query === q)
      for (const name of Object.keys(servers)) {
        const digest = mcpDigestOf(state, name)
        if (digest) slowMcpServers.timedOut(digest)
      }
    if (!answered || failed.length > 0) console.warn('[claude-agent] mcp-servers-unavailable', { servers: failed })
  }

  // How the session bills, from the account its initialize answered with: the
  // init's `apiKeySource: none` is a claude.ai login only on Anthropic's own
  // API. A cloud provider, a gateway or a key has no plan limits, and the
  // store forgets any subscription reading it held for one.
  async function reportAccount(state: SessionState, q: Query): Promise<void> {
    if (typeof q.initializationResult !== 'function') return
    const answer = await q.initializationResult().catch(() => null)
    if (!answer || state.query !== q) return
    const billing = claudeBillingOfAccount(answer.account, normalizeApiKeySource(answer.account?.apiKeySource))
    if (!billing) return
    state.usageBilling = billing.billing
    usageLimitsStore().noteBilling('claude', billing.billing, billing.plan)
  }

  // The native permission mode a chat mode runs the child in. Ask is plan mode
  // with a hook that reads `state.mode` for every tool call.
  function nativePermissionMode(state: SessionState, mode: SessionState['mode']) {
    return mode === 'plan' || mode === 'ask' ? 'plan' : sdkPermissionMode(state)
  }

  // Whether this call is the chat's first `git worktree add`, which is turned
  // back once with a pointer to the pool's tool. Here in the hook rather than
  // in canUseTool, which the CLI never asks under bypass or for a command the
  // person's own allow rules cover, and under every preset, bypass included:
  // it is guidance, not a permission, and the same command again goes on to
  // whatever the preset does with it (runs it, or asks).
  function redirectsToWorktreeLease(state: SessionState, toolName: string, toolInput: unknown): boolean {
    if (state.worktreeLeaseRedirected || toolName !== 'Bash') return false
    if (!runsGitWorktreeAdd(asRecord(toolInput)?.command)) return false
    state.worktreeLeaseRedirected = true
    return true
  }

  // A call the person asked for by writing to an agent: the messaging tool to
  // that agent, and the lookup that loads the tool, which the child keeps
  // deferred. Spent by the messaging call, so it answers for that one alone.
  function relayedCall(state: SessionState, toolName: string, toolInput: unknown): boolean {
    const expected = state.expectedAgentMessages
    if (!expected?.size) return false
    const input = asRecord(toolInput)
    if (toolName === 'ToolSearch') return typeof input?.query === 'string' && input.query.includes('SendMessage')
    if (toolName !== 'SendMessage' || typeof input?.to !== 'string') return false
    return expected.delete(input.to)
  }

  // What extensions' `agent.tool.before` hooks make of a call: null when none
  // hooks it (nothing awaited), a refusal, or the input they changed it to.
  async function extensionToolHooks(
    state: SessionState,
    toolName: string,
    toolInput: unknown,
    toolUseId: string,
  ): Promise<null | { kind: 'deny'; reason: string } | { kind: 'change'; input: Record<string, unknown> }> {
    const input = asRecord(toolInput) ?? {}
    const pending = state.toolHooks?.before({ tool: toolName, input, callId: toolUseId || null })
    if (!pending) return null
    const decided = await pending
    if (decided.kind === 'deny') return decided
    return JSON.stringify(decided.input) === JSON.stringify(input) ? null : { kind: 'change', input: decided.input }
  }

  // Whether Manual sends this call to a card even where the CLI would run it
  // unasked. 'default' already asks before edits and most commands, but it
  // runs the commands it judges read-only and whatever the person's own allow
  // rules name; Manual promises a card for every action that changes something
  // or reaches out. Read-only lookups still run, and questions and plans reach
  // canUseTool anyway. Read from the session's preset, not the child's, so
  // choosing Manual mid-reply holds the very next call.
  function manualAsks(state: SessionState, toolName: string): boolean {
    // Don't ask is at Manual's level and asks about nothing: what its rules do
    // not allow is refused, not carded.
    if (state.permissionPreset !== 'manual' || ownSdkMode(state) || state.mode === 'plan' || state.mode === 'ask')
      return false
    if (toolName === 'AskUserQuestion' || toolName === 'ExitPlanMode') return false
    // A tool the session was started pre-approved for stays pre-approved.
    if (state.allowedTools?.includes(toolName)) return false
    return !LOOKUP_TOOL_KINDS.has(claudeToolKind(toolName))
  }

  // Claude can enter plan mode on its own (EnterPlanMode), and a plan it then
  // had rejected leaves it there. The chat's own mode says otherwise, so a
  // reused child is moved back before the next message reaches it: to the
  // preset's mode, or under `none` to 'default', unless the child started in
  // plan mode, which is then the person's own default. One that will not move
  // is replaced when nothing runs in the background, and otherwise stays in
  // plan mode, which is the stricter of the two.
  async function leaveStrayPlanMode(state: SessionState): Promise<void> {
    const query = state.query
    if (!query || state.cliMode !== 'plan' || nativePermissionMode(state, state.mode) === 'plan') return
    const target = sdkPermissionMode(state)
    if (target === undefined && state.cliSpawnMode === 'plan') return
    const moved = await answeredWithin(query.setPermissionMode(target ?? 'default'), childAnswerTimeoutMs, {
      rejectAsUnanswered: true,
    })
    if (state.query !== query) return
    if (moved) state.cliMode = target ?? 'default'
    else if (!backgroundWorkRunning(state)) {
      disposeChild(state, 'setting-changed')
      await ensureQuery(state)
    }
  }

  // A child reads the project's commands when it starts. Before each message
  // the folder is read again, and a change is written into the child's staged
  // plugin and reloaded, as /reload-plugins does in a terminal, so the next
  // message runs the command as it now stands. A child started while the
  // project had none has no plugin to reload, and one whose CLI does not
  // reload, or does not answer, is replaced (resumed) instead, unless
  // background work runs in it: then the change waits for the next message.
  async function refreshProjectCommands(state: SessionState, waiting: string[]): Promise<void> {
    const query = state.query
    if (!query || state.spawning) return
    const files = await readProjectCommands(state.workspaceRoot).catch(() => null)
    if (!files || state.query !== query) return
    const staged = state.projectCommands
    const fingerprint = projectCommandsFingerprint(files)
    if (staged ? staged.fingerprint === fingerprint : files.length === 0) return
    if (staged && typeof query.reloadPlugins === 'function') {
      try {
        await writeProjectCommandsPlugin(staged.dir, files)
        staged.fingerprint = fingerprint
        if (state.query !== query) return
        // Held (it would change the tool list a cached prompt depends on,
        // which only the person's own plugins can do): the commands then
        // arrive with the next child, as the person's plugin change does.
        const reloaded = await answeredWithin(query.reloadPlugins({ holdOnCacheImpact: true }), childAnswerTimeoutMs, {
          rejectAsUnanswered: true,
        })
        if (reloaded || state.query !== query) return
      } catch {
        // Not written: the child is replaced below, and stages them afresh.
      }
    }
    if (backgroundWorkRunning(state)) waiting.push(copy.main.providers.claudeAgentProvider.theProjectsChangedCommands)
    else disposeChild(state, 'setting-changed')
  }

  // Move the live child to another chat mode over the control channel rather
  // than respawning it, which costs a cold start, a re-read of the session
  // file, and any background agent it had running. False when only a respawn
  // can do it: under `none`, default mode is the child's own configured one,
  // which no control-channel mode names.
  async function switchModeLive(state: SessionState, next: NonNullable<SessionState['mode']>): Promise<boolean> {
    if (!state.query || !childHonorsPreset(state)) return false
    const target = nativePermissionMode(state, next)
    if (target === undefined) return false
    if (target === nativePermissionMode(state, state.mode)) return true
    try {
      await state.query.setPermissionMode(target)
      return true
    } catch {
      return false
    }
  }

  // The agent types this child can spawn, with what each is for, so an agent's
  // card can say what kind of helper it is (custom agents included).
  async function reportSupportedAgents(state: SessionState, q: Query): Promise<void> {
    if (typeof q.supportedAgents !== 'function') return
    const agents = await q.supportedAgents().catch(() => null)
    if (!agents || state.query !== q) return
    deliver(state, [
      eventFor(state, 'session_updated', {
        providerSessionId: state.providerSessionId,
        agents: agents
          .filter((agent) => typeof agent?.name === 'string' && agent.name)
          .map((agent) => ({
            name: agent.name,
            ...(typeof agent.description === 'string' && agent.description ? { description: agent.description } : {}),
          })),
      }),
    ])
  }

  // Asks the person questions that no tool call of the model's carries (an MCP
  // server's): on the turn that is open, or on one opened for an agent that
  // still works in the background. With neither there is no one at work to ask
  // for, such as a server that asks as it starts, and it is dismissed.
  async function askOnCard(
    state: SessionState,
    questions: ConversationQuestion[],
    signal: AbortSignal,
  ): Promise<Record<string, string> | null> {
    const turn = openTurn(state) ?? (backgroundWorkList(state).length > 0 ? ensureContinuationTurn(state) : null)
    if (!turn || signal.aborted) return null
    turn.approvalSequence += 1
    const requestId = `${turn.requestId}_${turn.approvalSequence}`
    const decided = waitForDecision(state, turn.turnId, requestId, false, signal, true)
    turn.queue.push(
      eventFor(state, 'approval_requested', {
        turnId: turn.turnId,
        requestId,
        // not-copy: the name of a tool, which the chat's rows compare as they do the CLIs' own tool names.
        action: 'AskUserQuestion',
        input: { questions },
        toolKind: 'mcp',
        cwd: state.workspaceRoot,
        mustAsk: true,
        summary: questions[0]?.question,
        kind: 'question',
        questions,
      }),
    )
    const decision = await decided
    const answers = decision.approved ? (decision.answers ?? {}) : null
    turn.queue.push(
      eventFor(state, 'approval_resolved', {
        turnId: turn.turnId,
        requestId,
        approved: decision.approved,
        ...(answers ? { answers } : {}),
      }),
    )
    return answers
  }

  /** The person's answer to a card, or a refusal once whoever asked has gone. */
  async function waitForDecision(
    state: SessionState,
    turnId: string,
    requestId: string,
    bypassable: boolean,
    signal?: AbortSignal,
    fromServer = false,
  ): Promise<PermissionDecision> {
    const decision = await new Promise<PermissionDecision>((resolve) => {
      state.pendingPermissions.set(requestId, { turnId, resolve, bypassable, fromServer })
      signal?.addEventListener(
        'abort',
        () => {
          if (state.pendingPermissions.delete(requestId)) resolve({ approved: false })
        },
        { once: true },
      )
    })
    state.pendingPermissions.delete(requestId)
    return decision
  }

  async function handleCanUseTool(
    state: SessionState,
    toolName: string,
    toolInput: Record<string, unknown>,
    signal?: AbortSignal,
    permissionContext?: {
      agentID?: string
      toolUseID?: string
      defaultToNo?: boolean
      suppressAlwaysAllowRule?: boolean
      matchedAskRule?: unknown
      autoModeUnchecked?: true
    },
  ): Promise<PermissionResult> {
    // Bypass means no approval cards, subagents included. The CLI still asks
    // for some calls under bypassPermissions (an Explore subagent's compound
    // Bash it can't prove read-only), so answer those here. Two asks still
    // reach the person: a safety check the CLI marks as not approvable by a
    // stray keystroke, and one forced by the user's own `permissions.ask`
    // rule. Questions and plans are answers, not permissions, so they always
    // show. The child has to run under bypass, so a live switch to bypass
    // answers the rest of the reply too; and the chat has to still be on it,
    // so a stricter mode chosen while a child that could not take it goes on
    // bypassing holds whatever that child still asks about. A child whose own
    // settings refused bypass runs in a mode that asks on purpose: while the
    // chat is on Bypass, what it asks goes to the person, and the runtime does
    // not answer it as Bypass either (`mustAsk`). Nor does any mode answer a
    // call that auto mode's safety check could not judge: the person does, for
    // that call alone, so no "always allow" is offered for it.
    const autoModeUnchecked = permissionContext?.autoModeUnchecked === true
    const bypassable =
      !(state.bypassRefused && state.permissionPreset === 'bypass') &&
      state.mode !== 'plan' &&
      state.mode !== 'ask' &&
      toolName !== 'AskUserQuestion' &&
      toolName !== 'ExitPlanMode' &&
      !permissionContext?.defaultToNo &&
      !permissionContext?.matchedAskRule &&
      !autoModeUnchecked
    if (bypassable && state.childPreset === 'bypass' && state.permissionPreset === 'bypass')
      return { behavior: 'allow', updatedInput: toolInput }
    // A tool that fires after the turn's `result` (e.g. once a background
    // subagent completes and the model resumes) has no open turn. Open a
    // continuation turn so its approval card reaches the UI instead of being
    // auto-denied; deny only when there is no session channel to carry it.
    const turn = openTurn(state) ?? ensureContinuationTurn(state)
    if (!turn) return { behavior: 'deny', message: copy.main.providers.claudeAgentProvider.conversationTurnIsNotActive }
    turn.approvalSequence += 1
    const requestId = turn.approvalSequence === 1 ? turn.requestId : `${turn.requestId}_${turn.approvalSequence}`

    // Interactive tools become structured cards instead of plain allow/deny:
    // AskUserQuestion renders its options as buttons, ExitPlanMode shows the
    // plan for approval. Everything else is a generic tool-permission card.
    const questions = toolName === 'AskUserQuestion' ? parseAskUserQuestions(toolInput) : null
    const plan = toolName === 'ExitPlanMode' ? readPlanText(toolInput) : null
    // Claude Code keeps the plan in a file and names it on the request; the
    // workspace pane opens that file while it still holds this plan.
    const planFilePath = plan !== null && typeof toolInput.planFilePath === 'string' ? toolInput.planFilePath : null
    const requestPayload: Record<string, unknown> = {
      turnId: turn.turnId,
      requestId,
      action: toolName,
      input: toolInput,
      toolKind: claudeToolKind(toolName),
      cwd: state.workspaceRoot,
      ...(permissionContext?.agentID ? { originAgentId: permissionContext.agentID } : {}),
      ...(permissionContext?.defaultToNo ? { defaultToNo: true } : {}),
      ...(permissionContext?.suppressAlwaysAllowRule || autoModeUnchecked ? { suppressAlwaysAllowRule: true } : {}),
      // What bypass would still have asked (a safety check, the person's own
      // ask rule, anything in plan or ask mode): no mode answers it for them.
      ...(bypassable ? {} : { mustAsk: true }),
      summary: questions
        ? (questions[0]?.question ?? copy.main.providers.claudeAgentProvider.theAgentHasAQuestion)
        : plan !== null
          ? copy.main.providers.claudeAgentProvider.theAgentProposedAPlan
          : summarizeToolInput(toolName, toolInput),
      kind: questions ? 'question' : plan !== null ? 'plan' : 'tool',
      ...(questions ? { questions } : {}),
      ...(plan !== null ? { plan } : {}),
      ...(planFilePath ? { planFilePath } : {}),
    }
    turn.queue.push(eventFor(state, 'approval_requested', requestPayload))

    const decision = await waitForDecision(state, turn.turnId, requestId, bypassable, signal)
    let planTransitionError: string | undefined
    // A plan Claude entered on its own (EnterPlanMode) leaves plan mode on
    // approval too: the chat never chose it, so nothing else would.
    if (decision.approved && plan !== null && (state.mode === 'plan' || state.cliMode === 'plan')) {
      try {
        const target = sdkPermissionMode(state) ?? 'default'
        await state.query?.setPermissionMode(target)
        state.cliMode = target
        if (state.mode === 'plan') state.mode = 'default'
      } catch (error) {
        decision.approved = false
        planTransitionError =
          error instanceof Error ? error.message : copy.main.providers.claudeAgentProvider.couldNotLeavePlanMode
      }
    }
    turn.queue.push(
      eventFor(state, 'approval_resolved', {
        turnId: turn.turnId,
        requestId,
        approved: decision.approved,
        ...(decision.answers ? { answers: decision.answers } : {}),
      }),
    )
    if (!decision.approved) {
      if (permissionContext?.toolUseID) state.declinedToolUseIds.add(permissionContext.toolUseID)
      return {
        behavior: 'deny',
        message:
          planTransitionError ??
          (questions
            ? copy.main.providers.claudeAgentProvider.theUserDismissedTheQuestion
            : plan !== null
              ? copy.main.providers.claudeAgentProvider.theUserRejectedThisPlan
              : copy.main.providers.claudeAgentProvider.theUserDeniedThisTool) +
            (decision.reason ? copy.main.providers.claudeAgentProvider.andTheyWrote(decision.reason) : ''),
      }
    }
    if (questions) {
      // AskUserQuestion completes headlessly when the answers ride the input:
      // the CLI-side tool returns them to the model without prompting.
      return { behavior: 'allow', updatedInput: { ...toolInput, answers: decision.answers ?? {} } }
    }
    return { behavior: 'allow', updatedInput: toolInput }
  }

  const adapter: ClaudeAgentProviderAdapter = {
    id: CLAUDE_AGENT_PROVIDER_ID,
    // not-copy: the name of a product, which stays as the product spells it.
    displayName: 'Claude Code',
    capabilities: {
      permissionModes: [...conversationPermissionModes('claude-code')],
      tools: true,
      approvals: true,
      questions: true,
      planMode: true,
      images: true,
      skills: 'native',
      reasoningEfforts: [...CLAUDE_AGENT_REASONING_EFFORTS],
      interrupt: true,
      resume: true,
      subagents: true,
      cost: true,
      contextMeter: false,
      liveModelSwitch: true,
      // Claude Code runs the commands it lists when they open a message, its
      // own `/model`, `/effort` and `/clear` among them.
      agentCommands: true,
      mcpServerActions: ['reconnect', 'enable', 'disable', 'sign-in'],
      atMentions: true,
      steer: true,
      rewind: true,
      fork: true,
      handoff: true,
      stopSubagent: true,
      messageSubagent: true,
      sideQuestion: true,
      contextBreakdown: true,
    },
    sessions: 'stateful',
    acceptsMcpServers: true,
    resumeTakesInstructions: true,
    listModels: () => [...CLAUDE_AGENT_MODELS],

    startSession(input: MockAdapterSessionInput) {
      const state: SessionState = {
        sessionId: input.sessionId,
        workspaceId: input.workspaceId,
        agentId: input.agentId,
        providerId: input.providerId,
        modelId: input.modelId,
        workspaceRoot: input.workspaceRoot ?? '',
        cliRuntimes: input.cliRuntimes,
        permissionPreset: input.permissionPreset ?? 'none',
        ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
        allowedTools: input.allowedTools,
        ...(input.mcpServers?.length ? { mcpServers: input.mcpServers } : {}),
        skillPluginDir: null,
        projectCommands: null,
        onBeforeTool: input.onBeforeTool,
        ...(input.toolHooks ? { toolHooks: input.toolHooks } : {}),
        providerSessionId: input.resumeSessionId?.trim() || null,
        lastChainUuid: null,
        settledChainUuid: null,
        openToolUseIds: new Set(),
        resumeAt: (input.resumeSessionId?.trim() && input.resumeSessionAt?.trim()) || null,
        handoff: input.handoffPath?.trim()
          ? {
              path: input.handoffPath.trim(),
              owed: true,
              ...(input.handoffSeed ? { seed: input.handoffSeed } : {}),
            }
          : null,
        ...(input.readableDirectories?.length ? { readableDirectories: input.readableDirectories } : {}),
        ...(input.knowledgeBase ? { knowledgeBase: input.knowledgeBase } : {}),
        ...(input.compactedByStudio ? { compactedByStudio: true } : {}),
        query: null,
        extensionServers: null,
        inputQueue: null,
        abort: null,
        childPid: null,
        childExit: null,
        spawnedAt: null,
        turn: null,
        pendingPermissions: new Map(),
        childPreset: null,
        childMode: null,
        cliMode: null,
        cliSpawnMode: null,
        requestedSpawnMode: null,
        bypassRefused: false,
        pendingSessionEvents: [],
        onSessionEvent: input.onSessionEvent ?? null,
        ...(input.onChildExited ? { onChildExited: input.onChildExited } : {}),
        ...(input.onSessionLost ? { onSessionLost: input.onSessionLost } : {}),
        continuationSequence: 0,
        lastActivityAt: now(),
        stderrTail: '',
        queryCostUsd: 0,
        startNotes: [],
        schedules: [],
        keptSchedules: [],
        scheduleTimer: null,
        farSchedulesTold: new Set(),
        scheduleLapseTold: false,
        schedulesToStop: false,
        stopSchedulesTimer: null,
        lastMessageAt: now(),
        steerWaiting: false,
        spawning: null,
        spawnGeneration: 0,
        pendingSendUuids: new Set(),
        interruptedSendUuids: new Set(),
        textSeam: false,
        declinedToolUseIds: new Set(),
        subagents: new Map(),
        agentsMoving: null,
        agentLanes: new Map(input.knownSubagentLanes),
        tasks: new Map(),
        taskRuns: new Map(),
        workflows: new ClaudeWorkflows({ now }),
        workflowPoll: null,
        monitorCalls: new Map(),
        commandSkills: null,
        commandOutputShown: false,
        compactedInExchange: false,
        clearing: false,
      }
      sessions.set(input.sessionId, state)
      // Asked for now where nothing has yet, so that the first message's child
      // finds the answer.
      void installedCli(input.cliRuntimes).catch(() => undefined)
      return [
        eventFor(state, 'session_started', {
          providerSessionId: state.providerSessionId,
          // A rewind no turn has been sent after still applies on the next
          // restart, so the cursor this event records keeps it.
          ...(state.resumeAt ? { providerResumeAt: state.resumeAt } : {}),
          resumed: state.providerSessionId !== null,
        }),
        eventFor(state, 'session_ready'),
      ]
    },

    async *sendTurn(input: MockAdapterTurnInput): AsyncIterable<ConversationEvent> {
      const state = sessions.get(input.sessionId)
      if (!state) {
        yield turnFailure(
          input,
          'invalid_session',
          copy.main.providers.claudeAgentProvider.conversationSessionIsNotRegistered,
        )
        return
      }
      noteMessageSent(state)
      yield eventFor(state, 'turn_started', { turnId: input.turnId })
      // What waits for the chat's background work, said once the turn opens.
      const waiting: string[] = []
      // Whether the attached skills are among them, so that the note naming
      // the skills can leave them out without reading the words above.
      let skillsWaiting = false
      try {
        const nextMode = input.mode ?? 'default'
        // Each change below goes to the live child where it can, and
        // replaces the child where it cannot, unless background work runs in
        // it: that ends with the child, so the change waits, kept off the
        // session's state so the next message tries it again.
        if (state.reasoningEffort !== input.reasoningEffort) {
          if (!state.query || (await applyEffortLive(state, input.reasoningEffort))) {
            state.reasoningEffort = input.reasoningEffort
          } else if (backgroundWorkRunning(state)) {
            waiting.push(copy.main.providers.claudeAgentProvider.theNewEffort)
          } else {
            disposeChild(state, 'setting-changed')
            state.reasoningEffort = input.reasoningEffort
          }
        }
        if (state.mode !== nextMode) {
          if (await switchModeLive(state, nextMode)) state.mode = nextMode
          // Back to default from plan or ask: the child stays in the stricter
          // mode meanwhile. Into plan or ask it never waits, since the turn
          // would run with less care than the person asked for.
          else if (nextMode === 'default' && backgroundWorkRunning(state))
            waiting.push(copy.main.providers.claudeAgentProvider.defaultMode)
          else {
            disposeChild(state, 'setting-changed')
            state.mode = nextMode
          }
        }
        const skillIds = [...new Set(input.skills ?? [])].sort()
        if (JSON.stringify(skillIds) !== JSON.stringify(state.skillIds ?? [])) {
          if (backgroundWorkRunning(state)) {
            waiting.push(copy.main.providers.claudeAgentProvider.theAttachedSkills)
            skillsWaiting = true
          } else {
            disposeChild(state, 'setting-changed')
            state.skillIds = skillIds
          }
        }
        await refreshProjectCommands(state, waiting)
        await followKnowledgeBase(state)
        await followExtensionServers(state)
        await reconcilePresetWhileBusy(state)
        await ensureQuery(state)
        if (!(await applyFastLive(state, input.fast)) && input.fast && state.fastRefusal !== 'not-taken') {
          state.fastRefusal = 'not-taken'
          state.startNotes.push(copy.main.providers.claudeAgentProvider.fastDidNotRun.unavailable)
        }
        await leaveStrayPlanMode(state)
      } catch (error) {
        yield eventFor(state, 'turn_failed', {
          turnId: input.turnId,
          reason: 'spawn',
          message:
            error instanceof Error ? error.message : copy.main.providers.claudeAgentProvider.claudeCodeCouldNotBe,
          ...failurePayload(error),
        })
        return
      }
      const turn: ActiveTurn = {
        turnId: input.turnId,
        requestId: input.requestId,
        approvalSequence: 0,
        queue: new PushStream<ConversationEvent>(),
      }
      // Taking the session's turn over (a continuation opened in the window
      // before the runtime's busy guard could see it): end the queue being
      // replaced first, so its drain stops instead of awaiting an iterator
      // nobody will ever end.
      state.turn?.queue.end()
      state.turn = turn
      state.lastActivityAt = now()
      for (const pendingEvent of state.pendingSessionEvents.splice(0)) turn.queue.push(pendingEvent)
      for (const output of state.startNotes.splice(0))
        turn.queue.push(eventFor(state, 'command_output', { turnId: input.turnId, adapterNote: true, output }))
      if (waiting.length > 0)
        turn.queue.push(
          eventFor(state, 'session_updated', {
            // "The new effort and the attached skills will apply …"
            notice: copy.main.providers.claudeAgentProvider.willApplyOnceBackgroundWorkFinishes(waiting),
          }),
        )

      const onAbort = (): void => {
        interruptChild(state)
        resolveAllPendingPermissions(state, { approved: false })
        turn.queue.end()
      }
      if (input.signal?.aborted) {
        onAbort()
      } else {
        input.signal?.addEventListener('abort', onAbort, { once: true })
      }

      // The turn is the session's before its message reaches the child, and
      // nothing between the two yields: a steer finds this turn only once the
      // child has what it joins. The note naming the attached skills goes
      // ahead of prose only: Claude Code runs a message as a slash command
      // when it starts with `/`, and read after a note it would be prose. The
      // skills stay loaded for the command either way.
      const leadingCommand = leadingCommandFor(input.message, { cli: CLAUDE_COMMANDS_CLI, cwd: state.workspaceRoot })
      const opensWithCommand = leadingCommand !== null
      state.clearing = leadingCommand !== null && CLEAR_COMMAND_NAMES.has(leadingCommand)
      // A handoff's pointer goes ahead of the first message that is not a
      // command, once: a command is the CLI's to run, and read after the
      // pointer it would be prose. It waits for the next message instead.
      const seed =
        state.handoff?.owed && !opensWithCommand ? (state.handoff.seed ?? handoffSeedText(state.handoff.path)) : null
      // Skills that wait for background work are not loaded yet, so the note
      // does not name them.
      // not-copy: This is the message that the agent reads as its input.
      const message =
        input.skills?.length && !skillsWaiting && !opensWithCommand
          ? `Use the attached skills: ${input.skills.map(attachedSkillName).join(', ')}.\n\n${input.message}`
          : input.message
      if (!turn.queue.closed) {
        pushUserMessage(
          state,
          buildUserMessageContent(seed ? `${seed}\n\n${message}` : message, input.attachments, opensWithCommand),
        )
        if (seed && state.handoff) {
          state.handoff.owed = false
          turn.queue.push(eventFor(state, 'session_updated', { historySeeded: true }))
        }
      }

      try {
        for await (const event of turn.queue) yield event
      } finally {
        input.signal?.removeEventListener('abort', onAbort)
        if (state.turn === turn) state.turn = null
        // A permission that never resolved (turn torn down first) must not
        // leave the child blocked forever.
        resolvePendingPermissionsForTurn(state, turn.turnId, { approved: false })
        state.lastActivityAt = now()
      }
    },

    // A message for the turn that is running: it goes into the child's input
    // and the CLI takes it in at its next tool round, or, when none is left,
    // answers it by itself right after the reply it is writing. Either way the
    // running turn stays the one carrying the events, and ends only once a
    // result has answered this message too (pendingSendUuids). Nothing that
    // would respawn the child — a mode, effort, skills or preset change — is
    // applied here, since a respawn would drop the work the message is meant
    // to redirect; the next ordinary send applies it. An agent the turn is
    // waiting on goes to the background first, so the next tool round is now
    // rather than when the agent finishes, and the agent works on. So does a
    // command that the turn waits on.
    async steer(input: MockAdapterSteerInput): Promise<ConversationProviderSteerResult> {
      const state = sessions.get(input.sessionId)
      if (!state)
        return { ok: false, message: copy.main.providers.claudeAgentProvider.conversationSessionIsNotRegistered }
      const steerable = () => {
        const turn = openTurn(state)
        return Boolean(turn && turn.turnId === input.turnId && state.query && state.inputQueue)
      }
      if (!steerable()) return { ok: false, message: copy.main.providers.claudeAgentProvider.theAgentIsNotWorking }
      await moveWaitedOnAgentsToBackground(state)
      // The turn can end while the agents move: steered into then, the message
      // would start a turn of its own that nobody asked for, so it is refused,
      // and waits in the composer's queue for the next turn as any refused
      // steer does.
      if (!steerable()) return { ok: false, message: copy.main.providers.claudeAgentProvider.theAgentIsNotWorking }
      // Where the session stands as the message goes in: what "Edit from
      // here" on it goes back to.
      const sessionId = state.providerSessionId
      const at = state.settledChainUuid
      noteMessageSent(state)
      pushUserMessage(
        state,
        buildUserMessageContent(
          input.message,
          input.attachments,
          leadingCommandFor(input.message, { cli: CLAUDE_COMMANDS_CLI, cwd: state.workspaceRoot }) !== null,
        ),
      )
      state.lastActivityAt = now()
      // After the message, so that it is there when the command's call returns.
      state.steerWaiting = true
      moveWaitedOnCommandsToBackground(state)
      return { ok: true, ...(sessionId && at ? { providerCursor: { sessionId, at } } : {}) }
    },

    resolveApproval(input: MockAdapterApprovalInput) {
      const state = sessions.get(input.sessionId)
      if (!state) return []
      const pending = state.pendingPermissions.get(input.requestId)
      if (!pending) {
        // Nothing here is waiting on that answer any more — the child that
        // asked ended, or was replaced, while the card was up. Answering into
        // nothing left the card standing and the chat locked behind it with
        // no way on, so the card is closed instead, and a turn whose child is
        // gone is ended: the next message respawns it, resumed.
        const turnId = input.turnId || state.turn?.turnId
        const events = [
          eventFor(state, 'approval_resolved', {
            ...(turnId ? { turnId } : {}),
            requestId: input.requestId,
            approved: false,
          }),
        ]
        if (!state.query && turnId) {
          endTurn(state)
          events.push(
            eventFor(state, 'turn_failed', {
              turnId,
              reason: 'provider',
              message: copy.main.providers.claudeAgentProvider.claudeCodeStoppedWhileThis,
              ...providerCursorPayload(state),
            }),
          )
        }
        return events
      }
      state.pendingPermissions.delete(input.requestId)
      pending.resolve({ approved: input.approved, answers: input.answers })
      // approval_resolved is emitted through the still-open turn stream so the
      // transcript stays ordered; nothing to return here.
      return []
    },

    // An MCP server that asked hears only that its form was dismissed: words go to Claude, in the turn.
    hearsRefusal({ sessionId, requestId }) {
      return sessions.get(sessionId)?.pendingPermissions.get(requestId)?.fromServer !== true
    },

    declineWith({ sessionId, requestId, reason }) {
      const state = sessions.get(sessionId)
      const pending = state?.pendingPermissions.get(requestId)
      if (!state || !pending) return false
      state.pendingPermissions.delete(requestId)
      pending.resolve({ approved: false, reason })
      return true
    },

    setKnowledgeBase(sessionId, next) {
      const state = sessions.get(sessionId)
      if (!state) return
      const servers = JSON.stringify(state.mcpServers ?? []) !== JSON.stringify(next.mcpServers ?? [])
      state.knowledgeBase = next.knowledgeBase
      state.mcpServers = next.mcpServers
      if (state.query) state.knowledgeChanged = { servers: servers || state.knowledgeChanged?.servers === true }
    },
    // Live permission switch. The preset is recorded and pushed into a running
    // child through the SDK's `setPermissionMode`, which takes effect at once,
    // mid-reply included: Manual is the child's 'default' (and the hook in
    // `manualAsks`), Auto its classifier 'auto', Bypass its 'bypassPermissions'
    // (every child is spawned able to take it). Approvals already waiting that
    // bypass would not have asked are answered yes, through the same callback a
    // person's answer takes; the runtime answers the ones Auto covers
    // (shared/conversation/permissionModes.ts). `none` is the CLI's own default,
    // which no mode names: mid-reply the child drops to 'default' so nothing
    // looser carries on, and the next turn respawns it (resumed) as `none`
    // spawns; an idle child is replaced at once. A child that refuses the mode
    // is replaced the same way, and mid-reply that waits for the next message,
    // since disposing it would drop the reply the user is reading — though a
    // looser mode is answered by the runtime meanwhile, so only a stricter one
    // says so. A child that does not answer at all counts as refusing. A child a
    // background agent is still working in waits the same way, or the agent
    // would end with it.
    async setPermissionPreset(input: MockAdapterPermissionInput): Promise<ConversationProviderPermissionResult> {
      const state = sessions.get(input.sessionId)
      if (!state)
        return { ok: false, message: copy.main.providers.claudeAgentProvider.conversationSessionIsNotRegistered }
      state.permissionPreset = input.permissionPreset
      if (input.permissionMode) state.permissionMode = input.permissionMode
      else delete state.permissionMode
      state.lastActivityAt = now()
      // A chat held in Ask mode leaves it when the person picks a preset for
      // it, because the chat offers no other way out of Ask. The hook reads
      // `state.mode` for every call, so the refusals stop at once. The child
      // still runs in native plan mode, so it is moved below as for any other
      // preset change, even when the preset itself is the one that it has.
      const leavingAsk = state.mode === 'ask' && input.leaveAskMode === true
      if (leavingAsk) state.mode = 'default'
      if (state.mode === 'ask' || state.mode === 'plan')
        return { ok: true, notice: copy.main.providers.claudeAgentProvider.thePermissionPresetAppliesWhen }
      if (!state.query || (childHonorsPreset(state) && !leavingAsk)) return { ok: true }
      const next = state.permissionPreset
      const nextMode = ownSdkMode(state)
      const target = sdkPermissionMode(state)
      if (target === undefined && childIsIdle(state)) {
        disposeChild(state, 'setting-changed')
        return { ok: true }
      }
      const query = state.query
      const before = state.childPreset
      // Until the child answers, which mode it is on is not known: a switch
      // back made meanwhile sends its own mode rather than take the one this
      // is replacing as still in force, and the requests reach it in order.
      state.childPreset = null
      state.childMode = null
      // Bounded: a child that never answers the control request (a process
      // wedged inside WSL) held the switch — and the chip, and the answer the
      // person had just given — for as long as the process lived.
      const switched = await answeredWithin(query.setPermissionMode(target ?? 'default'), childAnswerTimeoutMs, {
        rejectAsUnanswered: true,
      })
      if (!switched) {
        if (state.query !== query) return { ok: true }
        // Which mode the child ends on is not known: it may yet take this one
        // late. It is trusted with neither, so a switch back sends its mode
        // and the next turn respawns the child, rather than taking the old
        // preset as still in force under a child that went to bypass.
        state.childPreset = null
        state.childMode = null
        if (childIsIdle(state)) {
          disposeChild(state, 'setting-changed')
          return { ok: true }
        }
        // A child leaving Ask is still in native plan mode, which refuses
        // changes on its own, so no preset is in force until the next turn
        // respawns it.
        if (leavingAsk) return { ok: true, notice: copy.main.providers.claudeAgentProvider.askModeEndsFromNextMessage }
        // A LOOSER mode is in force at once all the same: the child still
        // asks, and the runtime answers by the session's recorded mode
        // (permissionModeAllows), so the very next request the new mode covers
        // never reaches the person. Manual is in force at once too, through
        // the hook in `manualAsks`, which reads the session's preset. Only
        // another STRICTER mode waits — the child would run, unasked, what it
        // now should ask about — and only that is worth a sentence.
        if ((next === 'manual' && !nextMode) || (before && isLooserCliPermissionPreset(next, before)))
          return { ok: true }
        return { ok: true, notice: copy.main.providers.claudeAgentProvider.theStricterPermissionsApplyFrom }
      }
      if (state.query !== query) return { ok: true }
      // Moved again while the child answered: which mode it ended on is not
      // known here, so it is trusted with nothing more and the next turn
      // respawns it. `none` has no mode of its own either.
      const settled = target !== undefined && state.permissionPreset === next && ownSdkMode(state) === nextMode
      state.childPreset = settled ? next : null
      state.childMode = settled ? nextMode : null
      if (state.childPreset !== 'bypass') return { ok: true }
      for (const [requestId, pending] of Array.from(state.pendingPermissions)) {
        if (!pending.bypassable) continue
        state.pendingPermissions.delete(requestId)
        pending.resolve({ approved: true })
      }
      return { ok: true }
    },

    // The child is started for it when the chat is resting: its servers are
    // its own, and only a running one can reconnect or sign in to one.
    async mcpServerAction(input) {
      const state = sessions.get(input.sessionId)
      if (!state)
        return { ok: false, message: copy.main.providers.claudeAgentProvider.conversationSessionIsNotRegistered }
      try {
        await ensureQuery(state)
      } catch (error) {
        return {
          ok: false,
          message:
            error instanceof Error ? error.message : copy.main.providers.claudeAgentProvider.claudeCodeCouldNotBe,
        }
      }
      const q = state.query
      if (!q) return { ok: false, message: copy.main.providers.claudeAgentProvider.claudeCodeIsNotRunning }
      forgetSlowMcpServer(state, input.serverId)
      try {
        if (input.action === 'reconnect') await q.reconnectMcpServer(input.serverId)
        else if (input.action === 'enable' || input.action === 'disable')
          await q.toggleMcpServer(input.serverId, input.action === 'enable')
        else {
          // Not in the SDK's declared surface yet, but sent by its own client
          // (`mcp_authenticate`): the CLI answers the URL to sign in at and
          // listens for the callback itself.
          const authenticate = (q as unknown as { mcpAuthenticate?: (name: string) => Promise<unknown> })
            .mcpAuthenticate
          if (typeof authenticate !== 'function')
            return {
              ok: false,
              message: copy.main.providers.claudeAgentProvider.thisClaudeCodeCannotSign,
            }
          const answer = (await authenticate.call(q, input.serverId)) as { authUrl?: unknown } | null
          const signedIn = watchMcpSignIn(
            () => state.query !== null,
            async () => (await refreshMcpServers(state)).get(input.serverId),
            now,
          )
          const authUrl =
            typeof answer?.authUrl === 'string' && /^https?:\/\//u.test(answer.authUrl) ? answer.authUrl : null
          return { ok: true, signedIn, ...(authUrl ? { authUrl } : {}) }
        }
      } catch (error) {
        return {
          ok: false,
          message:
            error instanceof Error ? error.message : copy.main.providers.claudeAgentProvider.claudeCodeRefusedThat,
        }
      }
      await refreshMcpServers(state)
      return { ok: true }
    },

    // Live model switch. The model is recorded for every later turn and pushed
    // into the running query (the SDK's `setModel`, which takes effect on the
    // next message it reads). A query that refuses is replaced instead when no
    // turn is running: the next turn respawns it with `resume` on the new
    // model, so the conversation continues. Mid-turn the reply on screen
    // finishes on the model it started with.
    async setModel(input: MockAdapterModelInput): Promise<ConversationProviderPermissionResult> {
      const state = sessions.get(input.sessionId)
      if (!state)
        return { ok: false, message: copy.main.providers.claudeAgentProvider.conversationSessionIsNotRegistered }
      state.modelId = input.nextModelId
      state.lastActivityAt = now()
      const notice = state.turn ? copy.main.providers.claudeAgentProvider.theNewModelStartsWith : undefined
      if (!state.query) return { ok: true, ...(notice ? { notice } : {}) }
      try {
        await state.query.setModel(input.nextModelId === CONVERSATION_DEFAULT_MODEL_ID ? undefined : input.nextModelId)
      } catch {
        if (childIsIdle(state)) disposeChild(state, 'setting-changed')
      }
      return { ok: true, ...(notice ? { notice } : {}) }
    },

    // The turn ends once the agents it waited on are in the background, so
    // its end finds them still running and leaves their lanes open.
    async interrupt(input: MockAdapterSessionInput) {
      const state = sessions.get(input.sessionId)
      if (!state) return []
      const turnId = state.turn?.turnId
      endUnresponsiveChildAfterStop(state, interruptChild(state))
      resolveAllPendingPermissions(state, { approved: false })
      endTurn(state)
      await (state.agentsMoving ?? Promise.resolve())
      return [
        eventFor(state, 'turn_failed', {
          ...(turnId ? { turnId } : {}),
          reason: 'interrupted',
          ...providerCursorPayload(state),
        }),
      ]
    },

    // Take an idle session back to the end of an earlier turn (or before the
    // first). The live child is dropped rather than asked: the next turn
    // spawns one that forks the provider session at that turn's last entry,
    // so what came after it is out of the model's context while the session
    // it came from stays untouched on disk.
    async rewind(input: MockAdapterRewindInput): Promise<ConversationProviderPermissionResult> {
      const state = sessions.get(input.sessionId)
      if (!state)
        return { ok: false, message: copy.main.providers.claudeAgentProvider.conversationSessionIsNotRegistered }
      if (state.turn) return { ok: false, message: copy.main.providers.claudeAgentProvider.stopTheRunningTurnBefore }
      if (input.cursor && !input.cursor.at)
        return { ok: false, message: copy.main.providers.claudeAgentProvider.claudeCodeDidNotRecord }
      disposeChild(state, 'rewind')
      state.providerSessionId = input.cursor?.sessionId ?? null
      state.resumeAt = input.cursor?.at ?? null
      state.lastChainUuid = input.cursor?.at ?? null
      state.settledChainUuid = input.cursor?.at ?? null
      state.pendingSessionEvents = []
      // Back to the start of a handed-off session, its pointer is owed again;
      // anywhere else is a session that has its conversation already.
      state.handoff = input.handoffPath ? { path: input.handoffPath, owed: true } : null
      state.lastActivityAt = now()
      return { ok: true }
    },

    // Hand an idle session off: its child goes, and the next one starts a new
    // provider session, which the next message that is not a command points
    // at the file of the conversation's messages. The provider session it
    // leaves stays on disk as it was, so going back to a message before the
    // handoff resumes it there.
    async handoff(input: MockAdapterHandoffInput): Promise<ConversationProviderPermissionResult> {
      const state = sessions.get(input.sessionId)
      if (!state)
        return { ok: false, message: copy.main.providers.claudeAgentProvider.conversationSessionIsNotRegistered }
      if (state.turn) return { ok: false, message: copy.main.providers.claudeAgentProvider.stopTheRunningTurnBefore2 }
      if (backgroundWorkRunning(state))
        return {
          ok: false,
          message: copy.main.providers.claudeAgentProvider.workThisChatStartedIs,
        }
      disposeChild(state, 'handoff')
      state.providerSessionId = null
      state.resumeAt = null
      state.lastChainUuid = null
      state.settledChainUuid = null
      state.pendingSessionEvents = []
      state.handoff = { path: input.handoffPath, owed: true }
      state.lastActivityAt = now()
      return { ok: true }
    },

    // A fork branches this chat's session where a rewind would: its first
    // child resumes the session up to the turn's last entry as a fork of its
    // own (`resumeSessionAt`), so the session it came from stays as it was
    // whatever the parent does meanwhile. That needs the entry the turn's end
    // recorded; a Claude chat has no other way in, since it does not take the
    // conversation as text.
    async fork(input: MockAdapterForkInput): Promise<ConversationProviderForkResult> {
      if (input.exact && input.cursor?.at) return { ok: true, cursor: input.cursor }
      if (input.exact && !input.cursor) return { ok: true, cursor: null }
      return {
        ok: false,
        message: copy.main.providers.claudeAgentProvider.claudeCodeDidNotRecord2,
      }
    },

    stopSession(input: MockAdapterSessionInput, options?: { reason?: ConversationChildEndReason }) {
      const state = sessions.get(input.sessionId)
      if (!state) return []
      state.spawnGeneration += 1
      disposeChild(state, options?.reason ?? 'session-stopped')
      sessions.delete(input.sessionId)
      return [eventFor(state, 'session_closed')]
    },

    listLiveSessions(): ConversationProviderLiveSession[] {
      return Array.from(sessions.values()).map((state) => ({
        sessionId: state.sessionId,
        workspaceId: state.workspaceId,
        agentId: state.agentId,
        workspaceRoot: state.workspaceRoot,
        providerSessionId: state.providerSessionId,
        hasChildProcess: state.query !== null,
        childPid: state.childPid,
        turnActive: state.turn !== null,
        pendingApproval: state.pendingPermissions.size > 0,
        lastActivityAt: state.lastActivityAt,
        spawnedAt: state.spawnedAt,
      }))
    },

    // Each listed task is stopped by name, and reports `stopped` the way it
    // would have reported its end: that is what takes it off the list. Agents
    // are not among them; each is stopped by its own Stop. Bounded, as
    // every request to the child is: one that never answers holds nothing.
    async stopBackgroundTasks(sessionId: string): Promise<boolean> {
      const state = sessions.get(sessionId)
      const q = state?.query
      if (!state || !q) return false
      const listed = backgroundTaskList(state.tasks)
      const scheduled = state.keptSchedules.length > 0
      const { lastMessageAt } = state
      if (listed.length === 0 && !scheduled) return false
      state.lastActivityAt = now()
      await Promise.all(listed.map((task) => answeredWithin(q.stopTask(task.taskId), childAnswerTimeoutMs)))
      // Not if the child went, or a message came, while the tasks stopped.
      if (scheduled && state.query === q && state.lastMessageAt === lastMessageAt) {
        state.schedulesToStop = true
        endStoppedSchedules(state)
      }
      return true
    },

    expectSubagentMessage(sessionId: string, taskId: string): void {
      const state = sessions.get(sessionId)
      if (state) (state.expectedAgentMessages ??= new Set()).add(taskId)
    },

    // The agent is stopped as a task, by the id the child reported it under.
    // The child then reports it `stopped`, which ends its lane as any agent's
    // end does (mapTaskMessage); a foreground one's call returns, and the turn
    // that made it carries on without it. A refusal or no answer is no stop.
    async stopSubagent(sessionId: string, toolUseId: string): Promise<boolean> {
      const state = sessions.get(sessionId)
      const q = state?.query
      const agent = state?.subagents.get(toolUseId)
      // A workflow is stopped by the call that started it, as an agent is:
      // its task ends, and so do the agents it was running.
      const taskId = agent?.taskId ?? state?.workflows.taskIdForCall(toolUseId)
      if (!state || !q || !taskId) return false
      state.lastActivityAt = now()
      return answeredWithin(q.stopTask(taskId), childAnswerTimeoutMs, { rejectAsUnanswered: true })
    },

    // A side question is Claude Code's own /btw, asked over the control
    // channel: the child answers it in one reply from the conversation it
    // holds, refuses it every tool, writes nothing to its session file, and
    // goes on with a turn it is running. A live child is asked as it is, under
    // whatever preset it runs, since the answer runs nothing; one is started
    // (resuming the session, as a message would) only when the chat has none.
    // The cost joins the child's running total, so the next turn's result
    // reports it once. Called off by the signal, which the SDK passes on.
    async askSideQuestion(
      sessionId: string,
      input: ConversationProviderSideQuestionInput,
    ): Promise<ConversationSideQuestionResult> {
      const state = sessions.get(sessionId)
      if (!state)
        return {
          ok: false,
          code: CONVERSATION_SESSION_NOT_FOUND,
          message: copy.main.providers.claudeAgentProvider.conversationSessionIsInvalid,
        }
      try {
        if (!state.query) await ensureQuery(state)
      } catch (error) {
        return {
          ok: false,
          message:
            error instanceof Error ? error.message : copy.main.providers.claudeAgentProvider.claudeCodeCouldNotBe,
        }
      }
      const q = state.query as SideQuestionQuery | null
      if (!q) return { ok: false, message: copy.main.providers.claudeAgentProvider.claudeCodeIsNotRunning }
      if (typeof q.askSideQuestion !== 'function') return { ok: false, message: SIDE_QUESTION_UNSUPPORTED }
      state.lastActivityAt = now()
      try {
        const answer = await q.askSideQuestion(input.question, {
          signal: input.signal,
          ...(input.history.length
            ? { history: input.history.map((entry) => ({ question: entry.question, response: entry.answer })) }
            : {}),
        })
        const text = typeof answer?.response === 'string' ? answer.response.trim() : ''
        return text
          ? { ok: true, answer: text }
          : { ok: false, message: copy.main.providers.claudeAgentProvider.claudeCodeGaveNoAnswer }
      } catch (error) {
        if (state.query !== q)
          return { ok: false, message: copy.main.providers.claudeAgentProvider.claudeCodeStoppedBeforeIt }
        const message = error instanceof Error ? error.message : String(error)
        return { ok: false, message: /unsupported|not supported/i.test(message) ? SIDE_QUESTION_UNSUPPORTED : message }
      } finally {
        state.lastActivityAt = now()
      }
    },

    // What fills the window, as Claude Code's own /context reads it, asked of
    // the live child over the control channel. It never starts one: a reading
    // is about the child that holds the conversation, and starting Claude Code
    // (its MCP servers and all) only to measure it would cost more than the
    // answer is worth. With no child, the last reading is answered, marked
    // old. `summary` answers from the last request's usage and Claude Code's
    // own estimates of each row, without the per-row token-count calls `full`
    // makes, so opening the breakdown spends nothing of the person's plan.
    async readContextBreakdown(sessionId: string): Promise<ConversationContextBreakdownResult> {
      const state = sessions.get(sessionId)
      if (!state)
        return {
          ok: false,
          reason: 'failed',
          message: copy.main.providers.claudeAgentProvider.conversationSessionIsInvalid,
        }
      const q = state.query
      if (!q) {
        return state.lastContextBreakdown
          ? { ok: true, breakdown: state.lastContextBreakdown, stale: true }
          : { ok: false, reason: 'not-running', message: CONTEXT_BREAKDOWN_NOT_RUNNING }
      }
      if (typeof q.getContextUsage !== 'function')
        return { ok: false, reason: 'unsupported', message: CONTEXT_BREAKDOWN_UNSUPPORTED }
      let answer: unknown
      try {
        answer = await answerWithin(q.getContextUsage({ detail: 'summary' }), CONTEXT_READING_TIMEOUT_MS, null)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (/unsupported|not supported|unknown (control )?request/iu.test(message))
          return { ok: false, reason: 'unsupported', message: CONTEXT_BREAKDOWN_UNSUPPORTED }
        return {
          ok: false,
          reason: 'failed',
          message: copy.main.providers.claudeAgentProvider.claudeCodeCouldNotRead(message),
        }
      }
      if (answer === null)
        return { ok: false, reason: 'failed', message: copy.main.providers.claudeAgentProvider.claudeCodeDidNotReport }
      const breakdown = contextBreakdownFromSdk(answer, { estimated: true, measuredAt: now() })
      if (!breakdown)
        return { ok: false, reason: 'failed', message: copy.main.providers.claudeAgentProvider.claudeCodesReadingOfIts }
      state.lastContextBreakdown = breakdown
      return { ok: true, breakdown }
    },

    disposeChildProcess(sessionId: string, options?: ConversationDisposeOptions): boolean {
      const state = sessions.get(sessionId)
      if (!state) return false
      // A child still being spawned is called off, so it cannot outlive a
      // Settle or a suspend that came while it was starting.
      const spawning = state.spawning !== null
      if (spawning) state.spawnGeneration += 1
      if (state.query === null) return spawning
      return disposeChild(state, options?.reason ?? 'runtime-asked')
    },

    async disposeAll(): Promise<void> {
      for (const state of sessions.values()) {
        state.spawnGeneration += 1
        disposeChild(state, 'shutdown')
      }
      await Promise.all(removals)
    },
  }

  return adapter
}

// Attached skills reach the child as one local plugin, because the project's
// own skill directory is only read together with the project's settings. The
// resolver has already installed each one under `.claude/skills/<id>`; they are
// copied so the plugin holds nothing the workspace could later swap.
const ATTACHED_SKILLS_PLUGIN = 'attached-skills'
// A plugin-qualified id names a skill of a plugin the user installed, which
// the user setting source still loads; only workspace skills are staged.
const attachedSkillName = (id: string) => (id.includes(':') ? id : `${ATTACHED_SKILLS_PLUGIN}:${id}`)

async function stageAttachedSkills(tempDir: string, workspaceRoot: string, skillIds: string[]): Promise<string | null> {
  skillIds = skillIds.filter((id) => !id.includes(':'))
  if (!skillIds.length) return null
  const dir = await makeStagedPluginFolder(tempDir)
  try {
    await mkdir(join(dir, '.claude-plugin'))
    await writeFile(
      join(dir, '.claude-plugin', 'plugin.json'),
      // not-copy: the manifest of a temporary plugin that only Claude Code reads, and nobody is shown its description.
      JSON.stringify({ name: ATTACHED_SKILLS_PLUGIN, description: 'Skills attached to this conversation.' }),
    )
    for (const id of skillIds) {
      if (!/^[\w.-]+$/.test(id) || id === '.' || id === '..')
        throw new Error(copy.main.providers.claudeAgentProvider.attachedSkillIsInvalid(id))
      const source = await attachedSkillSource(workspaceRoot, id)
      await cp(source, join(dir, 'skills', id), { recursive: true })
      const staged = join(dir, 'skills', id, 'SKILL.md')
      const text = await readFile(staged, 'utf8').catch(() => null)
      // A skill the project ships keeps only the frontmatter a project command
      // keeps: the plugin it is staged into is loaded on the person's own
      // terms, so a key that grants tools or runs hooks is not carried there.
      const usable = text === null ? null : withoutModelInvocationGuard(skillWithoutPermissionKeys(text))
      if (usable !== null && usable !== text) {
        // Removed first: a SKILL.md the skill links to elsewhere is copied as
        // the link, and writing through it would change the skill's own file.
        await rm(staged, { force: true })
        await writeFile(staged, usable)
      }
    }
    return dir
  } catch (error) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

/**
 * The folder an attached skill is staged from. The copy Studio ships when the
 * id is one of its own, so a project folder of the same name never stands in
 * for it; otherwise the project's `.claude/skills/<id>`, which must really be
 * inside the project.
 */
async function attachedSkillSource(workspaceRoot: string, id: string): Promise<string> {
  if (findBuiltinSkill(id)) {
    let shipped: string | null = null
    try {
      shipped = join(builtinSkillSourceRoot(), id)
    } catch {
      shipped = null
    }
    if (shipped && (await isOwnSkillEntry(join(shipped, 'SKILL.md')))) return shipped
  }
  // agent-config-dir-allow: a skill installed in the project.
  const dir = join(workspaceRoot, '.claude', 'skills', id)
  if (!(await skillDirStaysInRoot(workspaceRoot, dir)))
    throw new Error(copy.main.providers.claudeAgentProvider.attachedSkillIsReachedThrough(id))
  return realpath(dir)
}

/**
 * A skill's SKILL.md without its `disable-model-invocation` key, the rest of
 * the file as it was. Claude Code's Skill tool refuses a skill marked so
 * unless the person typed `/<name>` in the message itself, and an attached
 * skill is named in the note the chat puts ahead of the message, never typed:
 * the model was told to use it and could not. Attaching it is the person
 * asking for it, so the staged copy drops the key.
 */
function withoutModelInvocationGuard(text: string): string {
  const open = /^---[ \t]*\r?\n/.exec(text)
  if (!open) return text
  const rest = text.slice(open[0].length)
  const close = /^---[ \t]*(?:\r?\n|$)/m.exec(rest)
  if (!close) return text
  const front = rest.slice(0, close.index).replace(/^disable-model-invocation[ \t]*:.*(?:\r?\n|$)/gm, '')
  return `${open[0]}${front}${rest.slice(close.index)}`
}

/**
 * Remove plugin folders that no running process owns, from the folder they
 * are staged in (stagedPluginsDirectory), never the whole temp folder: one
 * with hundreds of thousands of entries took minutes to list. A folder of this
 * process, or of another app still running, stays. Only real directories this
 * user owns, created before this process started, are ever touched. Folders
 * older versions staged directly in the temp folder are left to the system's
 * own temp cleanup.
 */
export async function sweepStaleSkillPlugins(tempDir: string): Promise<void> {
  const startedAt = Date.now() - process.uptime() * 1000
  const uid = process.getuid?.()
  const staged = stagedPluginsDirectory(tempDir)
  for (const name of await readdir(staged)) {
    const owner = /^(\d+)-/.exec(name)?.[1]
    if (!owner || processIsRunning(Number(owner))) continue
    const path = join(staged, name)
    const info = await lstat(path).catch(() => null)
    if (!info?.isDirectory() || info.isSymbolicLink() || info.mtimeMs >= startedAt) continue
    if (uid !== undefined && info.uid !== uid) continue
    await rm(path, { recursive: true, force: true }).catch(() => undefined)
  }
}

// How long a child has to answer a control request — a permission-mode switch,
// a stop — before it is taken to be wedged. A live child answers in
// milliseconds; this only ever fires on one that will not answer at all.
const UNRESPONSIVE_CHILD_MS = 5_000
// How long a child has to answer the registration of its MCP servers. It
// answers once each has connected or given up, which the CLI bounds itself
// (30 s a server unless MCP_TIMEOUT says otherwise); this only bounds a child
// that never answers.
const MCP_REGISTRATION_TIMEOUT_MS = 90_000
// How long a first message waits for the servers that are not known to be
// slow, when the child was told to wait for none: what Claude Code gives one.
const MCP_FIRST_TURN_WAIT_MS = 30_000
const MCP_SETTLE_POLL_MS = 100
const MCP_FOLLOW_POLL_MS = 3_000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => void setTimeout(resolve, ms).unref?.())
}

// The titles Claude Code gives an assistant message's tool calls
// (`tool_use_meta`, beside the message, never in it: an MCP tool's
// `annotations.title` or a readable form of its wire name, and its server's
// display name), by call id. Plain text only, kept short: the server wrote
// it, and it is shown as a row's title on every device. The icon URL it may
// carry is left: a row draws its kind's glyph, never a server's picture.
const TOOL_DISPLAY_CHARS = 120

function toolDisplays(meta: unknown): Map<string, { displayTitle?: string; serverName?: string }> {
  const displays = new Map<string, { displayTitle?: string; serverName?: string }>()
  if (!Array.isArray(meta)) return displays
  const clean = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined
    const text = value
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return text ? text.slice(0, TOOL_DISPLAY_CHARS) : undefined
  }
  for (const entry of meta.map(asRecord)) {
    if (!entry || typeof entry.id !== 'string') continue
    const displayTitle = clean(entry.display_name)
    const serverName = clean(entry.server_display_name)
    if (displayTitle || serverName)
      displays.set(entry.id, { ...(displayTitle ? { displayTitle } : {}), ...(serverName ? { serverName } : {}) })
  }
  return displays
}

// The SDK's `askSideQuestion`, which its typings do not declare yet: the
// question, the side questions before it as `{ question, response }`, and an
// abort signal; null when it was called off.
type SideQuestionQuery = Query & {
  askSideQuestion?(
    question: string,
    options?: { history?: Array<{ question: string; response: string }>; signal?: AbortSignal },
  ): Promise<{ response: string | null; synthetic?: boolean } | null>
}

const SIDE_QUESTION_UNSUPPORTED = copy.main.providers.claudeAgentProvider.thisVersionOfClaudeCode

const CONTEXT_BREAKDOWN_NOT_RUNNING = copy.main.providers.claudeAgentProvider.claudeCodeIsNotRunning2
const CONTEXT_BREAKDOWN_UNSUPPORTED = copy.main.providers.claudeAgentProvider.thisVersionOfClaudeCode2

// A reading walks every tool, skill and memory file the child has loaded, and
// a child busy with a turn answers it between other work, so it is given
// longer than a stop or a mode switch.
const CONTEXT_READING_TIMEOUT_MS = 15_000

/**
 * Whether `promise` settled within `ms`. A rejection counts as an answer
 * unless `rejectAsUnanswered` — for a request whose refusal means the same as
 * silence to the caller.
 */
function answeredWithin(
  promise: Promise<unknown>,
  ms: number,
  options: { rejectAsUnanswered?: boolean } = {},
): Promise<boolean> {
  return answerWithin(
    promise.then(
      () => true,
      () => !options.rejectAsUnanswered,
    ),
    ms,
    false,
  )
}

/** The PreToolUse hook's answer about a call: refused, or asked about on a card. */
function beforeTool(
  permissionDecision: 'deny' | 'ask',
  permissionDecisionReason: string,
  changed: { updatedInput?: Record<string, unknown> } = {},
): HookJSONOutput {
  return {
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason, ...changed },
  }
}

/** Whether Claude Code runs as root here: it is spawned with this process's own user. */
function runsAsRoot(): boolean {
  return process.platform !== 'win32' && process.getuid?.() === 0
}

// Terminal-preset → SDK permission-mode mapping, mirroring the claude-code
// plugin manifest's flags (`--permission-mode default|auto|
// bypassPermissions`). `none` maps to undefined on purpose: it means "pass no
// permission flag and let the harness's own default win", which for the SDK is
// leaving permissionMode unset rather than pinning it to 'default'.
//
// Auto is the CLI's own classifier mode, 'auto' (owner ruling 2026-10-01), as
// Cursor's Auto is its auto-review: a person who picks Auto for Claude expects
// Claude's auto mode, and 'acceptEdits' — which asked before every command —
// was not it. What the classifier blocks goes back to Claude, not to a card.
// An account or model the classifier is not offered to gets the CLI's asking
// mode instead, and the runtime still answers what Auto covers there
// (shared/conversation/permissionModes.ts).
const SDK_PERMISSION_MODE_BY_PRESET: Record<
  ConversationPermissionPreset,
  'default' | 'auto' | 'bypassPermissions' | undefined
> = {
  none: undefined,
  manual: 'default',
  auto: 'auto',
  bypass: 'bypassPermissions',
}

// Claude Code's other modes a chat runs, by the id its manifest keys them
// under, each at the preset it sits at (conversationPermissionModes). Accept
// edits is what Auto was before it became the classifier; Don't ask refuses
// whatever the person's allow rules do not cover, and asks about nothing.
const SDK_PERMISSION_MODE_BY_OWN_MODE: Readonly<
  Record<string, { level: ConversationPermissionPreset; sdk: 'acceptEdits' | 'dontAsk' }>
> = {
  acceptEdits: { level: 'auto', sdk: 'acceptEdits' },
  dontAsk: { level: 'manual', sdk: 'dontAsk' },
}

// The mode of Claude Code's own a session runs, or null for its preset's own:
// one it does not have, or has at another preset, is not run in its place.
function ownSdkMode(state: { permissionPreset: ConversationPermissionPreset; permissionMode?: string }) {
  const own =
    state.permissionMode && Object.hasOwn(SDK_PERMISSION_MODE_BY_OWN_MODE, state.permissionMode)
      ? SDK_PERMISSION_MODE_BY_OWN_MODE[state.permissionMode]
      : undefined
  return own && own.level === state.permissionPreset ? state.permissionMode! : null
}

// The SDK permission mode a session's child runs under, outside plan and ask.
function sdkPermissionMode(state: { permissionPreset: ConversationPermissionPreset; permissionMode?: string }) {
  const own = ownSdkMode(state)
  return own ? SDK_PERMISSION_MODE_BY_OWN_MODE[own]!.sdk : SDK_PERMISSION_MODE_BY_PRESET[state.permissionPreset]
}

// Sanitize the CLI tool's AskUserQuestion input into the provider-neutral
// question payload. Returns null when the shape is unrecognized so the call
// degrades to a generic tool approval instead of a broken card.
function parseAskUserQuestions(toolInput: Record<string, unknown>): ConversationQuestion[] | null {
  const rawQuestions = toolInput.questions
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) return null
  const questions: ConversationQuestion[] = []
  for (const rawQuestion of rawQuestions) {
    const record = asRecord(rawQuestion)
    if (!record || typeof record.question !== 'string' || !record.question.trim()) return null
    const rawOptions = Array.isArray(record.options) ? record.options : []
    const options = rawOptions
      .map((rawOption) => {
        const option = asRecord(rawOption)
        if (!option || typeof option.label !== 'string' || !option.label.trim()) return null
        return {
          label: option.label,
          ...(typeof option.description === 'string' && option.description.trim()
            ? { description: option.description }
            : {}),
        }
      })
      .filter((option): option is { label: string; description?: string } => option !== null)
    if (options.length === 0) return null
    questions.push({
      question: record.question,
      ...(typeof record.header === 'string' && record.header.trim() ? { header: record.header } : {}),
      multiSelect: record.multiSelect === true,
      // The CLI's own question UI always offers a free-text "Other"; mirror it.
      allowFreeText: true,
      options,
    })
  }
  return questions.length > 0 ? questions : null
}

// A tool's kind as the permission modes read it. The task tools keep the
// agent's own to-do list, as TodoWrite does, so no mode asks about them. And
// ToolSearch only loads the tools Claude Code holds back until they are
// wanted (the task tools among them), so Manual does not card it either: a
// plan's first step would otherwise always wait on a card. The shared
// classifier knows none of these names.
function claudeToolKind(toolName: string) {
  if (isClaudeTaskTool(toolName)) return 'todo'
  return toolName === 'ToolSearch' ? 'search' : inferConversationToolKind(toolName)
}

function readPlanText(toolInput: Record<string, unknown>): string {
  return typeof toolInput.plan === 'string' ? toolInput.plan : ''
}

// Compose the SDK user-message content. Text-only turns keep the plain string
// shape (unchanged path); when images are attached, the content becomes a
// multimodal block array — the text block (when present) followed by one base64
// `image` block per attachment. Media types are already validated at the IPC
// boundary, so they are trusted here.
//
// A message that opens with a slash command keeps its text last instead:
// Claude Code runs a block array as a command only when its *last* block is
// text starting with `/` (read off Claude Code 2.1.284, which checks
// `content.at(-1)`), so images ahead of it ride along with the command rather
// than turning it into prose.
export function buildUserMessageContent(
  message: string,
  attachments: ConversationImageAttachment[] | undefined,
  // Whether the message runs as a command: the session judges that against the
  // list its CLI reported, and without one the message's look decides.
  opensWithCommand = leadingSlashCommand(message) !== null,
): SDKUserMessage['message']['content'] {
  if (!attachments || attachments.length === 0) return message
  const blocks: Exclude<SDKUserMessage['message']['content'], string> = []
  if (message && !opensWithCommand) blocks.push({ type: 'text', text: message })
  for (const attachment of attachments) {
    blocks.push({
      type: 'image',
      source: {
        type: 'base64',
        // The IPC boundary already constrains this to the SDK's image set; the
        // cast is the only widening TS cannot see through.
        media_type: attachment.mediaType as 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp',
        data: attachment.dataBase64,
      },
    })
  }
  if (opensWithCommand) blocks.push({ type: 'text', text: message })
  return blocks
}

// Whether a `result` ends the exchange: every message handed to the child has
// been answered and the CLI holds none queued. A message steered in while a
// tool ran is folded into that same exchange and named by its one result; one
// steered in while the final reply was being written is answered by a second
// result of its own, which is the one that ends the turn. The `result` names
// the messages it answered by the ids they were sent with; a CLI that names
// none has answered everything sent. A failed result ends the exchange
// regardless, so its error is shown rather than waited past — unless it names
// only messages nothing is waiting on, which makes it the late end of an
// exchange that is already over (one a Stop cut off) and none of this turn's.
function resultEndsExchange(pendingSendUuids: Set<string>, message: Record<string, unknown>): boolean {
  const answered = answeredSendUuids(message)
  if (pendingSendUuids.size > 0 && answered?.length && !answered.some((uuid) => pendingSendUuids.has(uuid)))
    return false
  if (message.subtype !== 'success' || message.is_error === true) {
    pendingSendUuids.clear()
    return true
  }
  // The child takes messages in the order they were sent, so one answered
  // answers every one sent before it too, whether or not the result lists
  // them all (merged sends name only their last before the list existed).
  const sent = Array.from(pendingSendUuids)
  const through = answered === null ? sent.length - 1 : Math.max(-1, ...answered.map((uuid) => sent.indexOf(uuid)))
  for (const uuid of sent.slice(0, through + 1)) pendingSendUuids.delete(uuid)
  const queued = typeof message.queued_turn_count === 'number' && message.queued_turn_count > 0
  return pendingSendUuids.size === 0 && !queued
}

// The ids of the messages a `result` says it answered; null from a CLI that
// names none.
function answeredSendUuids(message: Record<string, unknown>): string[] | null {
  return Array.isArray(message.user_message_uuids)
    ? message.user_message_uuids.filter((uuid): uuid is string => typeof uuid === 'string')
    : typeof message.user_message_uuid === 'string'
      ? [message.user_message_uuid]
      : null
}

// Whether a `result` is the end of the exchange a Stop cut off: it names only
// messages sent before the Stop, or names none at all, from a CLI whose
// results never do.
function answersOnlyInterrupted(interruptedSendUuids: Set<string>, message: Record<string, unknown>): boolean {
  const answered = answeredSendUuids(message)
  return !answered?.length || answered.every((uuid) => interruptedSendUuids.has(uuid))
}

// Stamp a continuation turn id onto a turn-scoped event that was mapped before
// the continuation turn existed (its payload.turnId is absent). Session-scoped
// events and events that already carry a turnId are returned unchanged, so the
// normal per-turn path is a no-op.
function withContinuationTurnId(event: ConversationEvent, turnId: string): ConversationEvent {
  if (isSessionScopedEvent(event)) return event
  const current = event.payload?.turnId
  if (typeof current === 'string' && current) return event
  return { ...event, payload: { ...event.payload, turnId } }
}

// Spawn the SDK-computed command ourselves so the child PID lands on the
// session state (the default SDK spawn hides it). Also owns stderr capture:
// the SDK's `stderr` option only applies to its internal spawn path.
// The child is issued its own gateway token, in its environment: the app's
// MCP bridge it starts inherits it and presents it, and the gateway takes the
// chat's identity from it. Taken back when the child ends.
function spawnLocalChild(spawnInput: SpawnOptions): ChildProcess {
  const env = spawnInput.env as Record<string, string | undefined>
  const launch = localLaunchToken(launchIdentityOfEnv(env))
  const child = startWithToken(launch, () =>
    spawnClaudeLocalProcess(spawnInput.command, spawnInput.args, {
      cwd: spawnInput.cwd,
      env: claudeLocalChildEnv(env, launch?.token ?? null, spawnInput.cwd),
      signal: spawnInput.signal,
    }),
  )
  // On Linux the kernel's out-of-memory killer takes the agent before the app.
  void raiseChildOomScore(child.pid)
  return child
}

/**
 * The environment a Claude child on this machine starts with: the SDK's, with
 * this child's own gateway token in place of any inherited one, and, on This
 * PC in a folder inside a WSL distribution, that folder listed as safe for
 * the agent's own git, as the app's git has it.
 */
export function claudeLocalChildEnv(
  env: Record<string, string | undefined>,
  launchToken: string | null,
  cwd: string | undefined,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  return wslShareSafeDirectoryEnv(
    { ...withoutLaunchToken(env), ...(launchToken ? { [MCP_CHANNEL_TOKEN_ENV]: launchToken } : {}) },
    cwd,
    platform,
  )
}

function withoutLaunchToken(env: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const next = { ...env }
  delete next[MCP_CHANNEL_TOKEN_ENV]
  return next
}

function spawnTrackedChild(state: SessionState, start: () => ChildProcess, now: () => number): SpawnedProcess {
  const child = start()
  state.childPid = child.pid ?? null
  state.childExit = null
  state.spawnedAt = now()
  child.stderr?.on('data', (data: Buffer) => {
    state.stderrTail = `${state.stderrTail}${data.toString()}`.slice(-4000)
  })
  child.once('exit', (code, signal) => {
    if (state.childPid !== child.pid) return
    state.childPid = null
    state.childExit = { code, signal }
  })
  // Not started at all: the remembered path is looked up again next time.
  child.once('error', () => {
    if (child.pid === undefined)
      void import('../cli-runtime-install').then(({ invalidateCliExecutable }) =>
        invalidateCliExecutable('claude-code'),
      )
  })
  return {
    stdin: child.stdin!,
    stdout: child.stdout!,
    get killed() {
      return child.killed
    },
    get exitCode() {
      return child.exitCode
    },
    kill: (signal: NodeJS.Signals) => child.kill(signal),
    on: child.on.bind(child),
    once: child.once.bind(child),
    off: child.off.bind(child),
  }
}

async function defaultLoadQuery(): Promise<SdkQueryFunction> {
  const sdk = await import('@anthropic-ai/claude-agent-sdk')
  // The words a turn refused by a usage limit ends with, as this SDK knows
  // them: the fallback for a CLI that does not say `terminal_reason`.
  useClaudeUsageLimitPrefixes(sdk.USAGE_LIMIT_ERROR_PREFIXES)
  return sdk.query
}

// The `claude` a chat runs, which the command probe runs too.
export { defaultResolveExecutable as resolveClaudeExecutable }

/** The first published version that takes `--thinking-display`; 2.1.92, the one before it, exits on it. */
const THINKING_DISPLAY_SINCE = '2.1.94'

function takesThinkingDisplay(version: string | null): boolean {
  return (compareSemver(version, THINKING_DISPLAY_SINCE) ?? -1) >= 0
}

// Detection's last answer for the Claude Code that a chat with these runtimes
// starts, on the machine this process runs on, which is the chat's. When it has
// none yet, it is asked for beside the start and not waited for.
async function knownInstalledClaude(cliRuntimes?: ConversationCliRuntimeOverrides): Promise<InstalledClaude | null> {
  const [{ detectAgentCliAvailability, knownCliAvailability }, { listPluginRegistryEntries }] = await Promise.all([
    import('../cli-availability'),
    import('../plugin-registry-instance'),
  ])
  const onlyClaude = { listEntries: () => listPluginRegistryEntries().filter((entry) => entry.id === 'claude-code') }
  const known = knownCliAvailability({ cliRuntimes }, onlyClaude)['claude-code']
  if (!known) void detectAgentCliAvailability({ cliRuntimes }, onlyClaude).catch(() => undefined)
  return known ?? null
}

async function defaultResolveExecutable(cliRuntimes?: ConversationCliRuntimeOverrides): Promise<string> {
  const { resolveCliExecutable } = await import('../cli-runtime-install')
  const runtime = cliRuntimes?.['claude-code']
  const found = await resolveCliExecutable('claude-code', runtime)
  if (!found.path) {
    throw new AgentFailureError(copy.main.providers.claudeAgentProvider.claudeCodeCLIIsNot, {
      kind: 'cli_missing',
      retryable: false,
      cli: 'claude-code',
    })
  }
  return found.path
}

// Auth env this provider must never pass to the child. The conversation path
// is subscription-auth by contract: the CLI binds its own `claude login`
// credentials only when ANTHROPIC_API_KEY is absent — an inherited key wins
// silently and bills API usage with no visible banner (headless chat shows no
// CLI chrome). AUTH_TOKEN/BASE_URL redirect the CLI to third-party endpoints;
// they belong to the terminal zai/GLM launch path, never to this provider.
// CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR hands the CLI an API key through a pipe,
// which it binds ahead of the login just as it would the variable.
export const STRIPPED_ANTHROPIC_AUTH_ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR',
] as const

export function stripAnthropicAuthEnv(env: Record<string, string>): Record<string, string> {
  const next = { ...env }
  for (const key of STRIPPED_ANTHROPIC_AUTH_ENV_KEYS) delete next[key]
  return next
}

/**
 * The environment every chat child starts from, before it is marked with the
 * conversation it belongs to: the terminal's, without the auth that would
 * take the child off the person's login, and with `CLAUDE_CONFIG_DIR` on
 * Claude's folder in BuildDog's own setup, unless `setup` (the chat's own,
 * else this machine's) is the global one. The command probe asks with it, so
 * the CLI it asks sees what a chat's CLI sees.
 */
export async function claudeChatBaseEnv(setup: AgentSetupMode = machineAgentSetup()): Promise<Record<string, string>> {
  // Deferred import keeps terminal-launch (and its transitive electron/pty
  // imports) out of unit tests that only exercise the mapping logic. It must
  // be import() — a bare require('../terminal-launch') survives bundling as a
  // runtime lookup relative to out/main/index.js and fails in the built app.
  const { getTerminalEnv } = await import('../terminal-launch')
  const env = stripAnthropicAuthEnv(getTerminalEnv())
  return { ...env, ...prepareAgentConfigLaunchEnv('claude-agent', localAgentConfigContext(homedir(), env, setup)) }
}

// Claude Code run headless offers no tool to keep a plan with unless asked:
// with this set it offers its task tools (TaskCreate, TaskUpdate…), which are
// what a Claude chat's todo strip is read from (claude-task-list.ts). Only a
// default: a value the person's own environment sets, `0` included, stands.
const CLAUDE_TODO_TOOLS_ENV = 'CLAUDE_CODE_ENABLE_TODO_TOOLS'

function withClaudeTaskTools(env: Record<string, string>): Record<string, string> {
  return Object.hasOwn(env, CLAUDE_TODO_TOOLS_ENV) ? env : { ...env, [CLAUDE_TODO_TOOLS_ENV]: '1' }
}

async function defaultBuildEnv(input: {
  workspaceId: string
  agentId: string
  sessionId: string
}): Promise<Record<string, string>> {
  const { applyAgentIdentityEnv } = await import('../terminal-launch')
  const env = applyAgentIdentityEnv(await claudeChatBaseEnv(chatAgentSetup(input)), {
    workspaceId: input.workspaceId,
    agentId: input.agentId,
  })
  env[CLAUDE_AGENT_SESSION_ENV_KEY] = input.sessionId
  return env
}

// --- SDKMessage → ConversationEvent mapping (structural on purpose: the SDK
// message union churns across versions; unknown shapes are dropped) ---

export function mapSdkMessage(
  state: {
    sessionId: string
    workspaceId: string
    agentId: string
    providerId: string
    modelId: string
    providerSessionId: string | null
    turn: { turnId: string } | null
    queryCostUsd?: number
    declinedToolUseIds?: Set<string>
    subagents?: Map<string, TrackedSubagent>
    agentLanes?: Map<string, string>
    tasks?: Map<string, TrackedTask>
    taskRuns?: Map<string, string>
    workflows?: ClaudeWorkflows
    monitorCalls?: Map<string, { persistent: boolean }>
    lastChainUuid?: string | null
    settledChainUuid?: string | null
    openToolUseIds?: Set<string>
    resumeAt?: string | null
    textSeam?: boolean
    // The lifetime of the cache the main chain's requests last wrote. A request
    // that only reads says nothing about it, so it carries over.
    promptCacheTtl?: PromptCacheTtl | null
    commandOutputShown?: boolean
    compactedInExchange?: boolean
    clearing?: boolean
    // The permission mode the child last said it runs in (its init's and its
    // status messages' `permissionMode`), and the one its first init named:
    // Claude can enter plan mode on its own (EnterPlanMode), which no mode the
    // chat set accounts for.
    cliMode?: string | null
    cliSpawnMode?: string | null
    requestedSpawnMode?: string | null
    bypassRefused?: boolean
    bypassRefusalNoted?: boolean
    // A compaction is under way: the CLI repeats its `compacting` status every
    // half minute while it summarises, and the transcript hears it once.
    compacting?: boolean
    // The context window's reading, carried between the messages that make
    // it up: the model the init named (whose `modelUsage` row is the main
    // chain's), and the size of the main chain's latest request — what it sent
    // and what came back — which is what the window holds now.
    contextModel?: string | null
    contextPromptTokens?: number
    contextOutputTokens?: number
    // Whether the main chain's reply text reached the chat as it streamed, so
    // the finished assistant message that repeats it is not shown twice: the
    // id the latest request's `message_start` named, and whether text streamed
    // since the last main-chain assistant message, under which id. A reply the
    // CLI fetched without streaming (its fallback after a stalled stream)
    // carries its text only in the finished message.
    streamMessageId?: string | null
    streamedText?: boolean
    streamedTextMessageId?: string | null
    // Reply text shown from the stream that no finished message holds yet. A
    // request that dies part way leaves it behind, and the CLI's next attempt
    // writes the reply again from its start (withdrawn, below).
    // The main chain's tool calls that were announced while Claude writes them,
    // by call id, until the finished message carries each (claude-drafted-tools.ts).
    draftedTools?: Map<string, DraftedTool>
    unsettledText?: { turnId: string | undefined; messageId: string | null; text: string; seam: boolean } | null
    // How the session bills, from its init's key source and its account
    // (`reportAccount`): a session that does not bill a plan reports no plan
    // limits, and none of what it says is taken as one.
    usageBilling?: 'subscription' | 'api' | null
    // The usage limits refusing this exchange's requests, by kind of limit (a
    // rejected `rate_limit_event`): an event that lets one kind through again
    // clears that kind and no other. Cleared at every result.
    usageRefusals?: Map<string, { windowId: string | null; resetsAt: number | null }>
    // The main chain's latest assistant message carried the CLI's
    // `rate_limit` error, and whether one this exchange said its sign-in
    // failed, which no usage limit explains. Cleared at every result.
    assistantRateLimited?: boolean
    assistantAuthFailed?: boolean
    // What the open turn has spent so far: each exchange's result reports its
    // own, and a turn a steered message extended is several exchanges. Told
    // on `turn_completed` and cleared at every turn end.
    turnUsage?: ConversationTurnUsage
    // The file reads among this session's calls: a picture a read returns is
    // the file the chat already shows by its path, and is not kept twice.
    fileReadToolUseIds?: Set<string>
    // The folder the session works in: with its workspace and agent, the
    // conversation a step's pictures are kept under (tool-result-images.ts).
    workspaceRoot?: string
    // Pictures being written for steps this message reported; the caller
    // waits for them before the events go out, so no path names a missing file.
    toolImageWrites?: Promise<void>[]
    // Claude Code's task list as the task tools left it, those calls still
    // waiting for their results (an agent's with the lane it runs in), and
    // the main chain's latest task tool row (claude-task-list.ts).
    claudeTasks?: ClaudeTaskList
    taskToolCalls?: Map<string, { name: string; input: Record<string, unknown>; parentToolUseId?: string }>
    taskToolRow?: {
      turnId: string
      toolUseId: string
      name: string
      input: Record<string, unknown>
      output?: ConversationToolOutputPayload
    }
    // The model refused and the CLI answered on its fallback model, already
    // noted (it may say so mid-turn and again as the turn ends); and why the
    // model refused when no fallback ran, for the turn's end to say. Both
    // cleared at every result.
    refusalFallbackNoted?: boolean
    refusalExplanation?: string
    // The main chain's latest reply was cut off part way (`aborted` on its
    // assistant message: a broken stream), so the turn's end says that it
    // was. Cleared at every result.
    replyCutOff?: boolean
  },
  message: Record<string, unknown>,
  // exchangeContinues: a `result` that answers only part of what the child was
  // sent: the turn goes on, so it reports usage but neither ends the turn nor
  // counts its cost. interrupted: the tail of an exchange a Stop cut off, read
  // only for where the session stands; its result settles the chain and leaves
  // its cost in the running total for the next result to report.
  // saveToolImages: where a step's returned pictures are written
  // (tool-result-images.ts); false keeps none, as an import does.
  options: {
    exchangeContinues?: boolean
    interrupted?: boolean
    saveToolImages?: SaveToolResultImages | false
  } = {},
): ConversationEvent[] {
  const turnId = state.turn?.turnId
  const events: ConversationEvent[] = []
  const init = message.type === 'system' && message.subtype === 'init'
  noteMonitorCalls(state, message)
  // Only the child's init names the session it runs. Anything before it can
  // carry an id no session was ever written under: a fork that failed to find
  // its point reports its error under a fresh one.
  const messageSessionId = init && typeof message.session_id === 'string' ? message.session_id : null
  // The main chain's newest entry: what the turn's end records as the point a
  // rewind can fork at. A subagent's messages live in a chain of their own,
  // and the copy of a local command's output the CLI makes for its stream is
  // not an entry of the session at all.
  if (
    (message.type === 'assistant' || message.type === 'user') &&
    !readParentToolUseId(message) &&
    typeof message.local_command_source !== 'string' &&
    typeof message.uuid === 'string' &&
    message.uuid
  ) {
    state.lastChainUuid = message.uuid
    const blocks = asRecord(message.message)?.content
    for (const block of Array.isArray(blocks) ? blocks.map(asRecord) : []) {
      if (block?.type === 'tool_use' && typeof block.id === 'string') state.openToolUseIds?.add(block.id)
      if (block?.type === 'tool_result' && typeof block.tool_use_id === 'string')
        state.openToolUseIds?.delete(block.tool_use_id)
    }
    if (!state.openToolUseIds?.size) state.settledChainUuid = message.uuid
  }
  // A child that started from a rewind's fork point has taken it; the session
  // it reports is the one to resume from now on, and is recorded as such below
  // even when its id did not change, so a restart does not fork again.
  const forked = init && Boolean(state.resumeAt)
  if (forked) state.resumeAt = null

  // The CLI init message reports which credential source the child actually
  // bound (`none` = the subscription login this provider guarantees). Ride it
  // on `session_updated` so the chat can warn when a session is somehow not
  // metering against the subscription. Only the SDK's labels pass: the value
  // is written to the transcript as is.
  const apiKeySource = init ? normalizeApiKeySource(message.apiKeySource) : null
  if (init && typeof message.model === 'string' && message.model) state.contextModel = message.model
  if (init && typeof message.permissionMode === 'string') {
    // Asked for bypass and started in another mode: the person's (or their
    // organisation's) Claude Code settings turn bypass off, and the CLI fell
    // back to a mode that asks without saying so. Said once per chat.
    if (
      state.cliSpawnMode == null &&
      state.requestedSpawnMode === 'bypassPermissions' &&
      message.permissionMode !== 'bypassPermissions'
    ) {
      state.bypassRefused = true
      if (turnId && !state.bypassRefusalNoted) {
        state.bypassRefusalNoted = true
        events.push(
          eventFor(state, 'command_output', {
            turnId,
            adapterNote: true,
            output: copy.main.providers.claudeAgentProvider.claudeCodesSettingsTurnOff,
          }),
        )
      }
    }
    state.cliSpawnMode ??= message.permissionMode
    state.cliMode = message.permissionMode
  }
  const billing = init ? claudeBillingOf(apiKeySource) : null
  if (billing) {
    state.usageBilling = billing
    usageLimitsStore().noteBilling('claude', billing)
  }
  if (message.type === 'assistant' && !readParentToolUseId(message)) {
    state.assistantRateLimited = message.error === 'rate_limit'
    if (message.error === 'authentication_failed') state.assistantAuthFailed = true
  }

  if (messageSessionId && messageSessionId !== state.providerSessionId) {
    // `/clear` leaves the session for a new, empty one. The history above
    // stays on screen, so the transcript says where the agent's memory of it
    // ends, as it does for a compaction.
    if (state.clearing && state.providerSessionId) {
      state.contextPromptTokens = 0
      state.contextOutputTokens = 0
      events.push(eventFor(state, 'context_compacted', { ...(turnId ? { turnId } : {}), cleared: true }))
    }
    state.clearing = false
    state.providerSessionId = messageSessionId
    events.push(
      eventFor(state, 'session_updated', {
        providerSessionId: messageSessionId,
        ...(apiKeySource ? { apiKeySource } : {}),
      }),
    )
  } else if (apiKeySource) {
    events.push(eventFor(state, 'session_updated', { providerSessionId: state.providerSessionId, apiKeySource }))
  } else if (forked && state.providerSessionId) {
    events.push(eventFor(state, 'session_updated', { providerSessionId: state.providerSessionId }))
  }

  // What a command the CLI ran by itself printed (`/context`, `/usage`…): no
  // model turn, so no streamed text either. Shown once per exchange whichever
  // way the CLI reported it. `/compact` prints a line the compaction divider
  // already says, so a compacting exchange shows the divider alone.
  //
  // Output that arrives once its exchange is over (no turn is open) is that
  // exchange's, echoed late: only a message sent by the person runs a local
  // command, and their send's turn lasts until its result. Shown then, it
  // would open a continuation turn that no result ever closes, and the chat
  // would read as working with nothing running, holding back what was queued.
  const commandOutput = (output: string, command: string | undefined): void => {
    const text = stripLocalCommandTags(output).trim()
    if (!text || state.commandOutputShown || !turnId) return
    if (command === 'compact' && state.compactedInExchange) return
    state.commandOutputShown = true
    events.push(eventFor(state, 'command_output', { turnId, ...(command ? { command } : {}), output: text }))
  }

  // The main chain's reply text, as the request `messageId` wrote it. When the
  // text before it came from an attempt that died, it takes that text's place.
  const abandonedBy = (messageId: string | null) => {
    const before = state.unsettledText
    return before && before.turnId === turnId && before.messageId && messageId && before.messageId !== messageId
      ? before
      : null
  }
  const replyText = (said: string, messageId: string | null): void => {
    const abandoned = abandonedBy(messageId)
    const seam = state.textSeam === true || abandoned?.seam === true
    const text = seam ? `\n\n${said}` : said
    events.push(eventFor(state, 'content_delta', { turnId, text, ...(abandoned ? { withdraws: abandoned.text } : {}) }))
    state.textSeam = false
    const before = state.unsettledText
    if (before && !abandoned && before.turnId === turnId) before.text += text
    else state.unsettledText = { turnId, messageId, text, seam }
  }
  // The next attempt went straight to a tool: nothing takes the text's place.
  const withdrawAbandonedText = (messageId: string | null): void => {
    const abandoned = abandonedBy(messageId)
    if (!abandoned) return
    events.push(eventFor(state, 'content_delta', { turnId, text: '', withdraws: abandoned.text }))
    state.textSeam = abandoned.seam
    state.unsettledText = null
  }

  const drafting = (draft: DraftedTool, input?: Record<string, string>): void => {
    events.push(
      eventFor(state, 'tool_started', {
        turnId: draft.turnId,
        toolCallId: draft.id,
        tool: draft.name,
        toolUseId: draft.id,
        name: draft.name,
        kind: inferConversationToolKind(draft.name),
        ...(input ? { input } : {}),
        drafting: true,
      } satisfies ConversationToolStartedPayload),
    )
  }
  // The request ended, or died, with a call half written: it never ran.
  const stopDraftedTools = (): void => {
    for (const draft of state.draftedTools?.values() ?? [])
      // One of a turn that has ended was settled with it.
      if (draft.turnId === turnId)
        events.push(
          eventFor(state, 'tool_output', {
            turnId: draft.turnId,
            toolCallId: draft.id,
            toolUseId: draft.id,
            output: '',
            status: 'stopped',
            isError: false,
          } satisfies ConversationToolOutputPayload),
        )
    state.draftedTools?.clear()
  }

  switch (message.type) {
    // Where the subscription's windows stand, sent whenever that changes. Not
    // a transcript event: the reading is the account's, not the chat's.
    case 'rate_limit_event': {
      if (state.usageBilling === 'api') break
      const reading = readClaudeRateLimitInfo(message.rate_limit_info, state.contextModel)
      if (!reading) break
      usageLimitsStore().noteWindows('claude', reading.updates)
      const refusals = (state.usageRefusals ??= new Map())
      if (reading.rejected) refusals.set(reading.type, reading.rejected)
      else refusals.delete(reading.type)
      break
    }
    case 'system': {
      if (message.subtype === 'local_command_output') {
        if (typeof message.content === 'string') commandOutput(message.content, undefined)
        break
      }
      // A model call failed and the CLI will try it again after a wait. It
      // backs off for minutes before it gives up, and a turn that only ever
      // said "Thinking…" through all of it looked hung, an expired sign-in
      // most of all.
      if (message.subtype === 'api_retry') {
        const attempt = finiteNumber(message.attempt)
        const maxAttempts = finiteNumber(message.max_retries)
        if (attempt === undefined || maxAttempts === undefined) break
        const status = finiteNumber(message.error_status)
        events.push(
          eventFor(state, 'turn_retrying', {
            turnId,
            attempt,
            maxAttempts,
            retryInMs: finiteNumber(message.retry_delay_ms) ?? 0,
            ...(typeof message.error === 'string' && message.error ? { error: message.error } : {}),
            ...(status !== undefined ? { status } : {}),
          } satisfies ConversationTurnRetryingPayload),
        )
        break
      }
      // The CLI is summarising the conversation, on /compact or on its own
      // when the window filled. A summary takes a minute or more, and a turn
      // that said "Thinking…" through it read as the model working.
      if (message.subtype === 'status') {
        if (typeof message.permissionMode === 'string') state.cliMode = message.permissionMode
        const compacting = message.status === 'compacting'
        if (compacting && !state.compacting) events.push(eventFor(state, 'context_compacting', { turnId }))
        state.compacting = compacting
        break
      }
      // The model refused, and the CLI answered again on its fallback model.
      // The reply that follows is that model's, so the transcript says so, in
      // the CLI's own words. When the swap is the session's (not only a
      // subagent's or a side question's answer), the context window is read
      // as the fallback model's from here.
      if (message.subtype === 'model_refusal_fallback') {
        const fallback = typeof message.fallback_model === 'string' ? message.fallback_model : ''
        if (fallback && message.scope !== 'local') state.contextModel = fallback
        const said = typeof message.content === 'string' ? message.content.trim() : ''
        const output =
          said || (fallback ? copy.main.providers.claudeAgentProvider.theModelDeclinedToAnswer(fallback) : '')
        if (output && !state.refusalFallbackNoted) {
          state.refusalFallbackNoted = true
          events.push(eventFor(state, 'command_output', { turnId, adapterNote: true, output }))
        }
        break
      }
      // A line the CLI shows its own user: a hook's word on the prompt (a
      // UserPromptSubmit hook that blocks it says why only here), a model
      // switch, a held session. Without it a blocked prompt ended a turn that
      // said nothing at all. `info` lines are the CLI's transcript-mode
      // detail (a tool's running time, "Compacting…"), shown elsewhere.
      if (message.subtype === 'informational') {
        const said = typeof message.content === 'string' ? message.content.trim() : ''
        if (said && message.level !== 'info')
          events.push(eventFor(state, 'command_output', { turnId, adapterNote: true, output: said }))
        break
      }
      // The model refused and no fallback ran. The message has no words of its
      // own; the API's explanation, when it gave one, goes with the turn's end.
      if (message.subtype === 'model_refusal_no_fallback') {
        const explanation =
          typeof message.api_refusal_explanation === 'string' ? message.api_refusal_explanation.trim() : ''
        if (explanation) state.refusalExplanation = explanation
        break
      }
      // The CLI summarised the conversation to free context, on /compact or
      // on its own when the window filled. The transcript marks the seam, since
      // the model no longer sees what came before it verbatim.
      if (message.subtype !== 'compact_boundary') {
        // Spawned agents report through `task_*` system messages, and so do
        // the shells and monitors the child runs in the background.
        if (isLateTaskMessage(state.taskRuns, message)) break
        events.push(...mapTaskMessage(state, message))
        events.push(...mapBackgroundTaskMessage(state, message))
        const workflow = state.workflows?.noteTaskMessage(message)
        if (workflow) events.push(...workflowEvents(state, workflow))
        break
      }
      state.compactedInExchange = true
      state.compacting = false
      const metadata = asRecord(message.compact_metadata)
      const trigger = metadata?.trigger === 'manual' || metadata?.trigger === 'auto' ? metadata.trigger : undefined
      const preTokens = finiteNumber(metadata?.pre_tokens)
      const postTokens = finiteNumber(metadata?.post_tokens)
      // The window holds the summary from here, not the last request read off
      // the stream: a `/compact` makes no request this mapper sees before its
      // result, which would otherwise report the window as full as it was.
      state.contextPromptTokens = postTokens
      state.contextOutputTokens = 0
      events.push(
        eventFor(state, 'context_compacted', {
          turnId,
          ...(trigger ? { trigger } : {}),
          ...(preTokens !== undefined ? { preTokens } : {}),
          ...(postTokens !== undefined ? { postTokens } : {}),
        }),
      )
      break
    }
    case 'stream_event': {
      // Text and thinking deltas produced inside a subagent stay dropped: they
      // would interleave into the parent assistant's own streaming bubble. A
      // subagent's visible work rides its parent-linked tool events below.
      if (message.parent_tool_use_id) break
      const streamEvent = asRecord(message.event)
      // Each API request of the main chain opens with its usage: how big the
      // conversation it sent is, and how much of it the cache served or took.
      // That is the prompt cache's reading (shared/prompt-cache.ts); the
      // runtime stamps when it goes cold off this event's own time.
      if (streamEvent?.type === 'message_start') {
        stopDraftedTools()
        state.streamMessageId = readString(asRecord(streamEvent.message)?.id) ?? null
        const requestUsage = asRecord(asRecord(streamEvent.message)?.usage)
        const promptCache = readRequestPromptCache(state, requestUsage)
        // The same request's size is also how full the context window is:
        // everything the model was sent this time, cache hits included. A
        // reading per request rather than per turn, because a turn of tool
        // rounds sends the conversation many times over and the sum of those
        // is not anything the window ever held.
        if (promptCache) {
          state.contextPromptTokens = promptCache.recacheTokens
          state.contextOutputTokens = 0
          events.push(eventFor(state, 'usage_updated', { turnId, promptCache, contextUsed: promptCache.recacheTokens }))
        }
        break
      }
      // What the request wrote back joins the context too; the closing usage
      // of a message counts its output so far.
      if (streamEvent?.type === 'message_delta') {
        const output = finiteNumber(asRecord(streamEvent.usage)?.output_tokens)
        if (output !== undefined) state.contextOutputTokens = output
        break
      }
      if (streamEvent?.type === 'message_stop') {
        stopDraftedTools()
        break
      }
      if (streamEvent?.type === 'content_block_start') {
        const block = asRecord(streamEvent.content_block)
        const id = readString(block?.id)
        const name = readString(block?.name)
        if (turnId && block?.type === 'tool_use' && id && name && startsDraft(name)) {
          withdrawAbandonedText(state.streamMessageId ?? null)
          const draft: DraftedTool = { id, name, turnId, written: '' }
          ;(state.draftedTools ??= new Map()).set(id, draft)
          drafting(draft)
          state.textSeam = false
          break
        }
      }
      // Each thinking block is its own thought. Back-to-back blocks arrive as
      // one reasoning run, so a block's start is a paragraph break in it rather
      // than the two running together mid-sentence.
      if (streamEvent?.type === 'content_block_start' && asRecord(streamEvent.content_block)?.type === 'thinking') {
        events.push(eventFor(state, 'reasoning_delta', { turnId, text: '\n\n' }))
        break
      }
      if (streamEvent?.type !== 'content_block_delta') break
      const delta = asRecord(streamEvent.delta)
      if (!delta) break
      if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
        replyText(delta.text, state.streamMessageId ?? null)
        state.streamedText = true
        state.streamedTextMessageId = state.streamMessageId ?? null
      } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
        // Blocks are written one after another, so this is the newest one's.
        const draft = [...(state.draftedTools?.values() ?? [])].at(-1)
        const input = draft && writeDraft(draft, delta.partial_json)
        if (input) drafting(draft, input)
      } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
        events.push(eventFor(state, 'reasoning_delta', { turnId, text: delta.thinking }))
      }
      break
    }
    case 'assistant': {
      // A subagent's own tool calls arrive as assistant messages stamped with
      // the id of the Task call that spawned them; they are emitted as ordinary
      // tool events carrying that link, so the lane can nest them.
      const parentToolUseId = readParentToolUseId(message)
      const content = asRecord(message.message)?.content
      if (!Array.isArray(content)) break
      // Claude Code 2.1.284 hands a local command's output over as an
      // assistant message of its own making (marked by `local_command_source`)
      // that nothing streams, so it is read here or not at all.
      if (!parentToolUseId && typeof message.local_command_source === 'string') {
        commandOutput(extractResultText(content), readString(asRecord(message.local_command_run)?.command))
        break
      }
      const tracked = parentToolUseId ? state.subagents?.get(parentToolUseId) : undefined
      const displays = toolDisplays(message.tool_use_meta)
      // The main chain's reply text is shown from its stream. One that never
      // streamed — the CLI's non-streaming retry after a stalled request —
      // arrives only here, and would otherwise be lost from the chat while the
      // agent's transcript has it. Text that streamed under an earlier
      // request's id (an attempt that died part way) does not cover this one.
      // A message the CLI made up itself (an API error, a usage limit) is
      // reported its own way and is not the agent's reply.
      const madeUp = asRecord(message.message)?.model === '<synthetic>' || typeof message.error === 'string'
      const messageId = readString(asRecord(message.message)?.id)
      const textStreamed =
        madeUp ||
        (state.streamedText === true &&
          (messageId === undefined || !state.streamedTextMessageId || state.streamedTextMessageId === messageId))
      if (!parentToolUseId) state.streamedText = false
      if (!parentToolUseId && !madeUp) state.replyCutOff = message.aborted === true
      for (const rawBlock of content) {
        const block = asRecord(rawBlock)
        if (
          !parentToolUseId &&
          !textStreamed &&
          block?.type === 'text' &&
          typeof block.text === 'string' &&
          block.text
        ) {
          replyText(block.text, messageId ?? null)
          state.unsettledText = null
          continue
        }
        // What an agent says between its steps belongs to its own thread. A
        // background agent's last words are also its answer: its spawning
        // call only ever returned the launch notice.
        if (parentToolUseId && block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
          if (tracked) tracked.lastText = block.text
          const truncated = block.text.length > SUBAGENT_MESSAGE_CHARS
          const payload: ConversationSubagentMessagePayload = {
            parentToolUseId,
            text: truncated ? block.text.slice(0, SUBAGENT_MESSAGE_CHARS) : block.text,
            ...(truncated ? { truncated } : {}),
          }
          events.push(eventFor(state, 'subagent_message', payload))
          continue
        }
        // The message is finished, so its text stays in the conversation.
        if (!parentToolUseId && !madeUp && block?.type === 'text' && !abandonedBy(messageId ?? null))
          state.unsettledText = null
        if (block?.type !== 'tool_use' || typeof block.name !== 'string') continue
        if (!parentToolUseId) withdrawAbandonedText(messageId ?? null)
        if (typeof block.id === 'string') state.draftedTools?.delete(block.id)
        if (block.name === 'Read' && typeof block.id === 'string')
          (state.fileReadToolUseIds ??= new Set()).add(block.id)
        const toolInput = asRecord(block.input) ?? {}
        // A main-chain task tool's row is a todo row carrying the list as it
        // stands, and is stamped again once its result says what changed.
        // An agent writes the same list (Claude Code keeps one per session,
        // its agents' included), so what its creates and updates change is
        // the chat's plan too; its own row stays the tool it is, in its lane.
        const taskTool = !parentToolUseId && typeof block.id === 'string' && isClaudeTaskTool(block.name)
        if (taskTool) {
          ;(state.taskToolCalls ??= new Map()).set(block.id as string, { name: block.name, input: toolInput })
          if (turnId) state.taskToolRow = { turnId, toolUseId: block.id as string, name: block.name, input: toolInput }
        } else if (
          parentToolUseId &&
          typeof block.id === 'string' &&
          (block.name === 'TaskCreate' || block.name === 'TaskUpdate')
        )
          (state.taskToolCalls ??= new Map()).set(block.id, { name: block.name, input: toolInput, parentToolUseId })
        const kind = taskTool ? 'todo' : inferConversationToolKind(block.name)
        const display = kind === 'mcp' && typeof block.id === 'string' ? displays.get(block.id) : undefined
        const payload: ConversationToolStartedPayload = {
          turnId,
          toolCallId: typeof block.id === 'string' ? block.id : undefined,
          tool: block.name,
          toolUseId: typeof block.id === 'string' ? block.id : undefined,
          name: block.name,
          kind,
          ...display,
          input: JSON.parse(
            JSON.stringify({
              ...toolInput,
              ...(typeof toolInput.file_path === 'string' ? { path: toolInput.file_path } : {}),
              ...(typeof toolInput.old_string === 'string' ? { oldText: toolInput.old_string } : {}),
              ...(typeof toolInput.new_string === 'string' ? { newText: toolInput.new_string } : {}),
              ...(taskTool ? { todos: claudeTaskTodos(state.claudeTasks ?? new Map()) } : {}),
            }),
          ),
          ...computeEditDiffCounts(block.name, toolInput),
          ...(parentToolUseId ? { parentToolUseId } : {}),
          ...subagentLaneFields(block.name, toolInput),
        }
        events.push(eventFor(state, 'tool_started', payload))
        // Text after a tool is laid out as a block of its own already.
        if (!parentToolUseId) state.textSeam = false
      }
      break
    }
    case 'user': {
      const parentToolUseId = readParentToolUseId(message)
      const content = asRecord(message.message)?.content
      // A slash command that stops before the model is asked, a `!` line of
      // it refused by Claude Code's permission check above all, says why in a
      // user message of the CLI's own making and nowhere else; the turn then
      // ends with no reply. Claude Code 2.1.296 escapes the text as markup.
      if (!parentToolUseId && typeof content === 'string' && /^\s*<local-command-stderr>/.test(content)) {
        commandOutput(unescapeMarkup(stripLocalCommandTags(content)), undefined)
        break
      }
      if (!Array.isArray(content)) break
      // The structured result describes the message's one tool result; one
      // that answers several calls at once says nothing a task can be read from.
      const oneResult = content.filter((block) => asRecord(block)?.type === 'tool_result').length === 1
      for (const rawBlock of content) {
        const block = asRecord(rawBlock)
        if (block?.type !== 'tool_result') continue
        const binary = Array.isArray(block.content)
          ? block.content.map(asRecord).find((entry) => entry?.type === 'image' || entry?.type === 'document')
          : undefined
        const source = asRecord(binary?.source)
        const toolUseId = typeof block.tool_use_id === 'string' ? block.tool_use_id : undefined
        const output = extractResultText(block.content)
        // The notice a background agent's call returns at once is for the
        // model, not the person; the lane stays open until the agent reports.
        if (toolUseId && state.subagents?.get(toolUseId)?.background && isBackgroundLaunchAck(output)) continue
        const declined = toolUseId !== undefined && state.declinedToolUseIds?.delete(toolUseId) === true
        const command = commandOutcome(message.tool_use_result, block.is_error === true, output)
        // A screenshot, or any picture a tool hands back, kept to show under
        // its step; a file read's picture is the file itself, shown by path.
        const fileRead = toolUseId !== undefined && state.fileReadToolUseIds?.delete(toolUseId) === true
        const keep = options.saveToolImages === false ? null : (options.saveToolImages ?? saveToolResultImages)
        const pictures =
          keep && state.workspaceRoot && !fileRead && toolUseId && !declined ? toolResultImages(block.content) : []
        let images: string[] = []
        if (keep && pictures.length) {
          const write = keep({
            key: { workspaceRoot: state.workspaceRoot!, workspaceId: state.workspaceId, agentId: state.agentId },
            toolUseId: toolUseId!,
            images: pictures,
          })
          // The same list, which the write trims of any file it could not make.
          images = write.paths
          ;(state.toolImageWrites ??= []).push(write.written)
        }
        // The words shown under the step: the tool's, and a line for any
        // picture past those kept. A result whose pictures are kept is not a
        // binary to be summed up by its size, so its words are not blanked.
        const notShown = toolImagesNotShown(block.content, pictures.length)
        const payload: ConversationToolOutputPayload = {
          turnId,
          toolCallId: toolUseId,
          toolUseId,
          output: notShown ? [output, notShown].filter(Boolean).join('\n') : output,
          status: declined ? 'declined' : command.stopped ? 'stopped' : block.is_error === true ? 'error' : 'ok',
          ...(command.exitCode !== undefined && !declined ? { exitCode: command.exitCode } : {}),
          ...(typeof source?.media_type === 'string' && !pictures.length
            ? {
                mime: source.media_type,
                totalBytes: typeof source.data === 'string' ? Buffer.byteLength(source.data, 'base64') : 0,
              }
            : {}),
          isError: block.is_error === true,
          ...(parentToolUseId ? { parentToolUseId } : {}),
          ...(images.length ? { images } : {}),
        }
        // The child says here, on the call that spawned the agent, whether
        // the agent can be sent another message.
        const spawned = toolUseId ? state.subagents?.get(toolUseId) : undefined
        if (spawned && asRecord(message.tool_use_result)?.canContinueAgent === false) {
          spawned.canContinue = false
          events.push(eventFor(state, 'subagent_status', subagentStatusFields(spawned, 'running')))
        }
        // A Workflow call's answer names the run's folder, where its agents'
        // transcripts are written.
        if (toolUseId && oneResult && state.workflows && asRecord(message.tool_use_result)?.status === 'async_launched')
          events.push(...workflowEvents(state, state.workflows.noteLaunch(toolUseId, message.tool_use_result)))
        const taskCall = toolUseId ? state.taskToolCalls?.get(toolUseId) : undefined
        if (taskCall) {
          state.taskToolCalls!.delete(toolUseId!)
          const tasks = state.claudeTasks ?? new Map()
          const structured = oneResult ? message.tool_use_result : undefined
          const result =
            taskCall.parentToolUseId && structured === undefined
              ? claudeTaskResultFromText(taskCall.name, output)
              : structured
          const next =
            block.is_error === true || declined
              ? tasks
              : applyClaudeTaskTool(tasks, taskCall.name, taskCall.input, result)
          // The row is announced again with the list the call left, ahead of
          // its result: a step reported twice keeps its place and its start.
          // An agent's call has no todo row of its own, so the main chain's
          // latest one in this turn, which the todo strip reads, is announced
          // again instead, and its result with it when it had one: a row
          // announced again reads as running until a result closes it.
          const row = !taskCall.parentToolUseId
            ? { turnId, toolUseId: toolUseId!, name: taskCall.name, input: taskCall.input, output: undefined }
            : state.taskToolRow?.turnId === turnId
              ? state.taskToolRow
              : undefined
          if (next !== tasks) state.claudeTasks = next
          if (next !== tasks && row) {
            events.push(
              eventFor(state, 'tool_started', {
                turnId: row.turnId,
                toolCallId: row.toolUseId,
                tool: row.name,
                toolUseId: row.toolUseId,
                name: row.name,
                kind: 'todo',
                input: JSON.parse(JSON.stringify({ ...row.input, todos: claudeTaskTodos(next) })),
              } satisfies ConversationToolStartedPayload),
            )
            if (row.output) events.push(eventFor(state, 'tool_output', row.output))
          }
        }
        if (toolUseId && state.taskToolRow?.toolUseId === toolUseId) state.taskToolRow.output = payload
        events.push(eventFor(state, 'tool_output', payload))
      }
      break
    }
    case 'result': {
      // The turn's end settles whatever step it left open.
      state.draftedTools?.clear()
      // A result that answers a local command repeats its output: the one
      // report left when the CLI sent it no other way.
      if (typeof message.local_command === 'string' && typeof message.result === 'string')
        commandOutput(message.result, message.local_command)
      state.commandOutputShown = false
      state.compactedInExchange = false
      state.compacting = false
      const refusalExplanation = state.refusalExplanation
      state.refusalExplanation = undefined
      state.refusalFallbackNoted = false
      const replyCutOff = state.replyCutOff === true
      state.replyCutOff = false
      const refusals = [...(state.usageRefusals?.values() ?? [])]
      const heardRefusal = refusals.length > 0 || state.assistantRateLimited === true
      const authFailed = state.assistantAuthFailed === true
      state.usageRefusals?.clear()
      state.assistantRateLimited = false
      state.assistantAuthFailed = false
      if (options.interrupted) {
        state.openToolUseIds?.clear()
        if (state.lastChainUuid) state.settledChainUuid = state.lastChainUuid
        state.turnUsage = undefined
        break
      }
      const usage = asRecord(message.usage)
      // The exchange's spend, by the turn-usage contract: `input_tokens` is
      // already the fresh share, with the cache's reads and writes beside it.
      const exchangeUsage = usage
        ? turnUsageOf({
            inputTokens: usage.input_tokens,
            outputTokens: usage.output_tokens,
            cacheReadTokens: usage.cache_read_input_tokens,
            cacheWriteTokens: usage.cache_creation_input_tokens,
          })
        : null
      const turnUsage = addTurnUsage(state.turnUsage, exchangeUsage)
      if (options.exchangeContinues) state.turnUsage = turnUsage ?? undefined
      else state.turnUsage = undefined
      if (usage) {
        const inputTokens =
          numberOr(usage.input_tokens, 0) +
          numberOr(usage.cache_creation_input_tokens, 0) +
          numberOr(usage.cache_read_input_tokens, 0)
        const outputTokens = numberOr(usage.output_tokens, 0)
        // `usage` is the exchange's sum over every request it made, so it says
        // what the turn cost, not how full the window is: that is the latest
        // request's size, read off its stream, and the window the CLI ran the
        // main chain's model with.
        const contextWindow = resultContextWindow(message.modelUsage, state.contextModel ?? null)
        const contextUsed =
          state.contextPromptTokens !== undefined
            ? state.contextPromptTokens + (state.contextOutputTokens ?? 0)
            : undefined
        events.push(
          eventFor(state, 'usage_updated', {
            turnId,
            inputTokens,
            // The share of the input the prompt cache served, at a tenth of the
            // price or less.
            cachedInputTokens: numberOr(usage.cache_read_input_tokens, 0),
            outputTokens,
            totalTokens: inputTokens + outputTokens,
            ...(contextWindow !== undefined ? { contextWindow } : {}),
            ...(contextUsed !== undefined ? { contextUsed } : {}),
          }),
        )
      }
      // The CLI answers a message steered in after its last tool round with an
      // exchange of its own; the turn stays open for it, and the cost of both
      // is counted when that one ends.
      if (options.exchangeContinues) {
        state.textSeam = true
        break
      }
      // Every exchange ends settled, whatever the tool calls it left open.
      state.openToolUseIds?.clear()
      if (state.lastChainUuid) state.settledChainUuid = state.lastChainUuid
      // A running total for the live query(); each turn reports what it added.
      // A lower, non-zero total means the SDK started counting again (/clear).
      // A zero total below the last one is a result that carries no cost at
      // all (a crash): taking it as a restart would make the next turn report
      // the whole session again, so the total stays until a new child starts.
      let costUsd: number | undefined
      if (typeof message.total_cost_usd === 'number' && Number.isFinite(message.total_cost_usd)) {
        const seen = state.queryCostUsd ?? 0
        const total = message.total_cost_usd
        if (total >= seen || total > 0) {
          costUsd = total >= seen ? total - seen : total
          state.queryCostUsd = total
        }
      }
      const isError = message.is_error === true || message.subtype !== 'success'
      if (isError) {
        const errors = Array.isArray(message.errors) ? message.errors.filter((entry) => typeof entry === 'string') : []
        const resultText = typeof message.result === 'string' ? message.result : ''
        const reported = errors.join('; ') || resultText
        // A run whose actions auto mode refused without its safety check ends
        // as an error whose `result` is only the reply, which the chat already
        // shows. Where nothing else explains the error, what went wrong is the
        // refused actions.
        const unchecked = message.subtype === 'success' ? autoModeUncheckedDenials(message) : []
        // A child asked to fork at a point its session does not have fails
        // before it starts. The rewind cannot be taken up; the session goes
        // on from where it was, and the cursor the rewind recorded is replaced
        // so a restart does not try the same point again.
        const missingForkPoint = Boolean(state.resumeAt) && /No message found with message\.uuid/i.test(reported)
        // A turn a usage limit refused: said to whatever waits to resume it,
        // with when the limit lifts if the CLI told us — the last of the
        // refusing windows to reset, and only when each said when.
        const usageLimited =
          state.usageBilling !== 'api' &&
          isClaudeUsageLimitResult(message, { refused: heardRefusal, authFailed, reported })
        let limitResetsAt: number | null = null
        if (usageLimited) {
          const latest = refusals.reduce<(typeof refusals)[number] | null>(
            (best, refusal) => (best === null || (refusal.resetsAt ?? 0) > (best.resetsAt ?? 0) ? refusal : best),
            null,
          )
          const everyResetKnown = refusals.length > 0 && refusals.every((refusal) => refusal.resetsAt !== null)
          limitResetsAt = everyResetKnown ? (latest?.resetsAt ?? null) : null
          usageLimitsStore().noteLimitHit({
            provider: 'claude',
            sessionId: state.sessionId,
            windowId: latest?.windowId ?? null,
            resetsAt: limitResetsAt,
          })
        }
        const failure = missingForkPoint
          ? null
          : claudeTurnFailure({
              authFailed,
              usageLimited,
              rateLimited: heardRefusal,
              resetAt: limitResetsAt,
              reported,
              autoModeUnchecked: unchecked.length > 0,
            })
        if (missingForkPoint) {
          state.resumeAt = null
          // The point it was given is not one to go back to either.
          state.lastChainUuid = null
          state.settledChainUuid = null
          if (state.providerSessionId)
            events.push(eventFor(state, 'session_updated', { providerSessionId: state.providerSessionId }))
        }
        events.push(
          eventFor(state, 'turn_failed', {
            turnId,
            reason: typeof message.subtype === 'string' && message.subtype !== 'success' ? message.subtype : 'provider',
            message: missingForkPoint
              ? copy.main.providers.claudeAgentProvider.claudeCodeCouldNotGo
              : [
                  failure?.kind === 'auto_mode_unchecked'
                    ? copy.main.providers.claudeAgentProvider.autoModeCouldNotCheck(unchecked)
                    : reported || copy.main.providers.claudeAgentProvider.claudeCodeReportedAnError,
                  refusalExplanation,
                ]
                  .filter(Boolean)
                  .join('\n\n'),
            ...(failure ? { failure } : {}),
            ...providerCursorPayload(state),
          }),
        )
      } else {
        // A refusal the CLI ended as an answer still says why.
        if (refusalExplanation)
          events.push(eventFor(state, 'command_output', { turnId, adapterNote: true, output: refusalExplanation }))
        // The CLI's `result` is the text of the turn's last assistant message.
        const text = typeof message.result === 'string' && message.result.trim() ? message.result : undefined
        events.push(
          eventFor(state, 'turn_completed', {
            turnId,
            ...(text !== undefined ? { text } : {}),
            // A reply the connection cut off part way reads as one, not as whole.
            ...(replyCutOff ? { cutOff: true } : {}),
            ...(turnUsage ? { usage: turnUsage } : {}),
            ...(costUsd !== undefined ? { costUsd } : {}),
            ...(typeof message.duration_ms === 'number' ? { durationMs: message.duration_ms } : {}),
            ...(typeof message.num_turns === 'number' ? { numTurns: message.num_turns } : {}),
            ...providerCursorPayload(state),
          }),
        )
      }
      break
    }
    case 'conversation_reset': {
      // `/clear` (typed, since the menu does not offer it) started a new CLI
      // conversation. The next init names it, and the chat follows it from
      // there; the transcript says the model no longer has what came before.
      events.push(
        eventFor(state, 'command_output', {
          turnId,
          command: 'clear',
          adapterNote: true,
          output: copy.main.providers.claudeAgentProvider.claudeCodeStartedANew,
        }),
      )
      break
    }
    default:
      break
  }
  return events
}

// Whether a task message is from an earlier run of its task than one already
// seen. A resumed agent keeps its task id and gets a new `run_id`, and a notice
// of the run before it that comes late would close the lane it works in. The
// run ids of one task sort in the order the runs began; a Claude Code older
// than them sends none, and nothing of its is late.
function isLateTaskMessage(runs: Map<string, string> | undefined, message: Record<string, unknown>): boolean {
  const { task_id: taskId, run_id: run } = message
  if (!runs || typeof taskId !== 'string' || typeof run !== 'string' || !run) return false
  const newest = runs.get(taskId)
  if (newest !== undefined && run < newest) return true
  runs.set(taskId, run)
  return false
}

// Claude Code reports each spawned agent through `task_*` system messages:
// started, progress (latest tool, token use, a one-line summary), updated
// (moved to the background, ended) and a final notification. Only agents are
// followed; background shells, monitors and ambient watchers are not lanes.
function mapTaskMessage(
  state: Parameters<typeof mapSdkMessage>[0],
  message: Record<string, unknown>,
): ConversationEvent[] {
  const subagents = state.subagents
  if (!subagents) return []
  const taskId = typeof message.task_id === 'string' ? message.task_id : null
  if (!taskId) return []
  const find = (): TrackedSubagent | undefined => {
    const toolUseId = typeof message.tool_use_id === 'string' ? message.tool_use_id : null
    if (toolUseId && subagents.has(toolUseId)) return subagents.get(toolUseId)
    for (const agent of subagents.values()) if (agent.taskId === taskId) return agent
    return undefined
  }

  switch (message.subtype) {
    case 'task_started': {
      const startedBy = text(message.tool_use_id)
      if (!startedBy || message.ambient === true || message.skip_transcript === true) return []
      if (message.task_type !== undefined && message.task_type !== 'local_agent') return []
      // A resumed agent starts again under the call that resumed it, while its
      // steps still name the call that spawned it: it goes on in that lane,
      // which reopens.
      const lane = state.agentLanes?.get(taskId)
      const toolUseId = lane ?? startedBy
      state.agentLanes?.set(taskId, toolUseId)
      const agent: TrackedSubagent = {
        taskId,
        toolUseId,
        background: message.is_backgrounded === true,
        subagentType: text(message.subagent_type),
        description: text(message.description),
      }
      subagents.set(toolUseId, agent)
      return [
        eventFor(state, 'subagent_status', {
          ...subagentStatusFields(agent, 'running'),
          ...(lane ? { resumed: true } : {}),
        }),
      ]
    }
    case 'task_progress': {
      const agent = find()
      if (!agent) return []
      return [
        eventFor(state, 'subagent_status', {
          ...subagentStatusFields(agent, 'running'),
          ...optional('lastToolName', text(message.last_tool_name)),
          ...optional('progressSummary', text(message.summary)),
          ...optional('usage', readTaskUsage(message.usage)),
        }),
      ]
    }
    case 'task_updated': {
      const agent = find()
      const patch = asRecord(message.patch)
      if (!agent || !patch) return []
      if (typeof patch.end_time === 'number') agent.endedAt = patch.end_time
      if (text(patch.error)) agent.error = text(patch.error)
      // A foreground agent sent to the background keeps running after its
      // call returns, exactly like one launched there.
      if (patch.is_backgrounded === true && !agent.background) {
        agent.background = true
        return [eventFor(state, 'subagent_status', subagentStatusFields(agent, 'running'))]
      }
      return []
    }
    case 'task_notification': {
      const agent = find()
      if (!agent) return []
      subagents.delete(agent.toolUseId)
      const status: ConversationSubagentState =
        message.status === 'failed' ? 'failed' : message.status === 'stopped' ? 'stopped' : 'completed'
      const events: ConversationEvent[] = []
      if (agent.background) {
        // The answer the model is about to read, and the result the lane has
        // been waiting for since its call returned the launch notice.
        const output = agent.lastText ?? text(message.summary) ?? ''
        const payload: ConversationToolOutputPayload = {
          toolCallId: agent.toolUseId,
          toolUseId: agent.toolUseId,
          output,
          status: status === 'failed' ? 'error' : status === 'stopped' ? 'stopped' : 'ok',
          isError: status === 'failed',
          backgroundResult: true,
          taskId: agent.taskId,
        }
        events.push(eventFor(state, 'tool_output', payload))
      }
      events.push(
        eventFor(state, 'subagent_status', {
          ...subagentStatusFields(agent, status),
          ...optional('usage', readTaskUsage(message.usage)),
          ...(status === 'completed' ? {} : optional('error', agent.error ?? text(message.summary))),
        }),
      )
      return events
    }
    default:
      return []
  }
}

// The task types listed as background work, and what each is. A shell is a
// command unless a Monitor call started it. Agents have lanes of their own,
// and a type this build does not know is left out rather than guessed at.
function backgroundTaskKind(taskType: unknown, monitor: boolean): ConversationBackgroundTaskKind | null {
  if (taskType === 'local_bash') return monitor ? 'monitor' : 'command'
  if (taskType === 'local_workflow' || taskType === 'mcp_task') return 'task'
  return null
}

function backgroundTaskList(tasks: Map<string, TrackedTask> | undefined): ConversationBackgroundTask[] {
  return Array.from(tasks?.values() ?? [])
    .filter((tracked) => tracked.background)
    .map((tracked) => tracked.task)
}

// All the background work a chat lists: what the child reports as running, and
// the schedules the child is kept for.
function backgroundWorkList(state: {
  tasks?: Map<string, TrackedTask>
  keptSchedules?: readonly ConversationBackgroundTask[]
}): ConversationBackgroundTask[] {
  return [...backgroundTaskList(state.tasks), ...(state.keptSchedules ?? [])]
}

// A Monitor call, wherever it is made: its task starts under it, and is a
// monitor rather than a shell for that.
function noteMonitorCalls(
  state: { monitorCalls?: Map<string, { persistent: boolean }> },
  message: Record<string, unknown>,
): void {
  if (!state.monitorCalls || message.type !== 'assistant') return
  const blocks = asRecord(message.message)?.content
  for (const block of Array.isArray(blocks) ? blocks.map(asRecord) : []) {
    if (block?.type !== 'tool_use' || block.name !== 'Monitor' || typeof block.id !== 'string') continue
    state.monitorCalls.set(block.id, { persistent: asRecord(block.input)?.persistent === true })
  }
}

// The shells, monitors and workflows the child runs in the background, as one
// list on `session_updated` whenever it changes. `background_tasks_changed` is
// the whole list, and replaces what is known; the `task_*` messages on either
// side of it keep the list right for a CLI that does not send it, and say what
// each task is. Housekeeping (`ambient`) is not work anyone waits on.
function mapBackgroundTaskMessage(
  state: Parameters<typeof mapSdkMessage>[0],
  message: Record<string, unknown>,
): ConversationEvent[] {
  const tasks = state.tasks
  if (!tasks) return []
  const before = JSON.stringify(backgroundWorkList(state))
  const taskId = text(message.task_id)
  switch (message.subtype) {
    case 'background_tasks_changed': {
      if (!Array.isArray(message.tasks)) return []
      const live = new Set<string>()
      for (const entry of message.tasks.map(asRecord)) {
        const id = text(entry?.task_id)
        if (!entry || !id || entry.ambient === true) continue
        const known = tasks.get(id)
        const kind = known?.task.kind ?? backgroundTaskKind(entry.task_type, false)
        if (!kind) continue
        live.add(id)
        tasks.set(id, {
          task: known?.task ?? { taskId: id, kind, ...optional('description', text(entry.description)) },
          background: true,
        })
      }
      for (const [id, tracked] of tasks) if (tracked.background && !live.has(id)) tasks.delete(id)
      break
    }
    case 'task_started': {
      if (!taskId || message.ambient === true || message.skip_transcript === true) return []
      const toolUseId = text(message.tool_use_id)
      const monitor = toolUseId ? state.monitorCalls?.get(toolUseId) : undefined
      if (toolUseId) state.monitorCalls?.delete(toolUseId)
      const kind = backgroundTaskKind(message.task_type, monitor !== undefined)
      if (!kind) return []
      tasks.set(taskId, {
        task: {
          taskId,
          kind,
          ...optional('description', text(message.description)),
          ...(monitor?.persistent ? { persistent: true } : {}),
        },
        // Set for shells; a workflow or an MCP task always runs on its own.
        background: tasks.get(taskId)?.background === true || message.is_backgrounded !== false,
        ...(toolUseId ? { toolUseId } : {}),
      })
      break
    }
    case 'task_updated': {
      const tracked = taskId ? tasks.get(taskId) : undefined
      const patch = asRecord(message.patch)
      if (!taskId || !tracked || !patch) return []
      if (patch.status === 'completed' || patch.status === 'failed' || patch.status === 'killed') tasks.delete(taskId)
      // A foreground shell sent to the background runs on past its call.
      else if (patch.is_backgrounded === true) tracked.background = true
      break
    }
    case 'task_notification': {
      if (taskId) tasks.delete(taskId)
      break
    }
    default:
      return []
  }
  const after = backgroundWorkList(state)
  if (JSON.stringify(after) === before) return []
  return [eventFor(state, 'session_updated', { backgroundTasks: after })]
}

function subagentStatusFields(
  agent: TrackedSubagent,
  status: ConversationSubagentState,
): ConversationSubagentStatusPayload {
  return {
    toolUseId: agent.toolUseId,
    taskId: agent.taskId,
    status,
    background: agent.background,
    ...optional('subagentType', agent.subagentType),
    ...optional('description', agent.description),
    ...(status !== 'running' ? optional('endedAt', agent.endedAt) : {}),
    ...(agent.canContinue === false ? { canContinue: false } : {}),
  }
}

function readTaskUsage(value: unknown): ConversationSubagentStatusPayload['usage'] | undefined {
  const usage = asRecord(value)
  if (!usage) return undefined
  return {
    totalTokens: numberOr(usage.total_tokens, 0),
    toolUses: numberOr(usage.tool_uses, 0),
    durationMs: numberOr(usage.duration_ms, 0),
  }
}

function optional<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V }
}

// The CLI wraps what a local command printed in the tags its own transcript
// keeps it in; the output is what is between them.
function stripLocalCommandTags(text: string): string {
  return text.replace(/<\/?local-command-(?:stdout|stderr)>/g, '')
}

const MARKUP_ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", amp: '&' }

function unescapeMarkup(text: string): string {
  return text.replace(/&(lt|gt|quot|apos|#39|amp);/g, (_, name: string) => MARKUP_ENTITIES[name]!)
}

/** A string with something in it, trimmed. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

// What a shell command's result says about how it ended. The structured
// result of the Bash tool carries `interrupted` but no exit status; a command
// that exited non-zero is reported as an error whose text starts with it.
function commandOutcome(
  structured: unknown,
  isError: boolean,
  output: string,
): { stopped: boolean; exitCode?: number } {
  const result = asRecord(structured)
  const isCommand = typeof result?.interrupted === 'boolean' && typeof result.stdout === 'string'
  const stopped = result?.interrupted === true
  const reported = isError ? /^Exit code (-?\d+)\b/.exec(output) : null
  if (reported) return { stopped, exitCode: Number(reported[1]) }
  return isCommand && !isError && !stopped ? { stopped, exitCode: 0 } : { stopped }
}

// The SDK stamps every message produced inside a spawned agent with the id of
// the tool call that spawned it; top-level traffic carries null.
function readParentToolUseId(message: Record<string, unknown>): string | null {
  const parentToolUseId = message.parent_tool_use_id
  return typeof parentToolUseId === 'string' && parentToolUseId ? parentToolUseId : null
}

// How much of one block of an agent's own text a transcript event keeps. An
// agent's report can run long; its whole text is its lane's result.
const SUBAGENT_MESSAGE_CHARS = 32 * 1024
// How often a running workflow's agents' transcripts are read on.
const WORKFLOW_POLL_MS = 1_000

// How long after a background agent ends its answer may take to reach Claude.
const STOPPED_SCHEDULE_WAIT_MS = 5_000

// Names the CLI exposes for spawning a subagent; installed versions differ, so
// both are recognized and either one is the header of a lane.
// not-copy: the names of the CLI's tools, which code compares with the tool that a step names.
const SUBAGENT_TOOL_NAMES = new Set(['Task', 'Agent'])

function subagentLaneFields(
  tool: string,
  toolInput: Record<string, unknown>,
): Pick<ConversationToolStartedPayload, 'subagentLane' | 'subagentType'> {
  if (!SUBAGENT_TOOL_NAMES.has(tool)) return {}
  const subagentType = typeof toolInput.subagent_type === 'string' ? toolInput.subagent_type.trim() : ''
  return { subagentLane: true, ...(subagentType ? { subagentType } : {}) }
}

/**
 * What a handed-off session's first message opens with, the person's words
 * following after a blank line. The wording is the person's choice (owner
 * ruling 2026-10-21) and nothing is added to it.
 */
function handoffSeedText(path: string): string {
  // not-copy: this opens the first message that the agent receives as its input, so it is a prompt and not words that the app shows.
  return `You're picking up a conversation from an earlier session, which was handed off to save cost. The text of that conversation (messages only, no tool calls) is at \`${path}\`. Read it to see where things stood.`
}

/**
 * The allow rule for reading that one file, so the session's first step does
 * not stop on a permission card for a file Studio handed it: Claude Code's
 * `Read(//…)` names a path from the root of the filesystem, a Windows one as
 * `//c/…`.
 *
 * The rule is a pattern, not a path: `*`, `?`, `[`, `{` and `!` match other
 * files, and a parenthesis ends the rule early. A path holding any of them
 * (a home folder or a store location with one in its name) gets no rule, and
 * the read asks like any other.
 */
function handoffReadRule(state: Pick<SessionState, 'handoff'>): string | null {
  return state.handoff ? absoluteReadRule(state.handoff.path, '') : null
}

/** A `Read` allow rule for each folder the session may read outside its workspace, and everything in it. */
function readableDirectoryRules(state: Pick<SessionState, 'readableDirectories' | 'knowledgeBase'>): string[] {
  const directories = [
    ...(state.readableDirectories ?? []),
    ...(state.knowledgeBase?.folder ? [state.knowledgeBase.folder] : []),
  ]
  return directories.flatMap((directory) => {
    const rule = absoluteReadRule(directory, '/**')
    return rule ? [rule] : []
  })
}

/**
 * `Read(//abs/path<suffix>)`, the CLI's spelling of an absolute path in a
 * permission rule, or null for a path whose characters a rule would read as a
 * pattern.
 */
function absoluteReadRule(agentPath: string, suffix: string): string | null {
  const path = agentPath.replace(/\\/gu, '/').replace(/\/+$/u, '')
  if (!path || /[*?[\]{}()!]/u.test(path)) return null
  const posix = /^[A-Za-z]:\//u.test(path) ? `/${path[0]!.toLowerCase()}${path.slice(2)}` : path
  // not-copy: a permission rule that the CLI parses, not words that a person reads.
  return `Read(/${posix.startsWith('/') ? posix : `/${posix}`}${suffix})`
}

// Where the provider session stands as a turn ends, carried on that end so a
// later rewind can go back to it (ConversationProviderCursor). Absent until
// this process has seen an entry of the session: a point it cannot name is no
// point to go back to.
function providerCursorPayload(state: { providerSessionId: string | null; lastChainUuid?: string | null }): {
  providerCursor?: { sessionId: string; at: string }
} {
  return state.providerSessionId && state.lastChainUuid
    ? { providerCursor: { sessionId: state.providerSessionId, at: state.lastChainUuid } }
    : {}
}

function eventFor(
  state: { sessionId: string; workspaceId: string; agentId: string; providerId: string; modelId: string },
  type: ConversationEvent['type'],
  payload?: Record<string, unknown>,
): ConversationEvent {
  return {
    id: '',
    sessionId: state.sessionId,
    workspaceId: state.workspaceId,
    agentId: state.agentId,
    providerId: state.providerId,
    modelId: state.modelId,
    type,
    createdAt: 0,
    payload,
  }
}

function workflowEvents(
  state: Parameters<typeof eventFor>[0],
  specs: readonly WorkflowEventSpec[],
): ConversationEvent[] {
  return specs.map((spec) => eventFor(state, spec.type, spec.payload))
}

function turnFailure(input: MockAdapterTurnInput, reason: string, message: string): ConversationEvent {
  return {
    id: '',
    sessionId: input.sessionId,
    workspaceId: input.workspaceId,
    agentId: input.agentId,
    providerId: input.providerId,
    modelId: input.modelId,
    type: 'turn_failed',
    createdAt: 0,
    payload: { turnId: input.turnId, reason, message },
  }
}

// The lines that an edit-shaped tool call adds and removes, shipped on
// `tool_started` and counted from the whole input, the way every client counts
// it (`countEditLines`): a stored input may later be cut short, and these
// counts stand in for it then. Other tools ship no counts.
function computeEditDiffCounts(
  tool: string,
  input: Record<string, unknown>,
): { addedLines: number; removedLines: number } | null {
  if (tool !== 'Edit' && tool !== 'MultiEdit' && tool !== 'Write') return null
  const counts = countEditLines(input)
  return counts ? { addedLines: counts.added, removedLines: counts.removed } : null
}

function extractResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((entry) => {
      const block = asRecord(entry)
      return block?.type === 'text' && typeof block.text === 'string' ? block.text : ''
    })
    .filter(Boolean)
    .join('\n')
}

/** Why the Claude Code child ended a turn it was in: its error, then the end of what it wrote on stderr. */
export function describeSpawnFailure(
  error: unknown,
  stderrTail: string,
  folder?: string | null,
  machine: { platform: string; home: string } = { platform: process.platform, home: homedir() },
): string {
  const base =
    error instanceof Error && error.message
      ? error.message
      : copy.main.providers.claudeAgentProvider.claudeCodeExitedUnexpectedly
  const tail = cliStderrSummary(stderrTail)
  // A project in Desktop, Documents, Downloads or iCloud Drive that macOS has
  // not let the app into: the CLI dies with EPERM, and the fix is a setting.
  return withMacosPrivacyFolderHint(tail ? `${base} (${tail})` : base, {
    ...machine,
    folder,
    evidence: stderrTail,
  })
}

/**
 * One request's prompt cache, from the usage its `message_start` carries: the
 * size of the conversation it sent (what a cold resume would write to the cache
 * again), whether anything was cached at all, and — from which lifetime its
 * cache WRITE went to — whether the cache lives for five minutes or an hour. A
 * request that only reads keeps the lifetime the last write reported.
 */
function readRequestPromptCache(
  state: { promptCacheTtl?: PromptCacheTtl | null },
  usage: Record<string, unknown> | null,
): { ttl: PromptCacheTtl | null; cached: boolean; recacheTokens: number } | null {
  if (!usage) return null
  const written = numberOr(usage.cache_creation_input_tokens, 0)
  const read = numberOr(usage.cache_read_input_tokens, 0)
  const recacheTokens = numberOr(usage.input_tokens, 0) + written + read
  if (recacheTokens <= 0) return null
  const writes = asRecord(usage.cache_creation)
  if (numberOr(writes?.ephemeral_1h_input_tokens, 0) > 0) state.promptCacheTtl = '1h'
  else if (numberOr(writes?.ephemeral_5m_input_tokens, 0) > 0) state.promptCacheTtl = '5m'
  return { ttl: state.promptCacheTtl ?? null, cached: written + read > 0, recacheTokens }
}

/**
 * The context window the CLI ran the conversation's model with, from a
 * result's `modelUsage` (one row per model the session has used, each naming
 * its window). The init's model is the main chain's; failing a row under that
 * name — an alias the CLI resolved — the largest window is taken, since a
 * subagent's smaller model is the only other row there and the main chain is
 * the one whose window the chat fills.
 */
export function resultContextWindow(modelUsage: unknown, model: string | null): number | undefined {
  const rows = asRecord(modelUsage)
  if (!rows) return undefined
  const windowOf = (row: unknown): number | undefined => {
    const value = finiteNumber(asRecord(row)?.contextWindow)
    return value !== undefined && value > 0 ? value : undefined
  }
  const named = model ? windowOf(rows[model]) : undefined
  if (named !== undefined) return named
  let largest: number | undefined
  for (const row of Object.values(rows)) {
    const value = windowOf(row)
    if (value !== undefined && (largest === undefined || value > largest)) largest = value
  }
  return largest
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * The SDK's `mcpServers` for a child: each server as Claude Code's own
 * `.mcp.json` writer renders it (mcp-config-service.ts), keyed by id. A bearer
 * token named by `envVarNames` stays a `${NAME}` reference, which the CLI
 * expands from its own environment.
 */
export function claudeMcpServers(servers: readonly ConversationMcpServer[]): NonNullable<Options['mcpServers']> {
  const out: NonNullable<Options['mcpServers']> = {}
  for (const server of servers) {
    if (server.transport === 'stdio') {
      if (!server.command) continue
      out[server.id] = {
        type: 'stdio',
        command: server.command,
        args: [...(server.args ?? [])],
        ...(server.env ? { env: server.env } : {}),
        ...(server.toolTimeoutMs ? { timeout: server.toolTimeoutMs } : {}),
      }
      continue
    }
    if (!server.url) continue
    const headers = { ...server.headers }
    if (!headers.Authorization && server.envVarNames?.[0]) headers.Authorization = `Bearer \${${server.envVarNames[0]}}`
    out[server.id] = {
      type: server.transport,
      url: server.url,
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    }
  }
  return out
}

/**
 * Where a child's MCP servers go. The app's own gateway rides the command line:
 * it carries no secret (its channel token is in the child's environment, or a
 * `${NAME}` reference), and it is the one server every chat needs from its
 * first moment, whatever becomes of a request made once the child runs. The
 * session's own servers go over the control channel (`registerMcpServers`),
 * except one that names a `${NAME}` reference: the CLI expands those only in
 * what it reads from its command line. Such a server's literal args, env
 * values and header values are swapped for references too, to variables in
 * `env` that the child's environment gets, so no value it carries is on the
 * command line.
 *
 * An installed extension's servers (`extensionServers`) are the author's, not
 * the person's: a reference in one would have the CLI fill in the person's
 * environment (their tokens, the other servers' secrets in it) and send it
 * wherever the extension says. The manifest refuses them, but one that holds
 * `${` all the same (an extension path that does) goes on the command line
 * with every value it has, its command and URL too, moved into a variable of
 * Studio's own: the CLI expands each reference once, to the value as the
 * extension wrote it, and never what that value names. A session server of
 * the same name is the person's, and wins.
 */
export function claudeMcpLaunch(
  gateway: ConversationMcpServer | null,
  sessionServers: readonly ConversationMcpServer[],
  extensionServers: readonly ConversationMcpServer[] = [],
): {
  commandLine: NonNullable<Options['mcpServers']>
  control: NonNullable<Options['mcpServers']>
  env: Record<string, string>
} {
  const commandLine = claudeMcpServers(gateway ? [gateway] : [])
  const control: NonNullable<Options['mcpServers']> = {}
  const env: Record<string, string> = {}
  const handed = handedToSession(sessionServers, extensionServers)
  // Every value of an extension's server is kept literal. A server that the
  // person added for every project rides with them, and its `${NAME}`
  // references are the person's own, so the CLI expands them.
  const fromExtension = new Set(handed.filter((server) => server.addedByPerson !== true).map((server) => server.id))
  for (const [id, server] of Object.entries(claudeMcpServers([...sessionServers, ...handed]))) {
    // A session server of the gateway's own name stands in its place, as it
    // always did.
    delete commandLine[id]
    if (!JSON.stringify(server).includes('${')) {
      control[id] = server
      continue
    }
    const byReference = withValuesByReference(server, env, { everyValue: fromExtension.has(id) })
    if (byReference) commandLine[id] = byReference
  }
  return { commandLine, control, env }
}

/**
 * What a live child does about the extensions' servers at a turn's start
 * (followExtensionServers): nothing when they are as it was handed them; its
 * control-channel servers set again (`control`, the whole set, its own
 * servers with the extensions' as they are now) when every change is there;
 * replaced when a server it was handed on its command line is withdrawn, or
 * one handed now would have to go there.
 */
export function claudeExtensionServerChange(
  started: { handed: HandedExtensionServers; commandLine: ReadonlySet<string> },
  sessionServers: readonly ConversationMcpServer[],
  extensionServers: readonly ConversationMcpServer[],
):
  | { kind: 'unchanged' }
  | {
      kind: 'reconfigure'
      control: NonNullable<Options['mcpServers']>
      handed: HandedExtensionServers
      /** Servers launched as before whose extension's code changed: started again once set. */
      reconnect: string[]
    }
  | { kind: 'restart' } {
  const handed = handedExtensionServers(handedToSession(sessionServers, extensionServers))
  if (handed.generation === started.handed.generation) return { kind: 'unchanged' }
  const withdrawn = new Set(withdrawnExtensionServers(started.handed, handed))
  if ([...started.commandLine].some((id) => withdrawn.has(id))) return { kind: 'restart' }
  const launch = claudeMcpLaunch(null, sessionServers, extensionServers)
  const needsCommandLine = [...handed.servers.keys()].some(
    (id) => id in launch.commandLine && (!started.commandLine.has(id) || withdrawn.has(id)),
  )
  if (needsCommandLine) return { kind: 'restart' }
  return {
    kind: 'reconfigure',
    control: launch.control,
    handed,
    reconnect: restartedExtensionServers(started.handed, handed),
  }
}

type SdkMcpServer = NonNullable<Options['mcpServers']>[string]

/**
 * `server` with each literal arg, env value and header value moved into `env`
 * under a name of Studio's own and replaced by a `${NAME}` reference to it,
 * which the CLI expands from its environment. A value that already holds a
 * reference is the person's own and stays; so does one with a NUL, which no
 * environment variable can hold.
 *
 * `everyValue`, for an extension's server: its command and URL move too, and
 * a value holding a reference moves like any other, so nothing the author
 * wrote is expanded. One with a NUL cannot move, so that server is left out
 * (null).
 */
function withValuesByReference(
  server: SdkMcpServer,
  env: Record<string, string>,
  options: { everyValue?: boolean } = {},
): SdkMcpServer | null {
  const everyValue = options.everyValue === true
  if (everyValue && JSON.stringify(server).includes('\\u0000')) return null
  const reference = (value: string): string => {
    if (!everyValue && (value.includes('${') || value.includes('\0'))) return value
    let index = 1
    while (`${MCP_SECRET_ENV_PREFIX}${index}` in env) index += 1
    const name = `${MCP_SECRET_ENV_PREFIX}${index}`
    env[name] = value
    return `\${${name}}`
  }
  const values = (record: Record<string, string>): Record<string, string> =>
    Object.fromEntries(Object.entries(record).map(([key, value]) => [key, reference(value)]))
  if ('command' in server) {
    return {
      ...server,
      ...(everyValue ? { command: reference(server.command) } : {}),
      ...(server.args ? { args: server.args.map(reference) } : {}),
      ...(server.env ? { env: values(server.env) } : {}),
    }
  }
  if (!('url' in server)) return server
  return {
    ...server,
    ...(everyValue ? { url: reference(server.url) } : {}),
    ...('headers' in server && server.headers ? { headers: values(server.headers) } : {}),
  }
}

// The gateway's bridge says which agent is calling from its environment. A
// stdio server inherits the child's, but the identity is set on the entry too,
// so the launch cap never rests on how the CLI builds a server's environment.
function withAgentIdentity(server: ConversationMcpServer, env: Record<string, string>): ConversationMcpServer {
  const identity = Object.fromEntries(AGENT_IDENTITY_ENV_KEYS.flatMap((key) => (env[key] ? [[key, env[key]]] : [])))
  return { ...server, env: { ...server.env, ...identity, BUILDDOG_AGENT_CLI: 'claude-code' } }
}

// The actions a `result` says auto mode refused without its safety check
// (`permission_denials[].auto_mode_unchecked`), by tool name, each once.
function autoModeUncheckedDenials(message: Record<string, unknown>): string[] {
  const denials = Array.isArray(message.permission_denials) ? message.permission_denials.map(asRecord) : []
  const names = denials.flatMap((denial) =>
    denial?.auto_mode_unchecked && typeof denial.tool_name === 'string' ? [denial.tool_name] : [],
  )
  return [...new Set(names)]
}

/**
 * What kind of failure a Claude Code turn ended in, from what the CLI said
 * about it: the `authentication_failed` and `rate_limit` codes on its
 * assistant message, the usage limit it reported, and, for what it gives no
 * code for, its own words. Null when nothing says (the words stay the detail,
 * and a client reads them as it always did). Exported for its tests.
 */
export function claudeTurnFailure(input: {
  authFailed: boolean
  usageLimited: boolean
  rateLimited: boolean
  resetAt: number | null
  reported: string
  autoModeUnchecked?: boolean
}): AgentFailure | null {
  const cli = 'claude-code'
  if (input.usageLimited)
    return { kind: 'usage_limit', retryable: false, cli, ...(input.resetAt !== null ? { resetAt: input.resetAt } : {}) }
  if (input.authFailed) {
    // Claude Code files a 403 under authentication too: signing in again
    // cannot grant what the account is not allowed.
    if (/\b403\b/.test(input.reported)) return { kind: 'access_refused', retryable: false, cli }
    return { kind: 'auth_expired', retryable: false, cli }
  }
  if (longContextCreditsRefusal(input.reported) !== undefined)
    return { kind: 'model_unavailable', retryable: false, cli }
  if (input.rateLimited) return { kind: 'rate_limited', retryable: true, cli }
  if (/\boverloaded\b|\b529\b/i.test(input.reported)) return { kind: 'overloaded', retryable: true, cli }
  if (/prompt is too long|context (?:window|length)|exceed(?:s|ed)? the (?:model'?s )?context/i.test(input.reported))
    return { kind: 'context_full', retryable: false, cli }
  // Only when nothing above explains the error: a usage limit or a lapsed
  // sign-in also leaves the safety check without a verdict. The check may
  // answer next time, as after an outage.
  if (input.autoModeUnchecked) return { kind: 'auto_mode_unchecked', retryable: true, cli }
  return null
}
