import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { agentPolicyRefusal, policyAsksFirst, withPolicyAgentEnv } from '../agent-policy'
import { grokChatRefusal } from '../grok-cap'
import { localOpencodeSetup, opencodeUnderCap } from '../opencode-cap'
import { randomUUID } from 'node:crypto'
import { Readable, Writable } from 'node:stream'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { localAgentConfigContext, prepareAgentConfigLaunchEnv } from '../../server/platform/agent-config-dirs'
import { chatAgentSetup, machineAgentSetup } from '../../server/platform/agent-setup-mode'
import type { AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import { CONTAINER_MARKER } from '../environments/container/container-logins'
import { terminateCliChild } from './cli-child-process'
import {
  acpDiffs,
  acpRequestedToolCall,
  mergeAcpToolCall,
  readAntigravityToolCall,
  readCursorToolCall,
  withAcpDiffs,
  withLocatedFile,
  withRequestedAcpDiffs,
  type AcpToolCall,
  type AcpToolReading,
} from './acp-tool-calls'
import { AgentFailureError } from './agent-failure-error'
import type { AgentFailure } from '../../../packages/conversation-protocol/src/failure'
import type { OfferedSignIn } from './custom-agent-profile'
import { answerAcpForm, distinctNames } from './acp-questions'
import { grokContextUsed, grokContextWindow, grokTurnUsage, readGrokToolCall } from './grok-messages'
import {
  openOpencodeSideChannel,
  type AcpSideChannel,
  type AcpSideChannelHandlers,
  type AcpSideChannelLaunch,
} from './opencode-side-channel'
import { createAcpModelMemory, type AcpModelMemory } from './acp-model-memory'
import {
  acpErrorFailure,
  acpErrorText,
  acpRetryReason,
  withoutValues,
  type CleanText,
  acpSignInRequired,
  acpUnfinishedReply,
  cursorReplyFailure,
  isMissingSessionError,
  type AcpReplyFailure,
} from './acp-failures'
import { copy } from '../../shared/copy'
import { STUDIO_MCP_SERVER_ID } from '../../shared/product-identity'
import { SHORT_TOOL_LIST_ENV } from '../../shared/studio-env'
import { cliProbeEnv } from '../cli-probe-env'
import { mergeJsonEnvValue } from '../json-env-value'
import { PushStream } from './push-stream'
import { isRecord } from '../../shared/records'
import { cliHostSpawn, localLaunchToken, spawnCliHostChild, type CliChannelToken } from './cli-host-child'
import { isStudioGatewayName, studioGatewayForChat, type StudioMcpServerResolver } from './studio-gateway-entry'
import { inferConversationToolKind } from '../../shared/conversation/toolKind'
import { publishConversationCommands } from '../conversation-commands/registry'
import { publishMcpServerStatus } from '../mcp-server-status/registry'
import { handedExtensionServers } from './extension-mcp-servers'
import { acpConversationCommands } from '../conversation-commands/acp'
import { leadingCommandFor } from '../conversation-commands/leading-command'
import type { ConversationCommand } from '../../shared/conversation/commands'
import { conversationPermissionPresetRefusals } from '../../shared/conversation-harness'
import { isLooserCliPermissionPreset } from '../../shared/cli-permission-preset'
import { compareSemver } from '../../shared/semver'
import type {
  CancelNotification,
  ForkSessionRequest,
  ClientCapabilities,
  CreateElicitationRequest,
  CreateElicitationResponse,
  InitializeRequest,
  InitializeResponse,
  LoadSessionRequest,
  McpCapabilities,
  McpServer,
  NewSessionRequest,
  PromptRequest,
  PromptResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  ResumeSessionRequest,
  SessionNotification,
  SessionUpdate,
  SetSessionConfigOptionRequest,
  SetSessionModeRequest,
  Stream,
  ToolKind,
} from '@agentclientprotocol/sdk/unstable'
import type {
  ConversationCapabilities,
  ConversationCliRuntimeOverrides,
  ConversationEvent,
  ConversationMcpServer,
  ConversationPermissionPreset,
  ConversationQuestion,
  ConversationToolKind,
} from '../../shared/conversation-runtime'
import { turnUsageOf } from '../../shared/conversation/turn-usage'
import {
  CONVERSATION_MAX_MODEL_OPTIONS,
  isConversationReasoningEffortId,
  type ConversationWireModelOption,
} from '../../../packages/conversation-protocol/src/public'
import type {
  ConversationProviderAdapter,
  MockAdapterSessionInput,
  MockAdapterTurnInput,
} from './conversation-provider-adapter'
import { cliStderrSummary } from '../../shared/conversation/permissionModes'
import {
  saveToolResultImages,
  toolImagesNotShown,
  toolResultImages,
  type SaveToolResultImages,
} from './tool-result-images'

type EnforcedPreset = Exclude<ConversationPermissionPreset, 'none'>

/**
 * How a CLI is told one permission preset: launch argv in place of the plain
 * one, environment on top, or one of the agent's own ACP session modes, which
 * it is put in before each turn and the moment the preset changes.
 */
type AcpPresetLaunch = { argv?: string[]; env?: Record<string, string>; mode?: string }

export type AcpProfile = {
  id: string
  displayName: string
  cli: string
  // The launch argv under `none`: no permission flag, so the CLI's own
  // configuration decides.
  argv: string[]
  // How the CLI is told each preset it can be held to. Both are fixed when
  // the child starts, so changing the preset respawns it and reloads the
  // session, at the next turn when one is running. A preset missing here is
  // one the CLI cannot be held to; `unsupported` says why, and it is refused
  // rather than run as something else.
  presets?: Partial<Record<EnforcedPreset, AcpPresetLaunch>>
  // The CLI's other modes, by the id its manifest keys them under, each at the
  // preset it sits at (conversationPermissionModes). Told the same way, and
  // run only at that preset.
  // One marked `retired` is no longer offered, and says how a chat saved on it runs.
  ownModes?: Record<string, AcpPresetLaunch & { level: EnforcedPreset; retired?: true }>
  unsupported?: Partial<Record<EnforcedPreset, string>>
  // Set for an `unsupported` preset that would be unsafe to run as anything else:
  // a chat asked for one fails with these words and is marked so that the
  // runtime never starts it again under Own settings (`permissionRefusedFinal`).
  // Without them, a refusal is marked `permissionRefused`, and the runtime may
  // start the chat again with no flag and say so.
  unsupportedIsFinal?: Partial<Record<EnforcedPreset, string>>
  // Turns this agent's own names for its tools, their input and their results
  // into the shared ones, for its steps and its approvals alike.
  readTool?: (call: AcpToolCall) => AcpToolReading
  // The kind of failure behind an error code of the agent's own, beside the
  // sign-in error that the protocol itself names.
  errorKinds?: Record<number, AgentFailure['kind']>
  // A second way to reach this agent, for what it does not say over ACP. A chat
  // whose channel cannot be opened runs without it.
  sideChannel?: {
    open: () => Promise<AcpSideChannelLaunch | null>
    // Whether the version that the handshake reports has one.
    speaks: (version: string | undefined) => boolean
  }
  // Reads a reply that is no answer but the CLI saying the turn failed, for an
  // agent that reports failures as text and ends the turn normally.
  replyFailure?: (reply: string) => AcpReplyFailure | undefined
  // Commands the CLI accepts in the prompt that switch its own permission mode,
  // with the least permissive preset that already allows what they switch to.
  // Typed under a stricter preset, they would undo the person's choice from
  // inside the conversation, where the permission picker cannot see it.
  permissionCommands?: Record<string, EnforcedPreset>
  authHint: string
  // For an agent that BuildDog knows only by its command: it is told the ways
  // to sign in that each handshake names, and gives back the words for a
  // failed sign-in, and whether BuildDog can open it in a terminal. In place
  // of `authHint`, and said only when a sign-in is what failed.
  handshakeSignIn?: {
    offered: (methods: readonly OfferedSignIn[], clean: CleanText) => void
    failure: () => { hint: string; terminal: boolean }
  }
  // The variables of its environment whose values are secret: no failure that
  // the agent reports is shown or stored with one of them in it.
  secretEnv?: readonly string[]
  authenticate?: string
  // The sign-in method to name when the agent refuses a session for want of one,
  // from those its handshake offers and what its environment holds. Only one
  // that uses what is already on this machine, and opens nothing.
  quietSignIn?: (offered: readonly string[], env: NodeJS.ProcessEnv) => string | undefined
  // What this client says in the `_meta` of a chat's handshake.
  handshakeMeta?: Record<string, unknown>
  // Reads the tokens that the agent counts in `_meta` rather than in the
  // protocol's own fields: what the conversation takes up now, how much its
  // model holds, and what a turn spent.
  metaUsage?: {
    contextUsed: (updateMeta: unknown) => number | undefined
    contextWindow: (handshakeModels: unknown, modelId: string | undefined) => number | undefined
    turn: (resultMeta: unknown) => PromptResponse['usage'] | undefined
  }
  images: boolean
  planMode: boolean
  // Set for an agent that asks its own questions as permission requests, and
  // says which requests those are. A request with several answers is always
  // asked as a question (acpQuestionRequest); this also catches the one whose
  // question has a single answer.
  asksQuestion?: (request: RequestPermissionRequest) => boolean
  // Requests that Auto leaves to the person though it would answer their like
  // itself: ones the agent's own rules held back on purpose.
  asksPerson?: (call: AcpToolReading, preset: ConversationPermissionPreset | undefined) => boolean
  // Environment every launch of the child adds, whatever the preset.
  env?: Record<string, string>
  // The agent takes HTTP MCP servers though its handshake does not say so.
  acceptsHttpMcp?: boolean
  // The oldest version of the agent its chats work with, read off the
  // `agentInfo.version` its handshake reports. An older one is refused with
  // the words `tooOld` gives; one that reports no version it can read runs.
  minimumVersion?: { read: (reported: string) => string | null; minimum: string; tooOld: (found: string) => string }
  // Asking for the models opens a bare session that nobody chats in. An agent
  // that may keep every session it opens, in a history the person sees, is
  // only asked that way when its handshake says it can delete a session. Its
  // models otherwise come from the last chat's own session, kept across
  // restarts (acp-model-memory.ts).
  bareSessionNeedsDelete?: boolean
  // Set for an agent that reopens a session on the default model of the moment
  // rather than on the one the session ran. A chat on Default is then already
  // where it should be, and choosing the model again would write it back over
  // a default the person has changed since.
  loadsOnDefaultModel?: boolean
  // Set for an agent that leaves work running after its reply, and wakes by
  // itself when the work is done, with no prompt open: which unfinished calls
  // are such work. What it says then is a turn of its own (openContinuation).
  keepsRunning?: (call: AcpToolReading) => boolean
  // Set for an agent that takes a second prompt into the turn that is running,
  // by the version its handshake reports. ACP does not say what a second prompt
  // does, and others stop the running turn for it.
  promptsJoin?: (version: string | undefined) => boolean
  // Set for an agent that sends its model every tool it is given, and reads its
  // list again when it is told in the middle of a turn that the list changed, by
  // the version its handshake reports. The gateway lists it a few tools, and a
  // search adds the rest as it needs them (automation/short-tool-list.ts).
  shortToolList?: (version: string | undefined) => boolean
}

// OpenCode's permission rule set for a preset. `opencode acp` takes no
// permission flag (`--auto` belongs to the TUI and `run`), but its
// configuration takes a rule set, merged over the person's own, and the last
// matching rule wins. So the wildcard comes first and every tool OpenCode
// names follows it, each overriding the person's rule for the same tool;
// reads, searches, listings and the to-do list run, and `external_directory`
// (anything outside the project) asks. A file of secrets asks before it is read,
// as it does by OpenCode's own default, which a plain `allow` would replace.
type OpencodeRules = Record<string, string | Record<string, string>>
function opencodePermission(edit: 'allow' | 'ask'): Record<string, string> {
  return opencodeRules({
    '*': 'ask',
    read: { '*': 'allow', '*.env': 'ask', '*.env.*': 'ask', '*.env.example': 'allow' },
    glob: 'allow',
    grep: 'allow',
    list: 'allow',
    lsp: 'allow',
    todoread: 'allow',
    todowrite: 'allow',
    edit,
    bash: 'ask',
    task: 'ask',
    // It only names our tools. Each one that it finds asks for itself.
    [`${STUDIO_MCP_SERVER_ID}_tool_search`]: 'allow',
    webfetch: 'ask',
    websearch: 'ask',
    codesearch: 'ask',
    external_directory: 'ask',
  })
}

// The two ways OpenCode takes that rule set. 1.x reads OPENCODE_PERMISSION;
// 2.x no longer does (the variable is gone from its binary, and a Manual chat
// on 2.0.32 ran a shell command without asking), but it reads `permission`
// from the OPENCODE_CONFIG_CONTENT document, which 1.x reads too, merged over
// the person's own configuration, and maps 1.x's `bash` and `task` onto its
// `shell` and `subagent`. Measured live against 1.18.32 and 2.0.32 on
// 2026-10-17. The document is merged with whatever else says to it (the
// person's own export), never replaced: see the launch below.
//
// An agent's own rules come after these global ones, so a repository or the
// person can still set one apart. A managed policy's cap closes that
// (opencode-cap.ts).
function opencodeRules(rules: OpencodeRules): Record<string, string> {
  return {
    OPENCODE_PERMISSION: JSON.stringify(rules),
    OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: rules }),
  }
}

/** Profiles are protocol observations, not guesses based on a CLI's terminal features. */
// not-copy-block: the table holds product names and command lines, and its sentences are already read from the catalogue.
export const ACP_PROFILES: AcpProfile[] = [
  {
    id: 'cursor-agent',
    displayName: 'Cursor',
    cli: 'cursor',
    argv: ['acp'],
    // Cursor's permission flags are top-level options and must precede the
    // subcommand. Without a flag it sends session/request_permission for what
    // its own configuration does not already allow. `--auto-review` is its own
    // Auto: a classifier runs the calls it judges safe and asks for the rest.
    presets: {
      auto: { argv: ['--auto-review', 'acp'] },
      bypass: { argv: ['--force', 'acp'] },
    },
    unsupported: conversationPermissionPresetRefusals('cursor'),
    // Its fallback for a client without its `cursor/ask_question` method: one
    // request for each question, which always offers this way to skip it.
    asksQuestion: (request) => request.options.some((option) => option.optionId === '__ask_question_skip__'),
    authHint: copy.server.acpConversationProvider.runAgentLoginInA,
    authenticate: 'cursor_login',
    loadsOnDefaultModel: true,
    readTool: readCursorToolCall,
    replyFailure: cursorReplyFailure,
    images: true,
    planMode: true,
  },
  {
    id: 'opencode-agent',
    displayName: 'OpenCode',
    cli: 'opencode',
    argv: ['acp'],
    presets: {
      manual: { env: opencodePermission('ask') },
      auto: { env: opencodePermission('allow') },
      // A wildcard allow is what `--auto` does for the TUI.
      bypass: { env: opencodeRules({ '*': 'allow' }) },
    },
    // The rules let it read anything but a file of secrets, so a read that it
    // does ask about is one of those.
    asksPerson: (call) => call.kind === 'read',
    sideChannel: {
      open: () => openOpencodeSideChannel(),
      speaks: (version) => version?.startsWith('1.') === true,
    },
    // Seen on 1.18.32: the running turn takes the message at its next step, and
    // both prompts are answered when it ends.
    promptsJoin: (version) => version?.startsWith('1.') === true,
    // Measured on 1.18.32: our whole list was 33,000 tokens of its first request.
    shortToolList: (version) => version?.startsWith('1.') === true,
    authHint: copy.server.acpConversationProvider.runOpencodeAuthLoginIn,
    images: true,
    planMode: true,
  },
  {
    id: 'grok-agent',
    displayName: 'Grok Build',
    cli: 'grok',
    // --no-leader keeps one agent process per conversation even when Grok's
    // config enables its shared leader, so the flags below govern this session
    // alone. --permission-mode is a top-level option (before `agent`) and
    // overrides the configured mode for this process: Grok has the same modes
    // Claude Code does, so Manual is `default` and Auto its own classifier
    // mode, `auto`, as Claude's is (owner ruling 2026-10-01).
    // --always-approve is an agent option (after `agent`, before the transport).
    argv: ['agent', '--no-leader', 'stdio'],
    presets: {
      manual: { argv: ['--permission-mode', 'default', 'agent', '--no-leader', 'stdio'] },
      auto: { argv: ['--permission-mode', 'auto', 'agent', '--no-leader', 'stdio'] },
      bypass: { argv: ['agent', '--always-approve', '--no-leader', 'stdio'] },
    },
    ownModes: {
      // Grok takes this mode only in a session of its background service, and
      // ends a chat's process that is started in it. A chat saved on it runs as
      // Manual does.
      acceptEdits: {
        level: 'auto',
        retired: true,
        argv: ['--permission-mode', 'default', 'agent', '--no-leader', 'stdio'],
      },
      dontAsk: { level: 'manual', argv: ['--permission-mode', 'dontAsk', 'agent', '--no-leader', 'stdio'] },
    },
    // Grok's `/auto` hands its approvals to the classifier Auto already starts
    // it in, so only a stricter mode refuses it; `/always-approve` is bypass.
    permissionCommands: { '/always-approve': 'bypass', '/auto': 'auto' },
    errorKinds: { [-32003]: 'usage_limit' },
    readTool: readGrokToolCall,
    // Without this, what Grok's classifier refuses in Auto is refused without a
    // word. With it, Grok asks. So whatever it still asks about in Auto is what
    // the classifier held back, and is the person's to answer.
    handshakeMeta: { clientType: 'extension' },
    asksPerson: (_call, preset) => preset === 'auto',
    // The key works though Grok does not always list its method. The third
    // method, its website, opens a browser, so it is never named here.
    quietSignIn: (offered, env) =>
      env.XAI_API_KEY?.trim() ? 'xai.api_key' : offered.find((method) => method === 'cached_token'),
    metaUsage: { contextUsed: grokContextUsed, contextWindow: grokContextWindow, turn: grokTurnUsage },
    authHint: copy.server.acpConversationProvider.runGrokLoginInA,
    images: false,
    planMode: false,
  },
  {
    id: 'kimi-code-agent',
    displayName: 'Kimi Code',
    cli: 'kimi-code',
    // `kimi acp` takes no permission flag and no variable for one. What it
    // has are four ACP session modes, which are what each preset is told,
    // over the protocol, before every turn. Read off Kimi Code 0.42.0's
    // permission policies rather than its mode descriptions, which have the
    // two looser ones the wrong way round:
    //   default  reads, searches, web lookups and subagents run; a Write or
    //            Edit inside a git project runs; everything else asks.
    //   yolo     its "Ask When Needed" (`kimi --yolo`): routine edits and
    //            commands run; a command its parser reads as dangerous, a
    //            sensitive file, the git directory and the person's own ask
    //            rules still ask. Its own Auto.
    //   auto     its "Never Ask" (`kimi --auto`, the terminal agent's
    //            Bypass): everything runs but what the person's own rules
    //            deny, and it asks no questions.
    // Manual has no mode: see conversationPermissionPresetRefusals.
    argv: ['acp'],
    presets: {
      auto: { mode: 'yolo' },
      bypass: { mode: 'auto' },
    },
    unsupported: conversationPermissionPresetRefusals('kimi-code'),
    authHint: copy.server.acpConversationProvider.runKimiLoginInA,
    images: true,
    planMode: true,
    asksQuestion: (request) => request.toolCall.title === 'AskUserQuestion',
  },
  {
    id: 'antigravity-agent',
    displayName: 'Antigravity',
    cli: 'antigravity',
    // `agy acp` is Antigravity's own ACP server (protocol version 1 over
    // stdio). --process-per-session gives each session a process of its own,
    // which its documentation says HTTP MCP servers the client configures
    // need; a chat's child holds one session, so it costs nothing else.
    argv: ['acp', '--process-per-session'],
    // Bypass is the documented flag. Manual and Auto would be Antigravity's
    // own session modes, but which ids `agy acp` offers for them, and how its
    // default mode behaves under a chat, are not confirmed yet, so a chat
    // refuses both rather than run looser than the preset's name.
    presets: {
      bypass: { argv: ['acp', '--process-per-session', '--dangerously-skip-permissions'] },
    },
    unsupported: conversationPermissionPresetRefusals('antigravity'),
    // Own settings is agy's own startup mode, which the modes page says is auto
    // wherever auto is available, so falling back to it from Manual would
    // run looser than the person asked for.
    unsupportedIsFinal: {
      manual: copy.server.acpConversationProvider.antigravityPresetRefused,
      auto: copy.server.acpConversationProvider.antigravityPresetRefused,
    },
    // Not signed in, every request fails with "Authentication required"
    // (-32000), shown with this hint. Signing in through the protocol's
    // `authenticate` would open Google's sign-in from a child nobody sees, so
    // the person runs Antigravity's own sign-in in a terminal instead.
    authHint: copy.server.acpConversationProvider.antigravitySignIn,
    images: false,
    planMode: false,
    asksQuestion: (request) => request.toolCall.toolCallId.startsWith('interaction_'),
    readTool: readAntigravityToolCall,
    // A command it stopped waiting for, or one of its timers.
    keepsRunning: (call) => call.kind === 'execute' || /^run(?:ning)? schedule$/iu.test(call.title ?? ''),
    acceptsHttpMcp: true,
    // Asks Antigravity not to update itself as it starts. An update under a
    // chat's running child would replace the program it is running, and the
    // chat has nowhere to show it.
    env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
    // Whether `agy acp` keeps a session it opened in the person's history is
    // not documented, so a bare session is opened to read its models only
    // when it says that it can delete one.
    bareSessionNeedsDelete: true,
    // Its handshake names the version plainly ("1.5.22"); release 1.1.1 put
    // `agy_acp_server_` in front. Releases before 1.5.1 behave differently
    // towards ACP clients. Neither the format nor the floor is in
    // Antigravity's documentation, so a version reported in any other form is
    // not read, and the chat starts.
    // The floor promises no particular model: the documentation still says
    // that some models are offered only to editors that Google allows.
    minimumVersion: {
      read: (reported) => /^(?:agy_acp_server_|v)?(\d+\.\d+\.\d+)/u.exec(reported)?.[1] ?? null,
      minimum: '1.5.1',
      tooOld: (found) => copy.server.acpConversationProvider.antigravityTooOld(found, '1.5.1'),
    },
  },
]

const supportedPresets = (profile: AcpProfile): ConversationPermissionPreset[] => [
  'none',
  ...(Object.keys(profile.presets ?? {}) as EnforcedPreset[]),
]

// How the CLI is told a preset, or the mode of its own chosen at it: the mode
// when the profile has it at that preset, else the preset's own.
function presetLaunch(
  profile: AcpProfile,
  preset: ConversationPermissionPreset,
  mode: string | undefined,
): AcpPresetLaunch | undefined {
  if (preset === 'none') return undefined
  const own = mode && profile.ownModes && Object.hasOwn(profile.ownModes, mode) ? profile.ownModes[mode] : undefined
  return own && own.level === preset ? own : profile.presets?.[preset]
}

/** The argv a conversation's child is launched with under a permission preset (and the CLI's own mode at it). */
export function acpLaunchArgv(
  profile: AcpProfile,
  preset: ConversationPermissionPreset = 'none',
  mode?: string,
): string[] {
  return presetLaunch(profile, preset, mode)?.argv || profile.argv
}

/** What a conversation's child gets on top of its environment under a permission preset. */
export function acpLaunchEnv(
  profile: AcpProfile,
  preset: ConversationPermissionPreset = 'none',
  mode?: string,
): Record<string, string> {
  return presetLaunch(profile, preset, mode)?.env || {}
}

/** The agent's own session mode a preset (and the CLI's own mode at it) puts it in, if it is told one that way. */
export function acpPresetSessionMode(
  profile: AcpProfile,
  preset: ConversationPermissionPreset = 'none',
  mode?: string,
): string | undefined {
  return presetLaunch(profile, preset, mode)?.mode
}

// Whether two settings start the child the same way, so moving between them
// only moves the agent's session mode and needs no new process.
function sameAcpLaunch(
  profile: AcpProfile,
  from: { preset?: ConversationPermissionPreset; mode?: string },
  to: { preset?: ConversationPermissionPreset; mode?: string },
): boolean {
  const launch = (setting: typeof from) =>
    JSON.stringify([
      acpLaunchArgv(profile, setting.preset, setting.mode),
      acpLaunchEnv(profile, setting.preset, setting.mode),
    ])
  return launch(from) === launch(to)
}

/** The words for a preset that must never run as another one, or undefined when it may. */
const finalRefusal = (profile: AcpProfile, preset: ConversationPermissionPreset | undefined): string | undefined =>
  preset && preset !== 'none' ? profile.unsupportedIsFinal?.[preset] : undefined

/** Why a CLI cannot run a preset, or null when it can. */
function presetRefusal(profile: AcpProfile, preset: ConversationPermissionPreset): string | null {
  if (supportedPresets(profile).includes(preset)) return null
  const reason = preset === 'none' ? undefined : profile.unsupported?.[preset]
  return copy.server.acpConversationProvider.chooseAnotherPermissionPreset(reason, profile.displayName)
}

/** A prompt that would switch the CLI's own permission mode past the chosen preset. */
function permissionCommandRefusal(
  profile: AcpProfile,
  preset: ConversationPermissionPreset | undefined,
  message: string,
): string | undefined {
  if (!preset || preset === 'none') return undefined
  const command = message.trim().split(/\s/, 1)[0]?.toLowerCase() ?? ''
  const needs = profile.permissionCommands?.[command]
  if (!needs || !isLooserCliPermissionPreset(needs, preset)) return undefined
  return copy.server.acpConversationProvider.wouldChangeSPermissionsFrom(command, profile.displayName)
}

const baseCapabilities = (profile: AcpProfile): ConversationCapabilities => ({
  permissionPresets: supportedPresets(profile),
  permissionModes: Object.entries(profile.ownModes ?? {}).flatMap(([id, mode]) => (mode.retired ? [] : [id])),
  tools: true,
  approvals: true,
  questions: profile.asksQuestion !== undefined,
  planMode: profile.planMode,
  images: profile.images,
  skills: 'context',
  reasoningEfforts: null,
  interrupt: true,
  resume: true,
  subagents: false,
  cost: false,
  contextMeter: false,
  liveModelSwitch: true,
  // Filled from the agent's own report once a session opens (acpAgentModels).
  models: [],
  // ACP defines an advertised command as prompt text the agent runs.
  agentCommands: true,
  rewind: true,
  fork: true,
  forkFromLiveSession: true,
})
// What a permission request is read as. ACP agents name the files a call
// touches in `locations`, beside an input that may use its own key for them or
// be absent, so the locations go with it: a mode places a lookup by them.
export function acpApprovalInput(
  rawInput: unknown,
  locations: ReadonlyArray<{ path: string }> | null | undefined,
): unknown {
  if (!locations?.length) return rawInput
  const listed = locations.map((location) => ({ path: location.path }))
  if (rawInput === undefined || rawInput === null) return { locations: listed }
  if (typeof rawInput !== 'object' || Array.isArray(rawInput) || 'locations' in rawInput)
    return { input: rawInput, locations: listed }
  return { ...rawInput, locations: listed }
}
export const acpToolKind = (kind?: ToolKind | null): ConversationToolKind =>
  ({
    read: 'file_read',
    edit: 'file_edit',
    delete: 'file_edit',
    move: 'file_edit',
    search: 'search',
    execute: 'command',
    fetch: 'web',
    think: 'other',
    switch_mode: 'other',
    other: 'other',
  })[kind ?? 'other'] as ConversationToolKind

// ACP has no tool kind for a checklist. OpenCode keeps its plan with its
// `todowrite` tool and sends no `plan` update for it: the list arrives only as
// a call of ACP kind `other`, its `todos` in the input. Grok's agent carries
// the same tool and a `TodoWrite`. The tool's name says what the kind cannot,
// so the call is drawn as a checklist and the strip above the composer reads
// it as it reads Claude Code's.
export const acpTodoTool = (name: string | null | undefined): boolean =>
  inferConversationToolKind(name?.trim() ?? '') === 'todo'

// ACP has no notion of a subagent: an agent that spawns one reports the spawn
// as an ordinary tool call. It is read off the call instead, by the spawn
// tool's name or by the agent type its input names (OpenCode's `task` takes
// `description`, `prompt` and `subagent_type`), so the chat draws it as an
// agent of its own rather than one more step.
const ACP_SUBAGENT_TOOL_NAMES = new Set(['task', 'agent', 'subagent', 'spawn_agent'])

type AcpSubagentLane = { subagentLane?: true; subagentType?: string }

export function acpSubagentLaneFields(name: string | null | undefined, rawInput: unknown): AcpSubagentLane {
  const input =
    rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? (rawInput as Record<string, unknown>) : {}
  const type = [input.subagent_type, input.subagentType, input.agent_type].find(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  )
  if (!type && !ACP_SUBAGENT_TOOL_NAMES.has((name ?? '').trim().toLowerCase())) return {}
  return { subagentLane: true, ...(type ? { subagentType: type.trim() } : {}) }
}

// A data URL's picture, as the attachments of OpenCode's raw tool output carry one.
const IMAGE_DATA_URL = /^data:(image\/[\w.+-]+);base64,(.+)$/s

function acpAttachments(rawOutput: unknown): Array<Record<string, unknown>> {
  const attachments =
    rawOutput && typeof rawOutput === 'object' ? (rawOutput as { attachments?: unknown }).attachments : undefined
  return Array.isArray(attachments)
    ? attachments.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
    : []
}

/**
 * The pictures a tool call returned as image blocks, in order and once each,
 * before any is kept or left out: its image content blocks, and the data URLs
 * among its raw output's attachments (OpenCode sends a screenshot both ways).
 */
function acpImageBlocks(content: readonly unknown[], rawOutput: unknown) {
  const blocks: Array<{ type: 'image'; mimeType: unknown; data: unknown }> = []
  for (const entry of content) {
    const block = entry && typeof entry === 'object' ? (entry as { type?: unknown; content?: unknown }) : null
    const inner = block?.type === 'content' ? (block.content as { type?: unknown } | null) : null
    if (inner?.type === 'image') blocks.push(inner as { type: 'image'; mimeType: unknown; data: unknown })
  }
  for (const attachment of acpAttachments(rawOutput)) {
    const match = typeof attachment.url === 'string' ? IMAGE_DATA_URL.exec(attachment.url) : null
    if (match) blocks.push({ type: 'image', mimeType: match[1], data: match[2] })
  }
  const seen = new Set<unknown>()
  return blocks.filter((block) => !seen.has(block.data) && seen.add(block.data))
}

/**
 * What is kept of a tool call between its updates, for the next one to build
 * on: its name, kind, title, input and what was read off them (its subagent
 * lane, its todo mark). Not its content or raw output: each update's are read
 * from that update alone, and kept they would hold every file the turn read
 * and every screenshot's base64 until the turn ends.
 */
export function acpRememberedToolCall<Call extends AcpToolCall>(tool: Call): Call {
  const kept = { ...tool }
  delete kept.content
  delete kept.rawOutput
  return kept
}

/**
 * A list of text, strings or text blocks, as the text it is: kept as a list,
 * the step and the agent's card drew it as JSON, brackets and quotes and all.
 * A list that holds anything else is returned as it came.
 */
function acpTextList(list: readonly unknown[]): unknown {
  const texts: string[] = []
  for (const entry of list) {
    const block = entry && typeof entry === 'object' ? (entry as { type?: unknown; text?: unknown }) : null
    const text = block?.type === 'text' ? block.text : entry
    if (typeof text !== 'string') return list
    texts.push(text)
  }
  return texts.join('\n')
}

// The keys of OpenCode's raw output for a finished call. Only an object with
// no others is read as its text: another agent's object with an `output`
// beside fields of its own (an exit code) is shown whole, as it was before.
const OPENCODE_RAW_OUTPUT_KEYS = new Set(['output', 'metadata', 'attachments'])

/**
 * A read's text without the envelope OpenCode wraps it in for the model:
 * `<path>`, `<type>`, then the numbered lines in `<content>` or a directory's
 * names in `<entries>`. Text in any other shape is returned as it came.
 */
function acpReadEnvelopeText(output: string): string {
  const header = /^<path>[^\r\n]+<\/path>\r?\n<type>(directory|file)<\/type>\r?\n/.exec(output)
  if (!header) return output
  const body = output.slice(header[0].length)
  // Every file line starts with its number, so only a closing tag on a line
  // of its own ends the envelope: one inside the file's text does not.
  const envelope =
    header[1] === 'directory'
      ? /^<entries>\r?\n([\s\S]*?)\r?\n<\/entries>(?=\r?\n|$)/.exec(body)
      : /^<content>(?:\r?\n)?([\s\S]*?)\r?\n<\/content>(?=\r?\n|$)/.exec(body)
  // OpenCode can append the project's instructions after it; they are kept.
  return envelope ? envelope[1] + body.slice(envelope[0].length) : output
}

/**
 * What a tool call's raw output says, with its pictures' bytes left out.
 *
 * OpenCode's raw output is `{ output, metadata?, attachments? }`, and what
 * the step shows is its `output` text, not that object. A read's `output` is
 * wrapped in an envelope for the model, so `read` (the update's text blocks,
 * given only for a read call) is preferred: OpenCode puts the plain file text
 * there.
 *
 * Any other raw output is the tool's own text when it has one beside a
 * picture, else the raw output with each picture attachment's data URL
 * dropped. Output in another shape with no pictures is unchanged.
 */
export function acpRawOutputText(rawOutput: unknown, read?: readonly string[]): unknown {
  if (Array.isArray(rawOutput)) return acpTextList(rawOutput)
  if (
    rawOutput &&
    typeof rawOutput === 'object' &&
    !Array.isArray(rawOutput) &&
    typeof (rawOutput as { output?: unknown }).output === 'string' &&
    Object.keys(rawOutput).every((key) => OPENCODE_RAW_OUTPUT_KEYS.has(key))
  ) {
    const output = (rawOutput as { output: string }).output
    return read ? acpReadEnvelopeText(read.length ? read.join('\n') : output) : output
  }
  const attachments = acpAttachments(rawOutput)
  if (!attachments.some((entry) => typeof entry.url === 'string' && entry.url.startsWith('data:'))) return rawOutput
  const raw = rawOutput as Record<string, unknown>
  if (typeof raw.output === 'string') return raw.output
  return {
    ...raw,
    attachments: attachments.map(({ url, ...rest }) =>
      typeof url === 'string' && url.startsWith('data:') ? rest : { url, ...rest },
    ),
  }
}

// Events in the order the agent sent them. One may be promised (its pictures
// being written to disk), and every event after it waits behind it.
type Queue = PushStream<ConversationEvent | Promise<ConversationEvent>>
async function* inOrder(queue: Queue): AsyncGenerator<ConversationEvent> {
  for await (const next of queue) yield await next
}
// What the person decided about a request.
type Decision = { approved: boolean; answers?: Record<string, string> }
type Pending = {
  // Tells the agent, and says what the chat records of it.
  decide: (decision: Decision) => Decision
  // The turn is over, or stopping: the agent is told that nobody answered.
  cancel: () => void
}

/**
 * A question the agent asked as a permission request, or null for a tool to
 * allow, with the option behind each answer.
 *
 * ACP agents without forms ask this way: one `allow_once` option for each
 * answer, and perhaps a `reject_once` to skip the question. Allow means
 * nothing there, because it cannot say which answer, so a request with more
 * than one such option is a question whichever agent sent it. One with a
 * single answer looks like a tool to allow, and only the agent's own mark
 * (`asksQuestion`) tells them apart. One question, one answer from the list:
 * it takes no typed answer.
 */
export function acpQuestionRequest(
  params: RequestPermissionRequest,
  asksQuestion?: AcpProfile['asksQuestion'],
): { question: ConversationQuestion; answers: ReadonlyMap<string, string> } | null {
  const offered = params.options.filter((option) => option.kind === 'allow_once')
  if (offered.length === 0 || (offered.length === 1 && !asksQuestion?.(params))) return null
  const said = (params.toolCall.content ?? [])
    .map((entry) => (entry.type === 'content' && entry.content.type === 'text' ? entry.content.text : ''))
    .join('\n')
    .trim()
  const title = params.toolCall.title?.trim()
  // Two answers worded alike are still two answers.
  const labels = distinctNames(offered.map((option) => option.name.trim() || option.optionId))
  const answers = new Map(offered.map((option, index) => [labels[index]!, option.optionId]))
  return {
    question: {
      question:
        said ||
        (title && title !== 'AskUserQuestion' ? title : copy.server.acpConversationProvider.agentAsksYouToChoose),
      multiSelect: false,
      allowFreeText: false,
      options: Array.from(answers.keys(), (label) => ({ label })),
    },
    answers,
  }
}
// How much of a CLI's stderr is kept for the message of a failure it ends with.
const STDERR_TAIL_CHARS = 4000

/**
 * A failure's message with what the CLI printed, when it printed anything:
 * the line refusing its permission setting when there is one, however much
 * usage text came after it, else its last lines (`cliStderrSummary`).
 */
function withStderrTail(message: string, stderrTail: string, secrets: readonly string[]): string {
  const tail = cliStderrSummary(withoutValues(stderrTail, secrets, stderrTail.length >= STDERR_TAIL_CHARS))
  return tail ? `${message} (${tail})` : message
}

/** The secret values that a process of the agent was started with (`AcpProfile.secretEnv`). */
const secretValues = (profile: AcpProfile, env: NodeJS.ProcessEnv): string[] =>
  (profile.secretEnv ?? []).flatMap((name) => env[name] ?? [])

// A shorter one is a setting (`1`, `true`), and hiding it would only spoil the words around it.
const SHORTEST_SERVER_SECRET = 8

/** The values that MCP servers are handed and an agent must not be shown repeating: a header's without its scheme. */
const serverSecretValues = (servers: readonly McpServer[]): string[] =>
  servers
    .flatMap((server) => ('env' in server ? server.env : 'headers' in server ? server.headers : []))
    .map(({ value }) => value.replace(/^(?:Bearer|Basic|Token)\s+/iu, ''))
    .filter((value) => value.length >= SHORTEST_SERVER_SECRET)

type AcpSdk = typeof import('@agentclientprotocol/sdk/unstable')

// What every handshake says this client does. It reads and writes no files for
// an agent: the client's file calls are for an editor with unsaved changes,
// which BuildDog has none of, and every agent reads and edits through tools of
// its own, under its own permissions. Offered the calls, OpenCode 1.x sent the
// whole file it proposed beside making the edit itself, so one edit asked twice,
// and answering the second card late put that older text back over a newer edit.
// It still sends that call with nothing offered; an unknown method is refused,
// which it takes in its stride.
const ACP_CLIENT_CAPABILITIES: ClientCapabilities = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
}
// A chat also takes a form, which its question card asks. A check has nobody to
// ask. A link to open is not offered: it would come from the agent alone.
const ACP_CHAT_CAPABILITIES: ClientCapabilities = { ...ACP_CLIENT_CAPABILITIES, elicitation: { form: {} } }
// Said to an agent whose sign-in is read off its handshake alone: it may name
// one that runs the agent itself in a terminal, which BuildDog opens.
const ACP_TERMINAL_SIGN_IN: ClientCapabilities = { auth: { terminal: true } }

/** What this client answers when the agent asks it something. */
type AcpClientHandlers = {
  requestPermission: (params: RequestPermissionRequest) => Promise<RequestPermissionResponse>
  sessionUpdate: (params: SessionNotification) => Promise<void>
  form?: (params: CreateElicitationRequest) => Promise<CreateElicitationResponse>
}

/**
 * One connection to an agent CLI over `stream`, answering it with `handlers`,
 * with a method for each request this provider makes of the agent. The SDK's
 * unstable entrypoint is the full ACP v1, which session forking and a turn's
 * usage are part of; the stable one would strip them.
 */
function acpConnection(sdk: AcpSdk, handlers: AcpClientHandlers, stream: Stream) {
  const { agent: methods } = sdk.methods
  const { agent } = sdk
    .client({ name: 'builddog' })
    .onRequest(sdk.methods.client.session.requestPermission, ({ params }) => handlers.requestPermission(params))
    .onRequest(sdk.methods.client.elicitation.create, async ({ params }) =>
      handlers.form ? handlers.form(params) : { action: 'cancel' },
    )
    .onNotification(sdk.methods.client.session.update, ({ params }) => handlers.sessionUpdate(params))
    .connect(stream)
  return {
    initialize: (params: InitializeRequest) => agent.request(methods.initialize, params),
    authenticate: (params: { methodId: string }) => agent.request(methods.authenticate, params),
    authStatus: () => agent.request(methods.auth.status, {}),
    newSession: (params: NewSessionRequest) => agent.request(methods.session.new, params),
    loadSession: (params: LoadSessionRequest) => agent.request(methods.session.load, params),
    resumeSession: (params: ResumeSessionRequest) => agent.request(methods.session.resume, params),
    forkSession: (params: ForkSessionRequest) => agent.request(methods.session.fork, params),
    setSessionMode: (params: SetSessionModeRequest) => agent.request(methods.session.setMode, params),
    setSessionConfigOption: (params: SetSessionConfigOptionRequest) =>
      agent.request(methods.session.setConfigOption, params),
    // The model call that came before config options. The SDK's schema no
    // longer names it, but agents that report `models` (Cursor, Grok) take it.
    setSessionModel: (params: { sessionId: string; modelId: string }) =>
      agent.request<unknown>('session/set_model', params),
    // A bare session opened to read the agent's models leaves nothing behind
    // where the agent can delete one (OpenCode keeps every session it opens).
    deleteSession: (params: { sessionId: string }) => agent.request<unknown>('session/delete', params),
    prompt: (params: PromptRequest) => agent.request(methods.session.prompt, params),
    cancel: (params: CancelNotification) => agent.notify(methods.session.cancel, params),
  }
}
type AcpConnection = ReturnType<typeof acpConnection>

/** The agent did not answer a request of its start in time. */
class AcpRequestTimeoutError extends Error {}
/** The child's side channel could not be opened, so it is started again without one. */
class AcpSideChannelError extends Error {}

/** The agent did not open its session with the added MCP servers, so it is started again without them. */
class AcpAddedServersError extends Error {}

/** The same connection, with each request given up on after `ms`. */
function timedAcpConnection(connection: AcpConnection, ms: number): AcpConnection {
  const timed = async (request: Promise<unknown>) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        request,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new AcpRequestTimeoutError(copy.server.acpConversationProvider.aCPStartupTimedOut)),
            ms,
          )
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  return Object.fromEntries(
    Object.entries(connection).map(([name, request]) => [
      name,
      (params: never) => timed((request as (params: never) => Promise<unknown>)(params)),
    ]),
  ) as AcpConnection
}

/**
 * Opens a session, and once more after naming the agent's sign-in when it says
 * that it has none, for an agent that holds a sign-in and waits to be told to
 * use it (`AcpProfile.quietSignIn`). A sign-in that fails leaves the agent's
 * own refusal, which offers the person theirs.
 */
async function withQuietSignIn<T>(
  profile: AcpProfile,
  connection: AcpConnection,
  offered: readonly string[],
  env: NodeJS.ProcessEnv,
  open: () => Promise<T>,
): Promise<T> {
  try {
    return await open()
  } catch (error) {
    const methodId = acpSignInRequired(error) ? profile.quietSignIn?.(offered, env) : undefined
    if (!methodId) throw error
    await connection.authenticate({ methodId }).catch(() => {
      throw error
    })
    return open()
  }
}

// A call of the running turn as the agent sent it, with what was read off it (acpRememberedToolCall).
type RememberedToolCall = AcpToolCall & { lane?: AcpSubagentLane; todo?: boolean }

type State = {
  input: MockAdapterSessionInput
  // The agent setup that the child runs in (`chatAgentSetup`), read as it starts.
  setup: AgentSetupMode
  // What the agent said it can connect to, from its handshake.
  mcpCapabilities?: McpCapabilities
  child?: ChildProcessWithoutNullStreams
  connection?: AcpConnection
  // The child's second channel, while it is open (`AcpProfile.sideChannel`).
  side?: AcpSideChannel
  starting?: Promise<void>
  // Takes the secret values that the child was started with out of what it says of a failure.
  clean?: CleanText
  nativeId?: string
  closed: boolean
  loading: boolean
  loadSupported: boolean
  // It reopens one on `session/resume`, which replays nothing (`sessionCapabilities.resume`).
  resumeSupported: boolean
  // The agent branches a session on `session/fork` (`sessionCapabilities.fork`).
  forkSupported: boolean
  // Where the session was opened, and with which servers, in the agent's own
  // terms: a branch of it opens in the same.
  opened?: { cwd: string; mcpServers: McpServer[] }
  // The generation (`handedExtensionServers`) of the MCP servers beside the
  // gateway that the session was opened with, and of those that the agent
  // would not open a session with, which are left out until they change.
  addedServers?: string
  refusedServers?: string
  queue?: Queue
  turn?: MockAdapterTurnInput
  // The messages sent into the running turn that it has still to answer, while
  // its own prompt is with the agent (`AcpProfile.promptsJoin`).
  joined?: Array<{ message: string; answer: Promise<PromptResponse> }>
  // Settles when the running turn has ended, however it ended.
  turnEnded?: Promise<void>
  cancelled: boolean
  // Ends the process of a stopped turn the agent does not wind down; see
  // ACP_CANCEL_GRACE_MS.
  cancelWatchdog?: ReturnType<typeof setTimeout>
  pending: Map<string, Pending>
  toolCalls: Map<string, RememberedToolCall>
  lastActivityAt: number
  spawnedAt: number | null
  capabilities: ConversationCapabilities
  modes: string[]
  defaultMode?: string
  // The agent's own id for the mode that a Plan turn runs in.
  planMode?: string
  modeConfigId?: string
  // How the agent switches models (acpAgentModels), and the model the live
  // session is on: a switch is applied at the start of the next turn when the
  // chat's differs.
  modelSwitch?: AcpModelSwitch
  appliedModelId?: string
  // The thinking levels of the model that the session is on, where it has any.
  effort?: AcpEffort
  // The models and thinking levels last reported to the runtime, so a respawn
  // or an update that changes them is reported again and one that does not is not.
  reportedChoices?: string
  // The title the agent last gave the session, so that the same one sent
  // again is not written to the chat again.
  reportedTitle?: string
  // The context reading last said, for an agent that adds one to every update.
  reportedContext?: string
  // The models the agent named in its handshake (Grok's `_meta.modelState`),
  // read when its session names none.
  handshakeModels?: unknown
  history: Array<{ user: string; assistant: string }>
  replayHistory: boolean
  // A fork the agent could not branch: its first message carries the
  // conversation, whichever session it lands in.
  seedPending: boolean
  // The knowledge base's line is still owed to the session's first message.
  knowledgeOwed?: boolean
  // Set when a stored session could not be reopened; reported once, with the
  // replacement session's identity, so the person knows context was replayed.
  resumeNotice?: string
  assistantText: string
  // The agent's latest message of the turn: what it said since its last tool
  // call or plan, which `turn_completed` reports as the reply. `replyClosed`
  // marks a tool or plan said since, so the next text starts a new message.
  reply: string
  replyClosed: boolean
  // The preset changed while a turn ran; the next turn starts a new child.
  relaunch?: boolean
  // The last turn this child was prompted for: what a turn the agent opens by
  // itself takes its mode from. Unset until then, so that nothing said before
  // the first prompt opens one.
  prompted?: Pick<MockAdapterTurnInput, 'turnId' | 'mode'>
  // The turn that the agent opened by itself, while it runs (openContinuation).
  continuation?: { quiet?: ReturnType<typeof setTimeout>; replied: boolean }
  // The calls still running after the turn that started them, by call id, with
  // what each is (`AcpProfile.keepsRunning`).
  leftRunning: Map<string, string>
}
// The largest protocol line an agent may print before it is taken for broken.
const MAX_FRAME_BYTES = 16 * 1024 * 1024
// How long a stopped turn waits for the agent to answer its prompt after
// `session/cancel`. The protocol has the prompt resolve as cancelled, and the
// process is kept for the next turn; one that does not answer by then is
// ended, so Stop always takes effect.
const ACP_CANCEL_GRACE_MS = 5_000
// How long an agent has to answer each request of its start. Reopening a long
// conversation replays all of it, and starting its MCP servers can be slow.
const ACP_STARTUP_REQUEST_MS = 90_000
// Nothing in the protocol ends a turn that the agent opened by itself. It is
// over once the agent has been quiet for a moment after it reported its usage,
// which it does at the end of each reply, but before that reply's tool calls;
// or for a good while, when it never reported any.
const ACP_CONTINUATION_QUIET_MS = { replied: 2_000, silent: 60_000 }

type Options = {
  detect?: (input: MockAdapterSessionInput) => Promise<string>
  buildEnv?: (input: MockAdapterSessionInput) => Promise<NodeJS.ProcessEnv>
  startupTimeoutMs?: number
  cancelGraceMs?: number
  continuationQuietMs?: { replied: number; silent: number }
  // Starts the child; tests stand in to see what a chat would run.
  spawnChild?: typeof spawn
  // The app's MCP gateway on the machine the chat's CLI runs on. Null leaves
  // it out; the chat runs without Studio's tools rather than not at all.
  resolveStudioMcpServer?: StudioMcpServerResolver
  // The MCP servers that the person added for every project. Read when a
  // session opens and at each turn's start.
  addedMcpServers?: () => readonly ConversationMcpServer[]
  // Keeps the last model list of an agent that cannot be asked for it; in the
  // app's data folder unless a test stands in.
  modelMemory?: AcpModelMemory
  // Writes a step's pictures; the app's data folder unless a test stands in.
  saveToolImages?: SaveToolResultImages
}

async function detectAcpCommand(profile: AcpProfile, cliRuntimes?: ConversationCliRuntimeOverrides): Promise<string> {
  const { resolveCliExecutable } = await import('../cli-runtime-install')
  const runtime = cliRuntimes?.[profile.cli]
  const found = await resolveCliExecutable(profile.cli, runtime)
  if (!found.path) {
    throw new Error(copy.server.acpConversationProvider.cLIWasNotFoundInstall(profile.displayName))
  }
  return found.path
}

// The CLI could not be started from where it was found: look it up again on
// the next start.
function forgetAcpCommand(profile: AcpProfile): void {
  void import('../cli-runtime-install').then(({ invalidateCliExecutable }) => invalidateCliExecutable(profile.cli))
}

/**
 * The gateway token for one ACP child, bound to its chat. An ACP agent's
 * environment names no conversation (acpEnvironment), so the token is issued
 * here from the session rather than from that environment, and the gateway
 * entry the agent is told carries its value.
 */
function acpLaunchToken(
  input: Pick<MockAdapterSessionInput, 'workspaceId' | 'agentId'>,
  cli: string,
): CliChannelToken | null {
  const workspaceId = input.workspaceId?.trim()
  const agentId = input.agentId?.trim()
  const identity = workspaceId && agentId ? { workspaceId, agentId, cliId: cli } : null
  return localLaunchToken(identity)
}

/**
 * The environment with the runtime's variable on its folder in BuildDog's own
 * setup, which is made if it is not there (`prepareAgentConfigLaunchEnv`).
 * Set last, so it wins over a value of the person's own. None in global mode:
 * `setup` is a chat's own, else this machine's.
 */
function withAgentConfigDir(
  cli: string,
  env: NodeJS.ProcessEnv,
  setup: AgentSetupMode = machineAgentSetup(),
): NodeJS.ProcessEnv {
  return { ...env, ...prepareAgentConfigLaunchEnv(cli, localAgentConfigContext(homedir(), env, setup)) }
}

/** Puts `values` in `env`, a JSON document joining the one that is there rather than replacing it. */
function mergeEnv(env: NodeJS.ProcessEnv, values: Readonly<Record<string, string>> = {}): void {
  for (const [key, value] of Object.entries(values)) env[key] = mergeJsonEnvValue(env[key], value)
}

/**
 * The environment that a chat's child starts from: a terminal's, without what
 * names the app's own chat. It still says that this is a chat's container,
 * whose agents use the folders in its home.
 */
export async function acpEnvironment(): Promise<NodeJS.ProcessEnv> {
  const { getTerminalEnv } = await import('../terminal-launch')
  return Object.fromEntries(
    Object.entries(getTerminalEnv()).filter(
      ([key]) => key === CONTAINER_MARKER || !/^(BUILDDOG_|MULTICODE_|CODEX_|CLAUDECODE$|ELECTRON_)/.test(key),
    ),
  )
}

/**
 * Starts the agent's CLI with no chat, to `ask` it something over ACP, and ends
 * it once that is answered. Nobody asked for this start, so it runs as a check
 * does (cli-probe-env.ts). `answer` waits for a request for as long as the
 * child runs and the probe has time.
 */
async function askAcpAgent<T>(
  profile: AcpProfile,
  child: {
    command: string
    args?: readonly string[]
    cwd: string
    baseEnv: NodeJS.ProcessEnv
    sideEnv?: Readonly<Record<string, string>>
    setup?: AgentSetupMode
    timeoutMs: number
    spawnChild?: typeof spawn
    onOutput?: (stream: 'stdout' | 'stderr', text: string) => void
  },
  sessionUpdate: Parameters<typeof acpConnection>[1]['sessionUpdate'],
  ask: (agent: {
    connection: AcpConnection
    env: NodeJS.ProcessEnv
    protocolVersion: number
    answer: <A>(request: Promise<A>) => Promise<A>
  }) => Promise<T>,
): Promise<T> {
  const words = copy.server.acpConversationProvider
  const { command, cwd, onOutput } = child
  const env = withAgentConfigDir(profile.cli, { ...child.baseEnv, ...cliProbeEnv(profile.cli) }, child.setup)
  mergeEnv(env, child.sideEnv)
  const sdk = await import('@agentclientprotocol/sdk/unstable')
  const target = cliHostSpawn({ command, args: [...profile.argv, ...(child.args ?? [])], cwd, env })
  const running = (child.spawnChild ?? spawn)(target.file, target.args, target.options)
  running.stderr.on('data', (data: Buffer | string) => onOutput?.('stderr', data.toString()))
  running.stdin.on('error', () => undefined)
  let timer: ReturnType<typeof setTimeout> | undefined
  const failed = new Promise<never>((_, reject) => {
    running.on('error', reject)
    running.on('close', () => reject(new Error(words.exitedBeforeAnswering(profile.displayName))))
    timer = setTimeout(() => reject(new Error(words.didNotAnswer(profile.displayName))), child.timeoutMs)
  })
  failed.catch(() => undefined)
  const connection = acpConnection(
    sdk,
    {
      // Nothing is asked of this client before a chat exists; refuse anything that is.
      requestPermission: async () => {
        throw new Error(words.noConversationOpen)
      },
      sessionUpdate,
    },
    sdk.ndJsonStream(Writable.toWeb(running.stdin), Readable.toWeb(running.stdout) as ReadableStream<Uint8Array>),
  )
  if (onOutput) running.stdout.on('data', (data: Buffer | string) => onOutput('stdout', data.toString()))
  try {
    return await ask({
      connection,
      env,
      protocolVersion: sdk.PROTOCOL_VERSION,
      answer: (request) => Promise.race([request, failed]),
    })
  } finally {
    clearTimeout(timer)
    running.stdin.end()
    terminateCliChild(running)
  }
}

/**
 * The commands an ACP CLI lists before any chat has started, published for the
 * composer's `/` menu. Only a list the agent gives in its `initialize` answer
 * is read (Grok does): opening a session just to list would leave an empty
 * chat in the CLI's own history, so Cursor and OpenCode are listed once a
 * chat's session opens. Resolves null when the CLI gives no list this way.
 */
export async function probeAcpConversationCommands(
  profile: AcpProfile,
  input: { cwd: string; cliRuntimes?: ConversationCliRuntimeOverrides },
  options: {
    detect?: () => Promise<string>
    buildEnv?: () => Promise<NodeJS.ProcessEnv>
    timeoutMs?: number
    spawnChild?: typeof spawn
  } = {},
): Promise<ConversationCommand[] | null> {
  const command = await (options.detect ?? (() => detectAcpCommand(profile, input.cliRuntimes)))()
  return askAcpAgent(
    profile,
    {
      command,
      cwd: input.cwd,
      baseEnv: await (options.buildEnv ?? acpEnvironment)(),
      timeoutMs: options.timeoutMs ?? 10_000,
      spawnChild: options.spawnChild,
    },
    async () => undefined,
    async ({ connection, protocolVersion, answer }) => {
      const hello = await answer(
        connection.initialize({
          protocolVersion,
          clientInfo: { name: 'builddog', version: '1' },
          clientCapabilities: ACP_CLIENT_CAPABILITIES,
        }),
      )
      const advertised = hello._meta?.availableCommands
      if (!Array.isArray(advertised)) return null
      const commands = acpConversationCommands(advertised)
      publishConversationCommands({ cli: profile.cli, cwd: input.cwd, commands })
      return commands
    },
  )
}

/** An agent that said it is not signed in, as the refusal that every client offers a sign-in for. */
const signedOutError = (profile: AcpProfile): Error =>
  Object.assign(new Error(copy.server.acpConversationProvider.isNotSignedIn(profile.displayName)), {
    signInRequired: true,
  })

// How long a folder whose discovery failed (the agent signed out, or not
// answering) waits before a list read asks again.
const DISCOVERY_RETRY_MS = 5 * 60_000
// How long a bare session waits for an agent that names its models only in an
// update after the session opens.
const MODEL_ADVERTISEMENT_GRACE_MS = 1500

/**
 * The models an agent offers in a folder, read off a bare session of its own:
 * the handshake, a session opened on no particular model, and an update that
 * follows it within a moment. Null when it names none it can switch between.
 */
export async function probeAcpModels(
  profile: AcpProfile,
  cwd: string,
  options: {
    detect: () => Promise<string>
    buildEnv: () => Promise<NodeJS.ProcessEnv>
    timeoutMs?: number
    spawnChild?: typeof spawn
    // The setup to ask in, which this machine's stands in for.
    setup?: AgentSetupMode
    // Told what the agent said of itself, before a session is asked of it.
    onHandshake?: (hello: InitializeResponse) => void
    // Told each piece of what the process prints, on either stream.
    onOutput?: (stream: 'stdout' | 'stderr', text: string) => void
  },
): Promise<ReturnType<typeof acpAgentModels> | null> {
  const refused = agentPolicyRefusal(profile.cli)
  if (refused) throw new Error(refused)
  // An agent that cannot delete a session over ACP may over its side channel;
  // without either, the bare session stays in the person's history.
  const side = await profile.sideChannel?.open()
  if (!side) return probeAcpModelsWith(profile, cwd, options, null)
  try {
    return await probeAcpModelsWith(profile, cwd, options, side)
  } catch (error) {
    if (!(error instanceof AcpSideChannelError)) throw error
    return probeAcpModelsWith(profile, cwd, options, null)
  }
}

async function probeAcpModelsWith(
  profile: AcpProfile,
  cwd: string,
  options: Parameters<typeof probeAcpModels>[2],
  side: AcpSideChannelLaunch | null,
): Promise<ReturnType<typeof acpAgentModels> | null> {
  let updated: ReturnType<typeof acpAgentModels>
  let heard = () => {}
  return askAcpAgent(
    profile,
    {
      command: await options.detect(),
      args: side?.args,
      cwd,
      baseEnv: await options.buildEnv(),
      sideEnv: side?.env,
      setup: options.setup,
      timeoutMs: options.timeoutMs ?? 30_000,
      spawnChild: options.spawnChild,
      onOutput: options.onOutput,
    },
    async ({ update }) => {
      if (update.sessionUpdate === 'available_commands_update')
        publishConversationCommands({
          cli: profile.cli,
          cwd,
          commands: acpConversationCommands(update.availableCommands),
        })
      if (update.sessionUpdate === 'config_option_update') {
        updated = acpAgentModels({ configOptions: update.configOptions }) ?? updated
        heard()
      }
    },
    async ({ connection, env, protocolVersion, answer }) => {
      let channel: AcpSideChannel | undefined
      try {
        const hello = await answer(
          connection.initialize({
            protocolVersion,
            clientInfo: { name: 'builddog', version: '1' },
            clientCapabilities: profile.handshakeSignIn
              ? { ...ACP_CLIENT_CAPABILITIES, ...ACP_TERMINAL_SIGN_IN }
              : ACP_CLIENT_CAPABILITIES,
          }),
        ).catch((error: unknown) => {
          // The child may have refused the channel's own options.
          if (side) throw new AcpSideChannelError()
          // A child that ends at once can be gone before the question is written, which is heard before its exit is.
          throw (error as NodeJS.ErrnoException | null)?.code === 'EPIPE'
            ? new Error(copy.server.acpConversationProvider.exitedBeforeAnswering(profile.displayName))
            : error
        })
        if (options.onHandshake) {
          if (hello.protocolVersion !== protocolVersion)
            throw new Error(copy.server.acpConversationProvider.aCPProtocolVersionIsIncompatible)
          options.onHandshake(hello)
          profile.handshakeSignIn?.offered(hello.authMethods ?? [], (text) =>
            withoutValues(text, secretValues(profile, env)),
          )
          if (hello.agentCapabilities?.auth?.status) {
            const status = await answer(connection.authStatus()).catch(() => null)
            if (status?.state === 'unauthenticated') throw signedOutError(profile)
          }
        }
        if (side) {
          if (!profile.sideChannel?.speaks(hello.agentInfo?.version ?? undefined)) throw new AcpSideChannelError()
          // Nothing is asked of the person before a chat exists.
          channel = await answer(
            side.connect({ permission: async () => false, questions: async () => null, retrying: () => undefined }),
          ).catch(() => {
            throw new AcpSideChannelError()
          })
        }
        if (profile.authenticate && hello.authMethods?.some((method) => method.id === profile.authenticate))
          await answer(connection.authenticate({ methodId: profile.authenticate }))
        const deletes = Boolean(hello.agentCapabilities?.sessionCapabilities?.delete)
        if (profile.bareSessionNeedsDelete && !deletes) return null
        const session = await answer(
          withQuietSignIn(
            profile,
            connection,
            (hello.authMethods ?? []).map((method) => method.id),
            env,
            () => connection.newSession({ cwd, mcpServers: [] }),
          ),
        )
        let models = acpAgentModels(session, hello._meta?.modelState)
        if (!models) {
          await Promise.race([
            new Promise<void>((resolve) => {
              heard = resolve
            }),
            new Promise((resolve) => setTimeout(resolve, MODEL_ADVERTISEMENT_GRACE_MS)),
          ])
          models = updated
        } else if (updated) models = updated
        if (deletes) await answer(connection.deleteSession({ sessionId: session.sessionId })).catch(() => undefined)
        else await channel?.deleteSession(session.sessionId).catch(() => undefined)
        return models ?? null
      } finally {
        channel?.close()
      }
    },
  )
}

export function createAcpConversationProvider(profile: AcpProfile, options: Options = {}): ConversationProviderAdapter {
  const sessions = new Map<string, State>()
  // The models the agent last reported for each folder (an agent's list can
  // follow the project: OpenCode reads the project's configuration), kept
  // until the app quits: what a chat with no live session there lists. The
  // last report from any folder answers an ask that names none. All of what is
  // learnt here is kept by the agent setup too: two chats in one folder on
  // different setups run on different configurations.
  const knownModels = new Map<string, ConversationWireModelOption[]>()
  const latestModels = new Map<AgentSetupMode, ConversationWireModelOption[]>()
  const placeKey = (setup: AgentSetupMode, cwd: string | undefined) =>
    JSON.stringify(cwd === undefined ? [setup] : [setup, resolve(cwd)])
  // The mode and the model a new session starts on, by folder: what "no mode
  // of the chat's own" and the Default model mean there. Learnt from a new
  // session alone. A reopened one reports what it was left in (Plan, or a
  // model since switched to), which is no default of anybody's. The mode can
  // follow how the child was started too, so its key says that as well.
  const defaultModes = new Map<string, string>()
  const defaultModels = new Map<string, string>()
  const placeOf = (state: State) => placeKey(state.setup, state.input.workspaceRoot!)
  // Discoveries under way, by folder, so a second ask waits on the first; and
  // when one last failed, so a list read again soon does not start another.
  const discovering = new Map<string, Promise<ConversationWireModelOption[] | null>>()
  const failedDiscovery = new Map<string, number>()
  const modelListeners = new Set<() => void>()
  let requestSequence = 0
  const modelMemory = profile.bareSessionNeedsDelete ? (options.modelMemory ?? createAcpModelMemory()) : null
  const readTool = (call: AcpToolCall): AcpToolReading => profile.readTool?.(call) ?? call
  const event = (
    state: State,
    type: ConversationEvent['type'],
    payload: Record<string, unknown> = {},
  ): ConversationEvent => ({
    id: '',
    sessionId: state.input.sessionId,
    workspaceId: state.input.workspaceId,
    agentId: state.input.agentId,
    providerId: profile.id,
    modelId: state.input.modelId,
    createdAt: Date.now(),
    type,
    payload: { ...(state.turn ? { turnId: state.turn.turnId } : {}), ...payload },
  })
  const emit = (
    state: State,
    type: ConversationEvent['type'],
    payload: Record<string, unknown>,
    ready?: Promise<void>,
  ) => {
    state.lastActivityAt = Date.now()
    if (state.loading) return
    const said = event(state, type, payload)
    state.queue?.push(ready ? ready.then(() => said) : said)
  }
  // Inside a turn it goes with the turn; between turns, on the session's own channel.
  const reportSession = (state: State, payload: Record<string, unknown>) => {
    if (state.turn) emit(state, 'session_updated', payload)
    else state.input.onSessionEvent?.(event(state, 'session_updated', payload))
  }
  const cancelPermissions = (state: State) => {
    for (const pending of state.pending.values()) pending.cancel()
    state.pending.clear()
  }
  // Ends whichever turn is open: nothing said from here on belongs to it.
  const closeTurn = (state: State) => {
    cancelPermissions(state)
    // The turn's tool calls (diffs included) are only needed while it runs,
    // but for those that run on.
    for (const id of state.toolCalls.keys()) if (!state.leftRunning.has(id)) state.toolCalls.delete(id)
    const queue = state.queue
    state.joined = undefined
    state.turn = undefined
    state.queue = undefined
    // A preset chosen while this turn ran is a launch flag: the child it
    // ran in is replaced now, once nothing it still says can reach a
    // turn, and the next turn reloads the session under the new flags.
    if (state.relaunch) {
      state.relaunch = false
      dispose(state)
    }
    queue?.end()
  }
  // What the agent still has running, as the chat names it above its composer.
  // The list also keeps the runtime from ending an idle agent that is waiting
  // on its own work.
  const reportLeftRunning = (state: State) => {
    const backgroundTasks = Array.from(state.leftRunning, ([taskId, description]) => ({
      taskId,
      kind: 'command',
      description,
    }))
    if (state.turn || !state.closed) reportSession(state, { backgroundTasks })
  }
  // Notes the calls that outlive the turn that is ending.
  const leaveRunning = (state: State) => {
    let left = false
    for (const [id, call] of state.toolCalls) {
      const reading = readTool(call)
      if (state.leftRunning.has(id) || callEnded(reading) || !profile.keepsRunning?.(reading)) continue
      const command = (reading.rawInput as { command?: unknown } | null | undefined)?.command
      state.leftRunning.set(id, typeof command === 'string' ? command : (reading.title ?? ''))
      left = true
    }
    if (left) reportLeftRunning(state)
  }
  const endContinuation = (state: State, type: 'turn_completed' | 'turn_failed', payload: Record<string, unknown>) => {
    const continuation = state.continuation
    if (!continuation) return
    state.continuation = undefined
    clearTimeout(continuation.quiet)
    const last = state.history.at(-1)
    if (last && state.assistantText) last.assistant += `\n\n${state.assistantText}`
    if (type === 'turn_completed') leaveRunning(state)
    emit(state, type, payload)
    closeTurn(state)
  }
  const completeContinuation = (state: State) =>
    endContinuation(state, 'turn_completed', state.reply.trim() ? { text: state.reply } : {})
  // Starts the wait for the agent to be done again. It is not done while it
  // waits on the person, nor while a call that it has not replied past runs.
  const waitForQuiet = (state: State) => {
    const continuation = state.continuation
    if (!continuation) return
    clearTimeout(continuation.quiet)
    if (state.pending.size) return
    const running = Array.from(state.toolCalls).some(([id, call]) => !state.leftRunning.has(id) && !callEnded(call))
    if (running && !continuation.replied) return
    const quiet = options.continuationQuietMs ?? ACP_CONTINUATION_QUIET_MS
    continuation.quiet = setTimeout(
      () => completeContinuation(state),
      continuation.replied ? quiet.replied : quiet.silent,
    )
    continuation.quiet.unref?.()
  }
  // Opens a turn for an agent that carries on with no prompt open: its
  // background work has finished, and it says what came of it. The turn goes to
  // the runtime on the session's own channel. Not after a Stop, until the
  // person's next message.
  const openContinuation = (state: State): boolean => {
    const { prompted, queue: open } = state
    const deliver = state.input.onSessionEvent
    if (!profile.keepsRunning || !prompted || !deliver || open || state.cancelled || state.closed) return false
    const queue: Queue = new PushStream()
    state.queue = queue
    state.turn = {
      ...state.input,
      turnId: `${state.input.sessionId}_cont_${randomUUID()}`,
      requestId: '',
      message: '',
      ...(prompted.mode ? { mode: prompted.mode } : {}),
    }
    state.assistantText = ''
    state.reply = ''
    state.replyClosed = false
    state.continuation = { replied: false }
    void (async () => {
      for await (const next of inOrder(queue)) deliver(next)
    })()
    // It can start before the runtime has let go of the turn before it.
    emit(state, 'turn_started', { providerSessionId: state.nativeId, follows: prompted.turnId })
    return true
  }
  const dispose = (state: State) => {
    endContinuation(state, 'turn_failed', { reason: 'interrupted' })
    cancelPermissions(state)
    state.prompted = undefined
    if (state.leftRunning.size) {
      state.leftRunning.clear()
      reportLeftRunning(state)
    }
    const child = state.child
    state.child = undefined
    state.connection = undefined
    state.side?.close()
    state.side = undefined
    if (child && child.exitCode === null) {
      child.stdin.end()
      terminateCliChild(child)
    }
  }
  // Stop the running turn with the protocol's own `session/cancel`, keeping
  // the process: respawning it would sign in again and reload (or, without
  // session loading, replay as a prompt) the whole conversation on the next
  // turn. The process is ended only when the cancel cannot be sent or the
  // agent has not wound the turn down within ACP_CANCEL_GRACE_MS.
  const cancelTurn = async (state: State) => {
    state.cancelled = true
    cancelPermissions(state)
    const turn = state.turn
    if (!turn) return
    // No prompt will answer for a turn that the agent opened by itself.
    const continued = state.continuation !== undefined
    endContinuation(state, 'turn_failed', { reason: 'interrupted' })
    if (!continued && !state.cancelWatchdog) {
      state.cancelWatchdog = setTimeout(() => {
        state.cancelWatchdog = undefined
        if (state.turn === turn) dispose(state)
      }, options.cancelGraceMs ?? ACP_CANCEL_GRACE_MS)
      state.cancelWatchdog.unref?.()
    }
    if (!state.nativeId || !state.connection) return
    await state.connection.cancel({ sessionId: state.nativeId }).catch(() => dispose(state))
  }
  // Whether the person can be asked now. A request that arrives with no turn
  // open opens one, where the agent carries on by itself.
  const canAsk = (state: State): boolean => {
    if (state.cancelled || state.closed || !(state.turn || openContinuation(state))) return false
    if (state.continuation) {
      state.continuation.replied = false
      clearTimeout(state.continuation.quiet)
    }
    return true
  }
  // Asks the person an agent's questions: the answers by the question's words,
  // or null when they were skipped. No permission mode answers them.
  const askQuestions = (
    state: State,
    questions: ConversationQuestion[],
    from: { toolUseId?: string; originAgentId?: string } = {},
  ): Promise<Record<string, string> | null> => {
    if (!canAsk(state)) return Promise.resolve(null)
    const requestId = `acp_permission_${++requestSequence}`
    const answered = new Promise<Record<string, string> | null>((resolve) =>
      state.pending.set(requestId, {
        decide: ({ approved, answers }) => {
          const given = approved && answers ? answers : null
          resolve(given)
          return given ? { approved: true, answers: given } : { approved: false }
        },
        cancel: () => resolve(null),
      }),
    )
    emit(state, 'approval_requested', {
      requestId,
      kind: 'question',
      action: 'AskUserQuestion',
      input: { questions },
      ...from,
      summary: questions[0]?.question,
      questions,
      cwd: state.input.workspaceRoot,
    })
    return answered
  }
  const permission = (
    state: State,
    params: RequestPermissionRequest,
    originAgentId?: string,
  ): Promise<RequestPermissionResponse> => {
    const cancelled: RequestPermissionResponse = { outcome: { outcome: 'cancelled' } }
    if (params.sessionId !== state.nativeId || !canAsk(state)) return Promise.resolve(cancelled)
    const answerWith = (option: RequestPermissionRequest['options'][number] | undefined): RequestPermissionResponse =>
      option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : cancelled
    const asked = acpQuestionRequest(params, profile.asksQuestion)
    const requestId = `acp_permission_${++requestSequence}`
    if (asked) {
      const { question, answers } = asked
      const answered = new Promise<RequestPermissionResponse>((resolve) =>
        state.pending.set(requestId, {
          // Answered with the option its answer names, and skipped (its reject
          // option) when declined or answered with anything else.
          decide: (decision) => {
            const given = decision.approved ? decision.answers?.[question.question] : undefined
            const chosen = given === undefined ? undefined : answers.get(given)
            resolve(
              answerWith(
                params.options.find((option) =>
                  chosen === undefined ? option.kind === 'reject_once' : option.optionId === chosen,
                ),
              ),
            )
            return chosen === undefined
              ? { approved: false }
              : { approved: true, answers: { [question.question]: given! } }
          },
          cancel: () => resolve(cancelled),
        }),
      )
      // A question, never a tool: no permission mode answers it for the person.
      emit(state, 'approval_requested', {
        requestId,
        kind: 'question',
        action: 'AskUserQuestion',
        input: { questions: [question] },
        toolUseId: params.toolCall.toolCallId,
        summary: question.question,
        questions: [question],
        cwd: state.input.workspaceRoot,
      })
      return answered
    }
    const call = readTool(acpRequestedToolCall(state.toolCalls.get(params.toolCall.toolCallId), params.toolCall))
    if (state.turn?.mode === 'ask' && !['read', 'search', 'fetch'].includes(call.kind ?? 'other')) {
      waitForQuiet(state)
      return Promise.resolve(cancelled)
    }
    const result = new Promise<RequestPermissionResponse>((resolve) =>
      state.pending.set(requestId, {
        // Never convert a once-only approval into an agent-wide persistent grant.
        decide: ({ approved }) => {
          const option = params.options.find((entry) => entry.kind === (approved ? 'allow_once' : 'reject_once'))
          resolve(answerWith(option))
          return { approved: approved && option !== undefined }
        },
        cancel: () => resolve(cancelled),
      }),
    )
    emit(state, 'approval_requested', {
      requestId,
      kind: 'tool',
      // not-copy: this is a tool's name, which approval rules store and the tool-kind matcher compares.
      action: call.name ?? call.title ?? call.kind ?? 'Tool',
      input: acpApprovalInput(withRequestedAcpDiffs(call.rawInput, acpDiffs(call)), call.locations),
      toolKind: call.role === 'mcp' ? 'mcp' : acpToolKind(call.kind),
      ...(profile.asksPerson?.(call, state.input.permissionPreset) ? { suppressAlwaysAllowRule: true } : {}),
      toolUseId: params.toolCall.toolCallId,
      ...(originAgentId ? { originAgentId } : {}),
      cwd: state.input.workspaceRoot,
    })
    return result
  }
  // What the side channel brings. The agent asks over ACP for the chat's own
  // session, and only the channel hears of its subagents'.
  const sideHandlers = (state: State): AcpSideChannelHandlers => ({
    permission: async ({ sessionId, toolCall }) => {
      if (sessionId === state.nativeId) return undefined
      const { outcome } = await permission(
        state,
        {
          sessionId: state.nativeId!,
          toolCall,
          options: [
            { optionId: 'once', kind: 'allow_once', name: 'once' },
            { optionId: 'reject', kind: 'reject_once', name: 'reject' },
          ],
        },
        sessionId,
      )
      return outcome.outcome === 'selected' && outcome.optionId === 'once'
    },
    questions: ({ sessionId, toolCallId, questions }) =>
      askQuestions(state, questions, {
        ...(toolCallId ? { toolUseId: toolCallId } : {}),
        ...(sessionId === state.nativeId ? {} : { originAgentId: sessionId }),
      }),
    retrying: ({ attempt, message, retryInMs }) => {
      if (state.turn) emit(state, 'turn_retrying', { attempt, retryInMs, ...acpRetryReason(message) })
    },
  })
  // The agent's model list, as a session opened or an update changed it: the
  // session's own, and the folder's for a chat there with no live session.
  // An empty report is the agent offering none, and replaces the last list.
  const noteModels = (state: State, models: ConversationWireModelOption[]) => {
    state.capabilities = { ...state.capabilities, models }
    knownModels.set(placeOf(state), models)
    latestModels.set(state.setup, models)
  }
  // Asks the agent which models it offers in a folder without opening the
  // chat's session: a bare session of its own, as a check, on no model in
  // particular (applying the chat's would change Cursor's global default),
  // deleted where the agent can delete one and closed with its process. No
  // folder asks in an empty one.
  const discoverModels = (
    cwd: string | undefined,
    setup: AgentSetupMode,
  ): Promise<ConversationWireModelOption[] | null> => {
    const key = placeKey(setup, cwd)
    const running = discovering.get(key)
    if (running) return running
    const discovery = (async () => {
      const scratch = cwd === undefined ? await mkdtemp(join(tmpdir(), 'acp-models-')) : null
      try {
        const folder = scratch ?? cwd!
        const input: MockAdapterSessionInput = {
          sessionId: 'model-discovery',
          workspaceId: '',
          agentId: '',
          providerId: profile.id,
          modelId: 'default',
          workspaceRoot: folder,
        }
        const probed = await probeAcpModels(profile, folder, {
          detect: () => (options.detect ?? ((value) => detectAcpCommand(profile, value.cliRuntimes)))(input),
          buildEnv: () => environment(input),
          setup,
          ...(options.spawnChild ? { spawnChild: options.spawnChild } : {}),
          ...(options.startupTimeoutMs ? { timeoutMs: options.startupTimeoutMs } : {}),
        })
        // An agent that names no models it can switch between is asked again
        // no sooner than one that failed: a list read is not a reason to.
        if (!probed) {
          failedDiscovery.set(key, Date.now())
          return null
        }
        const models = probed.options
        if (scratch === null) {
          knownModels.set(key, models)
          if (probed.current) defaultModels.set(key, probed.current)
        }
        latestModels.set(setup, models)
        failedDiscovery.delete(key)
        for (const listener of modelListeners) listener()
        return models
      } catch {
        failedDiscovery.set(key, Date.now())
        return null
      } finally {
        if (scratch) await rm(scratch, { recursive: true, force: true }).catch(() => undefined)
      }
    })().finally(() => discovering.delete(key))
    discovering.set(key, discovery)
    return discovery
  }
  // Reads the thinking levels off a set of config options, which always comes
  // whole. `onStart` says that the model has only now been chosen, so the level
  // it is on is the one that it starts on.
  const noteEffort = (state: State, configOptions: unknown, onStart: boolean) => {
    if (!Array.isArray(configOptions)) return
    const found = acpThinkingLevels(configOptions)
    const before = state.effort
    // A level that a person chose may outlast the model it was chosen on.
    const chosen = before !== undefined && before.current !== before.own
    const kept = before?.own !== undefined && found?.levels.includes(before.own) ? before.own : undefined
    state.effort = found && {
      ...found,
      own: found.offersDefault ? 'default' : onStart && !chosen ? found.current : kept,
    }
    const levels = found?.levels ?? []
    state.capabilities = { ...state.capabilities, reasoningEfforts: levels.length ? levels : null }
  }
  // Puts the session on the level that the turn asks for, or on the agent's own
  // when it asks for none. OpenCode 1.x starts a session on the first level its
  // model lists, which is the lowest, while its own terminal names none.
  const applyEffort = async (state: State, connection: AcpConnection, wanted: string | undefined) => {
    const { effort } = state
    if (!effort) return
    const asked = wanted !== undefined && effort.levels.includes(wanted)
    const value = asked ? wanted : effort.own
    if (value === undefined || value === effort.current) return
    try {
      const answer = await connection.setSessionConfigOption({
        sessionId: state.nativeId!,
        configId: effort.configId,
        value,
      })
      effort.current = value
      noteEffort(state, answer.configOptions, false)
    } catch (error) {
      // A chat on another level than the agent's own still works; one on
      // another than the person chose would not be what they asked for.
      if (asked) throw error
    }
  }
  // Tells the runtime the session's list when it differs from what it was
  // last told: after a respawn or a reload, or an agent's update. Inside a
  // turn it goes with the turn; between turns, on the session's own channel,
  // so a chat sitting idle shows the agent's new list at once.
  const reportChoices = (state: State) => {
    if (state.loading) return
    const capabilities = acpChoices(state.capabilities)
    const key = JSON.stringify(capabilities)
    if (key === state.reportedChoices) return
    state.reportedChoices = key
    reportSession(state, { capabilities })
  }
  // The title the agent gave the session, kept as the chat's generated title,
  // which never replaces a name the person typed (conversation-index.ts). It
  // is said as the models are: with the turn, or between turns on the
  // session's own channel. An update without a title (OpenCode sends one that
  // carries only metadata) or with a null one leaves the chat's name alone.
  const reportTitle = (state: State, title: string | null | undefined) => {
    const named = title?.trim()
    if (state.loading || !named || named === state.reportedTitle) return
    state.reportedTitle = named
    reportSession(state, { conversationTitle: named, titleSource: 'generated' })
  }
  // A model applied to the live session, by whichever call the agent switches
  // with. The CLI's own default row maps back to the model a new session in the
  // folder starts on. A chat reopened before any new session was seen there
  // asks the agent for it (a bare session), rather than calling the model it
  // was reopened on the default.
  const switchModel = async (state: State, connection: AcpConnection, modelId: string) => {
    const via = state.modelSwitch
    const place = placeOf(state)
    if (modelId === 'default' && via && !defaultModels.has(place))
      await discoverModels(state.input.workspaceRoot, state.setup)
    const value = modelId === 'default' ? defaultModels.get(place) : modelId
    if (!via) throw new Error(copy.server.acpConversationProvider.noModelSelection)
    if (!value) throw new Error(copy.server.acpConversationProvider.defaultModelUnknown(profile.displayName))
    const sessionId = state.nativeId!
    const switched = await selectModel(profile.displayName, modelId, () =>
      via === 'set_model'
        ? connection.setSessionModel({ sessionId, modelId: value })
        : connection.setSessionConfigOption({ sessionId, configId: via.configId, value }),
    )
    // Each model has thinking levels of its own, and a switch starts it on one.
    if (isRecord(switched)) noteEffort(state, switched.configOptions, true)
  }
  // The agent's command list, for the composer's `/` menu. ACP agents send it
  // on their own schedule — right after `session/new`, outside any turn — and
  // send it again whole when it changes, so each one replaces the last.
  const publishCommands = (state: State, available: unknown) =>
    publishConversationCommands({
      cli: profile.cli,
      cwd: state.input.workspaceRoot!,
      commands: acpConversationCommands(available),
    })
  const update = (state: State, value: SessionUpdate) => {
    // The one update read outside a turn: it describes the session, not a
    // reply, so it touches no turn state. Everything else out of turn is
    // replayed history or stray output and stays dropped.
    if (value.sessionUpdate === 'available_commands_update') return publishCommands(state, value.availableCommands)
    // The agent's options changed under the session (its list, or a model it
    // switched to itself): the list is kept and said at once, in a turn or not.
    if (value.sessionUpdate === 'config_option_update') {
      noteEffort(state, value.configOptions, false)
      const models = acpAgentModels({ configOptions: value.configOptions })
      if (models) {
        state.modelSwitch = models.via
        noteModels(state, models.options)
        void modelMemory?.write(profile.id, models.options)
      }
      reportChoices(state)
      return
    }
    // The agent named the session, often after a turn has ended.
    if (value.sessionUpdate === 'session_info_update') return reportTitle(state, value.title)
    if (state.loading) return
    // A call left running by an earlier turn has ended.
    const ended =
      (value.sessionUpdate === 'tool_call' || value.sessionUpdate === 'tool_call_update') &&
      callEnded(value) &&
      state.leftRunning.has(value.toolCallId)
    if (!state.turn && !((ended || opensContinuation(value)) && openContinuation(state)) && !ended) return
    if (ended) {
      state.leftRunning.delete(value.toolCallId)
      reportLeftRunning(state)
    }
    if (!state.turn) return
    if (state.continuation) state.continuation.replied = value.sessionUpdate === 'usage_update'
    readUpdate(state, value, state.turn)
    waitForQuiet(state)
  }
  // The context reading that came with an update, said when it has changed.
  const noteContext = (state: State, updateMeta: unknown) => {
    const contextUsed = profile.metaUsage?.contextUsed(updateMeta)
    if (contextUsed === undefined || !state.turn || state.loading) return
    const model = state.appliedModelId === 'default' ? defaultModels.get(placeOf(state)) : state.appliedModelId
    const contextWindow = profile.metaUsage?.contextWindow(state.handshakeModels, model)
    const reading = JSON.stringify([contextUsed, contextWindow])
    if (reading === state.reportedContext) return
    state.reportedContext = reading
    emit(state, 'usage_updated', { contextUsed, ...(contextWindow ? { contextWindow } : {}) })
  }
  // What an update adds to the turn that is open.
  const readUpdate = (state: State, value: SessionUpdate, turn: MockAdapterTurnInput) => {
    if (value.sessionUpdate === 'agent_message_chunk' || value.sessionUpdate === 'agent_thought_chunk') {
      if (value.content.type === 'text')
        emit(state, value.sessionUpdate === 'agent_message_chunk' ? 'content_delta' : 'reasoning_delta', {
          text: value.content.text,
        })
      if (value.sessionUpdate === 'agent_message_chunk' && value.content.type === 'text') {
        state.assistantText += value.content.text
        if (state.replyClosed) state.reply = ''
        state.replyClosed = false
        state.reply += value.content.text
      }
    } else if (value.sessionUpdate === 'tool_call' || value.sessionUpdate === 'tool_call_update') {
      const prior = state.toolCalls.get(value.toolCallId)
      // Only a new call ends the message. A call already running reports its
      // progress while the agent talks over it, and that text is one message.
      if (!prior) state.replyClosed = true
      const merged = mergeAcpToolCall(prior, value)
      const tool = readTool(merged)
      // Kept from the update that first showed a spawn, and added to as later
      // ones fill in its input: an update may retitle the call with what the
      // agent was sent to do, which is no spawn tool's name.
      const lane: AcpSubagentLane = {
        ...prior?.lane,
        ...(tool.role === 'subagent' ? { subagentLane: true } : {}),
        ...acpSubagentLaneFields(tool.title, tool.rawInput),
      }
      // Kept from the first update too: OpenCode retitles a finished
      // `todowrite` with a count ("3 todos"), which names no todo tool.
      const todo = prior?.todo === true || tool.role === 'todo' || acpTodoTool(tool.title)
      state.toolCalls.set(
        value.toolCallId,
        acpRememberedToolCall({
          ...merged,
          ...(lane.subagentLane ? { lane } : {}),
          ...(todo ? { todo } : {}),
        }),
      )
      const content = tool.content ?? []
      const diffs = acpDiffs(tool)
      // A read may name its file only in `locations`: it goes with the input,
      // as an approval's does, so the machine running the chat can tell a
      // read of the knowledge base (`classifyKnowledgeStep`).
      const readLocations = tool.kind === 'read' && Array.isArray(tool.locations) ? tool.locations : null
      const kind = lane.subagentLane ? 'subagent' : todo ? 'todo' : tool.role === 'mcp' ? 'mcp' : acpToolKind(tool.kind)
      // Said again whenever what it says has changed: an agent may start a call
      // under a placeholder and name it, or the file it is about, later.
      const renamed =
        prior && (merged.title !== prior.title || merged.name !== prior.name || merged.kind !== prior.kind)
      if (!prior || (value.rawInput ?? null) !== null || diffs.length || renamed || value.locations?.length)
        emit(state, 'tool_started', {
          toolUseId: value.toolCallId,
          toolCallId: value.toolCallId,
          kind,
          ...lane,
          // not-copy: this is a tool's name, which approval rules store and the tool-kind matcher compares.
          name: tool.name ?? tool.title ?? tool.kind ?? 'Tool',
          input: diffs.length
            ? withAcpDiffs(tool.rawInput, diffs)
            : readLocations?.length
              ? acpApprovalInput(tool.rawInput, readLocations)
              : kind === 'file_edit'
                ? withLocatedFile(tool.rawInput, tool.locations)
                : tool.rawInput,
        })
      const output =
        tool.rawOutput !== undefined
          ? acpRawOutputText(
              tool.rawOutput,
              tool.kind === 'read'
                ? content.flatMap((entry) =>
                    entry.type === 'content' && entry.content.type === 'text' ? [entry.content.text] : [],
                  )
                : undefined,
            )
          : acpTextList(
              content
                .map((entry) =>
                  entry.type === 'content' && entry.content.type === 'text'
                    ? entry.content.text
                    : entry.type === 'diff'
                      ? { path: entry.path, oldText: entry.oldText, newText: entry.newText }
                      : '',
                )
                .filter(Boolean),
            )
      // A step's pictures (a browser screenshot), kept to show under it rather
      // than as base64 in its output; on disk before the step says where. Its
      // words end with a line for any picture past those kept.
      const blocks = acpImageBlocks(content, tool.rawOutput)
      const pictures = state.input.workspaceRoot ? toolResultImages(blocks) : []
      const notShown = toolImagesNotShown(blocks, pictures.length)
      const write = pictures.length
        ? (options.saveToolImages ?? saveToolResultImages)({
            key: {
              workspaceRoot: state.input.workspaceRoot!,
              workspaceId: state.input.workspaceId,
              agentId: state.input.agentId,
            },
            toolUseId: value.toolCallId,
            images: pictures,
          })
        : null
      if (value.status === 'completed' || value.status === 'failed' || tool.rawOutput !== undefined || content.length) {
        const failed = value.status === 'failed' || (value.status === 'completed' && tool.status === 'failed')
        const payload: Record<string, unknown> = {
          toolUseId: value.toolCallId,
          toolCallId: value.toolCallId,
          output: !notShown
            ? output
            : typeof output === 'string'
              ? [output, notShown].filter(Boolean).join('\n')
              : Array.isArray(output)
                ? [...output, notShown]
                : output,
          status: failed ? 'error' : value.status === 'completed' ? 'success' : 'running',
          isError: failed,
          ...(tool.exitCode !== undefined ? { exitCode: tool.exitCode } : {}),
          partial: value.status !== 'completed' && value.status !== 'failed',
        }
        // The same list, which the write trims of any file it could not make.
        if (write) payload.images = write.paths
        emit(
          state,
          'tool_output',
          payload,
          write?.written.then(() => {
            if (!write.paths.length) delete payload.images
          }),
        )
      }
    } else if (value.sessionUpdate === 'plan') {
      state.replyClosed = true
      const toolUseId = `plan_${turn.turnId}`
      emit(state, 'tool_started', {
        toolUseId,
        toolCallId: toolUseId,
        kind: 'todo',
        // not-copy: this is a tool's name, which approval rules store and the tool-kind matcher compares.
        name: 'Plan',
        input: { todos: value.entries.map((entry) => ({ content: entry.content, status: entry.status })) },
      })
      emit(state, 'tool_output', { toolUseId, toolCallId: toolUseId, output: '', status: 'success' })
    } else if (value.sessionUpdate === 'usage_update') {
      emit(state, 'usage_updated', {
        contextWindow: value.size,
        contextUsed: value.used,
        ...(value.cost?.currency === 'USD' ? { costUsd: value.cost.amount } : {}),
      })
    }
  }
  // What a session reopened with no new one seen in its folder goes back to: the
  // mode it reports, unless that is one a turn or a preset put it in, which
  // would hold an ordinary turn in Plan or run it looser than was asked for.
  // Then it is the first mode on offer that is neither.
  const reopenedMode = (modes: readonly string[], current: string | undefined): string | undefined => {
    const chosen = new Set(['ask', ...Object.values(profile.presets ?? {}).map((launch) => launch.mode)])
    return [current, ...modes].find((mode) => mode !== undefined && !isPlanMode(mode) && !chosen.has(mode)) ?? current
  }
  // The agent's session mode for a turn: the chat's own (Plan) when it chose
  // one, else the mode the permission preset puts the agent in, else the one
  // the agent opened the session in. Set before every turn, so a session
  // reloaded in another mode, or switched from inside it, is put back.
  const applySessionMode = async (state: State, turnMode: MockAdapterTurnInput['mode']) => {
    const presetMode = acpPresetSessionMode(profile, state.input.permissionPreset, state.input.permissionMode)
    const desired =
      !turnMode || turnMode === 'default'
        ? (presetMode ?? state.defaultMode)
        : turnMode === 'plan'
          ? (state.planMode ?? turnMode)
          : turnMode
    // No mode to ask for (an agent that offers no modes has no current one
    // either): the turn runs in whatever mode the agent is in.
    if (!desired) return
    // Worded as a refusal of the preset, so the runtime can start the chat
    // again with no preset rather than leave it unable to answer.
    if (desired === presetMode && !state.modes.includes(desired))
      throw new Error(copy.server.acpConversationProvider.theSessionModeThisPermission(desired, profile.displayName))
    if (!state.modes.includes(desired)) throw new Error(copy.server.acpConversationProvider.thisModeIsUnavailableFrom)
    if (state.modeConfigId)
      await state.connection!.setSessionConfigOption({
        sessionId: state.nativeId!,
        configId: state.modeConfigId,
        value: desired,
      })
    else await state.connection!.setSessionMode({ sessionId: state.nativeId!, modeId: desired })
  }
  // A failure of the start with how to sign in added to it. An agent that
  // BuildDog knows only by its command is given its own words for that, and
  // only when a sign-in is what failed.
  const withSignIn = (message: string, failure: AgentFailure | null) => {
    if (!profile.handshakeSignIn) return { message: `${message} ${profile.authHint}`, failure }
    if (failure?.kind !== 'auth_expired') return { message, failure }
    const { hint, terminal } = profile.handshakeSignIn.failure()
    return {
      message: hint ? `${message} ${hint}` : message,
      failure: terminal ? { ...failure, terminalSignIn: true as const } : failure,
    }
  }
  const environment = async (input: MockAdapterSessionInput): Promise<NodeJS.ProcessEnv> =>
    (options.buildEnv ?? acpEnvironment)(input)
  const ensure = async (state: State) => {
    if (state.connection) return
    if (state.starting) return state.starting
    state.setup = chatAgentSetup(state.input)
    state.starting = (async () => {
      try {
        await startAgent(state)
      } catch (error) {
        if (!(error instanceof AcpAddedServersError)) throw error
        state.refusedServers = handedExtensionServers(addedServers(state)).generation
        try {
          await startAgent(state)
        } catch (without) {
          // It does not start without them either, so they are not the reason.
          state.refusedServers = undefined
          throw without
        }
      }
    })().finally(() => {
      state.starting = undefined
    })
    return state.starting
  }
  const startAgent = async (state: State): Promise<void> => {
    const side = await openSideChannel()
    if (side)
      try {
        return await startChild(state, side)
      } catch (error) {
        if (!(error instanceof AcpSideChannelError)) throw error
      }
    await startChild(state, null)
  }
  // The MCP servers a session is opened with beside the gateway: the ones
  // picked for this chat, then the person's for every project.
  const addedServers = (state: State): ConversationMcpServer[] => {
    const picked = (state.input.mcpServers ?? []).filter((server) => !isStudioGatewayName(server.id))
    const everyProject = (options.addedMcpServers?.() ?? []).filter(
      ({ id }) => !isStudioGatewayName(id) && !picked.some((server) => server.id === id),
    )
    return [...picked, ...everyProject]
  }
  // A server that the person switched on, off or changed since the session was
  // opened. ACP cannot change a session's servers, so its agent is started
  // again and reopens it, unless it still runs something of its own.
  const followAddedServers = (state: State) => {
    if (!state.connection || state.leftRunning.size) return
    if (state.addedServers !== handedExtensionServers(addedServers(state)).generation) dispose(state)
  }
  // An agent found to have no side channel (another major version) is not
  // offered one again until the app restarts.
  let sideChannelMissing = false
  const openSideChannel = async (): Promise<AcpSideChannelLaunch | null> =>
    profile.sideChannel && !sideChannelMissing ? profile.sideChannel.open() : null
  const startChild = async (state: State, side: AcpSideChannelLaunch | null): Promise<void> => {
    const command = await (options.detect ?? ((input) => detectAcpCommand(profile, input.cliRuntimes)))(state.input)
    // The managed policy's variables go last, over the person's own and the preset's (agent-policy.ts).
    const env = withAgentConfigDir(
      profile.cli,
      withPolicyAgentEnv(profile.cli, { ...(await environment(state.input)), ...profile.env }),
      state.setup,
    )
    // A JSON document the preset sets (OpenCode's config content) joins the
    // person's own rather than replacing it.
    const preset = acpLaunchEnv(profile, state.input.permissionPreset, state.input.permissionMode)
    if (profile.cli === 'opencode') {
      const held = opencodeUnderCap(state.input.workspaceRoot!, localOpencodeSetup(env, state.setup), preset)
      if ('refused' in held) throw new Error(held.refused)
      mergeEnv(env, held.env)
    } else mergeEnv(env, preset)
    const grokRefused = profile.cli === 'grok' ? grokChatRefusal(env, state.setup) : null
    if (grokRefused) throw new Error(grokRefused)
    // The person's config.toml can switch off the question that Kimi asks before
    // a dangerous command. The variable outranks the file (measured on 2.1.1).
    if (profile.cli === 'kimi-code' && policyAsksFirst()) env.KIMI_CODE_DANGEROUS_COMMAND_GUARD = 'true'
    mergeEnv(env, side?.env)
    const secrets = secretValues(profile, env)
    const clean: CleanText = (text) => withoutValues(text, secrets)
    state.clean = clean
    const gateway = await options.resolveStudioMcpServer?.().catch(() => null)
    if (state.closed) throw new Error(copy.server.acpConversationProvider.conversationWasStoppedDuringStartup)
    const sdk = await import('@agentclientprotocol/sdk/unstable')
    if (state.closed) throw new Error(copy.server.acpConversationProvider.conversationWasStoppedDuringStartup)
    // The child is issued its own gateway token, bound to this chat, in its
    // environment, and taken back when it ends. The gateway entry the
    // session is opened with carries the same value (openSession).
    const launch = acpLaunchToken(state.input, profile.cli)
    const child = spawnCliHostChild(
      {
        command,
        args: [
          ...acpLaunchArgv(profile, state.input.permissionPreset, state.input.permissionMode),
          ...(side?.args ?? []),
        ],
        cwd: state.input.workspaceRoot ?? '',
        env,
        launch,
      },
      { spawn: options.spawnChild ?? spawn },
    )
    state.child = child
    state.spawnedAt = Date.now()
    // The end of what the CLI printed, kept for the message of a start or a
    // turn it ends: a build that refuses a permission flag says so here and
    // only here, and that sentence is what lets the runtime start the chat
    // again with no flag (`looksLikePermissionSettingRefusal`).
    let stderrTail = ''
    child.stderr.on('data', (data: Buffer | string) => {
      stderrTail = `${stderrTail}${data.toString()}`.slice(-STDERR_TAIL_CHARS)
    })
    const childClosed = new Promise<void>((resolve) => child.once('close', () => resolve()))
    // A CLI that cannot be started is reported as that, not as a protocol
    // failure followed by a sign-in hint that would send the person the
    // wrong way. Later errors close the stream, which rejects what is pending.
    let spawnError: Error | undefined
    const spawnFailed = new Promise<never>((_, reject) =>
      child.on('error', (error) => {
        if (child.pid !== undefined) return
        spawnError = error
        reject(error)
      }),
    )
    spawnFailed.catch(() => undefined)
    child.stdin.on('error', () => undefined)
    // Set while the agent is asked to open a session with the added servers.
    let openingWithAdded = false
    // Set when the agent ended by itself, rather than by `dispose`.
    let endedByItself = false
    child.on('close', () => {
      if (state.child !== child) return
      endedByItself = true
      state.child = undefined
      state.connection = undefined
      // It never answered with the channel's options, and is started again without them.
      if (side && !state.side) return
      state.side?.close()
      state.side = undefined
      state.prompted = undefined
      // The runtime clears the list of what was running with the child.
      state.leftRunning.clear()
      const exited = {
        message: withStderrTail(
          copy.server.acpConversationProvider.processExited(profile.displayName),
          stderrTail,
          secrets,
        ),
      }
      endContinuation(state, 'turn_failed', exited)
      cancelPermissions(state)
      if (state.queue) {
        emit(state, 'turn_failed', exited)
        state.queue.end()
      }
      state.input.onChildExited?.()
    })
    // The bytes since the last newline: only the chunk's first and last
    // newline matter, found natively rather than by walking every byte.
    let frameBytes = 0
    const boundedInput = (Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>).pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          const first = chunk.indexOf(10)
          const oversized =
            first < 0 ? frameBytes + chunk.length > MAX_FRAME_BYTES : frameBytes + first > MAX_FRAME_BYTES
          frameBytes = first < 0 ? frameBytes + chunk.length : chunk.length - chunk.lastIndexOf(10) - 1
          if (oversized) {
            dispose(state)
            throw new Error(copy.server.acpConversationProvider.aCPProtocolFrameExceedsThe)
          }
          controller.enqueue(chunk)
        },
      }),
    )
    const connection = acpConnection(
      sdk,
      {
        // A child that has been replaced (a permission change relaunches it)
        // can still be flushing what it said last; none of it belongs to the
        // turn its replacement is running.
        requestPermission: (params) =>
          state.child === child ? permission(state, params) : Promise.resolve({ outcome: { outcome: 'cancelled' } }),
        sessionUpdate: async (params) => {
          if (state.child !== child) return
          if (params.sessionId !== state.nativeId && !state.loading) return
          update(state, params.update)
          noteContext(state, params._meta)
        },
        form: async (params) => {
          if (state.child !== child || !('sessionId' in params) || params.sessionId !== state.nativeId)
            return { action: 'decline' }
          const from = typeof params.toolCallId === 'string' ? { toolUseId: params.toolCallId } : {}
          return answerAcpForm(params, (questions) => askQuestions(state, questions, from))
        },
      },
      sdk.ndJsonStream(Writable.toWeb(child.stdin), boundedInput),
    )
    // Each request of the start is timed by itself, so a long conversation
    // being reopened is not cut short by what came before it.
    const starting = timedAcpConnection(connection, options.startupTimeoutMs ?? ACP_STARTUP_REQUEST_MS)
    const initialize = async () => {
      const hello = await starting.initialize({
        protocolVersion: sdk.PROTOCOL_VERSION,
        clientInfo: { name: 'builddog', version: '1' },
        clientCapabilities: profile.handshakeSignIn
          ? { ...ACP_CHAT_CAPABILITIES, ...ACP_TERMINAL_SIGN_IN }
          : ACP_CHAT_CAPABILITIES,
        ...(profile.handshakeMeta ? { _meta: profile.handshakeMeta } : {}),
      })
      if (hello.protocolVersion !== sdk.PROTOCOL_VERSION)
        throw new Error(copy.server.acpConversationProvider.aCPProtocolVersionIsIncompatible)
      profile.handshakeSignIn?.offered(hello.authMethods ?? [], clean)
      const tooOld = acpAgentTooOld(profile, hello.agentInfo?.version)
      if (tooOld) throw new AcpAgentVersionError(tooOld)
      if (profile.sideChannel && !profile.sideChannel.speaks(hello.agentInfo?.version ?? undefined)) {
        sideChannelMissing = true
        if (side) throw new AcpSideChannelError()
      }
      if (side) {
        const channel = await side.connect(sideHandlers(state)).catch(() => {
          throw new AcpSideChannelError()
        })
        if (state.closed || state.child !== child) {
          channel.close()
          throw new Error(copy.server.acpConversationProvider.conversationWasStoppedDuringStartup)
        }
        state.side = channel
      }
      // Grok lists its commands in the handshake, before any session.
      const advertised = hello._meta?.availableCommands
      if (Array.isArray(advertised)) publishCommands(state, advertised)
      state.handshakeModels = hello._meta?.modelState
      state.loadSupported = hello.agentCapabilities?.loadSession === true
      state.resumeSupported = Boolean(hello.agentCapabilities?.sessionCapabilities?.resume)
      state.forkSupported = Boolean(hello.agentCapabilities?.sessionCapabilities?.fork)
      state.mcpCapabilities = hello.agentCapabilities?.mcpCapabilities ?? undefined
      state.capabilities = {
        ...baseCapabilities(profile),
        resume: reopens(state),
        ...(state.side ? { questions: true } : {}),
        ...(profile.promptsJoin?.(hello.agentInfo?.version ?? undefined) ? { steer: true } : {}),
        images: hello.agentCapabilities?.promptCapabilities?.image === true,
      }
      if (profile.authenticate && hello.authMethods?.some((method) => method.id === profile.authenticate))
        await starting.authenticate({ methodId: profile.authenticate }).catch((error) => {
          // Signed in, it answers at once. Cursor signed out opens its sign-in
          // in a browser and waits for the person.
          throw error instanceof AcpRequestTimeoutError ? signedOutError(profile) : error
        })
      // An agent that can say whether it is signed in is asked before a
      // session opens, so a signed-out one fails here with how to sign in
      // (the hint added below) rather than part way into the first turn.
      // Any other state, or no answer, goes on as before.
      if (hello.agentCapabilities?.auth?.status) {
        const status = await starting.authStatus().catch(() => null)
        if (status?.state === 'unauthenticated') throw signedOutError(profile)
      }
      // Replayed history is suppressed while loading. The flag must drop on
      // every exit, or the failure this startup reports is suppressed too
      // and the turn that triggered a reload never receives a terminal event.
      state.loading = true
      try {
        await openSession(
          starting,
          (hello.authMethods ?? []).map((method) => method.id),
          profile.shortToolList?.(hello.agentInfo?.version ?? undefined) === true,
        )
      } finally {
        state.loading = false
      }
      if (state.closed || state.child !== child || child.exitCode !== null)
        throw new Error(copy.server.acpConversationProvider.conversationWasStoppedDuringStartup)
      state.connection = connection
    }
    const openSession = async (connection: AcpConnection, authMethods: readonly string[], shortToolList: boolean) => {
      const resumeId = state.nativeId ?? state.input.resumeSessionId
      state.replayHistory = Boolean(resumeId && !reopens(state)) || state.seedPending
      // The app's gateway and the session's own servers, on a new session
      // and a reopened one alike. ACP names a server's environment outright,
      // so the gateway's entry carries this child's token itself: it travels
      // in the request, on the child's stdin, and is never on a command line
      // or in a file. Under the name a terminal launch pins the gateway into
      // the workspace's config with, so an agent that also reads that file
      // runs the session's in its place.
      const gatewayEntry = gateway
        ? studioGatewayForChat(
            gateway,
            { workspaceId: state.input.workspaceId, agentId: state.input.agentId, cli: profile.cli },
            launch ? { value: launch.token } : null,
          )
        : null
      if (gatewayEntry && shortToolList) gatewayEntry.env = { ...gatewayEntry.env, [SHORT_TOOL_LIST_ENV]: '1' }
      const added = addedServers(state)
      const { generation } = handedExtensionServers(added)
      const refused = generation === state.refusedServers
      const reachable = acpMcpServers(
        added,
        { ...state.mcpCapabilities, ...(profile.acceptsHttpMcp ? { http: true } : {}) },
        env,
      )
      secrets.push(...serverSecretValues(reachable.servers))
      const mcpServers = [
        ...acpMcpServers(gatewayEntry ? [gatewayEntry] : [], undefined, env).servers,
        ...(refused ? [] : reachable.servers),
      ]
      const cwd = state.input.workspaceRoot!
      state.opened = { cwd, mcpServers }
      openingWithAdded = !refused && reachable.servers.length > 0
      let began = false
      const signedIn = <T>(open: () => Promise<T>) => withQuietSignIn(profile, connection, authMethods, env, open)
      const fresh = () => {
        began = true
        return signedIn(() => connection.newSession({ cwd, mcpServers }))
      }
      let session:
        Awaited<ReturnType<typeof fresh>> | Awaited<ReturnType<AcpConnection['loadSession' | 'resumeSession']>>
      if (resumeId && reopens(state)) {
        try {
          const reopened = { sessionId: resumeId, cwd, mcpServers }
          session = await signedIn(() =>
            state.loadSupported ? connection.loadSession(reopened) : connection.resumeSession(reopened),
          )
        } catch (error) {
          // The agent answered that it cannot load this session (it was
          // deleted, or the cursor came from another machine). Asking again
          // would fail on every turn, so continue in a new session, carry the
          // conversation over as context, and say so. Any other answer (the
          // session is busy, a rate limit, an internal error) and a request
          // that was never answered fail this turn and keep the id, since
          // the session may still be there to reopen next time.
          if (!isMissingSessionError(error)) throw error
          session = await fresh()
          state.replayHistory = true
          state.resumeNotice = copy.server.acpConversationProvider.couldNotReopenItsPrevious(profile.displayName)
        }
      } else session = await fresh()
      openingWithAdded = false
      state.addedServers = generation
      // Another set opened, so the refused one is tried again when it is back.
      if (!refused) state.refusedServers = undefined
      // For the chat's MCP card. ACP does not say how a server connected, so
      // one that was handed over has no state.
      const words = copy.server.acpConversationProvider
      const leftOut = new Map(reachable.leftOut.map((server) => [server.id, server.transport.toUpperCase()]))
      publishMcpServerStatus({
        cli: profile.cli,
        cwd,
        replace: true,
        servers: added.map(({ id }) => {
          const transport = leftOut.get(id)
          if (transport)
            return { id, status: 'failed', error: words.cannotConnectToMcpServer(profile.displayName, transport) }
          return refused ? { id, status: 'failed', error: words.didNotOpenWithMcpServers(profile.displayName) } : { id }
        }),
      })
      // An agent with no channel for standing instructions is told where
      // the knowledge base is at the top of the first message its session
      // is sent; a session reopened was told when it began.
      state.knowledgeOwed = Boolean(state.input.knowledgeBase) && began
      state.nativeId = 'sessionId' in session ? String(session.sessionId) : resumeId
      state.modes = session.modes?.availableModes.map((mode) => mode.id) ?? []
      let currentMode = session.modes?.currentModeId
      const modeConfig = session.configOptions?.find((option) => option.category === 'mode')
      state.modeConfigId = modeConfig?.id
      if (!state.modes.length && modeConfig && 'options' in modeConfig) {
        state.modes = modeConfig.options.flatMap((option) =>
          'value' in option ? [option.value] : option.options.map((entry) => entry.value),
        )
        currentMode = modeConfig.currentValue
      }
      state.planMode = state.modes.find((mode) => mode === 'plan') ?? state.modes.find(isPlanMode)
      state.capabilities.planMode = state.planMode !== undefined
      const modeKey = JSON.stringify([
        placeOf(state),
        acpLaunchArgv(profile, state.input.permissionPreset, state.input.permissionMode),
      ])
      if (began && currentMode) defaultModes.set(modeKey, currentMode)
      const knownMode = defaultModes.get(modeKey)
      state.defaultMode =
        knownMode && state.modes.includes(knownMode) ? knownMode : reopenedMode(state.modes, currentMode)
      // The agent's models, and the chat's applied to it. Applied after a
      // load too: Cursor reopens a session on its global default, not on the
      // model the session last ran.
      const models = acpAgentModels(session, state.handshakeModels)
      state.modelSwitch = models?.via
      if (began && models?.current) defaultModels.set(placeOf(state), models.current)
      state.appliedModelId = state.input.modelId
      noteModels(state, models?.options ?? [])
      if (models) void modelMemory?.write(profile.id, models.options)
      // A chat moved to Default while its child was away reopens on the model
      // it left.
      const defaultModel = defaultModels.get(placeOf(state))
      const leftBehind =
        !began &&
        !profile.loadsOnDefaultModel &&
        defaultModel !== undefined &&
        models?.current !== undefined &&
        models.current !== defaultModel
      state.effort = undefined
      noteEffort(state, session.configOptions, began)
      if (state.input.modelId !== 'default' || leftBehind) await switchModel(state, connection, state.input.modelId)
    }
    try {
      await Promise.race([initialize(), spawnFailed])
    } catch (error) {
      const sideOpened = state.side !== undefined
      // A Stop, or a chat that was settled, ended this start: nothing was
      // refused, and no other agent is wanted.
      const calledOff = state.cancelled || state.closed || (state.child !== child && !endedByItself)
      dispose(state)
      // Whatever stopped it before the channel was open may be the channel's
      // own options, so it is tried without them, which says any other reason.
      if (
        side &&
        !sideOpened &&
        child.pid !== undefined &&
        !calledOff &&
        !(error instanceof AcpRequestTimeoutError) &&
        !(error instanceof AcpAgentVersionError)
      )
        throw new AcpSideChannelError()
      if (child.pid === undefined) {
        if (!options.detect) forgetAcpCommand(profile)
        throw new Error(
          copy.server.acpConversationProvider.couldNotBeStartedFrom(profile.displayName, command, spawnError?.message),
        )
      }
      // An added server may be why the session did not open, so the chat is
      // tried without them, unless the agent gave another reason.
      if (openingWithAdded && !calledOff && !acpErrorFailure(error, profile)) throw new AcpAddedServersError()
      // Not a sign-in problem, so without the sign-in hint.
      if (error instanceof AcpModelSelectionError || error instanceof AcpAgentVersionError) throw error
      // What it printed as it went is all read once it has closed.
      await Promise.race([childClosed, new Promise((resolve) => setTimeout(resolve, 250))])
      const message = withStderrTail(acpErrorText(error, clean), stderrTail, secrets)
      // Nor is an agent that took too long.
      if (error instanceof AcpRequestTimeoutError)
        throw new AgentFailureError(message, { kind: 'unknown', retryable: true, cli: profile.cli })
      // The agent's own word that it is not signed in is marked as a
      // sign-in, so that every client offers one in the chat. Any other
      // failure keeps the hint in its words but is marked as not a sign-in,
      // or the hint alone would read as one and send the person round a
      // sign-in that cannot help.
      const { message: said, failure } = withSignIn(message, acpErrorFailure(error, profile))
      throw new AgentFailureError(said, failure ?? { kind: 'unknown', retryable: true, cli: profile.cli })
    }
  }
  return {
    id: profile.id,
    // Read each time: a person can rename an agent that they added.
    get displayName() {
      return profile.displayName
    },
    capabilities: baseCapabilities(profile),
    sessions: 'stateful',
    acceptsMcpServers: true,
    listModels: () => ['default', ...(latestModels.get(machineAgentSetup()) ?? []).map((model) => model.id)],
    async listAgentModels(input) {
      // Asked for a chat to be started, which starts in this machine's setup.
      const setup = machineAgentSetup()
      const key = placeKey(setup, input.cwd)
      const known = input.cwd === undefined ? latestModels.get(setup) : knownModels.get(key)
      if (known) return known
      const saved = await modelMemory?.read(profile.id)
      if (saved) return saved
      if (!input.probe) return null
      const failedAt = failedDiscovery.get(key)
      if (failedAt !== undefined && Date.now() - failedAt < DISCOVERY_RETRY_MS) return null
      return discoverModels(input.cwd, setup)
    },
    onAgentModelsChanged(listener) {
      modelListeners.add(listener)
      return () => modelListeners.delete(listener)
    },
    async startSession(input) {
      const refused = input.permissionPreset ? presetRefusal(profile, input.permissionPreset) : null
      // Marked, so the runtime knows this is the preset's refusal (Cursor's
      // Manual) and may start the chat again with no flag; or, for a CLI
      // where that would be unsafe (Antigravity's Manual), that it must not.
      const final = finalRefusal(profile, input.permissionPreset)
      if (refused && final) throw Object.assign(new Error(final), { permissionRefusedFinal: true })
      if (refused) throw Object.assign(new Error(refused), { permissionRefused: true })
      const state: State = {
        input,
        setup: chatAgentSetup(input),
        closed: false,
        loading: false,
        loadSupported: false,
        resumeSupported: false,
        forkSupported: false,
        cancelled: false,
        pending: new Map(),
        toolCalls: new Map(),
        lastActivityAt: Date.now(),
        spawnedAt: null,
        capabilities: baseCapabilities(profile),
        modes: [],
        history: [],
        replayHistory: false,
        seedPending: input.seedFromHistory === true,
        assistantText: '',
        reply: '',
        replyClosed: false,
        leftRunning: new Map(),
      }
      sessions.set(input.sessionId, state)
      try {
        await ensure(state)
      } catch (error) {
        sessions.delete(input.sessionId)
        throw error
      }
      const notice = state.resumeNotice
      state.resumeNotice = undefined
      state.reportedChoices = JSON.stringify(acpChoices(state.capabilities))
      return [
        event(state, 'session_started', { providerSessionId: state.nativeId, capabilities: state.capabilities }),
        ...(notice ? [event(state, 'session_updated', { providerSessionId: state.nativeId, notice })] : []),
      ]
    },
    async sendTurn(input) {
      const state = sessions.get(input.sessionId)
      if (!state || state.closed) throw new Error(copy.server.acpConversationProvider.aCPSessionIsUnavailable)
      // A stopped turn the agent is still winding down is over from the
      // person's side: wait for it (the watchdog bounds the wait).
      if (state.turn && state.cancelled) await state.turnEnded
      if (state.closed) throw new Error(copy.server.acpConversationProvider.aCPSessionIsUnavailable)
      // The person's message takes over from what the agent was saying by itself.
      completeContinuation(state)
      if (state.turn) throw new Error(copy.server.acpConversationProvider.aCPTurnIsAlreadyActive)
      const queue: Queue = new PushStream()
      let turnEnded = () => {}
      state.turnEnded = new Promise<void>((resolve) => {
        turnEnded = resolve
      })
      state.queue = queue
      state.turn = input
      state.cancelled = false
      state.assistantText = ''
      state.reply = ''
      state.replyClosed = false
      const abort = () => void cancelTurn(state)
      input.signal?.addEventListener('abort', abort, { once: true })
      void (async () => {
        try {
          // Turned away here, before any child is asked: marked `refused`, so
          // the runtime does not read it as the CLI refusing its permission
          // flag and send the command again with no flag, where it is allowed.
          const refusal = permissionCommandRefusal(profile, state.input.permissionPreset, input.message)
          if (refusal) {
            emit(state, 'turn_failed', { message: refusal, refused: true })
            return
          }
          const previousId = state.nativeId
          followAddedServers(state)
          await ensure(state)
          // A reconnect can land in a different session; record it as the
          // resume cursor, or the next restart would try the old one again.
          if (state.nativeId !== previousId || state.resumeNotice) {
            const notice = state.resumeNotice
            state.resumeNotice = undefined
            emit(state, 'session_updated', { providerSessionId: state.nativeId, ...(notice ? { notice } : {}) })
          }
          if (input.signal?.aborted || state.cancelled) throw new Error('interrupted')
          // A model switched since the session last ran lands here, before the
          // prompt, so this turn is the first on the new model.
          if (state.input.modelId !== state.appliedModelId) {
            await switchModel(state, state.connection!, state.input.modelId)
            state.appliedModelId = state.input.modelId
          }
          await applyEffort(state, state.connection!, input.reasoningEffort)
          reportChoices(state)
          await applySessionMode(state, input.mode)
          // not-copy: the checkpoint hook reads this as a tool's name, and the tool-kind matcher compares it.
          await state.input.onBeforeTool?.('ACP agent turn')
          emit(state, 'turn_started', { providerSessionId: state.nativeId })
          // A slash command runs only from the start of the prompt, so the
          // replayed conversation waits for the next message rather than
          // pushing the command off it and into prose.
          const command = leadingCommandFor(input.message, { cli: profile.cli, cwd: state.input.workspaceRoot })
          // not-copy: This replays the conversation so far to the agent as part of its input.
          const prior =
            state.replayHistory && !command
              ? [
                  ...(state.input.fallbackHistory ?? []).map((message) => `${message.role}: ${message.content}`),
                  ...state.history.map((turn) => `User: ${turn.user}\nAssistant: ${turn.assistant}`),
                ].join('\n\n')
              : ''
          const told = state.knowledgeOwed && !command ? state.input.knowledgeBase?.instruction : undefined
          const message = told ? `${told}\n\n${input.message}` : input.message
          const prompt: PromptRequest['prompt'] = [
            {
              type: 'text',
              // not-copy: this is the prompt that seeds the agent with the earlier conversation, which only the agent reads.
              text: prior ? `Previous conversation:\n${prior}\n\nUser: ${message}` : message,
            },
          ]
          const seeding = Boolean(prior)
          if (input.attachments?.length && !state.capabilities.images)
            throw new Error(copy.server.acpConversationProvider.thisACPAgentDoesNot)
          for (const attachment of input.attachments ?? [])
            prompt.push({ type: 'image', data: attachment.dataBase64, mimeType: attachment.mediaType })
          // A Stop that landed while the model, the mode or the checkpoint was
          // being set reached an agent with no prompt to cancel. Sent now, the
          // prompt would run on until the watchdog ended the process.
          if (input.signal?.aborted || state.cancelled) {
            emit(state, 'turn_failed', { reason: 'interrupted' })
            return
          }
          state.prompted = { turnId: input.turnId, mode: input.mode }
          const joined: NonNullable<State['joined']> = (state.joined = [])
          let result = await state.connection!.prompt({ sessionId: state.nativeId!, prompt })
          // The turn is over once every message that joined it is answered too:
          // one that came as the agent finished is a reply of its own.
          let asked = input.message
          for (let next = joined.shift(); next; next = joined.shift()) {
            asked += `\n\n${next.message}`
            result = await next.answer
          }
          state.joined = undefined
          const spent = result.usage ?? profile.metaUsage?.turn(result._meta)
          // The agent has the conversation now. Until it answered the prompt
          // (a refused image, an agent that died on it) the conversation is
          // owed still, to the next message and after a restart too, as Codex
          // owes it until its turn starts.
          if (!command) {
            state.replayHistory = false
            state.seedPending = false
            state.knowledgeOwed = false
          }
          if (seeding) emit(state, 'session_updated', { historySeeded: true })
          if (spent)
            emit(state, 'usage_updated', {
              inputTokens: spent.inputTokens,
              outputTokens: spent.outputTokens,
            })
          const stopped = state.cancelled || result.stopReason === 'cancelled'
          const failed = stopped ? undefined : profile.replyFailure?.(state.assistantText)
          if (failed) {
            emit(state, 'turn_failed', {
              message: failed.message,
              ...(failed.kind ? { failure: { kind: failed.kind, retryable: false, cli: profile.cli } } : {}),
            })
            return
          }
          if (!stopped) state.history.push({ user: asked, assistant: state.assistantText })
          // What the turn spent, as the agent's own protocol counts it.
          const usage = spent
            ? turnUsageOf({
                inputTokens: spent.inputTokens,
                outputTokens: spent.outputTokens,
                cacheReadTokens: spent.cachedReadTokens ?? undefined,
                cacheWriteTokens: spent.cachedWriteTokens ?? undefined,
              })
            : null
          // A reply cut short, or refused, is said to be: what came of it stays.
          const unfinished = stopped ? undefined : acpUnfinishedReply(result.stopReason, profile.displayName)
          if (unfinished) {
            emit(state, 'turn_failed', {
              message: unfinished,
              failure: { kind: 'unknown', retryable: true, cli: profile.cli },
              ...(usage ? { usage } : {}),
            })
            return
          }
          if (!stopped) leaveRunning(state)
          const reply = state.reply.trim() ? state.reply : ''
          emit(
            state,
            stopped ? 'turn_failed' : 'turn_completed',
            stopped
              ? { reason: 'interrupted' }
              : {
                  stopReason: result.stopReason,
                  ...(reply ? { text: reply } : {}),
                  ...(usage ? { usage } : {}),
                },
          )
        } catch (error) {
          // One that comes from the start of a new child already says how to sign in.
          const told = error instanceof AgentFailureError || !profile.handshakeSignIn
          const kind = state.cancelled ? null : acpErrorFailure(error, profile)
          const said = acpErrorText(error, state.clean)
          const { message, failure } = told ? { message: said, failure: kind } : withSignIn(said, kind)
          emit(state, 'turn_failed', {
            message: state.cancelled ? 'interrupted' : message,
            ...(failure ? { failure } : {}),
          })
        } finally {
          input.signal?.removeEventListener('abort', abort)
          if (state.cancelWatchdog) clearTimeout(state.cancelWatchdog)
          state.cancelWatchdog = undefined
          closeTurn(state)
          turnEnded()
        }
      })()
      return inOrder(queue)
    },
    // The message goes in as a second prompt, which the running turn answers
    // with its own. A command is not sent so: it would run beside the turn.
    async steer(input) {
      const state = sessions.get(input.sessionId)
      const words = copy.main.conversationRuntime
      if (!state?.joined || !state.connection || !state.nativeId || state.cancelled)
        return { ok: false, message: words.theAgentHasJustFinished }
      if (
        state.turn?.turnId !== input.turnId ||
        state.capabilities.steer !== true ||
        (input.attachments?.length && !state.capabilities.images) ||
        leadingCommandFor(input.message, { cli: profile.cli, cwd: state.input.workspaceRoot })
      )
        return { ok: false, message: words.thisAgentCannotTakeA }
      const answer = state.connection.prompt({
        sessionId: state.nativeId,
        prompt: [
          { type: 'text', text: input.message },
          ...(input.attachments ?? []).map((image) => ({
            type: 'image' as const,
            data: image.dataBase64,
            mimeType: image.mediaType,
          })),
        ],
      })
      // Read when the turn's own prompt is answered; one that fails before then
      // is not an error that nobody handles.
      answer.catch(() => undefined)
      state.joined.push({ message: input.message, answer })
      return { ok: true }
    },
    resolveApproval(input) {
      const state = sessions.get(input.sessionId),
        pending = state?.pending.get(input.requestId)
      if (!state || !pending) return []
      const decided = pending.decide({ approved: input.approved, answers: input.answers })
      state.pending.delete(input.requestId)
      waitForQuiet(state)
      return [event(state, 'approval_resolved', { requestId: input.requestId, ...decided })]
    },
    // ACP's `session/fork` branches a session as it stands now and names no
    // point inside it, so it is used only for a fork made at the newest reply,
    // and only on the chat's own running agent: the branch is made now, while
    // the parent's session still ends there, and the fork's child opens it
    // with `session/load` or `session/resume` (without either it could not).
    // Anything else, or a branch the agent refuses, starts the fork in a new
    // session handed the conversation as text.
    async fork(input) {
      const state = sessions.get(input.sessionId)
      const connection = state?.connection
      if (
        !input.latest ||
        !state ||
        !connection ||
        !state.nativeId ||
        !state.opened ||
        state.turn ||
        state.closed ||
        !state.forkSupported ||
        !reopens(state) ||
        // A session still owed the conversation (a seeded fork not yet sent a
        // message, a reload that fell back to a new session) holds none of it:
        // a branch of it would be just as empty.
        state.replayHistory ||
        state.seedPending
      )
        return { ok: true, cursor: null }
      try {
        // Without the gateway: its entry carries this chat's token, and the
        // branch is another chat's, whose own child opens it with its own.
        const branched = await connection.forkSession({
          sessionId: state.nativeId,
          cwd: state.opened.cwd,
          mcpServers: state.opened.mcpServers.filter((server) => !isStudioGatewayName(server.name)),
        })
        return { ok: true, cursor: { sessionId: String(branched.sessionId), at: null } }
      } catch {
        return { ok: true, cursor: null }
      }
    },
    // ACP has no way to take a session back, so the chat goes on in a new one,
    // and its next message carries the conversation that stays. The session it
    // leaves is kept by the agent as it was.
    rewindsFromHistory: true,
    async rewind(input) {
      const state = sessions.get(input.sessionId)
      if (!state) return { ok: false, message: copy.server.acpConversationProvider.aCPSessionIsUnavailable }
      completeContinuation(state)
      if (state.turn) return { ok: false, message: copy.main.conversationRuntime.stopTheRunningTurnBefore2 }
      dispose(state)
      const history = input.keptHistory ?? []
      state.nativeId = undefined
      state.input = { ...state.input, resumeSessionId: undefined, fallbackHistory: history }
      state.history = []
      state.replayHistory = false
      state.seedPending = history.length > 0
      state.reportedContext = undefined
      return { ok: true }
    },
    // The model is the agent's session config option. It is recorded here and
    // applied at the start of the next turn (sendTurn), so a turn already
    // running keeps the model it started with and a respawn starts on the new
    // one (initialize applies `input.modelId`).
    async setModel(input) {
      const state = sessions.get(input.sessionId)
      if (!state) return { ok: false, message: copy.server.acpConversationProvider.aCPSessionIsUnavailable }
      state.input = { ...state.input, modelId: input.nextModelId }
      return state.turn
        ? {
            ok: true,
            notice: copy.server.acpConversationProvider.theNewModelStartsWith,
          }
        : { ok: true }
    },
    // The agent reads the folder itself, and the runtime's message says where it
    // is. A change of the MCP servers is taken up as the next turn starts
    // (`followAddedServers`).
    setKnowledgeBase(sessionId, next) {
      const state = sessions.get(sessionId)
      if (!state) return
      state.input.knowledgeBase = next.knowledgeBase
      state.input.mcpServers = next.mcpServers
    },
    // A preset that is a launch flag (or a launch environment) replaces the
    // child: the next turn starts a new one under the new flags and reloads
    // this session. A turn already running finishes in the child it started
    // in, and the runtime answers what it still asks by the new mode.
    async setPermissionPreset(input) {
      const state = sessions.get(input.sessionId)
      if (!state) return { ok: false, message: copy.server.acpConversationProvider.aCPSessionIsUnavailable }
      const refused = presetRefusal(profile, input.permissionPreset)
      if (refused) return { ok: false, message: finalRefusal(profile, input.permissionPreset) ?? refused }
      const before = { preset: state.input.permissionPreset, mode: state.input.permissionMode }
      state.input.permissionPreset = input.permissionPreset
      if (input.permissionMode) state.input.permissionMode = input.permissionMode
      else delete state.input.permissionMode
      // A preset told as a session mode alone (Kimi Code's) keeps the process:
      // the next turn sets the mode, and a turn running in the preset's mode
      // (not Plan) is moved to it now, so its next tool call is decided by it.
      if (
        !state.relaunch &&
        sameAcpLaunch(profile, before, { preset: input.permissionPreset, mode: input.permissionMode })
      ) {
        const turn = state.turn
        if (!turn || !state.connection || !state.nativeId || (turn.mode && turn.mode !== 'default')) return { ok: true }
        try {
          await applySessionMode(state, turn.mode)
          return { ok: true }
        } catch {
          return {
            ok: true,
            notice: copy.server.acpConversationProvider.takesTheNewPermissionsFrom(profile.displayName),
          }
        }
      }
      if (state.turn && (state.child || state.starting)) {
        state.relaunch = true
        return { ok: true, notice: copy.server.acpConversationProvider.takesTheNewPermissionsFrom(profile.displayName) }
      }
      dispose(state)
      return { ok: true }
    },
    async interrupt(input) {
      const state = sessions.get(input.sessionId)
      if (state) await cancelTurn(state)
      return []
    },
    // The agent names no way to stop one command that it left running, so its
    // process is ended, and the next message reopens the session.
    stopBackgroundTasks(sessionId) {
      const state = sessions.get(sessionId)
      if (!state?.leftRunning.size) return Promise.resolve(false)
      dispose(state)
      return Promise.resolve(true)
    },
    stopSession(input) {
      const state = sessions.get(input.sessionId)
      if (!state) return []
      state.closed = true
      dispose(state)
      sessions.delete(input.sessionId)
      return []
    },
    disposeAll() {
      for (const state of sessions.values()) {
        state.closed = true
        dispose(state)
      }
      sessions.clear()
    },
    // A running turn keeps its process, except one already stopped: Settle
    // and Snooze interrupt and then dispose straight away, before the agent
    // has answered the cancel, and the process has nothing left to do.
    // `force` ends it whatever it is doing; its pending cards are cancelled.
    disposeChildProcess(sessionId, options) {
      const state = sessions.get(sessionId)
      if (!state) return false
      if (!options?.force && ((state.turn && !state.cancelled) || state.pending.size)) return false
      dispose(state)
      return true
    },
    // What the person saved for the agent has changed. A running turn keeps its
    // process, and the next turn starts one from what is saved now.
    launchChanged() {
      knownModels.clear()
      latestModels.clear()
      defaultModes.clear()
      defaultModels.clear()
      failedDiscovery.clear()
      void modelMemory?.write(profile.id, null)
      for (const state of sessions.values()) {
        if (state.turn && (state.child || state.starting)) state.relaunch = true
        else dispose(state)
      }
    },
    listLiveSessions() {
      return Array.from(sessions.values(), (state) => ({
        sessionId: state.input.sessionId,
        workspaceId: state.input.workspaceId,
        agentId: state.input.agentId,
        workspaceRoot: state.input.workspaceRoot!,
        providerSessionId: state.nativeId ?? null,
        hasChildProcess: Boolean(state.child),
        childPid: state.child?.pid ?? null,
        turnActive: Boolean(state.turn),
        pendingApproval: state.pending.size > 0,
        lastActivityAt: state.lastActivityAt,
        spawnedAt: state.spawnedAt,
      }))
    },
  }
}

/** Whether the agent can reopen a session that it ran before. */
const reopens = (state: State): boolean => state.loadSupported || state.resumeSupported

// The protocol names its plan mode by an address that ends in the mode's name,
// and some agents call the mode that plans `architect`.
const isPlanMode = (mode: string): boolean => /(?:^|#)(?:plan|architect)$/u.test(mode)

/** A call that has finished, one way or the other. */
const callEnded = (call: { status?: string | null }): boolean => call.status === 'completed' || call.status === 'failed'

/** An update that is the agent at work, rather than news about its session or the tail of a call. */
const opensContinuation = (value: SessionUpdate): boolean =>
  value.sessionUpdate === 'tool_call' ||
  value.sessionUpdate === 'plan' ||
  ((value.sessionUpdate === 'agent_message_chunk' || value.sessionUpdate === 'agent_thought_chunk') &&
    value.content.type === 'text' &&
    value.content.text !== '')

/** An agent refused the model the chat asked it for. */
class AcpModelSelectionError extends Error {}
class AcpAgentVersionError extends Error {}

/** Why the agent's reported version is too old for its chats, or null when it is new enough or says nothing readable. */
function acpAgentTooOld(profile: AcpProfile, reported: unknown): string | null {
  const floor = profile.minimumVersion
  if (!floor || typeof reported !== 'string') return null
  const found = floor.read(reported)
  const order = found ? compareSemver(found, floor.minimum) : null
  return found && order !== null && order < 0 ? floor.tooOld(found) : null
}

/** How an agent switches its model: its model config option, or `session/set_model`. */
type AcpModelSwitch = { configId: string } | 'set_model'

// The wire's bounds on one row: a row past them is dropped rather than cut,
// since a shortened id is a different model.
const MAX_MODEL_ID_CHARS = 200
const MAX_MODEL_LABEL_CHARS = 200

/**
 * The models an agent offers, from a session's setup (`session/new`,
 * `session/load`) or a `config_option_update`: its first select option in the
 * `model` category, which is what ACP switches with now, else the `models`
 * state agents reported before config options, else the same state in the
 * handshake's metadata (`handshake`, Grok's `initialize._meta.modelState`),
 * both switched with `session/set_model`. Cursor reports both of the first
 * two, with the same values. The payload comes from the agent process, so
 * each row is checked rather than trusted.
 */
export function acpAgentModels(
  session: {
    configOptions?: ReadonlyArray<unknown> | null
    models?: unknown
  },
  handshake?: unknown,
): { options: ConversationWireModelOption[]; current?: string; via: AcpModelSwitch } | undefined {
  const option = session.configOptions?.find(
    (entry): entry is { id: string; type: 'select'; currentValue?: unknown; options: unknown[] } =>
      isRecord(entry) &&
      entry.category === 'model' &&
      entry.type === 'select' &&
      typeof entry.id === 'string' &&
      entry.id.trim() !== '' &&
      Array.isArray(entry.options),
  )
  if (option) {
    // A select's options may come in groups, each with its own options.
    const flat = option.options.flatMap((entry) =>
      isRecord(entry) && Array.isArray(entry.options) ? entry.options : [entry],
    )
    return {
      options: modelRows(flat.map((entry) => (isRecord(entry) ? { id: entry.value, label: entry.name } : {}))),
      ...(typeof option.currentValue === 'string' ? { current: option.currentValue } : {}),
      via: { configId: option.id },
    }
  }
  const state = isModelState(session.models) ? session.models : isModelState(handshake) ? handshake : undefined
  if (!state) return undefined
  return {
    options: modelRows(
      state.availableModels.map((entry) => (isRecord(entry) ? { id: entry.modelId, label: entry.name } : {})),
    ),
    ...(typeof state.currentModelId === 'string' ? { current: state.currentModelId } : {}),
    via: 'set_model',
  }
}

/** What the agent lets a person choose between, as the runtime is told of it. */
const acpChoices = ({ models, reasoningEfforts }: ConversationCapabilities) => ({
  models: models ?? [],
  reasoningEfforts,
})

/** A session's thinking level option: its levels, lowest first, and the one that it is on. */
type AcpThinkingLevels = { configId: string; levels: string[]; current?: string; offersDefault: boolean }
/** The same, with the level that leaves the choice to the agent, where that is known. */
type AcpEffort = AcpThinkingLevels & { own?: string }

// The levels that agents have been seen to name, lowest first. Grok lists its
// own from the highest, and a person steps through them from the lowest.
const THINKING_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/** The thinking levels among a session's config options. `default` is the agent's own choice rather than a level. */
function acpThinkingLevels(configOptions: readonly unknown[]): AcpThinkingLevels | undefined {
  const option = configOptions.find(
    (entry): entry is { id: string; currentValue?: unknown; options: unknown[] } =>
      isRecord(entry) &&
      entry.category === 'thought_level' &&
      typeof entry.id === 'string' &&
      entry.id !== '' &&
      Array.isArray(entry.options),
  )
  if (!option) return undefined
  const values = option.options
    .flatMap((entry) => (isRecord(entry) && Array.isArray(entry.options) ? entry.options : [entry]))
    .flatMap((entry) => (isRecord(entry) && isConversationReasoningEffortId(entry.value) ? [entry.value] : []))
  const levels = [...new Set(values)].filter((value) => value !== 'default')
  if (levels.every((level) => THINKING_LEVELS.includes(level)))
    levels.sort((a, b) => THINKING_LEVELS.indexOf(a) - THINKING_LEVELS.indexOf(b))
  return {
    configId: option.id,
    levels,
    ...(typeof option.currentValue === 'string' ? { current: option.currentValue } : {}),
    offersDefault: values.includes('default'),
  }
}

function modelRows(rows: ReadonlyArray<{ id?: unknown; label?: unknown }>): ConversationWireModelOption[] {
  const seen = new Set<string>()
  const models: ConversationWireModelOption[] = []
  for (const row of rows) {
    if (typeof row.id !== 'string' || !row.id || row.id.length > MAX_MODEL_ID_CHARS || seen.has(row.id)) continue
    // The CLI's own default is Studio's row for it, never one of the agent's.
    if (row.id === 'default') continue
    seen.add(row.id)
    const label = typeof row.label === 'string' ? row.label.trim() : ''
    models.push({ id: row.id, ...(label && label.length <= MAX_MODEL_LABEL_CHARS ? { label } : {}) })
    if (models.length === CONVERSATION_MAX_MODEL_OPTIONS) break
  }
  return models
}

function isModelState(value: unknown): value is { availableModels: unknown[]; currentModelId?: unknown } {
  return isRecord(value) && Array.isArray(value.availableModels)
}

// A model id the chat stored can stop being one the agent offers: retired,
// renamed, or no longer on the account. The agent refuses it with JSON-RPC's
// invalid params, which on its own read "Invalid params", and at startup came
// with the sign-in hint, as if signing in again would help. Said instead as the
// model it is, so the person picks another. Any other failure keeps its own.
async function selectModel(agent: string, modelId: string, write: () => Promise<unknown>): Promise<unknown> {
  try {
    return await write()
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === -32602)
      throw new AcpModelSelectionError(copy.server.acpConversationProvider.didNotAcceptTheModel(agent, modelId))
    throw error
  }
}

/**
 * A session's MCP servers as ACP's `session/new` takes them, and those that it
 * cannot take. Every agent takes a stdio server, and HTTP and SSE only when its
 * handshake says so. ACP names an environment explicitly, so the variables a
 * server's entry names (`envVarNames`) are read from this app's own environment
 * here, as is an HTTP server's bearer token. An agent does not expand the
 * `${NAME}` references of a server that the person added, so those are filled
 * in from `env`, the agent's own environment.
 */
export function acpMcpServers(
  servers: readonly ConversationMcpServer[],
  capabilities: McpCapabilities | undefined,
  env: Readonly<Record<string, string | undefined>>,
): { servers: McpServer[]; leftOut: ConversationMcpServer[] } {
  const fromEnv = (names: readonly string[] | undefined) =>
    (names ?? []).flatMap((name) => {
      const value = process.env[name]
      return value ? [{ name, value }] : []
    })
  const taken: McpServer[] = []
  const leftOut: ConversationMcpServer[] = []
  for (const server of servers) {
    const filled = (value: string) =>
      server.addedByPerson
        ? value.replace(
            /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/gu,
            (reference, name: string, fallback?: string) => env[name] ?? fallback ?? reference,
          )
        : value
    const named = (values: Readonly<Record<string, string>> | undefined) =>
      Object.entries(values ?? {}).map(([name, value]) => ({ name, value: filled(value) }))
    if (server.transport === 'stdio') {
      taken.push({
        name: server.id,
        command: filled(server.command ?? ''),
        args: (server.args ?? []).map(filled),
        env: [...named(server.env), ...fromEnv(server.envVarNames)],
      })
      continue
    }
    if (!capabilities?.[server.transport]) {
      leftOut.push(server)
      continue
    }
    const headers = named(server.headers)
    const token = server.envVarNames?.[0] ? process.env[server.envVarNames[0]] : undefined
    // not-copy: this is the name of an HTTP header, which the MCP server reads.
    if (token && !headers.some((header) => header.name.toLowerCase() === 'authorization'))
      headers.push({ name: 'Authorization', value: `Bearer ${token}` })
    taken.push({ type: server.transport, name: server.id, url: filled(server.url ?? ''), headers })
  }
  return { servers: taken, leftOut }
}
