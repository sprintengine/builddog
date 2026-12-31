import type { AgentFailure } from '../../../packages/conversation-protocol/src/failure'
import { errorMessage } from '../../shared/errors'
import { agentPolicyRefusal, withPolicyAgentEnv } from '../agent-policy'
import { codexCapArgs, codexEnvFileRefusal, codexFolder, codexProjectNote } from '../codex-cap'
import { AgentFailureError, agentFailureOf } from './agent-failure-error'
import { answerMcpElicitation, type McpElicitation } from './mcp-elicitation'
import { STUDIO_MCP_SERVER_ID, STUDIO_PRODUCT_NAME } from '../../shared/product-identity'
import { randomUUID } from 'node:crypto'
import {
  handedExtensionServers,
  handedToSession,
  withdrawnExtensionServers,
  type HandedExtensionServers,
} from './extension-mcp-servers'
import type { ChatExtensionContributions } from '../../server/extensions/agent-contributions/projection'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { localAgentConfigContext, prepareAgentConfigLaunchEnv } from '../../server/platform/agent-config-dirs'
import { chatAgentSetup, machineAgentSetup } from '../../server/platform/agent-setup-mode'
import type { AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import { join } from 'node:path'
import { CONVERSATION_DEFAULT_MODEL_ID, conversationPermissionModes } from '../../shared/conversation-harness'
import type {
  ConversationCliRuntimeOverrides,
  ConversationEvent,
  ConversationGoal,
  ConversationGoalStatus,
  ConversationMcpServer,
  ConversationPermissionPreset,
  ConversationQuestion,
  ConversationSubagentState,
  ConversationTurnUsage,
} from '../../shared/conversation-runtime'
import { addTurnUsage, turnUsageOf } from '../../shared/conversation/turn-usage'
import type {
  ConversationProviderAdapter,
  ConversationProviderSteerResult,
  MockAdapterRewindInput,
  MockAdapterSessionInput,
  MockAdapterSteerInput,
  MockAdapterTurnInput,
} from './conversation-provider-adapter'
import {
  CODEX_RPC_TIMEOUT_MS,
  CodexRpcError,
  CodexSpawnError,
  codexAppServerArgs,
  createCodexRpcTransport,
  type CodexRpcOptions,
  type CodexRpcTransport,
  type RpcMessage,
} from './codex-json-rpc'
import { explainCodexInitializeTimeout, isCodexInitializeTimeout } from './codex-start-failure'
import { explainCodexConfigFailure, isCodexConfigLoadFailure, type CodexConfigProbe } from './codex-config-failure'
import { withMacosPrivacyFolderHint } from '../../shared/conversation/macosPrivacyFolders'
import { conversationCommandsFor, publishConversationCommands } from '../conversation-commands/registry'
import { mcpServerStatusFor, publishMcpServerStatus } from '../mcp-server-status/registry'
import type { AgentMcpServerStatus } from '../../shared/skills'
import {
  CODEX_BUILT_IN_COMMANDS,
  codexCompactRequest,
  codexConversationCommands,
  codexGoalRequest,
  codexListedSkills,
  codexSkillInputs,
  type CodexGoalRequest,
  type CodexListedSkill,
} from '../conversation-commands/codex'
import type { ConversationCommand } from '../../shared/conversation/commands'
import { CONVERSATION_GOAL_STATUS_WORDS } from '../../shared/conversation/goal'
import { codexPlanInput, codexStdinWrite, codexTool, codexToolResult, record } from './codex-items'
import { codexMcpEnv, codexMcpServerFields, tomlInlineTable } from '../codex-mcp-overrides'
import { saveToolResultImages, type SaveToolResultImages } from './tool-result-images'
import type {
  ThreadForkParams,
  ThreadGoalClearResponse,
  ThreadGoalGetResponse,
  ThreadGoalSetParams,
  ThreadGoalSetResponse,
  ThreadGoalUpdatedNotification,
  ThreadItem,
  TurnPlanUpdatedNotification,
} from './codex-protocol'
import type { AskForApproval } from './codex-protocol/v2/AskForApproval'
import { studioGatewayForChat, withStudioGateway, type StudioMcpServerResolver } from './studio-gateway-entry'
import { GATEWAY_WORKTREE_LEASE_TOOLS, isInGitCheckout, worktreeLeaseInstruction } from './worktree-lease-guidance'
import { SURFACES_INSTRUCTION, VISUALS_INSTRUCTION } from './visuals-guidance'
import { PushStream } from './push-stream'
import { answerWithin } from './answer-within'
import { watchMcpSignIn } from './mcp-sign-in-watch'
import { studioPlatform } from '../../server/platform/platform'
import { usageLimitsStore } from '../usage-limits/store'
import { codexBillingOf, codexRateLimitUpdates, isCodexUsageLimitError } from '../usage-limits/sources'
import { CODEX_CHAT_REASONING_EFFORTS } from '../../shared/chat-reasoning-efforts'
import { copy } from '../../shared/copy'

const CODEX_CONVERSATION_PROVIDER_ID = 'codex-agent'
type RecordValue = Record<string, unknown>
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
// A count Codex reported, or nothing: a null window (a model Codex has no size
// for) and a zero are both "no reading", never an empty window.
const positiveNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
// How long a patch approval waits for its item (and so its diff) to arrive.
const PATCH_APPROVAL_WAIT_MS = 1_000
// The longest subagent message a transcript event keeps.
const CHILD_MESSAGE_CHARS = 32 * 1024
// How long a turn that mentions a `$skill` waits for a skill listing still
// being asked before it goes with the mentions as text alone.
const SKILLS_WAIT_MS = 5_000
// Who this app is to Codex. The experimental API is what Codex's own clients
// run on, and the surface its newer items are reported through. A command
// that Codex wants only a person to approve reaches a client that says it
// shows those to a person (`requiredHumanApproval`). Codex rejects the command
// outright for any other client. The card that such a command raises is
// marked so that nothing answers it but the person.
const CODEX_INITIALIZE = {
  clientInfo: { name: 'builddog', title: STUDIO_PRODUCT_NAME, version: '1.0.0' },
  capabilities: { experimentalApi: true, requiredHumanApproval: true },
}
// How long the read of the account's usage limits at start may take before it
// is let go. It never holds a turn up; the pushes that follow replace it.
const CODEX_RATE_LIMITS_READ_TIMEOUT_MS = 3_000
// How long a stopped turn waits for Codex to confirm it with `turn/completed`.
// An app-server that never does is closed, so a hung turn can neither keep the
// process alive nor refuse every later message as "already running a turn".
export const CODEX_INTERRUPT_GRACE_MS = 10_000
// How long a `/goal` turn waits for the turn Codex starts toward the goal it
// was just given. Codex starts it at once; one it holds back (it is busy, or
// turned the work down) comes as a turn of its own when it does start.
export const CODEX_GOAL_TURN_WAIT_MS = 3_000
// How long Stop waits for Codex to pause a goal before it interrupts anyway.
const CODEX_GOAL_PAUSE_TIMEOUT_MS = 2_000

// How long Codex waits for MCP servers before a thread's first request. It
// leaves out any server still starting then, and its own default of 1 s is
// shorter than a cold `npx` or `uvx` server takes:
// the first turn of a new chat ran without that server's tools, the app's own
// gateway included. A server that never comes up now costs only that first
// turn up to 10 s, not its full start timeout. Set for this process only, as
// an override above the person's `config.toml`; a Codex that predates the key
// ignores it.
const CODEX_MCP_STARTUP_GRACE_MS = 10_000
const CODEX_MCP_STARTUP_GRACE_ARGS = ['-c', `mcp_optional_startup_grace_ms=${CODEX_MCP_STARTUP_GRACE_MS}`]

type ActiveTurn = {
  id: string
  cancelled: boolean
  // The `turn/interrupt` already sent for this turn, so a second stop waits on
  // it rather than asking again.
  interrupting: Promise<unknown> | null
  // Ends a stopped turn Codex never confirms; see CODEX_INTERRUPT_GRACE_MS.
  watchdog: ReturnType<typeof setTimeout> | null
  // Settles once the turn has finished, however it finished.
  ended: Promise<void>
  settle: () => void
  nativeId: string | null
  queue: PushStream<ConversationEvent>
  textItems: Set<string>
  // The message whose text was streamed last, until a tool comes between.
  textItem: string | null
  // The part of the thinking that streamed last, until text or a tool comes
  // between.
  thoughtPart: string | null
  message: string
  text: string
  // The agent message said last, and its item: what `turn_completed` reports
  // as the turn's reply. Codex says its narration and its answer as separate
  // messages, and the answer is the last one.
  reply: string
  replyItem: string | null
  // What the turn's model requests spent, summed from each `last` report.
  usage: ConversationTurnUsage | null
  // A `/compact` turn: Codex runs it from `thread/compact/start`, not a prompt.
  compact: boolean
  // A `/goal` turn: Codex is asked about its goal, not sent a prompt.
  goal: boolean
  // A turn Codex started by itself, working toward its goal, rather than one
  // a message here started. It reaches the chat over the session channel.
  selfStarted: boolean
  // A turn that Codex knows nothing of, opened to hold what a subagent asked
  // while no turn ran. It ends with its last card (settleCards).
  carrier: boolean
  // Codex ended the turn while a subagent's card was up: the end, once that
  // card is answered.
  heldEnd: (() => void) | null
  // Stop's pause of a running goal, sent before the turn is interrupted.
  pausing: Promise<void> | null
  // Notes already written this turn, so a failure Codex retries reads once.
  notes: Set<string>
  plans: number
  // Codex reported this turn's error as a plan's usage limit.
  usageLimit?: boolean
}
// A subagent Codex spawned: its own thread, drawn as a lane under the step
// that started it.
type Child = {
  toolUseId: string
  // It was spawned by a thread that never asks, and runs under that policy.
  neverAsks: boolean
  description: string
  lastText: string
  done: boolean
  // The turn its thread is running, which is what stopping it names.
  turnId: string | null
  // It works on past the turn that started it, and the chat has been told.
  background: boolean
  // The person stopped it: the commands it leaves running end with it.
  stopping: boolean
}
// One of Codex's steps. A command can outlive its turn, so the chat keeps
// them and not the turn, and each knows where it was drawn.
type Step = {
  // The turn here that it started in; none for a subagent's between turns.
  turnId: string | undefined
  threadId: string
  lane: string | undefined
  // As it started; once it is done, only that it was seen.
  item: RecordValue
  done: boolean
  // What Codex calls the terminal of a command that runs on without a turn.
  processId?: string
  command?: string
  stopping?: boolean
}
type PendingRequest = {
  rpcId: string | number
  // The thread that asked, a subagent's or the chat's own.
  threadId: string
  kind: 'tool' | 'question' | 'elicitation'
  questions?: RecordValue[]
  // The answer an elicitation's approval sends (`codexElicitationAccept`).
  accept?: RecordValue
  // Set on a card that asks an elicitation's questions: takes the answers, null
  // when the card was dismissed, or undefined when Codex let the request go.
  // Whoever asked answers Codex.
  asked?: (answers: Record<string, string> | null | undefined) => void
}
type Session = {
  closed: boolean
  input: MockAdapterSessionInput
  threadId: string | null
  // A fork's first connection, or the first after a rewind, branches this
  // thread through this turn (`thread/fork`) instead of resuming one of its own.
  forkFrom: { threadId: string; lastTurnId: string } | null
  transport: CodexRpcTransport | null
  starting?: Promise<void>
  turn: ActiveTurn | null
  pending: Map<string, PendingRequest>
  steps: Map<string, Step>
  outputBytes: Map<string, number>
  // Patch approvals waiting for the step that carries their diff.
  deferredApprovals: Map<string, (item: RecordValue) => void>
  // The background commands the chat was last told of.
  toldCommands: string
  // A turn that has ended while its events are still being read, and what the
  // chat is told meanwhile: said straight away it would overtake them.
  draining: ActiveTurn | null
  held: ConversationEvent[]
  // Completed exchanges of this process, replayed with the persisted history
  // when the thread they belonged to cannot be resumed.
  history: Array<{ user: string; assistant: string }>
  // How much of that history stood at the end of each of Codex's turns.
  historyAt: Map<string, number>
  replayHistory: boolean
  lastActivityAt: number
  spawnedAt: number | null
  // Keyed by the child's thread id.
  children: Map<string, Child>
  // MCP servers already reported as failing to start, by name.
  failedServers: Set<string>
  // The MCP servers handed to the app-server, and those left out of it because
  // the person's `config.toml` has one of another kind under the same name.
  handedServerIds: string[]
  leftOutServerIds: Set<string>
  // The preset moved to `none` from an override the thread keeps; the
  // app-server is restarted before the next turn so the thread resumes
  // without it. Set while a turn was running, when it could not be then. Set
  // too when the session's own MCP servers changed (setKnowledgeBase).
  resetPolicy?: boolean
  // The installed extensions' MCP servers the app-server was started with
  // (extension-mcp-servers.ts): one withdrawn since restarts it before the
  // next turn (followExtensionServers).
  extensionServers?: HandedExtensionServers
  // How the signed-in account pays, from `account/read`: only a ChatGPT
  // sign-in has plan limits to read. Null until known.
  usageBilling?: 'subscription' | 'api' | null
  // The thread's goal as Codex last said it: null for none, undefined until
  // Codex has been asked (or for a Codex that has no goals).
  goal?: ConversationGoal | null
  // The turn that ended last here, which a turn Codex starts by itself right
  // after it follows.
  lastTurnId: string | null
  // Codex's own last turn, which a carrier's end still stands at.
  lastNativeId: string | null
  // How the app-server was last started (its executable, folder and
  // environment), so a configuration Codex could not load can be looked into
  // with the same `codex` where it runs.
  launch?: { command: string; cwd: string; env: NodeJS.ProcessEnv }
  // Codex's own report of a config file it could not parse (`configWarning`),
  // kept to explain a turn that then fails on it.
  configWarning?: string
  // The skills Codex listed for the chat's folder, latest asking first: what
  // a `$name` in a message is matched against at `turn/start`.
  skills?: Promise<CodexListedSkill[]>
  // The person's own config says how Codex summarises its thinking, so no
  // turn asks for anything else.
  ownReasoningSummary?: boolean
  // The person's own config names a speed, which only the chat's switch overrides.
  ownServiceTier?: boolean
  // The thread is on its model's faster speed. Codex keeps a turn's speed on
  // the thread, a resumed one included, so leaving it has to be said.
  threadFast?: boolean
  // The effort that Codex's own config or the model gives a thread, and the
  // one that it is on. A turn's effort stays with the thread too, so going back
  // to its own has to be said. A resumed thread's own is known from the config.
  ownEffort?: string
  threadEffort?: string
  // The thread runs under the bypass policy, which leaves Codex asking about
  // the few commands that its own rules hold back (CODEX_NEVER_ASK).
  neverAsks: boolean
}
export type CodexConversationProviderOptions = {
  resolveExecutable?: (input: MockAdapterSessionInput) => Promise<string>
  buildEnv?: (input: MockAdapterSessionInput) => Promise<NodeJS.ProcessEnv>
  createTransport?: (options: CodexRpcOptions) => CodexRpcTransport
  // Where a picture Codex generated without saving it is written; returns its path.
  saveGeneratedImage?: (input: { sessionId: string; itemId: string; base64: string }) => Promise<string>
  // Where a step's returned pictures are written; tests stand in.
  saveToolImages?: SaveToolResultImages
  // The app's MCP gateway on the machine the chat's `codex` runs on. Null
  // leaves it out; the chat runs without Studio's tools rather than not at all.
  resolveStudioMcpServer?: StudioMcpServerResolver
  // What installed extensions hand the chat: their MCP servers, beside the
  // session's own. Read at each start.
  extensionContributions?: () => ChatExtensionContributions
  // The size of Codex's log database on the chat's machine, read when a start
  // times out. Tests stand in; the default lists the Codex home folder there.
  readCodexLogBytes?: (env: NodeJS.ProcessEnv) => Promise<number | null>
  // Runs a `codex` that loads its configuration, when a turn failed because
  // Codex could not: what it prints names the file and the fault. Tests stand in.
  probeCodexConfig?: CodexConfigProbe
  // The machine a local `codex` runs on, for the macOS privacy-folder hint on
  // a failed start. Tests stand in; the default is this process's.
  platform?: NodeJS.Platform
  homeDir?: string
}

/**
 * Codex's `never`, but for what an MCP server asks the person. Under `never`
 * Codex answers those questions itself, with a no, so a server that needs an
 * answer could not be used at all.
 *
 * It is no looser than `never`. The one difference that Codex shows is a
 * command that its own rules hold back, such as `rm -rf`: `never` refuses it
 * and this asks. This adapter then answers with the refusal (`neverAsks`), so
 * the command ends the same way and nobody is asked.
 */
const CODEX_NEVER_ASK: AskForApproval = {
  granular: {
    mcp_elicitations: true,
    request_permissions: false,
    rules: false,
    sandbox_approval: false,
    skill_approval: false,
  },
}

/**
 * Whether Codex turned a turn away because the organisation's managed
 * requirements forbid the sandbox that the turn asked for. A company can
 * allow only some permission profiles (`allowed_permission_profiles`) or
 * sandbox modes (`allowed_sandbox_modes`). Codex then refuses Auto's
 * workspace sandbox with "managed requirements do not allow `:workspace`".
 * Marked as a refusal of the permission setting, the runtime retries the turn
 * with no override, so Codex runs on the default that the organisation set.
 */
export function isManagedPermissionRefusal(message: string): boolean {
  return /\brequirements do not allow\b|\bis not in the allowed set\b/iu.test(message)
}

/**
 * The approval and sandbox override for a preset, matching the terminal
 * launch. Codex takes both on every `turn/start`, so a change reaches the next
 * turn without restarting anything.
 *
 * - `bypass` is Codex's YOLO: never ask about a command or an edit, full
 *   access (CODEX_NEVER_ASK).
 * - `auto` is Codex's own auto-review, what a terminal's `--approve-for-me`
 *   sets: it reads, edits and runs commands inside the workspace sandbox
 *   without asking, and a request to go past it (a write outside the
 *   workspace, the network) is judged by Codex's reviewer instead of the
 *   person, as Claude's and Cursor's Auto are their classifiers.
 * - `manual` asks before every command Codex does not already know to be a
 *   safe read (`untrusted`), in a read-only sandbox, so every edit asks too.
 *   The app-server still takes `untrusted`; the command line no longer does.
 * - `none` sends no override at all, so Codex runs on its own configured default.
 * - Codex's own Default (`workspace`, at Auto) is what Auto was before
 *   auto-review: the workspace sandbox, with the person asked before anything
 *   leaves it.
 *
 * Every preset but `none` names its reviewer, `user` included: a turn's
 * reviewer stays with the thread like its policy does, so a chat moved off
 * Auto would otherwise keep sending its requests to the reviewer.
 */
export function codexPermissionPolicy(
  preset: ConversationPermissionPreset = 'none',
  mode?: string,
): {
  approvalPolicy?: AskForApproval
  approvalsReviewer?: 'user' | 'auto_review'
  sandbox?: 'danger-full-access' | 'workspace-write' | 'read-only'
  sandboxPolicy?: Record<string, unknown>
} {
  if (preset === 'bypass')
    return {
      approvalPolicy: CODEX_NEVER_ASK,
      approvalsReviewer: 'user',
      sandbox: 'danger-full-access',
      sandboxPolicy: { type: 'dangerFullAccess' },
    }
  if (preset === 'auto')
    return {
      approvalPolicy: 'on-request',
      approvalsReviewer: mode === 'workspace' ? 'user' : 'auto_review',
      sandbox: 'workspace-write',
      sandboxPolicy: {
        type: 'workspaceWrite',
        writableRoots: [],
        networkAccess: false,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false,
      },
    }
  if (preset === 'manual')
    return {
      approvalPolicy: 'untrusted',
      approvalsReviewer: 'user',
      sandbox: 'read-only',
      sandboxPolicy: { type: 'readOnly', networkAccess: false },
    }
  return {}
}

export function createCodexConversationProvider(
  options: CodexConversationProviderOptions = {},
): ConversationProviderAdapter {
  const sessions = new Map<string, Session>()
  const models = ['gpt-6-sol', 'gpt-6-astra', 'gpt-6-luna']
  function event(state: Session, type: ConversationEvent['type'], payload: RecordValue = {}): ConversationEvent {
    return {
      id: randomUUID(),
      sessionId: state.input.sessionId,
      workspaceId: state.input.workspaceId,
      agentId: state.input.agentId,
      providerId: state.input.providerId,
      modelId: state.input.modelId,
      type,
      createdAt: Date.now(),
      payload: { ...(state.turn ? { turnId: state.turn.id } : {}), ...payload },
    }
  }
  function emit(state: Session, type: ConversationEvent['type'], payload: RecordValue = {}) {
    state.lastActivityAt = Date.now()
    const next = event(state, type, payload)
    if (state.turn && type === 'content_delta') state.turn.text += text(payload.text)
    deliver(state, next)
  }
  // To the turn running, or outside one to the chat. A turn Codex started by
  // itself has no send to read its events, which go to the chat as they come.
  // The runtime drops a stopped turn's events, so what belongs to no turn goes
  // around one.
  function deliver(state: Session, next: ConversationEvent) {
    const turn = state.turn
    if (turn && !turn.selfStarted && !(turn.cancelled && next.payload?.turnId === undefined)) turn.queue.push(next)
    else if (state.draining) state.held.push(next)
    else state.input.onSessionEvent?.(next)
  }
  // The ended turn's events have all been read: what waited behind them goes.
  function drained(state: Session) {
    state.draining = null
    for (const next of state.held.splice(0)) state.input.onSessionEvent?.(next)
  }
  // Codex could not load its configuration: the words with the file and the
  // fault in them where they can be found (codex-config-failure.ts), and the
  // failure as `config_unreadable`, naming the file when Codex did, so a
  // client can offer to open it.
  async function explainFailure(state: Session, failure: string): Promise<{ message: string; kind: AgentFailure }> {
    const launch = state.launch
    const explained = await explainCodexConfigFailure({
      message: failure,
      known: state.configWarning ?? null,
      command: launch?.command ?? null,
      cwd: launch?.cwd || state.input.workspaceRoot || '',
      env: launch?.env ?? {},
      ...(options.probeCodexConfig ? { probe: options.probeCodexConfig } : {}),
    }).catch(() => ({ message: failure, path: null }))
    return {
      message: explained.message,
      kind: {
        kind: 'config_unreadable',
        retryable: false,
        cli: 'codex',
        ...(explained.path ? { path: explained.path } : {}),
      },
    }
  }

  /** `refused`: the message was turned away here, before Codex was asked anything. */
  function finish(
    state: Session,
    failure?: string,
    interrupted = false,
    refused = false,
    kind?: AgentFailure | null,
    permissionRefused = false,
  ) {
    if (!state.turn) return
    for (const requestId of Array.from(state.pending.keys())) refuse(state, requestId)
    // Finished steps are kept only as having been seen, which is over now.
    for (const [id, step] of state.steps)
      if (step.done) {
        state.steps.delete(id)
        state.outputBytes.delete(id)
      }
    const { compact, goal, carrier, cancelled } = state.turn
    if (!failure && !interrupted && !cancelled && !compact && !goal && !carrier)
      state.history.push({ user: state.turn.message, assistant: state.turn.text })
    state.lastTurnId = state.turn.id
    // Where the thread stood once this turn was over: the turn a fork made at
    // its end branches the thread through (`thread/fork`'s `lastTurnId`).
    if (state.turn.nativeId) {
      state.lastNativeId = state.turn.nativeId
      state.historyAt.set(state.turn.nativeId, state.history.length)
    }
    const at = carrier ? state.lastNativeId : state.turn.nativeId
    const providerCursor = state.threadId && at ? { sessionId: state.threadId, at } : null
    const reply = state.turn.reply.trim() ? state.turn.reply : ''
    emit(state, failure ? 'turn_failed' : 'turn_completed', {
      ...(failure
        ? {
            message: failure,
            reason: 'provider_error',
            ...(refused ? { refused: true } : {}),
            ...(permissionRefused ? { permissionRefused: true } : {}),
            ...(kind ? { failure: kind } : {}),
          }
        : {
            interrupted,
            ...(reply && !interrupted ? { text: reply } : {}),
            ...(state.turn.usage ? { usage: state.turn.usage } : {}),
          }),
      ...(providerCursor ? { providerCursor } : {}),
    })
    if (state.turn.watchdog) clearTimeout(state.turn.watchdog)
    if (!state.turn.selfStarted) state.draining = state.turn
    state.turn.queue.end()
    state.turn.settle()
    state.turn = null
  }
  function newTurn(
    id: string,
    message: string,
    kind: { compact?: boolean; goal?: boolean; selfStarted?: boolean; carrier?: boolean },
  ) {
    let settle = () => {}
    const ended = new Promise<void>((resolve) => {
      settle = resolve
    })
    const turn: ActiveTurn = {
      id,
      cancelled: false,
      interrupting: null,
      watchdog: null,
      ended,
      settle,
      nativeId: null,
      queue: new PushStream(),
      textItems: new Set(),
      textItem: null,
      thoughtPart: null,
      message,
      text: '',
      reply: '',
      replyItem: null,
      usage: null,
      compact: kind.compact === true,
      goal: kind.goal === true,
      selfStarted: kind.selfStarted === true,
      carrier: kind.carrier === true,
      heldEnd: null,
      pausing: null,
      notes: new Set(),
      plans: 0,
    }
    return turn
  }
  // A turn Codex started by itself, the next one toward its goal, with no
  // message here to start it. It is a turn of the chat like any other: it goes
  // to the runtime over the session channel, which keeps the chat working
  // until it ends and holds the person's next message until then. It names
  // the turn it follows, which the runtime may still be closing.
  function openSelfStartedTurn(state: Session, nativeId: string, carrier = false) {
    if (!state.input.onSessionEvent) return
    const turn = newTurn(`turn_${randomUUID()}`, '', { selfStarted: true, carrier })
    turn.nativeId = nativeId || null
    state.turn = turn
    emit(state, 'turn_started', state.lastTurnId ? { follows: state.lastTurnId } : {})
  }
  // Subagent progress belongs to the lane, not to whichever turn is open when
  // it arrives: a spawned agent can outlive the turn that launched it.
  function emitSessionEvent(state: Session, type: ConversationEvent['type'], payload: RecordValue) {
    state.lastActivityAt = Date.now()
    deliver(state, { ...event(state, type), payload })
  }
  // The answer that Codex takes for one of its requests. A refusal is an
  // answer too, in the shape that each kind of request has for it.
  function answerTo(request: PendingRequest, approved: boolean, answers?: Record<string, string>): RecordValue {
    if (request.kind === 'elicitation') return approved && request.accept ? request.accept : { action: 'decline' }
    if (request.kind === 'tool') return { decision: approved ? 'accept' : 'decline' }
    return {
      answers: Object.fromEntries(
        (request.questions ?? []).map((question) => [
          text(question.id),
          { answers: approved ? [answers?.[text(question.question)] ?? ''] : [] },
        ]),
      ),
    }
  }
  // Takes down a card that nobody will answer any more. Codex waits on every
  // request it sends, so it is told no, unless it let the request go itself.
  function refuse(state: Session, requestId: string, tellCodex = true) {
    const request = state.pending.get(requestId)
    if (!request) return
    state.pending.delete(requestId)
    if (request.asked) request.asked(tellCodex ? null : undefined)
    else if (tellCodex) state.transport?.respond(request.rpcId, answerTo(request, false))
    emit(state, 'approval_resolved', { requestId, approved: false })
  }
  // A turn that only its cards kept open ends with the last of them.
  function settleCards(state: Session) {
    const turn = state.turn
    if (!turn || state.pending.size > 0) return
    if (turn.heldEnd) turn.heldEnd()
    else if (turn.carrier) finish(state)
  }
  // A line in the turn about something Codex reported beside the reply: a
  // tool that could not run, a retried error, a warning. Said once per turn.
  function note(state: Session, message: string) {
    const turn = state.turn
    if (!turn || !message || turn.notes.has(message)) return
    turn.notes.add(message)
    emit(state, 'command_output', { output: message, adapterNote: true })
  }
  // Codex says a turn's narration and its answer as separate messages. A
  // message that follows another with no tool between starts a paragraph of
  // its own instead of running on from the last sentence of the one before.
  function say(state: Session, turn: ActiveTurn, itemId: string, value: string) {
    turn.textItems.add(itemId)
    if (!value) return
    turn.thoughtPart = null
    const seam = turn.textItem !== null && turn.textItem !== itemId
    turn.textItem = itemId
    if (turn.replyItem === itemId) turn.reply += value
    else {
      turn.replyItem = itemId
      turn.reply = value
    }
    emit(state, 'content_delta', { text: seam ? `\n\n${value}` : value })
  }
  // Codex summarises its thinking in parts, each with a heading of its own. A
  // part that follows another starts a paragraph, as a message does.
  function think(state: Session, turn: ActiveTurn, part: string, value: string) {
    if (!value) return
    const seam = turn.thoughtPart !== null && turn.thoughtPart !== part
    turn.thoughtPart = part
    emit(state, 'reasoning_delta', { text: seam ? `\n\n${value}` : value })
  }
  // A tool comes between: the text and the thinking after it are laid out as
  // blocks of their own already.
  function breakText(turn: ActiveTurn) {
    turn.textItem = null
    turn.thoughtPart = null
  }
  // Closes the app-server, if one runs, and with it what still ran there. Let
  // go of first, so its end is not taken for one of its own (`onClose`).
  function closeAppServer(state: Session, reason: string) {
    const transport = state.transport
    if (!transport) return
    state.transport = null
    state.spawnedAt = null
    endWork(state, reason)
    transport.close()
  }
  // Closes the app-server so the next turn resumes the thread without the
  // approval and sandbox override an earlier turn left on it.
  function restartForPolicy(state: Session) {
    state.resetPolicy = false
    closeAppServer(state, copy.main.providers.codexConversationProvider.theAgentStoppedWhenCodex)
  }
  // The extensions' servers ride the app-server's command line, which a
  // running one cannot drop: `config/mcpServer/reload` reads the config files
  // again, never the overrides. So an app-server started with a server of an
  // extension killed, switched off, uninstalled or no longer approved since,
  // or one changed since, is closed before the next turn, and that turn
  // resumes the thread on one started with the servers as they are now; its
  // local servers end with it. Never mid-turn. A server only added since
  // waits for the next start, which nothing needs to hurry.
  function followExtensionServers(state: Session) {
    const started = state.extensionServers
    if (!started || !state.transport) return
    const now = handedExtensionServers(
      handedToSession(state.input.mcpServers ?? [], options.extensionContributions?.().mcpServers ?? []),
    )
    if (withdrawnExtensionServers(started, now).length === 0) return
    state.extensionServers = undefined
    closeAppServer(state, copy.main.providers.codexConversationProvider.theAgentStoppedWhenCodex2)
  }
  // Ends the turn on this side and closes the app-server, whose thread the
  // next turn resumes. Used when a stopped turn cannot be confirmed by Codex.
  // Its subagents run in that process, so their lanes end with it.
  function abandonTurn(state: Session) {
    closeAppServer(state, copy.main.providers.codexConversationProvider.theAgentStoppedWhenIts)
    finish(state, undefined, true)
  }
  // What `account/read` says about billing, and for a subscription, where its
  // limits stand: read once as the app-server starts, in the background, and
  // let go after a short wait — the turn never waits on it, and the pushes
  // that follow every request keep it current from there.
  function noteCodexAccount(state: Session, transport: CodexRpcTransport, account: RecordValue) {
    const billing = codexBillingOf(account)
    state.usageBilling = billing?.billing ?? null
    if (!billing) return
    usageLimitsStore().noteBilling('codex', billing.billing, billing.plan)
    if (billing.billing !== 'subscription') return
    const read = transport.request('account/rateLimits/read', { excludeResetCreditDetails: true }).catch(() => null)
    void answerWithin(read, CODEX_RATE_LIMITS_READ_TIMEOUT_MS, null).then((result) => {
      if (result && state.transport === transport && state.usageBilling === 'subscription')
        usageLimitsStore().noteWindows('codex', codexRateLimitUpdates(result))
    })
  }
  async function interrupt(state: Session): Promise<void> {
    const turn = state.turn
    if (!turn) return
    turn.cancelled = true
    releaseLanes(state)
    // Codex is not running it any more: only a card kept it open.
    if (turn.carrier || turn.heldEnd) return finish(state, undefined, true)
    if (!turn.watchdog) {
      turn.watchdog = setTimeout(() => {
        if (state.turn === turn) abandonTurn(state)
      }, CODEX_INTERRUPT_GRACE_MS)
      turn.watchdog.unref?.()
    }
    if (turn.interrupting) {
      await turn.interrupting
      return
    }
    // A goal Codex is working toward is paused first: interrupted alone,
    // Codex would start its next turn toward it as this one ends.
    if (!turn.pausing && goalRunning(state, turn)) turn.pausing = pauseGoal(state)
    if (turn.pausing) await turn.pausing
    if (turn.interrupting) {
      await turn.interrupting
      return
    }
    if (!turn.nativeId || !state.transport) return
    turn.interrupting = state.transport.request('turn/interrupt', { threadId: state.threadId, turnId: turn.nativeId })
    await turn.interrupting
  }
  // `/goal`, run as Codex's goal requests rather than sent as a prompt. Saying,
  // pausing or clearing the goal ends the turn with a line on what happened.
  // Setting or resuming one has Codex start on it at once, as a turn of its
  // own: this turn takes that one up, and the turns Codex starts after it come
  // as turns of their own (openSelfStartedTurn).
  async function runGoal(state: Session, turn: ActiveTurn, goal: Exclude<CodexGoalRequest, { action: 'refuse' }>) {
    const transport = state.transport!
    const threadId = state.threadId!
    const done = (line: string) => {
      if (state.turn !== turn) return
      note(state, line)
      const started = turn.nativeId
      finish(state)
      // A turn Codex started by itself meanwhile goes on as one of its own.
      if (started) openSelfStartedTurn(state, started)
    }
    try {
      if (goal.action === 'clear') {
        const answer = (await transport.request('thread/goal/clear', {
          threadId,
          origin: 'user',
        })) as ThreadGoalClearResponse
        noteGoal(state, null)
        return done(
          answer?.cleared
            ? copy.main.providers.codexConversationProvider.goalClearedCodexNoLonger
            : copy.main.providers.codexConversationProvider.thereWasNoGoalTo,
        )
      }
      let params: ThreadGoalSetParams
      if (goal.action === 'set') params = { threadId, origin: 'user', objective: goal.objective, status: 'active' }
      else {
        const current = ((await transport.request('thread/goal/get', { threadId })) as ThreadGoalGetResponse)?.goal
        noteGoal(state, current ?? null)
        if (!current) return done(copy.main.providers.codexConversationProvider.thereIsNoGoalIn)
        if (goal.action === 'show')
          return done(
            copy.main.providers.codexConversationProvider.goal(
              current.objective,
              CODEX_GOAL_STATUS_WORDS[current.status] ?? current.status,
            ),
          )
        if (goal.action === 'pause' && current.status !== 'active')
          return done(
            copy.main.providers.codexConversationProvider.theGoalIsNotRunning(
              CODEX_GOAL_STATUS_WORDS[current.status] ?? current.status,
            ),
          )
        if (goal.action === 'resume' && current.status === 'active')
          return done(copy.main.providers.codexConversationProvider.codexIsAlreadyWorkingToward)
        params = { threadId, origin: 'user', status: goal.action === 'pause' ? 'paused' : 'active' }
      }
      const answer = (await transport.request('thread/goal/set', params)) as ThreadGoalSetResponse
      if (answer?.goal) noteGoal(state, answer.goal)
      if (state.turn !== turn) return
      if (answer?.goal?.status !== 'active')
        return done(
          goal.action === 'pause'
            ? copy.main.providers.codexConversationProvider.goalPausedSendGoalResume
            : copy.main.providers.codexConversationProvider.codexHasTheGoalBut,
        )
      if (turn.cancelled) {
        await interrupt(state)
        if (state.turn === turn && !turn.nativeId) finish(state, undefined, true)
        return
      }
      // Codex's turn toward the goal, unless it started before Codex answered.
      if (turn.nativeId) return
      const timer = setTimeout(() => {
        if (state.turn === turn && !turn.nativeId)
          done(copy.main.providers.codexConversationProvider.codexHasTheGoalAnd)
      }, CODEX_GOAL_TURN_WAIT_MS)
      timer.unref?.()
    } catch (error) {
      if (state.turn !== turn) return
      if (isUnknownMethodError(error)) {
        state.goal = undefined
        return finish(state, copy.main.providers.codexConversationProvider.thisVersionOfCodexHas, false, true)
      }
      finish(
        state,
        error instanceof Error ? error.message : copy.main.providers.codexConversationProvider.codexCouldNotChangeIts,
      )
    }
  }
  // The thread's goal as Codex says it. The chat is told when it changes, and
  // the turn running gets a line when Codex moves the goal on by itself.
  function noteGoal(state: Session, goal: ThreadGoalSetResponse['goal'] | null) {
    const next: ConversationGoal | null = goal?.objective ? { objective: goal.objective, status: goal.status } : null
    const previous = state.goal
    if (previous !== undefined && previous?.objective === next?.objective && previous?.status === next?.status) return
    state.goal = next
    // A chat starts with no goal; only a change from that is news.
    if (previous === undefined && !next) return
    const moved =
      previous && next && previous.objective === next.objective ? CODEX_GOAL_STATUS_NOTES[next.status] : undefined
    if (moved) note(state, moved)
    emitSessionEvent(state, 'session_updated', { goal: next })
  }
  // The goal a resumed thread already has, for the chat to show and for Stop
  // to pause. A Codex without goals answers with an error, and has none.
  async function readGoal(state: Session, transport: CodexRpcTransport) {
    if (!state.threadId) return
    const answer = (await transport
      .request('thread/goal/get', { threadId: state.threadId })
      .catch(() => null)) as ThreadGoalGetResponse | null
    if (answer && state.transport === transport && state.goal === undefined) noteGoal(state, answer.goal ?? null)
  }
  // Whether stopping this turn leaves Codex a goal to carry on with. A goal
  // not read yet is assumed running when Codex started the turn by itself.
  function goalRunning(state: Session, turn: ActiveTurn): boolean {
    return state.goal?.status === 'active' || (state.goal === undefined && turn.selfStarted)
  }
  // Pauses the thread's goal, giving up after a short wait: Stop goes on to
  // interrupt either way, and a Codex that refuses has no goal to pause.
  async function pauseGoal(state: Session): Promise<void> {
    const transport = state.transport
    if (!transport || !state.threadId) return
    const params: ThreadGoalSetParams = { threadId: state.threadId, origin: 'user', status: 'paused' }
    const paused = transport.request('thread/goal/set', params).catch(() => null)
    const answer = await answerWithin(paused, CODEX_GOAL_PAUSE_TIMEOUT_MS, null)
    const goal = record(answer).goal
    if (goal) noteGoal(state, goal as ThreadGoalSetResponse['goal'])
  }
  // An MCP server's question that Allow and Deny cannot answer: it goes on the
  // question card, once more for an answer that a field could not take, and
  // Codex hears once.
  function askElicitation(
    state: Session,
    turn: ActiveTurn,
    rpcId: string | number,
    threadId: string,
    request: McpElicitation,
  ) {
    const transport = state.transport
    let cards = 0
    let letGo = false
    const ask = (questions: ConversationQuestion[]) =>
      new Promise<Record<string, string> | null>((resolve) => {
        if (state.turn !== turn) return resolve(null)
        cards += 1
        const requestId = `${turn.id}:${String(rpcId)}${cards > 1 ? `:${cards}` : ''}`
        const asked = (answers: Record<string, string> | null | undefined) => {
          letGo = answers === undefined
          resolve(answers ?? null)
        }
        state.pending.set(requestId, { rpcId, threadId, kind: 'elicitation', asked })
        emit(state, 'approval_requested', {
          requestId,
          // not-copy: the name of a tool, which the chat's rows compare as they do the CLIs' own tool names.
          action: 'AskUserQuestion',
          kind: 'question',
          toolKind: 'mcp',
          input: { questions },
          cwd: state.input.workspaceRoot,
          summary: questions[0]?.question,
          questions,
        })
      })
    void answerMcpElicitation(request, ask).then((answer) => {
      if (!letGo && !state.closed) transport?.respond(rpcId, answer)
      settleCards(state)
    })
  }
  // An MCP server (or an app Codex connects) asking the person's consent
  // before a tool runs. Approving sends the answer worked out now; one that
  // needs more than that is asked as questions. Like a question, it is the
  // person's to answer, so no permission mode or remembered rule answers it
  // for them.
  function raiseElicitation(
    state: Session,
    turn: ActiveTurn,
    rpcId: string | number,
    threadId: string,
    params: RecordValue,
  ) {
    const accept = codexElicitationAccept(params)
    const server = text(params.serverName)
    if (!accept) {
      askElicitation(state, turn, rpcId, threadId, {
        serverName: server,
        message: text(params.message),
        mode: text(params.mode) || undefined,
        url: text(params.url),
        requestedSchema: params.requestedSchema,
      })
      return
    }
    const requestId = `${turn.id}:${String(rpcId)}`
    const meta = record(params._meta)
    const app =
      text(meta.app_name) ||
      text(meta.appName) ||
      text(meta.connector_name) ||
      server ||
      copy.main.providers.codexConversationProvider.mCPServer
    state.pending.set(requestId, { rpcId, threadId, kind: 'elicitation', accept })
    emit(state, 'approval_requested', {
      requestId,
      action: copy.main.providers.codexConversationProvider.use(app),
      kind: 'tool',
      toolKind: 'mcp',
      input: { server, message: params.message },
      cwd: state.input.workspaceRoot,
      summary: text(params.message) || copy.main.providers.codexConversationProvider.allowToContinue(app),
      mustAsk: true,
      suppressAlwaysAllowRule: true,
    })
  }
  // A start or a turn, with its approval policy. A Codex that will not take the
  // bypass policy, because it is older or the organisation allows `never`
  // alone, gets `never`, which asks nothing at all.
  async function requestWithPolicy(
    state: Session,
    method: 'thread/start' | 'thread/resume' | 'thread/fork' | 'turn/start',
    params: RecordValue,
  ): Promise<RecordValue> {
    const transport = state.transport!
    const before = state.neverAsks
    // Known before the answer, which an approval can arrive right behind. A
    // turn without a policy of its own keeps the thread's.
    if (params.approvalPolicy || method !== 'turn/start') state.neverAsks = params.approvalPolicy === CODEX_NEVER_ASK
    try {
      return record(await transport.request(method, params))
    } catch (error) {
      const refused =
        params.approvalPolicy === CODEX_NEVER_ASK &&
        (isUnknownMethodError(error) || (error instanceof CodexRpcError && isManagedPermissionRefusal(error.message)))
      state.neverAsks = before
      if (!refused) throw error
      const result = record(await transport.request(method, { ...params, approvalPolicy: 'never' }))
      state.neverAsks = false
      return result
    }
  }
  async function onMessage(state: Session, message: RpcMessage) {
    const params = record(message.params)
    // Another thread is either a subagent this thread spawned, or not ours.
    const foreign = typeof params.threadId === 'string' && state.threadId !== null && params.threadId !== state.threadId
    const child = foreign ? state.children.get(params.threadId as string) : undefined
    if (foreign && !child) {
      // not-copy: this answers the Codex app-server's own request over its protocol, and no person reads it.
      if (message.id !== undefined) state.transport?.reject(message.id, 'This thread is not owned by this session.')
      return
    }
    let turn = state.turn
    if (message.id !== undefined) {
      const rpcId = message.id
      const isCommand = message.method === 'item/commandExecution/requestApproval'
      const isPatch = message.method === 'item/fileChange/requestApproval'
      // A command that Codex wants a person to approve still goes to one.
      if ((child ?? state).neverAsks && (isPatch || (isCommand && params.kind !== 'humanCommand'))) {
        state.transport?.respond(rpcId, { decision: 'decline' })
        return
      }
      const isQuestion = message.method === 'item/tool/requestUserInput'
      const isElicitation = message.method === 'mcpServer/elicitation/request'
      if (!isCommand && !isPatch && !isQuestion && !isElicitation) {
        // not-copy: this answers the Codex app-server's own request over its protocol, and no person reads it.
        state.transport?.reject(rpcId, 'This client does not support this request.')
        return
      }
      // A subagent asks when it needs to, and its parent's turn may be over.
      if (!turn && child) {
        openSelfStartedTurn(state, '', true)
        turn = state.turn
      }
      if (!turn) {
        // not-copy: this answers the Codex app-server's own request over its protocol, and no person reads it.
        state.transport?.reject(rpcId, 'No active conversation turn.')
        return
      }
      const threadId = text(params.threadId) || state.threadId || ''
      if (isElicitation) {
        raiseElicitation(state, turn, rpcId, threadId, params)
        return
      }
      const itemId = text(params.itemId)
      const requestId = `${turn.id}:${String(rpcId)}`
      const questions = Array.isArray(params.questions) ? params.questions.map(record) : []
      state.pending.set(requestId, { rpcId, threadId, kind: isQuestion ? 'question' : 'tool', questions })
      const raise = (item: RecordValue) => {
        if (state.turn !== turn || !state.pending.has(requestId)) return
        // Input for a terminal that is already running, rather than a command
        // to run: the item it names is that terminal's command, when this
        // turn started it.
        const stdin =
          isCommand && params.kind === 'writeStdin'
            ? (codexStdinWrite(params.command) ?? { terminal: '', input: text(params.command) })
            : null
        const terminal = stdin ? text(item.command) : ''
        const mapped = stdin
          ? {
              // not-copy: the name of a tool, which the chat's rows compare as they do the CLIs' own tool names.
              name: 'WriteStdin',
              kind: 'command',
              input: { stdin: stdin.input, terminal: terminal || stdin.terminal },
            }
          : isCommand
            ? {
                // not-copy: the name of a tool, which the chat's rows compare as they do the CLIs' own tool names.
                name: 'Bash',
                kind: 'command',
                input: { command: params.command ?? item.command, cwd: params.cwd ?? item.cwd },
              }
            : codexTool(item as ThreadItem)
        const words = copy.main.providers.codexConversationProvider
        emit(state, 'approval_requested', {
          requestId,
          // not-copy: the names of tools, which the chat's rows compare as they do the CLIs' own tool names.
          action: isQuestion ? 'AskUserQuestion' : (mapped?.name ?? 'Edit'),
          kind: isQuestion ? 'question' : 'tool',
          input: mapped?.input ?? { reason: params.reason },
          toolKind: mapped?.kind ?? 'file_edit',
          cwd: state.input.workspaceRoot,
          summary: stdin
            ? terminal
              ? words.typeIntoTheTerminalRunning(JSON.stringify(stdin.input), terminal)
              : words.typeIntoTerminal(JSON.stringify(stdin.input), stdin.terminal)
            : text(params.reason) ||
              (isCommand
                ? text(params.command ?? item.command)
                : isPatch
                  ? words.applyTheProposedFileChanges
                  : text(questions[0]?.question)),
          // Codex asks a person, and only a person, to run this one, once: no
          // permission mode, remembered rule or "always" answers it.
          ...(isCommand && params.kind === 'humanCommand' ? { mustAsk: true, suppressAlwaysAllowRule: true } : {}),
          ...(isQuestion
            ? {
                questions: questions.map((question) => ({
                  question: text(question.question),
                  header: text(question.header),
                  multiSelect: false,
                  options: Array.isArray(question.options) ? question.options : [],
                })),
              }
            : {}),
        })
      }
      const known = state.steps.get(itemId)?.item
      if (isPatch && Array.isArray(params.changes)) raise({ type: 'fileChange', changes: params.changes })
      else if (isPatch && !known && itemId) {
        // A patch approval can arrive before the item that carries its diff.
        // Asking without the diff would have the person approve blind, so the
        // card waits for the item, and only asks without it if none arrives.
        const timer = setTimeout(() => {
          state.deferredApprovals.delete(itemId)
          raise({})
        }, PATCH_APPROVAL_WAIT_MS)
        timer.unref?.()
        state.deferredApprovals.set(itemId, (item) => {
          clearTimeout(timer)
          state.deferredApprovals.delete(itemId)
          raise(item)
        })
      } else raise(known ?? {})
      return
    }
    // Codex watches its skill folders and says when they change, whether or
    // not a turn is running; the list is asked for again rather than patched.
    if (message.method === 'skills/changed') {
      void publishSkills(state, true)
      return
    }
    // The account's usage after a request moved it, turn or no turn: a sparse
    // snapshot whose windows merge into the last ones read.
    if (message.method === 'account/rateLimits/updated') {
      if (state.usageBilling === 'subscription')
        usageLimitsStore().noteWindows('codex', codexRateLimitUpdates(params.rateLimits))
      return
    }
    const method = message.method
    // Codex let go of a request by itself: its answer would reach nothing.
    if (method === 'serverRequest/resolved') {
      for (const [requestId, request] of state.pending)
        if (String(request.rpcId) === String(params.requestId)) refuse(state, requestId, false)
      settleCards(state)
      return
    }
    if (child) return onChildMessage(state, child, method, params)
    // The goal as Codex keeps it, whichever turn moved it, or none.
    if (method === 'thread/goal/updated') {
      noteGoal(state, (params as unknown as ThreadGoalUpdatedNotification).goal)
      return
    }
    if (method === 'thread/goal/cleared') {
      noteGoal(state, null)
      return
    }
    if (method === 'turn/started' && !turn) {
      openSelfStartedTurn(state, text(record(params.turn).id))
      return
    }
    // A command that outlived the turn it started in, with or without another
    // turn running now.
    const lateId = text(params.itemId) || text(record(params.item).id)
    const late = state.steps.get(lateId)
    if (late && late.turnId !== turn?.id) {
      if (method === 'item/commandExecution/outputDelta') commandOutput(state, lateId, text(params.delta))
      else if (method === 'item/completed') await step(state, record(params.item), true, late.threadId, late.lane)
      return
    }
    if (!turn) return
    if (method === 'turn/started') {
      turn.nativeId = text(record(params.turn).id) || turn.nativeId
      // Codex went on by itself while a card held the turn open: the turn is
      // that one now, and ends as it does.
      turn.carrier = false
      turn.heldEnd = null
      return
    }
    if (method === 'item/agentMessage/delta') {
      say(state, turn, text(params.itemId), text(params.delta))
      return
    }
    if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
      think(
        state,
        turn,
        `${text(params.itemId)}:${String(params.summaryIndex ?? params.contentIndex ?? 0)}`,
        text(params.delta),
      )
      return
    }
    if (method === 'item/commandExecution/outputDelta') {
      commandOutput(state, lateId, text(params.delta))
      return
    }
    if (method === 'thread/tokenUsage/updated') {
      const tokenUsage = record(params.tokenUsage)
      const usage = record(tokenUsage.last)
      // How full the window is: the latest request's whole exchange, which is
      // what Codex itself measures the window against — not `total`, the
      // session's running sum, which outgrows any window within a few turns.
      const contextUsed = positiveNumber(usage.totalTokens)
      const contextWindow = positiveNumber(tokenUsage.modelContextWindow)
      // `last` is one request's spend; the turn's is their sum. Codex counts
      // the cache's reads and writes inside its input (its total is input
      // plus output), so the fresh input is what is left of it.
      const input = typeof usage.inputTokens === 'number' ? usage.inputTokens : undefined
      const cacheRead = typeof usage.cachedInputTokens === 'number' ? usage.cachedInputTokens : undefined
      const cacheWrite = typeof usage.cacheWriteInputTokens === 'number' ? usage.cacheWriteInputTokens : undefined
      turn.usage = addTurnUsage(
        turn.usage,
        turnUsageOf({
          inputTokens: input !== undefined ? Math.max(0, input - (cacheRead ?? 0) - (cacheWrite ?? 0)) : undefined,
          outputTokens: usage.outputTokens,
          cacheReadTokens: cacheRead,
          cacheWriteTokens: cacheWrite,
        }),
      )
      emit(state, 'usage_updated', {
        inputTokens: usage.inputTokens,
        // The share of the input OpenAI's prompt cache served. Codex reports no
        // cache lifetime, so this is all a chat on it can say about its cache.
        cachedInputTokens: usage.cachedInputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        ...(contextWindow !== undefined ? { contextWindow } : {}),
        ...(contextUsed !== undefined ? { contextUsed } : {}),
      })
      return
    }
    // Codex's `update_plan`: the checklist as it stands after each call, a
    // step of its own each time as with any agent's plan updates.
    if (method === 'turn/plan/updated') {
      const id = `${turn.id}:plan:${++turn.plans}`
      breakText(turn)
      emit(state, 'tool_started', {
        toolUseId: id,
        toolCallId: id,
        name: 'TodoWrite',
        tool: 'TodoWrite',
        kind: 'todo',
        input: codexPlanInput(params as unknown as TurnPlanUpdatedNotification),
      })
      emit(state, 'tool_output', { toolUseId: id, toolCallId: id, output: '', status: 'ok' })
      return
    }
    if (method === 'item/started' || method === 'item/completed') {
      const item = record(params.item),
        id = text(item.id)
      if (!id) return
      const complete = method === 'item/completed'
      // Codex summarised the thread: on `/compact`, or on its own when the
      // window filled mid-turn. The transcript marks the seam the same way it
      // does for Claude Code.
      if (item.type === 'contextCompaction') {
        emit(
          state,
          complete ? 'context_compacted' : 'context_compacting',
          complete ? { trigger: turn.compact ? 'manual' : 'auto' } : {},
        )
        return
      }
      if (item.type === 'agentMessage' && item.delivery === 'async' && Array.isArray(item.questions)) {
        if (complete) askWithoutWaiting(state, turn, item)
        return
      }
      if (item.type === 'agentMessage' && complete && !turn.textItems.has(id)) {
        say(state, turn, id, text(item.text))
        return
      }
      if (item.type === 'subAgentActivity') return subAgentActivity(state, item)
      if (item.type === 'collabAgentToolCall') return collabAgentToolCall(state, item)
      await step(state, item, complete, state.threadId ?? '')
      return
    }
    if (method === 'turn/completed') {
      const native = record(params.turn)
      turn.nativeId = text(native.id) || turn.nativeId
      // A turn a plan's usage limit refused: said to whatever waits to resume
      // it. When the limit lifts is the full window's reset, which the store has.
      if (
        native.status === 'failed' &&
        (turn.usageLimit || isCodexUsageLimitError(native.error)) &&
        state.usageBilling !== 'api'
      )
        usageLimitsStore().noteLimitHit({
          provider: 'codex',
          sessionId: state.input.sessionId,
          resetsAt: null,
          windowId: null,
        })
      const failure =
        native.status === 'failed'
          ? text(record(native.error).message) || copy.main.providers.codexConversationProvider.codexTurnFailed
          : undefined
      const kind =
        native.status === 'failed'
          ? codexTurnFailure(native.error, turn.usageLimit === true && state.usageBilling !== 'api')
          : null
      // Looked into only on that failure, and the turn is still this one's
      // to end once the cause is in.
      if (failure && isCodexConfigLoadFailure(failure)) {
        const explained = await explainFailure(state, failure)
        if (state.turn === turn) finish(state, explained.message, false, false, explained.kind)
        return
      }
      releaseLanes(state)
      const end = () => finish(state, failure, native.status === 'interrupted', false, kind)
      for (const [requestId, request] of Array.from(state.pending))
        if (request.threadId === state.threadId) refuse(state, requestId)
      // A subagent's card is still up. Its answer goes to a thread that is
      // still working, so the turn stays open for it.
      if (state.pending.size > 0 && !turn.cancelled) turn.heldEnd = end
      else end()
      void followCommands(state, state.threadId ?? '')
      return
    }
    diagnostic(state, method, params)
  }
  // A question Codex asks and works on without an answer to. It is a message to
  // Codex, not a request, so nothing here answers it: the runtime sends the
  // person's answer as a message of theirs, into this turn or after it. Its
  // text says the questions and options over again, so it is not drawn.
  function askWithoutWaiting(state: Session, turn: ActiveTurn, item: RecordValue) {
    const questions = (item.questions as unknown[]).map(record).filter((question) => text(question.title))
    if (!questions.length) return say(state, turn, text(item.id), text(item.text))
    breakText(turn)
    emit(state, 'approval_requested', {
      requestId: `${turn.id}:${text(item.id)}`,
      // not-copy: the name of a tool, which the chat's rows compare as they do the CLIs' own tool names.
      action: 'AskUserQuestion',
      kind: 'question',
      blocking: false,
      summary: text(questions[0]!.title),
      cwd: state.input.workspaceRoot,
      questions: questions.map((question) => ({
        question: text(question.title),
        multiSelect: false,
        options: (Array.isArray(question.options) ? question.options : [])
          .map(text)
          .filter(Boolean)
          .map((label) => ({ label })),
      })),
    })
  }
  // What a step says goes to the turn it was drawn in while that runs, and to
  // the chat, by the step's id, once it has ended.
  function emitStep(state: Session, step: Step | undefined, type: ConversationEvent['type'], payload: RecordValue) {
    const turn = state.turn
    if (step && (step.turnId !== turn?.id || (step.lane && turn?.cancelled))) emitSessionEvent(state, type, payload)
    else emit(state, type, payload)
  }
  // Only the new text: the runtime appends it to the tool's output, so a long
  // command costs each chunk once rather than its whole output again.
  function commandOutput(state: Session, id: string, delta: string) {
    const totalBytes = (state.outputBytes.get(id) ?? 0) + Buffer.byteLength(delta)
    state.outputBytes.set(id, totalBytes)
    emitStep(state, state.steps.get(id), 'tool_output', {
      toolUseId: id,
      output: delta,
      outputMode: 'append',
      totalBytes,
      partial: true,
      status: 'ok',
    })
  }
  // One of Codex's steps, drawn as a row: under the lane of the subagent that
  // took it when `lane` names one.
  async function step(state: Session, item: RecordValue, complete: boolean, threadId: string, lane?: string) {
    const id = text(item.id)
    const mapped = codexTool(item as ThreadItem)
    if (!mapped) return
    const previous = state.steps.get(id)
    const current: Step = previous ?? { turnId: state.turn?.id, threadId, lane, item, done: false }
    // A finished step is kept only as having been seen: its output, a
    // picture's bytes among them, is not needed again once it is reported, and
    // an approval only ever asks about a step still running.
    current.item = complete ? { id, type: item.type } : item
    current.done = complete
    state.steps.set(id, current)
    if (!previous && !lane && state.turn) breakText(state.turn)
    const picture = item.type === 'imageGeneration' && complete ? await generatedImagePath(state, item) : null
    if (picture) mapped.input.path = picture
    // Completed file items may carry richer diff input than their start event,
    // and a picture's path is known only once it is made.
    if (!previous || item.type === 'fileChange' || picture)
      emitStep(state, current, 'tool_started', {
        toolUseId: id,
        toolCallId: id,
        name: mapped.name,
        tool: mapped.name,
        kind: mapped.kind,
        input: mapped.input,
        ...(lane ? { parentToolUseId: lane } : {}),
      })
    state.deferredApprovals.get(id)?.(item)
    if (!complete) return
    const result = codexToolResult(item as ThreadItem)
    const partialBytes = state.outputBytes.get(id)
    // With no aggregate, the streamed chunks are the output: close it without repeating them.
    const streamedOnly = item.type === 'commandExecution' && item.aggregatedOutput == null && partialBytes !== undefined
    // A step's pictures (a screenshot an MCP server returned), kept to show under it.
    // On disk before the step says where they are.
    let images: string[] = []
    if (result.images?.length && state.input.workspaceRoot) {
      const write = (options.saveToolImages ?? saveToolResultImages)({
        key: {
          workspaceRoot: state.input.workspaceRoot,
          workspaceId: state.input.workspaceId,
          agentId: state.input.agentId,
        },
        toolUseId: id,
        images: result.images,
      })
      await write.written
      images = write.paths
    }
    emitStep(state, current, 'tool_output', {
      toolUseId: id,
      toolCallId: id,
      output: streamedOnly ? '' : result.output,
      ...(streamedOnly ? { outputMode: 'append', totalBytes: partialBytes } : {}),
      // Codex says a command that it was told to stop as one that failed.
      status: current.stopping && result.status === 'error' ? 'stopped' : result.status,
      ...(result.exitCode !== undefined && !current.stopping ? { exitCode: result.exitCode } : {}),
      ...(images.length ? { images } : {}),
    })
    if (current.processId) tellCommands(state)
  }
  // Closes a step that will never be reported as finished, with what it had
  // written so far.
  function closeStep(state: Session, id: string, step: Step) {
    step.done = true
    const totalBytes = state.outputBytes.get(id)
    emitSessionEvent(state, 'tool_output', {
      toolUseId: id,
      toolCallId: id,
      output: '',
      outputMode: 'append',
      ...(totalBytes !== undefined ? { totalBytes } : {}),
      status: 'stopped',
    })
  }
  const backgroundCommands = (state: Session) =>
    Array.from(state.steps).filter(([, step]) => step.processId !== undefined && !step.done)
  // Which commands run on without a turn, for the chat to name and to stop.
  function tellCommands(state: Session) {
    const running = backgroundCommands(state).map(([id, step]) => ({
      taskId: id,
      toolUseId: id,
      kind: 'command',
      ...(step.command ? { description: step.command } : {}),
    }))
    const told = running.map((task) => task.taskId).join('\n')
    if (told === state.toldCommands) return
    state.toldCommands = told
    emitSessionEvent(state, 'session_updated', { backgroundTasks: running })
  }
  // A thread's turn is over. A command it left running is a background one if
  // Codex lists it, even one that the turn was still waiting on when it was
  // stopped. One that Codex does not list has ended without a word.
  async function followCommands(state: Session, threadId: string) {
    const transport = state.transport
    const running = Array.from(state.steps).filter(
      ([, step]) => !step.done && step.threadId === threadId && step.item.type === 'commandExecution',
    )
    if (!transport || !running.length) return
    const listed = await backgroundTerminals(transport, threadId).catch(() => null)
    if (!listed || state.transport !== transport) return
    for (const [id, step] of running) {
      if (step.done) continue
      const terminal = listed.get(id)
      if (!terminal) closeStep(state, id, step)
      else Object.assign(step, terminal)
    }
    if (state.children.get(threadId)?.stopping) await stopCommands(state, transport, running)
    tellCommands(state)
  }
  async function stopCommands(state: Session, transport: CodexRpcTransport, commands: Array<[string, Step]>) {
    await Promise.all(
      commands.map(async ([id, step]) => {
        if (step.done || !step.processId) return
        step.stopping = true
        try {
          const answer = record(
            await transport.request('thread/backgroundTerminals/terminate', {
              threadId: step.threadId,
              processId: step.processId,
            }),
          )
          // Codex reports the end of one that it stopped. One already gone
          // has no end left to report.
          if (answer.terminated === false && !step.done) closeStep(state, id, step)
        } catch {
          step.stopping = false
        }
      }),
    )
    tellCommands(state)
  }

  // Where a generated picture is on disk: where Codex saved it, or where this
  // adapter wrote the bytes Codex sent, so it outlives the process that made it.
  async function generatedImagePath(state: Session, item: RecordValue): Promise<string | null> {
    if (typeof item.savedPath === 'string' && item.savedPath) return item.savedPath
    const base64 = text(item.result).replace(/^data:[^;]+;base64,/, '')
    if (!base64) return null
    try {
      return await (options.saveGeneratedImage ?? saveGeneratedImage)({
        sessionId: state.input.sessionId,
        itemId: text(item.id),
        base64,
      })
    } catch {
      return null
    }
  }
  // Something Codex reported beside the reply, said as a line in the turn.
  function diagnostic(state: Session, method: string | undefined, params: RecordValue) {
    switch (method) {
      // An error Codex will not retry fails the turn, which says so already.
      case 'error':
        if (state.turn && isCodexUsageLimitError(params.error)) state.turn.usageLimit = true
        if (params.willRetry === true)
          note(
            state,
            copy.main.providers.codexConversationProvider.codexHitAnErrorAnd(text(record(params.error).message)),
          )
        return
      case 'warning':
      case 'guardianWarning':
        note(state, text(params.message))
        return
      // A hook of the person's that ended the turn. Codex completes such a turn
      // as any other, with less of an answer or none, and only this says why. A
      // hook that blocks a tool or a finish leaves the turn running.
      case 'hook/completed': {
        const run = record(params.run)
        if (run.status !== 'stopped' && !(run.status === 'blocked' && run.eventName === 'userPromptSubmit')) return
        const entries = Array.isArray(run.entries) ? run.entries.map(record) : []
        const reason = entries
          .filter((entry) => entry.kind === 'stop' || entry.kind === 'feedback')
          .map((entry) => text(entry.text).trim())
          .filter(Boolean)
          .join(' ')
        note(state, copy.main.providers.codexConversationProvider.aHookStoppedThisTurn(reason))
        return
      }
      case 'configWarning':
      case 'deprecationNotice': {
        const details = text(params.details)
        // Two servers under one name: Codex is started again without BuildDog's, which says so.
        if (method === 'configWarning' && clashingMcpServer(details, state.handedServerIds)) return
        if (method === 'configWarning' && details) state.configWarning = details
        note(state, `${text(params.summary)}${details ? ` ${details}` : ''}`)
        return
      }
      case 'model/rerouted':
        note(
          state,
          copy.main.providers.codexConversationProvider.codexAnsweredThisTurnWith(
            text(params.toModel),
            text(params.fromModel),
            params.reason === 'highRiskCyberActivity',
          ),
        )
        return
      // A server that failed to start fails every thread that uses it: said
      // once for the conversation, not on every turn.
      case 'mcpServer/oauthLogin/completed':
        void refreshMcpServers(state)
        return
      case 'mcpServer/startupStatus/updated': {
        const name = text(params.name)
        // Codex's error opens by naming the server again.
        const error = text(params.error).replace(
          /^MCP client for `[^`]*` failed to start:\s*(MCP startup failed:\s*)?/,
          '',
        )
        const status = CODEX_MCP_STATUS[text(params.status)]
        if (name && status && state.input.workspaceRoot)
          publishMcpServerStatus({
            cli: 'codex',
            cwd: state.input.workspaceRoot,
            servers: [
              {
                id: name,
                status,
                ...(status === 'failed' && error
                  ? { error }
                  : leftOutNote(state, name)
                    ? { error: leftOutNote(state, name) }
                    : {}),
              },
            ],
          })
        if (params.status !== 'failed' || !name || state.failedServers.has(name)) return
        state.failedServers.add(name)
        note(state, copy.main.providers.codexConversationProvider.codexsMCPServerDidNot(name, error))
        return
      }
    }
  }
  function toolFailure(state: Session, reason: string) {
    note(
      state,
      /code-mode host/i.test(reason)
        ? copy.main.providers.codexConversationProvider.codexCouldNotRunIts(reason)
        : copy.main.providers.codexConversationProvider.codexCouldNotRunA(reason),
    )
  }
  // A subagent is a thread of its own. Its lane opens under the step that
  // spawned it, and carries its status and what it says. The model and the
  // reasoning effort that it runs on ride in its input, where a Claude Code
  // agent's lane carries them, so the lane names them the same way.
  function openLane(state: Session, threadId: string, toolUseId: string, description: string, runsOn?: RecordValue) {
    if (!threadId || state.children.has(threadId)) return
    const model = text(runsOn?.model)
    const effort = text(runsOn?.reasoningEffort)
    state.children.set(threadId, {
      toolUseId,
      neverAsks: state.neverAsks,
      description,
      lastText: '',
      done: false,
      turnId: null,
      background: false,
      stopping: false,
    })
    if (state.turn) breakText(state.turn)
    emit(state, 'tool_started', {
      toolUseId,
      toolCallId: toolUseId,
      // not-copy: the name of the CLI's tool for agents, which the chat's rows compare.
      name: 'Agent',
      // not-copy: the name of the CLI's tool for agents, which the chat's rows compare.
      tool: 'Agent',
      kind: 'subagent',
      subagentLane: true,
      input: { description, ...(model ? { model } : {}), ...(effort ? { effort } : {}) },
    })
    emitSessionEvent(state, 'subagent_status', { toolUseId, status: 'running', description })
  }
  function settleLane(state: Session, child: Child, status: ConversationSubagentState, error?: string) {
    if (child.done) return
    child.done = true
    emitSessionEvent(state, 'subagent_status', {
      toolUseId: child.toolUseId,
      status,
      endedAt: Date.now(),
      ...(error ? { error } : {}),
    })
    const result = {
      toolUseId: child.toolUseId,
      toolCallId: child.toolUseId,
      output: child.lastText || error || '',
      status: status === 'completed' ? 'ok' : status === 'failed' ? 'error' : 'stopped',
    }
    if (state.turn && !state.turn.cancelled) emit(state, 'tool_output', result)
    // The turn that spawned it is over: the result closes the lane on its own.
    // Codex tells its parent nothing, now or at the next turn, so BuildDog does.
    else emitSessionEvent(state, 'tool_output', { ...result, backgroundResult: true, agentNotTold: child.description })
  }
  // The app-server ends, and with it everything that ran in it. The steps of a
  // turn still open are closed by that turn's own end.
  function endWork(state: Session, reason: string) {
    for (const child of state.children.values()) settleLane(state, child, 'stopped', reason)
    state.children.clear()
    for (const [id, step] of state.steps) if (!step.done && step.turnId !== state.turn?.id) closeStep(state, id, step)
    state.steps.clear()
    state.outputBytes.clear()
    state.deferredApprovals.clear()
    tellCommands(state)
  }
  // Its turn is ending and it is not: it works on in the background, and the
  // chat is told before the turn's end closes every step still running.
  function releaseLanes(state: Session) {
    for (const child of state.children.values()) {
      if (child.done || child.background) continue
      child.background = true
      emitSessionEvent(state, 'subagent_status', {
        toolUseId: child.toolUseId,
        status: 'running',
        description: child.description,
        background: true,
      })
    }
  }
  function subAgentActivity(state: Session, item: RecordValue) {
    const threadId = text(item.agentThreadId)
    openLane(state, threadId, text(item.id), agentName(text(item.agentPath)), item)
    const child = state.children.get(threadId)
    if (!child) return
    if (item.kind === 'completed') settleLane(state, child, 'completed')
    else if (item.kind === 'interrupted')
      settleLane(state, child, 'stopped', copy.main.providers.codexConversationProvider.theAgentWasInterrupted)
  }
  // The calls a thread makes to its agents. `wait` and the like are how Codex
  // coordinates them, not steps of the work, so they draw no rows: what they
  // learn about each agent moves its lane instead.
  function collabAgentToolCall(state: Session, item: RecordValue) {
    const receivers = Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds.map(text).filter(Boolean) : []
    if (item.tool === 'spawnAgent')
      for (const threadId of receivers)
        openLane(
          state,
          threadId,
          receivers.length > 1 ? `${text(item.id)}:${threadId}` : text(item.id),
          summarize(text(item.prompt)) || copy.main.providers.codexConversationProvider.codexAgent,
          item,
        )
    for (const [threadId, value] of Object.entries(record(item.agentsStates))) {
      const child = state.children.get(threadId)
      if (!child) continue
      const agent = record(value)
      const message = text(agent.message)
      if (message) child.lastText = message
      if (agent.status === 'completed') settleLane(state, child, 'completed')
      else if (agent.status === 'errored')
        settleLane(state, child, 'failed', message || copy.main.providers.codexConversationProvider.theAgentFailed)
      else if (agent.status === 'notFound')
        settleLane(state, child, 'failed', copy.main.providers.codexConversationProvider.codexNoLongerKnowsThis)
      else if (agent.status === 'interrupted' || agent.status === 'shutdown') settleLane(state, child, 'stopped')
    }
  }
  // What a subagent's own thread says. Its turns and words go to its lane; its
  // steps are drawn under the lane, whether or not a turn of the chat's is open.
  async function onChildMessage(state: Session, child: Child, method: string | undefined, params: RecordValue) {
    const threadId = text(params.threadId)
    if (method === 'turn/started') {
      child.turnId = text(record(params.turn).id) || null
      if (!child.done) return
      // Given more to do after it finished (`sendInput`, a follow-up task):
      // its ended lane reopens, which a plain `running` never does.
      child.done = false
      child.background = false
      child.stopping = false
      emitSessionEvent(state, 'subagent_status', { toolUseId: child.toolUseId, status: 'running', resumed: true })
      return
    }
    if (method === 'turn/completed') {
      const turn = record(params.turn)
      child.turnId = null
      // What it asked and got no answer to goes with it.
      for (const [requestId, request] of Array.from(state.pending))
        if (request.threadId === threadId) refuse(state, requestId)
      settleCards(state)
      void followCommands(state, threadId)
      if (turn.status === 'failed')
        settleLane(
          state,
          child,
          'failed',
          text(record(turn.error).message) || copy.main.providers.codexConversationProvider.theAgentFailed,
        )
      else if (turn.status === 'interrupted')
        settleLane(state, child, 'stopped', copy.main.providers.codexConversationProvider.theAgentWasInterrupted)
      else settleLane(state, child, 'completed')
      return
    }
    if (method !== 'item/started' && method !== 'item/completed') return
    const item = record(params.item)
    if (item.type === 'agentMessage') {
      const said = text(item.text)
      if (method !== 'item/completed' || !said.trim()) return
      child.lastText = said
      const truncated = said.length > CHILD_MESSAGE_CHARS
      emitSessionEvent(state, 'subagent_message', {
        parentToolUseId: child.toolUseId,
        text: truncated ? said.slice(0, CHILD_MESSAGE_CHARS) : said,
        ...(truncated ? { truncated } : {}),
      })
      return
    }
    if (text(item.id)) await step(state, item, method === 'item/completed', threadId, child.toolUseId)
  }
  // The composer's `/` menu for this folder: `/compact`, which this adapter
  // runs, and the skills Codex lists for the folder as `$name` mentions.
  async function publishSkills(state: Session, forceReload = false) {
    const transport = state.transport
    const cwd = state.input.workspaceRoot ?? ''
    if (!transport || !cwd) return
    const listing = transport.request('skills/list', {
      cwds: [cwd],
      ...(forceReload ? { forceReload } : {}),
    })
    // A turn starting while this is asked waits for it rather than sending
    // its `$name` mentions as text alone.
    state.skills = listing.then(
      (listed) => codexListedSkills(listed, cwd),
      () => [],
    )
    try {
      const listed = await listing
      publishConversationCommands({ cli: 'codex', cwd, commands: codexConversationCommands(listed, cwd) })
    } catch (error) {
      if (state.transport !== transport) return
      publishConversationCommands({
        cli: 'codex',
        cwd,
        commands: [],
        error:
          error instanceof Error ? error.message : copy.main.providers.codexConversationProvider.codexCouldNotListIts,
      })
    }
  }
  // The skills listed for the chat's folder, waiting a moment for a listing
  // still being asked (the first turn's is asked as the thread starts). A
  // listing slower than that leaves the turn's mentions as text.
  async function listedSkillsSoon(state: Session): Promise<CodexListedSkill[]> {
    return state.skills ? answerWithin(state.skills, SKILLS_WAIT_MS, []) : []
  }
  // A `$name` Codex listed goes as the skill itself too, by its path; the text
  // keeps the mention as typed.
  async function mentionedSkills(state: Session, message: string) {
    return message.includes('$') ? codexSkillInputs(message, await listedSkillsSoon(state)) : []
  }
  /** What the list says of a server whose namesake, added in BuildDog, this app-server was started without. */
  function leftOutNote(state: Session, id: string): string {
    return state.leftOutServerIds.has(id) ? copy.main.providers.codexConversationProvider.mcpServerLeftOut(id) : ''
  }
  // Codex's own account of each MCP server: whether it connected, whether it
  // waits for a sign-in, and the tools it brought. Published for the composer
  // beside the startup states its notifications carry.
  async function refreshMcpServers(state: Session): Promise<void> {
    const transport = state.transport
    const cwd = state.input.workspaceRoot
    if (!transport || !cwd) return
    const answer = await transport
      .request('mcpServerStatus/list', { ...(state.threadId ? { threadId: state.threadId } : {}) })
      .catch(() => null)
    const listed = Array.isArray(record(answer).data) ? (record(answer).data as unknown[]) : null
    if (!listed || state.transport !== transport) return
    publishMcpServerStatus({
      cli: 'codex',
      cwd,
      replace: true,
      servers: listed.flatMap((entry) => {
        const server = record(entry)
        const id = text(server.name)
        const status = codexServerStatus(text(server.runtimeStatus), text(server.authStatus))
        if (!id || !status) return []
        const error = text(server.toolsError) || leftOutNote(state, id)
        const tools = record(server.tools)
        const plugin = text(server.pluginId)
        return [
          {
            id,
            status,
            ...(error ? { error } : {}),
            ...(status === 'connected' ? { toolCount: Object.keys(tools).length, tools: codexMcpTools(tools) } : {}),
            ...(plugin ? { plugin } : {}),
          },
        ]
      }),
    })
  }

  // Codex says a sign-in is done with `mcpServer/oauthLogin/completed`; until
  // then its list is read again now and then.
  function watchSignIn(state: Session, serverId: string): Promise<void> {
    const cwd = state.input.workspaceRoot
    return watchMcpSignIn(
      () => state.transport !== null,
      async () => {
        await refreshMcpServers(state)
        return cwd ? mcpServerStatusFor('codex', cwd).get(serverId)?.status : undefined
      },
    )
  }

  async function ensureConnected(state: Session) {
    if (state.transport) return
    if (state.starting) return state.starting
    // Tried again on each start: the person may have renamed one since.
    state.leftOutServerIds.clear()
    const start = async (): Promise<void> => {
      const command = await (options.resolveExecutable ?? resolveExecutable)(state.input)
      // The managed policy's variables go last, over the person's own (agent-policy.ts).
      const env = withPolicyAgentEnv('codex', await (options.buildEnv ?? buildEnv)(state.input))
      const envFileRefused = codexEnvFileRefusal(codexFolder(env))
      if (envFileRefused) throw new Error(envFileRefused)
      state.launch = { command, cwd: state.input.workspaceRoot ?? '', env }
      state.configWarning = undefined
      const gateway = await options.resolveStudioMcpServer?.().catch(() => null)
      // Only a chat that has the gateway has the worktree pool's tools, and
      // only one in a git checkout has a repository to lease a worktree of.
      const leasesWorktrees = Boolean(gateway) && (await isInGitCheckout(state.input.workspaceRoot))
      if (state.closed) throw new Error(copy.main.providers.codexConversationProvider.codexConversationWasClosed)
      // The app's gateway beside the session's own servers. The app-server is
      // issued its own gateway token as it starts (its environment names the
      // chat), and Codex starts a server with only the variables its entry
      // names, so the entry names the token's and never carries it: these
      // overrides are the app-server's command line. An installed
      // extension's servers join them unless one of the session's own has
      // the same name. Codex reads every value as written (it expands no
      // `${NAME}` in its config, measured against codex-cli 0.161.0), so an
      // extension's values reach its servers as the manifest has them.
      const extensionServers = handedToSession(
        state.input.mcpServers ?? [],
        options.extensionContributions?.().mcpServers ?? [],
      )
      const mcpServers = withStudioGateway(
        gateway
          ? studioGatewayForChat(
              gateway,
              { workspaceId: state.input.workspaceId, agentId: state.input.agentId, cli: 'codex' },
              { byName: true },
            )
          : null,
        [...(state.input.mcpServers ?? []), ...extensionServers],
      ).filter((server) => !state.leftOutServerIds.has(server.id))
      state.handedServerIds = mcpServers.map((server) => server.id)
      // The gateway and the session's own MCP servers, as config overrides
      // on top of the person's own `config.toml`, for this process only.
      // The gateway's override is merged into an entry a terminal launch
      // pinned into the workspace's `.codex/config.toml` under the same
      // name, so the app-server starts one gateway, the launch's. The
      // gateway's own env goes in the app-server's environment, which the
      // override names. Every other server's values go with the thread, over
      // the app-server's input: neither the command line nor what the agent's
      // commands inherit holds them. An extension's are public.
      const publicEnv = extensionServers.filter((server) => !server.addedByPerson).map((server) => server.id)
      const mcp = codexMcpServerArgs(mcpServers, env, new Set(publicEnv))
      const transport = (options.createTransport ?? createCodexRpcTransport)({
        command,
        cwd: state.input.workspaceRoot ?? '',
        env: { ...env, ...mcp.env },
        args: [
          ...codexAppServerArgs(env.BUILDDOG_CODEX_APP_SERVER_ARGS),
          ...CODEX_MCP_STARTUP_GRACE_ARGS,
          ...mcp.args,
          ...codexCapArgs(state.input.workspaceRoot ?? ''),
        ],
        onMessage: (message) => onMessage(state, message),
        onToolFailure: (reason) => toolFailure(state, reason),
        onClose: (error) => {
          if (state.transport !== transport) return
          state.transport = null
          state.spawnedAt = null
          endWork(state, copy.main.providers.codexConversationProvider.theAgentStoppedWhenIts)
          finish(state, error.message)
          state.input.onChildExited?.()
        },
      })
      state.transport = transport
      state.spawnedAt = Date.now()
      state.extensionServers = handedExtensionServers(extensionServers)
      try {
        await transport.request('initialize', CODEX_INITIALIZE)
        transport.notify('initialized', {})
        const account = record(await transport.request('account/read', { refreshToken: false }))
        if (account.requiresOpenaiAuth === true && !account.account)
          throw new AgentFailureError(copy.main.providers.codexConversationProvider.codexIsNotLoggedIn, {
            kind: 'auth_expired',
            retryable: false,
            cli: 'codex',
          })
        noteCodexAccount(state, transport, account)
        const policy = codexPermissionPolicy(state.input.permissionPreset, state.input.permissionMode)
        const config = await codexConfig(transport, state.input.workspaceRoot)
        state.ownReasoningSummary = Boolean(config?.model_reasoning_summary)
        state.ownServiceTier = Boolean(config?.service_tier)
        const threadParams = {
          cwd: state.input.workspaceRoot,
          ...(Object.keys(mcp.config).length > 0 ? { config: mcp.config } : {}),
          ...(state.input.modelId !== CONVERSATION_DEFAULT_MODEL_ID ? { model: state.input.modelId } : {}),
          ...(policy.approvalPolicy
            ? {
                approvalPolicy: policy.approvalPolicy,
                approvalsReviewer: policy.approvalsReviewer,
                sandbox: policy.sandbox,
              }
            : {}),
          ...codexDeveloperInstructions(
            config,
            leasesWorktrees,
            Boolean(gateway),
            [state.input.knowledgeBase?.instruction, codexProjectNote(state.input.workspaceRoot ?? '')]
              .filter(Boolean)
              .join('\n\n'),
          ),
        }
        let resumeLost = false
        let forkLost = false
        let result: RecordValue
        // Resume and fork answer with the thread's whole history in
        // `thread.turns` unless told not to, and only the thread's id is read
        // from the answer: a long thread would be serialised, piped and parsed
        // for nothing on every start. A Codex that predates the flag ignores it.
        if (state.forkFrom) {
          // A fork's thread is the parent's, through the turn it was forked
          // at. One Codex cannot branch there, because the thread or that turn
          // of it is gone, carries the conversation over as a lost resume does:
          // a saved point it refuses would otherwise refuse every start.
          const from = state.forkFrom
          const params: ThreadForkParams = {
            ...threadParams,
            threadId: from.threadId,
            lastTurnId: from.lastTurnId,
            excludeTurns: true,
          }
          try {
            result = await requestWithPolicy(state, 'thread/fork', params)
          } catch (error) {
            if (!isUnusableForkPoint(error)) throw error
            result = await requestWithPolicy(state, 'thread/start', threadParams)
            forkLost = true
          }
        } else if (state.threadId) {
          const resume = () =>
            requestWithPolicy(state, 'thread/resume', {
              ...threadParams,
              threadId: state.threadId,
              excludeTurns: true,
            })
          try {
            try {
              result = await resume()
            } catch (error) {
              // The person archived the thread in Codex's own CLI or app, and
              // Codex refuses to resume it until it is unarchived. Unarchive it
              // and resume once more; when Codex will not, the thread is as
              // good as gone and is treated as below.
              if (!isArchivedThreadError(error)) throw error
              await transport.request('thread/unarchive', { threadId: state.threadId }).catch(() => {
                throw error
              })
              result = await resume()
            }
          } catch (error) {
            // Codex no longer has the thread (its history was cleared, or the
            // cursor came from another machine). Retrying the same id would
            // fail on every turn, so continue in a new thread, carry the
            // conversation over as context, and say so. Any other answer — the
            // thread is busy, a rate limit — fails this turn and keeps the id,
            // since the thread is still there to resume next time.
            if (!isMissingThreadError(error) && !isArchivedThreadError(error)) throw error
            result = await requestWithPolicy(state, 'thread/start', threadParams)
            resumeLost = true
          }
        } else result = await requestWithPolicy(state, 'thread/start', threadParams)
        const carried = Boolean(state.forkFrom || state.threadId) && !resumeLost && !forkLost
        state.threadEffort = text(result.reasoningEffort) || undefined
        state.ownEffort = text(config?.model_reasoning_effort) || (carried ? undefined : state.threadEffort)
        const id = text(record(result.thread).id)
        if (!id) throw new Error(copy.main.providers.codexConversationProvider.codexDidNotReturnA)
        state.threadId = id
        state.threadFast = result.serviceTier === 'priority' || result.serviceTier === CODEX_FAST_TIER
        state.forkFrom = null
        void publishSkills(state)
        void refreshMcpServers(state)
        void readGoal(state, transport)
        if (resumeLost || forkLost) state.replayHistory = true
        emit(state, 'session_updated', {
          providerSessionId: id,
          ...(resumeLost
            ? {
                notice: copy.main.providers.codexConversationProvider.thePreviousCodexThreadCould,
              }
            : forkLost
              ? {
                  notice: copy.main.providers.codexConversationProvider.codexCouldNotBranchThe,
                }
              : {}),
        })
      } catch (error) {
        state.transport = null
        state.spawnedAt = null
        transport.close()
        // Codex merges a server handed to it into the one of the same name in the
        // person's `config.toml`, and reads no configuration at all when one is a
        // command and the other an address. The person's own stays.
        const clash = clashingMcpServer(errorMessage(error), state.handedServerIds)
        if (clash) {
          state.leftOutServerIds.add(clash)
          note(state, leftOutNote(state, clash))
          return start()
        }
        if (error instanceof CodexSpawnError) forgetExecutable('codex')
        // A start Codex never answered says what to try, on which machine,
        // and names an oversized log database when that is the likely cause.
        if (isCodexInitializeTimeout(error))
          throw await explainCodexInitializeTimeout({
            timeoutMs: CODEX_RPC_TIMEOUT_MS,
            env,
            ...(options.readCodexLogBytes ? { readLogBytes: options.readCodexLogBytes } : {}),
          })
        // A project in Desktop, Documents, Downloads or iCloud Drive that macOS
        // has not let the app into: Codex exits with EPERM before it answers,
        // and the fix is a setting.
        if (error instanceof Error)
          error.message = withMacosPrivacyFolderHint(error.message, {
            platform: options.platform ?? process.platform,
            folder: state.input.workspaceRoot,
            home: options.homeDir ?? homedir(),
          })
        throw error
      }
    }
    state.starting = start().finally(() => {
      state.starting = undefined
    })
    return state.starting
  }
  return {
    id: CODEX_CONVERSATION_PROVIDER_ID,
    // not-copy: the name of a product, which stays as the product spells it.
    displayName: 'Codex',
    sessions: 'stateful',
    acceptsMcpServers: true,
    listModels: () => [...models],
    capabilities: {
      permissionModes: [...conversationPermissionModes('codex')],
      tools: true,
      approvals: true,
      questions: true,
      planMode: false,
      askMode: true,
      images: true,
      skills: 'context',
      reasoningEfforts: [...CODEX_CHAT_REASONING_EFFORTS],
      interrupt: true,
      resume: true,
      subagents: false,
      cost: false,
      contextMeter: false,
      liveModelSwitch: true,
      steer: true,
      stopSubagent: true,
      rewind: true,
      mcpServerActions: ['reconnect', 'sign-in'],
      fork: true,
    },
    // Take an idle chat back to the end of an earlier turn, or before the
    // first, as a fork of itself: the next message branches the thread through
    // that turn, so what came after it is out of Codex's context and the thread
    // it came from stays as it was. The app-server goes now, and what still
    // ran in it with it, since that belongs to the turns being taken back.
    async rewind(input: MockAdapterRewindInput) {
      const words = copy.main.providers.codexConversationProvider
      const state = sessions.get(input.sessionId)
      if (!state) return { ok: false, message: words.codexConversationIsNotActive }
      if (state.turn) return { ok: false, message: words.stopCodexBeforeYouEdit }
      const cursor = input.cursor
      if (cursor && !cursor.at) return { ok: false, message: words.codexDidNotSaveAPoint }
      closeAppServer(state, words.theAgentStoppedWhenYouWentBack)
      state.threadId = null
      state.forkFrom = cursor?.at ? { threadId: cursor.sessionId, lastTurnId: cursor.at } : null
      state.lastTurnId = null
      state.lastNativeId = cursor?.at ?? null
      state.goal = undefined
      // What is carried over as text if Codex cannot branch the thread must not
      // bring the removed messages back. A point from before this session began
      // is somewhere in what the session was given, and nothing says where.
      const kept = cursor?.at ? state.historyAt.get(cursor.at) : 0
      state.history.length = kept ?? 0
      if (!cursor?.at || kept === undefined) state.input = { ...state.input, fallbackHistory: undefined }
      state.replayHistory = false
      state.lastActivityAt = Date.now()
      return { ok: true }
    },
    // A fork branches the parent's thread through the turn it was made at,
    // on its first connection. Without a turn to name, the fork starts a
    // thread of its own and its first message carries the conversation.
    async fork(input) {
      return { ok: true, cursor: input.exact && input.cursor?.at ? input.cursor : null }
    },
    startSession(input) {
      // A cursor with a point in it is a fork's, or a rewind's that no message
      // has followed yet: either way the thread branches there.
      const forkFrom =
        input.resumeSessionId && input.resumeSessionAt
          ? { threadId: input.resumeSessionId, lastTurnId: input.resumeSessionAt }
          : null
      const state: Session = {
        input,
        closed: false,
        threadId: forkFrom ? null : (input.resumeSessionId ?? null),
        forkFrom,
        transport: null,
        turn: null,
        pending: new Map(),
        steps: new Map(),
        outputBytes: new Map(),
        deferredApprovals: new Map(),
        toldCommands: '',
        draining: null,
        held: [],
        history: [],
        historyAt: new Map(),
        replayHistory: input.seedFromHistory === true,
        lastActivityAt: Date.now(),
        spawnedAt: null,
        children: new Map(),
        failedServers: new Set(),
        handedServerIds: [],
        leftOutServerIds: new Set(),
        neverAsks: false,
        lastTurnId: null,
        lastNativeId: null,
      }
      sessions.set(input.sessionId, state)
      // The app-server starts with the first turn, and its skills follow. Until
      // then the menu offers what needs no app-server to know, unless a list
      // for this folder is already in hand. It goes in as not yet answered
      // (`fetchedAt` 0): the folder's skills are still to be asked for, and a
      // stand-in must neither hold that ask off nor be cached as the answer.
      if (input.workspaceRoot && !conversationCommandsFor('codex', input.workspaceRoot).commands.length)
        publishConversationCommands({
          cli: 'codex',
          cwd: input.workspaceRoot,
          commands: [...CODEX_BUILT_IN_COMMANDS],
          fetchedAt: 0,
        })
      return [event(state, 'session_started'), event(state, 'session_ready')]
    },
    async *sendTurn(input: MockAdapterTurnInput) {
      const state = sessions.get(input.sessionId)
      if (!state) throw new Error(copy.main.providers.codexConversationProvider.codexConversationIsNotActive)
      // A stopped turn Codex has not confirmed yet is over from the person's
      // side: wait for it (the watchdog bounds the wait) rather than refuse.
      if (state.turn?.cancelled) await state.turn.ended
      // A turn Codex started by itself that this message was sent before the
      // chat had taken up: the message joins it, since Codex lands a
      // `turn/start` in the turn it is running, and this turn carries the rest
      // of its events.
      if (state.turn?.selfStarted) finish(state)
      if (state.turn) throw new Error(copy.main.providers.codexConversationProvider.codexIsAlreadyRunningA)
      if (input.mode === 'plan')
        throw new Error(copy.main.providers.codexConversationProvider.thisCodexConnectionDoesNot)
      const compact = codexCompactRequest(input.message, input.attachments?.length ?? 0)
      const goal = compact ? null : codexGoalRequest(input.message, input.attachments?.length ?? 0)
      const turn = newTurn(input.turnId, input.message, { compact: compact !== null, goal: goal !== null })
      const queue = turn.queue
      state.turn = turn
      emit(state, 'turn_started')
      const abort = () => {
        void interrupt(state).catch((error: unknown) =>
          finish(
            state,
            error instanceof Error
              ? error.message
              : copy.main.providers.codexConversationProvider.couldNotInterruptCodex,
          ),
        )
      }
      input.signal?.addEventListener('abort', abort, { once: true })
      void (async () => {
        try {
          if (compact === 'refuse')
            return finish(state, copy.main.providers.codexConversationProvider.sendCompactOnItsOwn, false, true)
          if (goal?.action === 'refuse') return finish(state, goal.message, false, true)
          // A thread that has not had a turn yet has nothing to summarise; a
          // fork's has the turns it was forked with.
          if (compact && !state.threadId && !state.forkFrom && !state.history.length)
            return finish(state, copy.main.providers.codexConversationProvider.thereIsNoConversationTo, false, true)
          // Capture before starting the autonomous turn, not after an edit notification.
          // not-copy: the name of a tool, which the hook compares as it does the CLIs' own tool names.
          await state.input.onBeforeTool?.('Edit')
          if (state.resetPolicy) restartForPolicy(state)
          followExtensionServers(state)
          await ensureConnected(state)
          if (state.closed || !state.turn || state.turn.cancelled || input.signal?.aborted) {
            finish(state, undefined, true)
            return
          }
          // Compaction is a turn of its own on Codex's side: `turn/started`,
          // a `contextCompaction` item and `turn/completed` arrive as for any
          // turn and close this one. Sent as text it would only reach the
          // model as a message to answer.
          if (compact) {
            await state.transport!.request('thread/compact/start', { threadId: state.threadId })
            if (state.turn?.cancelled || input.signal?.aborted) await interrupt(state)
            return
          }
          if (goal) return await runGoal(state, turn, goal)
          // Ask can inspect, never escalate an attempted write through approval.
          // This turn-only sandbox also overrides a remembered bypass preset.
          const policy: ReturnType<typeof codexPermissionPolicy> =
            input.mode === 'ask'
              ? { approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false } }
              : codexPermissionPolicy(state.input.permissionPreset, state.input.permissionMode)
          // The Ask override stays with the thread like any other. A session
          // whose own preset sends none (`none`) would keep it on every turn
          // after, read-only; the next turn restarts so the thread resumes
          // without it, as leaving an override for `none` does.
          if (input.mode === 'ask' && !codexPermissionPolicy(state.input.permissionPreset).approvalPolicy)
            state.resetPolicy = true
          const seeding = state.replayHistory
          const skills = await mentionedSkills(state, input.message)
          const effort = input.reasoningEffort || (state.threadEffort !== state.ownEffort ? state.ownEffort : undefined)
          const result = await requestWithPolicy(state, 'turn/start', {
            threadId: state.threadId,
            ...(input.modelId !== CONVERSATION_DEFAULT_MODEL_ID ? { model: input.modelId } : {}),
            ...(effort ? { effort } : {}),
            ...codexTurnTier(state, input.fast),
            // Codex sends its thinking only when it is asked to summarise it,
            // and its own default is not to. A turn's choice stays with the
            // thread, and `auto` is what its terminal shows.
            ...(state.ownReasoningSummary ? {} : { summary: 'auto' }),
            input: codexUserInput(withReplayedHistory(state, input.message), skills, input.attachments),
            ...(policy.approvalPolicy
              ? {
                  approvalPolicy: policy.approvalPolicy,
                  approvalsReviewer: policy.approvalsReviewer,
                  sandboxPolicy: policy.sandboxPolicy,
                }
              : {}),
          })
          if (state.turn) state.turn.nativeId = text(record(result.turn).id) || state.turn.nativeId
          if (effort) state.threadEffort = effort
          if (input.fast !== undefined || !state.ownServiceTier) state.threadFast = input.fast === true
          // Codex has the conversation now; until here a failed start owes it
          // to the next message, after a restart too (`historySeeded`).
          if (seeding) {
            state.replayHistory = false
            emit(state, 'session_updated', { historySeeded: true })
          }
          if (state.turn?.cancelled || input.signal?.aborted) await interrupt(state)
        } catch (error) {
          const failure =
            error instanceof Error
              ? error.message
              : copy.main.providers.codexConversationProvider.codexCouldNotStartThis
          if (!isCodexConfigLoadFailure(failure))
            return finish(state, failure, false, false, agentFailureOf(error), isManagedPermissionRefusal(failure))
          const explained = await explainFailure(state, failure)
          if (state.turn === turn) finish(state, explained.message, false, false, explained.kind)
        }
      })()
      try {
        yield* queue
      } finally {
        input.signal?.removeEventListener('abort', abort)
        if (state.draining === turn) drained(state)
      }
    },
    // A message for the turn that is running (`turn/steer`): Codex reads it at
    // its next step, which it takes at once when it is only waiting. The turn
    // goes on as the same one, so its events and its end stay where they are.
    // One that Codex cannot take waits in the composer's queue, as any refused
    // steer does: the turn has ended, it is a compaction or a goal request
    // that Codex has not started on, or the message is itself one of those.
    async steer(input: MockAdapterSteerInput): Promise<ConversationProviderSteerResult> {
      const refused = {
        ok: false as const,
        message: copy.main.providers.codexConversationProvider.codexCannotTakeThisNow,
      }
      const state = sessions.get(input.sessionId)
      const turn = state?.turn
      const steerable = () =>
        Boolean(
          state?.transport &&
          turn?.nativeId &&
          state.turn === turn &&
          turn.id === input.turnId &&
          !turn.cancelled &&
          !turn.compact,
        )
      const images = input.attachments?.length ?? 0
      if (!state || !turn || !steerable()) return refused
      if (codexCompactRequest(input.message, images) || codexGoalRequest(input.message, images)) return refused
      const skills = await mentionedSkills(state, input.message)
      if (!steerable()) return refused
      try {
        await state.transport!.request('turn/steer', {
          threadId: state.threadId,
          expectedTurnId: turn.nativeId,
          input: codexUserInput(input.message, skills, input.attachments),
        })
      } catch (error) {
        return error instanceof Error ? { ok: false, message: error.message } : refused
      }
      turn.message = turn.message ? `${turn.message}\n\n${input.message}` : input.message
      state.lastActivityAt = Date.now()
      return { ok: true }
    },
    resolveApproval(input) {
      const state = sessions.get(input.sessionId),
        pending = state?.pending.get(input.requestId)
      if (!state || !pending || !state.transport)
        throw new Error(copy.main.providers.codexConversationProvider.thisCodexApprovalIsNo)
      state.pending.delete(input.requestId)
      if (!pending.asked) state.transport.respond(pending.rpcId, answerTo(pending, input.approved, input.answers))
      emit(state, 'approval_resolved', {
        requestId: input.requestId,
        approved: input.approved,
        ...(input.answers ? { answers: input.answers } : {}),
      })
      // A question that is asked again keeps its turn, so its asker settles it.
      if (pending.asked) pending.asked(input.approved ? (input.answers ?? {}) : null)
      else settleCards(state)
      return []
    },
    // The commands that run on without a turn, a subagent's too. Each reports
    // its own end, which is what takes it off the list.
    async stopBackgroundTasks(sessionId) {
      const state = sessions.get(sessionId)
      const commands = state ? backgroundCommands(state) : []
      if (!state?.transport || !commands.length) return false
      state.lastActivityAt = Date.now()
      await stopCommands(state, state.transport, commands)
      return true
    },
    // One subagent, by the step that started it: its own thread's turn is
    // interrupted, which ends its lane, and the commands it leaves running
    // are stopped behind it. The chat's turn and its other agents go on.
    async stopSubagent(sessionId, toolUseId) {
      const state = sessions.get(sessionId)
      const [threadId, child] =
        Array.from(state?.children ?? []).find(([, candidate]) => candidate.toolUseId === toolUseId) ?? []
      if (!state?.transport || !child?.turnId || child.done) return false
      state.lastActivityAt = Date.now()
      child.stopping = true
      try {
        await state.transport.request('turn/interrupt', { threadId, turnId: child.turnId })
        return true
      } catch {
        child.stopping = false
        return false
      }
    },
    async interrupt(input) {
      const state = sessions.get(input.sessionId)
      const turn = state?.turn
      if (!state || !turn) return []
      try {
        await interrupt(state)
      } catch (error) {
        // The watchdog already ended the turn and closed the app-server, which
        // is what rejected the request: the stop has happened.
        if (state.turn === turn) throw error
      }
      // Codex answering the request has only taken the stop: the turn runs on
      // until its `turn/completed`, and a patch it was applying can still land
      // before then. Returning only once the turn has ended (or the watchdog
      // has given up on it) lets the runtime end the turn, and capture its
      // files, after the last change Codex made.
      await turn.ended
      return []
    },
    stopSession(input) {
      const state = sessions.get(input.sessionId)
      if (!state) return []
      state.closed = true
      endWork(state, copy.main.providers.codexConversationProvider.theAgentStoppedWhenIts2)
      finish(state, undefined, true)
      state.transport?.close()
      sessions.delete(input.sessionId)
      return [event(state, 'session_closed')]
    },
    // Every preset but `none` rides the next `turn/start` (codexPermissionPolicy),
    // so a change needs no restart and is accepted mid-turn as well: the turn
    // already running keeps the policy it started with, and the runtime answers
    // what it still asks by the new mode. A turn's override stays with the
    // thread for the turns after it, though, so omitting one cannot take a
    // thread back to Codex's configured default. Moving to `none` is therefore
    // a reconnect: the app-server is closed, and the next turn resumes the
    // thread with no override (ensureConnected), the way it would after the
    // idle reaper. Mid-turn that waits for the next message.
    async setPermissionPreset(input) {
      const state = sessions.get(input.sessionId)
      if (!state)
        return { ok: false, message: copy.main.providers.codexConversationProvider.codexConversationIsNotActive }
      const previous = state.input.permissionPreset ?? 'none'
      state.input = { ...state.input, permissionPreset: input.permissionPreset, permissionMode: input.permissionMode }
      if (input.permissionPreset === 'none' && previous !== 'none') state.resetPolicy = true
      else if (input.permissionPreset !== 'none') state.resetPolicy = false
      if (state.turn)
        return { ok: true, notice: copy.main.providers.codexConversationProvider.codexTakesTheNewPermissions }
      if (state.resetPolicy) restartForPolicy(state)
      return { ok: true }
    },
    // Codex reloads every server from its config on a reconnect; switching
    // one on or off is its `config.toml`'s, not a running thread's.
    async mcpServerAction(input) {
      const state = sessions.get(input.sessionId)
      if (!state)
        return { ok: false, message: copy.main.providers.codexConversationProvider.codexConversationIsNotActive }
      try {
        await ensureConnected(state)
        const transport = state.transport
        if (!transport)
          return { ok: false, message: copy.main.providers.codexConversationProvider.codexIsNotRunningFor }
        if (input.action === 'reconnect') await transport.request('config/mcpServer/reload', undefined)
        else if (input.action === 'sign-in') {
          const answer = record(
            await transport.request('mcpServer/oauth/login', {
              name: input.serverId,
              ...(state.threadId ? { threadId: state.threadId } : {}),
            }),
          )
          const signedIn = watchSignIn(state, input.serverId)
          const authUrl = text(answer.authorizationUrl)
          return { ok: true, signedIn, ...(/^https?:\/\//u.test(authUrl) ? { authUrl } : {}) }
        } else return { ok: false, message: copy.main.providers.codexConversationProvider.codexSwitchesItsMCPServers }
      } catch (error) {
        return {
          ok: false,
          message:
            error instanceof Error ? error.message : copy.main.providers.codexConversationProvider.codexRefusedThat,
        }
      }
      await refreshMcpServers(state)
      return { ok: true }
    },
    // The folder needs no grant (Codex reads outside the workspace), and the
    // message says where it is. MCP servers ride the app-server's command
    // line, so a change of those restarts it before the next turn.
    setKnowledgeBase(sessionId, next) {
      const state = sessions.get(sessionId)
      if (!state) return
      const serversChanged = JSON.stringify(state.input.mcpServers ?? []) !== JSON.stringify(next.mcpServers ?? [])
      state.input = { ...state.input, knowledgeBase: next.knowledgeBase, mcpServers: next.mcpServers }
      if (serversChanged) state.resetPolicy = true
    },
    // Codex takes the model on every `turn/start`, and the runtime hands each
    // turn the session's current model, so a switch needs no reconnect: it is
    // recorded here for a thread resume and simply rides the next turn. The
    // turn already running keeps the model it started with.
    async setModel(input) {
      const state = sessions.get(input.sessionId)
      if (!state)
        return { ok: false, message: copy.main.providers.codexConversationProvider.codexConversationIsNotActive }
      state.input = { ...state.input, modelId: input.nextModelId }
      return state.turn
        ? {
            ok: true,
            notice: copy.main.providers.codexConversationProvider.theNewModelStartsWith,
          }
        : { ok: true }
    },
    listLiveSessions: () =>
      [...sessions.values()].map((state) => ({
        sessionId: state.input.sessionId,
        workspaceId: state.input.workspaceId,
        agentId: state.input.agentId,
        workspaceRoot: state.input.workspaceRoot ?? '',
        providerSessionId: state.threadId,
        hasChildProcess: state.transport?.pid != null,
        childPid: state.transport?.pid ?? null,
        turnActive: Boolean(state.turn),
        pendingApproval: state.pending.size > 0,
        lastActivityAt: state.lastActivityAt,
        spawnedAt: state.spawnedAt,
      })),
    // A running turn keeps its process, except one already stopped: Settle
    // and Snooze interrupt and then dispose straight away, before Codex has
    // confirmed the interrupt, and the process has nothing left to do. A
    // subagent still working lives in this process too, as does a background
    // command, and keeps it from the idle sweep; `force` (Settle, Snooze) ends
    // it with the process.
    disposeChildProcess(sessionId, options) {
      const state = sessions.get(sessionId)
      if (!state?.transport) return false
      if (
        !options?.force &&
        ((state.turn && !state.turn.cancelled) ||
          [...state.children.values()].some((child) => !child.done) ||
          backgroundCommands(state).length > 0)
      )
        return false
      abandonTurn(state)
      return true
    },
    disposeAll() {
      for (const state of sessions.values()) {
        state.closed = true
        finish(state, undefined, true)
        state.transport?.close()
      }
      sessions.clear()
    },
  }
}

// The first message to a thread that replaced a lost one, or that starts a
// fork Codex could not branch, carries the conversation so far, which is the
// only context the new thread gets.
function withReplayedHistory(state: Session, message: string): string {
  if (!state.replayHistory) return message
  // not-copy: This replays the conversation so far to the agent as part of its input.
  const prior = [
    ...(state.input.fallbackHistory ?? []).map((entry) => `${entry.role}: ${entry.content}`),
    // A turn Codex started by itself, toward its goal, had no message.
    ...state.history.map((turn) =>
      turn.user ? `User: ${turn.user}\nAssistant: ${turn.assistant}` : `Assistant: ${turn.assistant}`,
    ),
  ].join('\n\n')
  // not-copy: This replays the conversation so far to the agent as part of its input.
  return prior ? `Previous conversation:\n${prior}\n\nUser: ${message}` : message
}

// A message as Codex takes it, at the start of a turn or during one.
function codexUserInput(
  message: string,
  skills: ReturnType<typeof codexSkillInputs>,
  attachments: MockAdapterTurnInput['attachments'],
): RecordValue[] {
  return [
    { type: 'text', text: message, text_elements: [] },
    ...skills,
    ...(attachments ?? []).map((attachment) => ({
      type: 'image',
      url: `data:${attachment.mediaType};base64,${attachment.dataBase64}`,
    })),
  ]
}

// The executable could not be started from where it was found: look it up
// again on the next start.
function forgetExecutable(cli: 'codex') {
  void import('../cli-runtime-install').then(({ invalidateCliExecutable }) => invalidateCliExecutable(cli))
}
async function resolveExecutable(input: Pick<MockAdapterSessionInput, 'cliRuntimes'>): Promise<string> {
  const { resolveCliExecutable } = await import('../cli-runtime-install')
  const runtime = input.cliRuntimes?.codex
  const found = await resolveCliExecutable('codex', runtime)
  if (!found.path) {
    throw new AgentFailureError(copy.main.providers.codexConversationProvider.codexCLIIsNotInstalled, {
      kind: 'cli_missing',
      retryable: false,
      cli: 'codex',
    })
  }
  return found.path
}

// Auth that would take a chat's Codex off the person's login.
const CODEX_STRIPPED_AUTH_ENV_KEYS = [
  'OPENAI_API_KEY',
  'CODEX_API_KEY',
  'OPENAI_BASE_URL',
  'OPENAI_ORG_ID',
  'OPENAI_PROJECT_ID',
] as const

async function buildEnv(input: MockAdapterSessionInput): Promise<NodeJS.ProcessEnv> {
  const { getTerminalEnv, applyAgentIdentityEnv } = await import('../terminal-launch')
  return withCodexConfigDir(
    codexChildEnv(
      applyAgentIdentityEnv(getTerminalEnv(), { workspaceId: input.workspaceId, agentId: input.agentId }),
      input,
    ),
    chatAgentSetup(input),
  )
}

/**
 * The environment with `CODEX_HOME` on Codex's folder in BuildDog's own setup,
 * which is made if it is not there. None in global mode: `setup` is a chat's
 * own, else this machine's.
 */
function withCodexConfigDir(env: NodeJS.ProcessEnv, setup: AgentSetupMode = machineAgentSetup()): NodeJS.ProcessEnv {
  return { ...env, ...prepareAgentConfigLaunchEnv('codex', localAgentConfigContext(homedir(), env, setup)) }
}

/** The environment a conversation's Codex child starts with. Conversations
 * are subscription-authenticated by contract, the rule the Claude provider
 * enforces too: an inherited OpenAI key would silently bill API usage instead
 * of the person's Codex login, and headless chat has no CLI chrome to say so. */
export function codexChildEnv(env: NodeJS.ProcessEnv, input: Pick<MockAdapterSessionInput, 'sessionId'>) {
  const next = { ...env }
  for (const key of [...CODEX_STRIPPED_AUTH_ENV_KEYS, 'ELECTRON_RUN_AS_NODE']) delete next[key]
  next.BUILDDOG_CONVERSATION_SESSION_ID = input.sessionId
  return next
}

/**
 * Codex's `/` menu for a folder before any chat there has started, published
 * for the composer. A short-lived app-server is asked only for its skills and
 * closed: it opens no thread and needs no sign-in, so it leaves nothing behind
 * and costs no model call.
 */
export async function probeCodexConversationCommands(
  input: CodexQuestion,
  options: CodexQuestionOptions = {},
): Promise<ConversationCommand[]> {
  return askCodex(input, options, async (transport) => {
    const commands = codexConversationCommands(await transport.request('skills/list', { cwds: [input.cwd] }), input.cwd)
    publishConversationCommands({ cli: 'codex', cwd: input.cwd, commands })
    return commands
  })
}

type CodexQuestion = { cwd: string; cliRuntimes?: ConversationCliRuntimeOverrides }
type CodexQuestionOptions = {
  resolveExecutable?: (input: Pick<MockAdapterSessionInput, 'cliRuntimes'>) => Promise<string>
  buildEnv?: () => Promise<NodeJS.ProcessEnv>
  createTransport?: (options: CodexRpcOptions) => CodexRpcTransport
}

/** One question to an app-server started for it and then closed. It opens no thread, so no turn can run. */
export async function askCodex<T>(
  input: CodexQuestion,
  options: CodexQuestionOptions,
  ask: (transport: CodexRpcTransport) => Promise<T>,
): Promise<T> {
  const refused = agentPolicyRefusal('codex')
  if (refused) throw new Error(refused)
  const command = await (options.resolveExecutable ?? resolveExecutable)(input)
  const env = withPolicyAgentEnv(
    'codex',
    (await options.buildEnv?.()) ??
      (await (async () => {
        const { getTerminalEnv } = await import('../terminal-launch')
        const next = codexChildEnv(getTerminalEnv(), { sessionId: '' })
        delete next.BUILDDOG_CONVERSATION_SESSION_ID
        return withCodexConfigDir(next)
      })()),
  )
  const envFileRefused = codexEnvFileRefusal(codexFolder(env))
  if (envFileRefused) throw new Error(envFileRefused)
  const transport = (options.createTransport ?? createCodexRpcTransport)({
    command,
    cwd: input.cwd,
    env,
    args: codexAppServerArgs(env.BUILDDOG_CODEX_APP_SERVER_ARGS),
    onMessage: () => undefined,
    onClose: () => undefined,
    timeoutMs: 15_000,
  })
  try {
    await transport.request('initialize', CODEX_INITIALIZE)
    transport.notify('initialized', {})
    return await ask(transport)
  } finally {
    transport.close()
  }
}

/** The configuration that Codex runs a folder with, or null when Codex cannot say. */
async function codexConfig(
  transport: Pick<CodexRpcTransport, 'request'>,
  cwd: string | undefined,
): Promise<RecordValue | null> {
  try {
    return record(record(await transport.request('config/read', { ...(cwd ? { cwd } : {}) })).config)
  } catch {
    return null
  }
}

/** Codex's name for its faster speed. A newer one answers it as `priority`, and takes both. */
const CODEX_FAST_TIER = 'fast'

/**
 * The speed a turn asks for. The standard one is named (`null`) wherever the
 * chat's model has a faster one, so that the chat runs at what its switch
 * shows. A model that has none is asked for nothing, unless the thread is still
 * on the faster speed that an earlier model had.
 */
export function codexTurnTier(
  state: { threadFast?: boolean; ownServiceTier?: boolean },
  fast: boolean | undefined,
): { serviceTier?: string | null } {
  if (fast === true) return { serviceTier: CODEX_FAST_TIER }
  if (fast === false || (state.threadFast && !state.ownServiceTier)) return { serviceTier: null }
  return {}
}

/**
 * Studio's lines, as the thread's developer instructions (taken by
 * `thread/start`, `thread/resume` and `thread/fork` alike): how to show a
 * chart in the chat, which every thread is told, and the worktree line, for
 * a chat that can lease. A thread's own replace the `developer_instructions`
 * the person set in their config rather than adding to them, so theirs are
 * read first and kept ahead of Studio's. A Codex that cannot say what they
 * are is given nothing, rather than having them overwritten.
 */
function codexDeveloperInstructions(
  config: RecordValue | null,
  leasesWorktrees: boolean,
  // Whether the agent has BuildDog's tools, and so draws surfaces in its chat.
  drawsSurfaces: boolean,
  // The project's knowledge base, in one line. Its folder needs no grant:
  // Codex's sandbox reads outside the workspace by default.
  knowledgeLine?: string,
): { developerInstructions?: string } {
  if (!config) return {}
  const line = [
    leasesWorktrees ? worktreeLeaseInstruction(GATEWAY_WORKTREE_LEASE_TOOLS) : '',
    VISUALS_INSTRUCTION,
    drawsSurfaces ? SURFACES_INSTRUCTION : '',
    knowledgeLine ?? '',
  ]
    .filter(Boolean)
    .join('\n\n')
  const own = text(config.developer_instructions).trim()
  return { developerInstructions: own ? `${own}\n\n${line}` : line }
}

/**
 * Codex's answer to `thread/fork` says the point cannot be branched at all: the
 * thread is gone, or it has no such turn to fork through (or that turn cannot
 * be the end of a fork). Anything else, a busy thread or a rate limit, may
 * pass, and keeps the point for the next message.
 */
function isUnusableForkPoint(error: unknown): boolean {
  return (
    isMissingThreadError(error) ||
    (error instanceof CodexRpcError &&
      /turn/i.test(error.message) &&
      /not found|unknown|invalid|no such|in progress/i.test(error.message))
  )
}

/** Codex's answer to `thread/resume` says the thread does not exist, rather than that it cannot be used right now. */
function isMissingThreadError(error: unknown): boolean {
  return (
    error instanceof CodexRpcError &&
    /not found|no rollout|no such thread|unknown thread|invalid thread id|does not exist/i.test(error.message)
  )
}

/**
 * Codex's answer to a request it has no method for: a Codex from before goals
 * names the request as an unknown variant of the ones it knows.
 */
function isUnknownMethodError(error: unknown): boolean {
  return error instanceof CodexRpcError && /unknown variant|method not found|unknown method/i.test(error.message)
}

// A goal's state as a line of a turn says it.
const CODEX_GOAL_STATUS_WORDS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(CONVERSATION_GOAL_STATUS_WORDS).map(([status, word]) => [status, word.toLowerCase()]),
)

// What the turn says when Codex moves the goal on by itself.
const CODEX_GOAL_STATUS_NOTES: Readonly<Partial<Record<ConversationGoalStatus, string>>> = {
  complete: copy.main.providers.codexConversationProvider.codexMetTheGoalAnd,
  blocked: copy.main.providers.codexConversationProvider.codexIsBlockedOnThe,
  usageLimited: copy.main.providers.codexConversationProvider.codexPausedTheGoalAt,
  budgetLimited: copy.main.providers.codexConversationProvider.codexStoppedAtTheGoals,
}

/** The commands of a thread that run on without a turn, by the step that started each. */
async function backgroundTerminals(
  transport: Pick<CodexRpcTransport, 'request'>,
  threadId: string,
): Promise<Map<string, { processId: string; command: string }>> {
  const found = new Map<string, { processId: string; command: string }>()
  let cursor: unknown
  do {
    const page = record(
      await transport.request('thread/backgroundTerminals/list', { threadId, ...(cursor ? { cursor } : {}) }),
    )
    for (const terminal of Array.isArray(page.data) ? page.data.map(record) : [])
      if (text(terminal.itemId) && text(terminal.processId))
        found.set(text(terminal.itemId), { processId: text(terminal.processId), command: text(terminal.command) })
    cursor = page.nextCursor
  } while (cursor)
  return found
}

/** Codex's answer to `thread/resume` for a thread that was archived ("session … is archived"). */
function isArchivedThreadError(error: unknown): boolean {
  return error instanceof CodexRpcError && /\bis archived\b/i.test(error.message)
}

/**
 * What approving an `mcpServer/elicitation/request` answers, or null when
 * approval cannot answer it. A form is sent back filled with each field's
 * default, which is all a card with Allow and Deny can choose; a field without
 * one is the person's to fill in. A URL is for the person to open and finish
 * elsewhere, which an approval does not do.
 */
function codexElicitationAccept(params: RecordValue): RecordValue | null {
  if (params.mode === 'url') return null
  const schema = record(params.requestedSchema)
  const properties = record(schema.properties)
  const content: RecordValue = {}
  for (const [key, field] of Object.entries(properties)) {
    const fallback = record(field).default
    if (fallback === undefined || fallback === null) return null
    content[key] = fallback
  }
  const required = Array.isArray(schema.required) ? schema.required : []
  if (required.some((key) => typeof key !== 'string' || !Object.hasOwn(content, key))) return null
  return { action: 'accept', content }
}

// A subagent's name from its path in the agent tree (`/root/reviewer`).
function agentName(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? copy.main.providers.codexConversationProvider.codexAgent
}

// The first line of a spawn prompt, short enough for a lane's title.
function summarize(prompt: string): string {
  const line = prompt.trim().split('\n')[0] ?? ''
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}

/** Writes a picture Codex generated but did not save, beside the app's other conversation data. */
async function saveGeneratedImage(input: { sessionId: string; itemId: string; base64: string }): Promise<string> {
  const safe = (value: string) => value.replace(/[^\w.-]/g, '_')
  const bytes = Buffer.from(input.base64, 'base64')
  const dir = join(studioPlatform().paths.dataDir(), 'conversation-images', safe(input.sessionId))
  await mkdir(dir, { recursive: true })
  const file = join(dir, `${safe(input.itemId)}.${imageExtension(bytes)}`)
  await writeFile(file, bytes)
  return file
}

function imageExtension(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg'
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP')
    return 'webp'
  return 'png'
}

// A server's tools as Codex lists them, keyed by name, each with the MCP
// annotations its server declared (`readOnlyHint`, `destructiveHint`). A
// destructive hint counts only where the server set it: MCP reads a missing
// one as "may be destructive", which would mark nearly every tool.
export function codexMcpTools(tools: RecordValue): Array<{
  name: string
  description: string
  readOnly: boolean
  destructive: boolean
}> {
  return Object.entries(tools).map(([key, value]) => {
    const tool = record(value)
    const hints = record(tool.annotations)
    return {
      name: text(tool.name) || key,
      description: text(tool.description),
      readOnly: hints.readOnlyHint === true,
      destructive: hints.destructiveHint === true,
    }
  })
}

/** A server in Codex's status list, as the picker says its connection; null for one not started. */
function codexServerStatus(runtime: string, auth: string): AgentMcpServerStatus | null {
  if (runtime === 'connected') return 'connected'
  if (runtime === 'authenticationRequired' || auth === 'notLoggedIn') return 'needs-auth'
  if (runtime === 'failed') return 'failed'
  if (runtime === 'starting') return 'pending'
  return null
}

/** Codex's startup states, as the picker says a server's connection. */
const CODEX_MCP_STATUS: Readonly<Record<string, AgentMcpServerStatus>> = {
  starting: 'pending',
  ready: 'connected',
  failed: 'failed',
}

/**
 * The server handed to Codex that it could not put together with one of
 * another kind under the same name, from its words for it (codex-cli 0.179.0:
 * "url is not supported for stdio\nin `mcp_servers.notes`"); null for any other
 * failure, and for a server that is only the person's own.
 */
export function clashingMcpServer(message: string, handed: readonly string[]): string | null {
  const id = / is not supported for (?:stdio|streamable_http)\s+in `mcp_servers\.([^`]+)`/.exec(message)?.[1]
  if (!id) return null
  return handed.find((server) => id === server || id.replace(/^"|"$/g, '') === server) ?? null
}

/**
 * A session's MCP servers as `-c mcp_servers.<id>=<table>` overrides for the
 * app-server, each an inline TOML table with the fields the person's own
 * `config.toml` would carry (mcp-config-service.ts writes the same ones).
 * Codex reads an override's key as a dotted path, so an id with a dot in it
 * cannot be named and refuses the start.
 *
 * With them, what does not belong on a command line:
 * `env` for the app-server's environment, and `config`, the values of the
 * servers for `thread/start`, `thread/resume` and `thread/fork`, which merge it
 * over the overrides (codex-cli 0.179.0).
 */
export function codexMcpServerArgs(
  servers: readonly ConversationMcpServer[],
  base: Readonly<Record<string, string | undefined>>,
  /** Servers whose env stays in their table: an installed extension's (codex-mcp-overrides.ts). */
  inlineEnvIds: ReadonlySet<string> = new Set(),
): { args: string[]; env: Record<string, string>; config: Record<string, Record<string, string>> } {
  const carrier = codexMcpEnv(base)
  const config: Record<string, Record<string, string>> = {}
  const args = servers.flatMap((server) => {
    if (server.id.includes('.') || !server.id.trim()) {
      throw new Error(
        copy.main.providers.codexConversationProvider.codexCannotBeGivenThe(server.name || server.id, server.id),
      )
    }
    const inlineEnv = inlineEnvIds.has(server.id)
    let shown = server
    if (server.id !== STUDIO_MCP_SERVER_ID && !inlineEnv) {
      const { env = {}, headers = {}, ...rest } = server
      shown = rest
      // A named bearer token stands in for an Authorization header, as in the override's own fields.
      const sent = Object.entries(headers).filter(
        ([name]) => !(server.envVarNames?.length && name.toLowerCase() === 'authorization'),
      )
      if (server.transport === 'stdio' && Object.keys(env).length > 0) config[`mcp_servers.${server.id}.env`] = env
      if (server.transport !== 'stdio' && sent.length > 0)
        config[`mcp_servers.${server.id}.http_headers`] = Object.fromEntries(sent)
    }
    return ['-c', `mcp_servers.${server.id}=${tomlInlineTable(codexMcpServerFields(shown, carrier, { inlineEnv }))}`]
  })
  return { args, env: carrier.env, config }
}

/**
 * What kind of failure a Codex turn ended in, from the `codexErrorInfo` code
 * Codex puts on a turn's error. Null for a code that says nothing a person
 * can act on (the message stays the detail). Exported for its tests.
 */
export function codexTurnFailure(error: unknown, usageLimited = false): AgentFailure | null {
  const cli = 'codex'
  if (usageLimited) return { kind: 'usage_limit', retryable: false, cli }
  const info = record(error).codexErrorInfo
  const code = typeof info === 'string' ? info : info && typeof info === 'object' ? Object.keys(info)[0] : undefined
  // A Codex that was never signed in reports the service's 401 as a connection
  // that failed (`{"httpConnectionFailed":{"httpStatusCode":401}}`), and not
  // as `unauthorized`: it is the sign-in that is missing, not the network.
  if (code && record(record(info)[code]).httpStatusCode === 401) return { kind: 'auth_expired', retryable: false, cli }
  switch (code) {
    case 'usageLimitExceeded':
      return { kind: 'usage_limit', retryable: false, cli }
    case 'contextWindowExceeded':
      return { kind: 'context_full', retryable: false, cli }
    case 'rateLimitExceeded':
      return { kind: 'rate_limited', retryable: true, cli }
    case 'serverOverloaded':
    case 'internalServerError':
    // The flex tier and the policy checks are out of capacity for a moment.
    case 'flexUnavailable':
    case 'policyCapacityUnavailable':
      return { kind: 'overloaded', retryable: true, cli }
    case 'unauthorized':
      return { kind: 'auth_expired', retryable: false, cli }
    // A spending cap on the key, the project, the organisation or the session,
    // and a request that an inference hook turned down: the account refused
    // it, and whoever manages the account is the one who can change that.
    // Codex's own words stay the detail. A request that a content policy
    // refused (cyber, bio, misalignment) has no kind: asking the account's
    // manager does not change what was asked, so Codex's words are all.
    case 'apiKeySpendLimitExceeded':
    case 'projectSpendLimitExceeded':
    case 'organizationSpendLimitExceeded':
    case 'sessionBudgetExceeded':
    case 'inferenceHookDenied':
      return { kind: 'access_refused', retryable: false, cli }
    case 'modelNotFound':
      return { kind: 'model_unavailable', retryable: false, cli }
    case 'httpConnectionFailed':
    case 'responseStreamConnectionFailed':
    case 'responseStreamDisconnected':
    case 'responseTooManyFailedAttempts':
      return { kind: 'unreachable', retryable: true, cli }
    default:
      return null
  }
}
