/**
 * The renderer's `AgentState` record and its data-only field types, shared
 * with the main process.
 *
 * These are core agent records: `AgentExecution` and `defaultAgent` are
 * generic, and an agent a module started is identified by its
 * `ownerModuleId` — not by an enum member. Pure data shapes only — no DOM, React, or
 * flexlayout imports may be added here.
 */
import { DEFAULT_CLI_PERMISSION_PRESET, type CliPermissionPreset } from './cli-permission-preset'
import { copy } from './copy'
import type { ExecutionHostId } from './execution-host'

import type { AgentFailure } from '../../packages/conversation-protocol/src/failure'
import type { AgentCli, AgentExecutionMode, StudioContainerPlace } from '../../packages/studio-protocol/src/public'

export type { AgentCli, AgentExecutionMode }
/**
 * A renderer agent record's id. One minted now (`newAgentId`) is unique across
 * workspaces, but a chat made before that may still hold a template's `agent-1`,
 * so only the pair (workspace id, agent id) is guaranteed to name one agent.
 */
export type AgentId = string

type AgentMessage = {
  role: 'user' | 'assistant' | 'system'
  content: string
  timestamp: number
}

type AgentStatus = 'idle' | 'running' | 'streaming' | 'error' | 'complete'

// The MCP shapes are the Studio protocol's, as everywhere in the app.
import type { McpSettings } from '../../packages/studio-protocol/src/public'
export type { McpServerConfig, McpSettings } from '../../packages/studio-protocol/src/public'

export type AgentExecution = {
  mode: AgentExecutionMode
  worktreeId: string | null
  cwd: string | null
  /**
   * The branch of a worktree that was cut for this agent alone (a sub-agent
   * started with `worktree`), so that it can be brought back on that branch
   * after the worktree pool took it back.
   */
  branch?: string
}

// Standard workspace agents run through one of two runtimes. `terminal` is the
// default CLI/PTY path.
// `conversation` is the plugin-driven conversation runtime backed by a
// provider/model selection. An agent with no `runtimeKind` is a `terminal`
// one.
export type AgentRuntimeKind = 'terminal' | 'conversation'

// Conversation runtime selection for a standard workspace agent. `providerId`
// and `modelId` reference an installed conversation provider plugin (see
// `conversation:providers:list`). Absent for terminal agents.
export type AgentConversationRuntime = {
  providerId: string
  modelId: string
}

/**
 * Who started an agent, kept on its record so the extensions' hooks its
 * actions meet run as them (server/extensions/hooks/hook-invokers.ts): the
 * person (their own windows, Studio's own launches on their behalf), a paired
 * app or device by its client id (`tailnet:<device>` for a device), read as it
 * stands at each hook, or another agent on this machine under the ceiling it
 * ran on. An agent with none, or `nobody`, runs its hooks as no one.
 */
export type AgentStarter =
  | { kind: 'person' }
  | { kind: 'client'; clientId: string }
  | { kind: 'agent'; ceiling: CliPermissionPreset | null }
  | { kind: 'nobody' }

/** All that a sub-agent that waits for its turn is started with. */
export type QueuedSubagentStart = {
  cli: string
  prompt: string
  cliModel?: string
  effort?: string
  /** A worktree of its own, named after its title. */
  worktree?: boolean
  /** Without a repository to cut a worktree of, it works in the folder itself. */
  worktreeOptional?: boolean
  /** The folder that it works in, when that is not its chat's. */
  folder?: string
  permissionPreset?: CliPermissionPreset
  limit?: CliPermissionPreset
  mode?: 'ask'
  readOnly?: boolean
  startedBy: AgentStarter
  /** A project's thread that is a chat on another machine, or in a container of its own (server/projects/elsewhere-threads.ts). */
  elsewhere?: ElsewhereStart
}

export type ElsewhereStart = {
  /** What the machine is called. */
  machine: string
  /** The folder here whose repository it works in there; absent for a project that has none. */
  repository?: string
} & ({ environmentId: string; container?: undefined } | { container: StudioContainerPlace; environmentId?: undefined })

export type AgentState = {
  id: AgentId
  name: string
  status: AgentStatus
  execution: AgentExecution
  messages: AgentMessage[]
  streamBuffer: string
  // Runtime routing. Undefined is a `terminal` agent; the conversation
  // runtime additionally requires a valid `conversation` pair. A chat view's
  // binding (`ChatAgentFields`) carries only the `conversation` half.
  runtimeKind?: AgentRuntimeKind
  conversation?: AgentConversationRuntime
  // The session a person ran in the CLI's own terminal that this chat was
  // imported from (`conversation-import-service.ts`). The chat resumes it by
  // the id its transcript records; this copy is what tells a later import the
  // session is a chat here already.
  importedFrom?: { source: import('./ipc/conversation-import').ConversationImportSource; sessionId: string }
  // Next-turn conversation controls persist independently of terminal flags.
  conversationMode?: 'default' | 'plan' | 'ask'
  // The launch named `conversationMode`, so every turn runs in it, whoever
  // sends it (`ConversationRuntimeOptions.heldChatMode`). Without this a stored
  // mode applies only to the sends that read it for themselves.
  conversationModeHeld?: true
  conversationReasoningEffort?: string
  // The chat runs at its model's faster speed, which can cost more. Absent is
  // the standard speed. A turn on a model that has none runs at the standard
  // speed and clears it.
  conversationFast?: true
  /**
   * This chat is a sub-agent of another chat agent in the same workspace,
   * started for one task (subagent-tools.ts). Written once, when it is created.
   * It belongs to its parent: its parent's panel lists it, on any machine
   * following the parent (`conversation-subagents`), and no list of a
   * workspace's chats does.
   */
  subagentOf?: { agentId: string; startedAt: number; task?: string }
  /** A sub-agent started read-only: `conversationMode` asks its CLI for its read-only mode. */
  subagentReadOnly?: true
  /**
   * How a sub-agent's task ended, written when it does (subagent-lifecycle.ts).
   * Absent while it runs. A turn that its own background work wakes later moves
   * it, and a follow-up a person sends it later changes nothing
   * here; `subagent.resume` clears it, and the round it starts writes its own.
   */
  subagentEnd?: {
    at: number
    status: 'completed' | 'failed' | 'stopped'
    error?: string
    /** What kind of failure it was, where its CLI said: a sign-in that is missing is offered beside its row. */
    failure?: AgentFailure
    /**
     * The task as it was sent, for one whose CLI was not signed in and never
     * took it, so that no transcript holds it: what goes again after a sign-in
     * (subagent-sign-in.ts).
     */
    unsentTask?: string
    /**
     * When Studio resumes it, for one that a usage limit stopped and whose
     * resume is scheduled (studio-core.ts keeps this in step with the resume).
     */
    resumeAt?: number
  }
  /**
   * The task its parent gave it last, when that was not its first: each
   * `subagent.resume` is a round of the same session (round 2 is the first
   * resume), with when it was sent and its first line. Absent for one only
   * ever given its first task.
   */
  subagentRound?: { n: number; startedAt: number; task?: string }
  /**
   * A sub-agent of a project's chat that waits for its turn, because as many
   * as may run at once are running (`main/subagent-queue.ts`). `start` is what
   * it is started with then, and `resume` the next task of one that has
   * already run. Kept here so that it is listed while it waits, and still
   * waits after a restart.
   */
  subagentQueued?: { at: number } & ({ start: QueuedSubagentStart } | { resume: string })
  /** Selected context skills apply to every turn until explicitly removed. */
  conversationSkills?: string[]
  cliSessionId?: string
  // The agent's session id within its CLI/harness, captured from lifecycle hooks
  // (the snapshot's `cliSessionId`). Distinct from `cliSessionId` above, which is
  // our terminal-tracking key. Used as the resume token so non-Claude CLIs (e.g.
  // Codex, which mints its own id) resume the right conversation. For Claude it
  // coincides with the terminal key. Persisted so resume survives a restart.
  harnessSessionId?: string
  // The machine the agent's CLI ran on (`local`, or `wsl:<distro>`), learned
  // from its session. A resume goes back there whatever the workspace says
  // now: the CLI's transcript lives in that machine's home.
  hostId?: import('./execution-host').ExecutionHostId
  cliStartRequested?: boolean
  cliRestartNonce?: number
  cliHasLaunched?: boolean
  cliOnboardingPromptSent?: boolean
  cliResumeAvailable?: boolean
  // Whether this agent's CLI resumes with the session id WE mint (Claude-family)
  // vs. minting its own (Codex). Stamped from the plugin manifest capability
  // (`sessionIdFromCaller`) at session assign, the sibling of cliResumeAvailable;
  // consumers use it to decide the resume token. See agent-cli-resume.ts.
  cliUsesStableSessionId?: boolean
  cliLastExitCode?: number | null
  cliLastExitedAt?: number | null
  cli?: AgentCli
  // Model id passed at CLI launch when the plugin declares modelSelection.
  // Undefined means the CLI's own default; persisted so relaunch and resume
  // keep the model the agent was created with.
  cliModel?: string
  // Reasoning-effort level passed at CLI launch when the plugin declares
  // reasoningSelection. Undefined means the CLI's own default effort (no flag);
  // persisted alongside cliModel so a relaunch keeps the effort the agent was
  // created with. Scoped by `cli` at the surface that resolved it
  // (resolveCliReasoning), so it is always a level this agent's CLI accepts.
  cliReasoning?: string
  cliPermissionPreset?: CliPermissionPreset
  // The CLI's own permission mode at that preset (Claude Code's Accept edits,
  // Codex's Default), when one other than the preset's own was chosen. The
  // preset stays the level everything else reads; a CLI that does not have
  // this mode runs the preset's own (cli-permission-mode.ts).
  cliPermissionMode?: string
  // (A `debugMode` flag sat here until Debug Mode was removed on 2026-09-28.
  // Agents persisted before then may still carry it; nothing reads it.)
  cliStartupPrompt?: string
  // Last user edit to renderer-owned per-agent config (name, cliStartupPrompt,
  // …), stamped when a window sends a `workspace.update_agent` command. The
  // workspace registry applies those edits last-write-wins on this stamp, so a
  // window whose store lags the newest edit can never clobber it.
  configEditedAt?: number
  // Connector chat: a worktree-isolated solo chat scoped to one MCP connector.
  // `connectorMcpSettings` is the connector-only MCP config the spawn forwards
  // *instead of* the global appSettings.mcp, so the connector server is written
  // into this worktree's .mcp.json and nowhere else. Read by the TerminalView
  // launch path.
  connectorMcpSettings?: McpSettings
  // Skill-at-spawn (the composer's "+ Skill" attachment): ensure-installed at
  // the launch boundary, with none of the connector MCP coupling. Works for any
  // agent spawn, not just connectors.
  spawnSkillId?: string
  // One-shot input pasted (bracketed, unsubmitted) into the PTY right after a
  // successful launch — the skill invocation sits at the prompt with the caret
  // ready for arguments. Cleared by TerminalView once pasted; never auto-sent.
  cliPendingInput?: string
  // Conversation-transport counterpart of `cliStartupPrompt`: what the launch
  // surface typed, sent as the chat's first message once its provider is ready.
  // One-shot — the chat clears it before sending, so a remount never resends.
  chatStartupPrompt?: string
  // The images the launch surface staged, as the files on this computer that
  // hold them: they go with `chatStartupPrompt` as the first message's images,
  // not as paths in its text. Paths, not bytes, because this record rides the
  // workspace registry. One-shot, cleared with the prompt.
  chatStartupImages?: string[]
  // The files the launch surface attached by path, as their paths on this
  // computer: they go with `chatStartupPrompt` as the first message's `files`,
  // not as paths in its text, and its bubble draws them as cards. One-shot,
  // cleared with the prompt.
  chatStartupFiles?: string[]
  // A New chat on a worktree, opened before its worktree was made: the
  // workspace has the project in its worktree marker and no folder until the
  // worktree lands, and the chat starts nothing until then. `name` is what the
  // person typed for the worktree (empty: one is made up per attempt), and
  // `failure` is why the last attempt did not make it; `hostId` is the machine
  // New chat stood on, whose git makes the worktree. Cleared once the folder
  // is set. Rides the registry, so a chat still pending when the app went away
  // comes back failed rather than waiting on an attempt that no longer exists.
  chatPendingWorktree?: { name: string; projectFolder: string; hostId?: ExecutionHostId; failure?: string }
  // The module that started this chat through the module conversation
  // service. Only that module reaches it there (a chat without one is the
  // person's own, and no module's). Set once at launch and never edited, so it
  // rides the workspace registry and every window's store as-is.
  ownerModuleId?: string
  // The caller's id for the command that created this chat, namespaced by the
  // caller (a module's is `module:<moduleId>:<commandId>`), so a create that
  // is retried finds the chat its first attempt made rather than making a
  // second. Set once at launch and never edited.
  launchCommandId?: string
  // Who started it (`AgentStarter`). Set once at launch and never edited.
  startedBy?: AgentStarter
  // An older build's mark on the chat of the orchestrator that BuildDog no
  // longer has. The server takes it off when it starts, and that chat is an
  // ordinary one from then on (server/core/retired-dog-chat.ts).
  dog?: true
  // The long-lived agent whose own chat this is, by its id (shared/residents.ts):
  // the one that its server opens for it. Set at launch and never edited
  // (server/residents/computer/resident-chats.ts).
  resident?: string
  // The key the owning module opened this chat under (`openChat`'s
  // `dedupeKey`), so asking again focuses it instead of opening another. Set
  // once, beside `ownerModuleId`, and never edited.
  moduleChatKey?: string
  // Which setup this chat's agent runs in: BuildDog's own folder for its
  // runtime, or the person's global folder (`AgentSetupMode`). Written by the
  // chat's server the first time that the agent starts, from the machine's
  // setting then, and never edited, so a chat resumes where its history is
  // whatever the machine uses now (server/platform/agent-setup-mode.ts). A
  // chat from before the setting has none until its agent next starts.
  agentSetup?: import('../../packages/studio-protocol/src/agent-sync').AgentSetupMode
  // The tag of the scheduled agent whose run started this chat
  // (`ScheduledAgent.tag`), beside its workspace's `scheduledAgentId`, so the
  // extension that made the schedule can tell its runs apart. Set once, at the
  // run's launch, and never edited.
  scheduledAgentTag?: string
}

/**
 * The folder a chat agent's conversation runs in, and so the root its session
 * and transcript are keyed by, and where its CLI reports its MCP servers: its
 * worktree when it was started in one inside its workspace (an automation
 * run's), otherwise the workspace folder. A chat that New chat starts in a
 * worktree has that worktree as its workspace folder, so both answers agree.
 */
export function conversationWorkingRoot(
  agent: Pick<AgentState, 'execution'> | null | undefined,
  workspaceFolder: string | null | undefined,
): string | null {
  const execution = agent?.execution
  if (execution?.mode === 'worktree' && execution.cwd?.trim()) return execution.cwd
  return workspaceFolder?.trim() ? workspaceFolder : null
}

// ---------------------------------------------------------------------------
// Record construction
// ---------------------------------------------------------------------------
//
// The blank agent record every creation path starts from. It lived in the
// renderer's agents slice until main began composing workspaces itself; a
// second copy in main would drift the moment a field is added, so both
// processes mint records here. `agentsSlice.ts` re-exports these so existing
// renderer import sites are unchanged.

export function defaultAgentExecution(): AgentExecution {
  return { mode: 'current_workspace', worktreeId: null, cwd: null }
}

// The agent-state fields that make a fresh agent a conversation-runtime agent.
// Shared by the spawn action, a fork (a window's own and one a paired device
// asks for, which main writes) and their tests, so the routing contract cannot
// drift: `runtimeKind`/`conversation` opt into AgentChatView, and the `cli*`
// fields are cleared so no terminal session is ever started for this agent.
export function conversationAgentRuntimePatch(providerId: string, modelId: string): Partial<AgentState> {
  return {
    runtimeKind: 'conversation',
    conversation: { providerId, modelId },
    cli: undefined,
    cliStartupPrompt: undefined,
    cliStartRequested: false,
    cliHasLaunched: false,
    cliResumeAvailable: false,
    cliSessionId: undefined,
  }
}

export function defaultAgent(id: AgentId, name = id): AgentState {
  return {
    id,
    name,
    status: 'idle',
    execution: defaultAgentExecution(),
    messages: [],
    streamBuffer: '',
    runtimeKind: 'terminal',
    conversation: undefined,
    cliSessionId: undefined,
    harnessSessionId: undefined,
    cliStartRequested: false,
    cliRestartNonce: 0,
    cliHasLaunched: false,
    cliOnboardingPromptSent: false,
    cliResumeAvailable: false,
    cli: undefined,
    cliModel: undefined,
    cliPermissionPreset: DEFAULT_CLI_PERMISSION_PRESET,
    cliStartupPrompt: undefined,
  }
}

/** Whether an agent record is a sub-agent, which belongs to its parent rather than to the workspace's lists. */
export function isSubagentRecord(agent: { subagentOf?: unknown } | null | undefined): boolean {
  return Boolean(agent?.subagentOf)
}

/**
 * What a person sees an agent called. A chat's agent goes by its chat's title,
 * as the chat list shows it, and never by its record's `name` (owner ruling
 * 2026-12-09). That name is a person's name that the app made up, and it stays
 * on the record only because it is an address: agents and tools reach an agent
 * by it (the BUILDDOG_AGENT_NAME that its terminal is started with). A sub-agent's
 * name is the title that its parent gave it for its task, so a sub-agent keeps it.
 */
export function agentDisplayTitle(
  agent: { name?: string; subagentOf?: unknown } | null | undefined,
  chatTitle: string | null | undefined,
): string {
  if (isSubagentRecord(agent) && agent?.name?.trim()) return agent.name.trim()
  return chatTitle?.trim() || copy.shared.agentState.untitledChat
}

/** A first message cut down to a title, as the thread index titles an untitled conversation; empty for none. */
export function firstMessageWords(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/gu, ' ').slice(0, 60)
}

type ChatConversation = { agentId: string; createdAt: number; firstUserText?: string }

/** Whether `agentId` is its chat's first agent: the one whose conversation is the chat's oldest, or any agent of a chat with none. */
export function isFirstChatAgent(agentId: string, conversations: readonly ChatConversation[]): boolean {
  let first: ChatConversation | null = null
  for (const conversation of conversations) if (!first || conversation.createdAt < first.createdAt) first = conversation
  return !first || first.agentId === agentId
}

/**
 * The name that a terminal agent's tab goes by, or null where the tab goes by
 * the chat's title. A terminal agent has no conversation, so it has no first
 * message to be called by and is never among `conversations`. It goes by its
 * own name, which its tab can change, unless it is its chat's first agent:
 * the first of a chat that holds no conversation.
 */
export function terminalAgentTabName(
  agents: Readonly<Record<string, { name?: string; runtimeKind?: AgentRuntimeKind; subagentOf?: unknown }>>,
  agentId: string,
  conversations: readonly ChatConversation[],
): string | null {
  const isTerminal = (id: string): boolean => {
    const agent = agents[id]
    return (
      !!agent &&
      agent.runtimeKind !== 'conversation' &&
      !isSubagentRecord(agent) &&
      !conversations.some((conversation) => conversation.agentId === id)
    )
  }
  if (!isTerminal(agentId)) return null
  if (conversations.length === 0 && Object.keys(agents).find(isTerminal) === agentId) return null
  return agents[agentId]?.name?.trim() || null
}

/**
 * What one agent of a chat is called where a chat can hold several, so that
 * no two of its tabs or rows say the same thing. The chat's first agent goes
 * by the chat's title (`agentDisplayTitle`). Each later one goes by its own
 * first message, and "New agent" until it has sent one. `conversations` are
 * the chat's own.
 */
export function chatAgentTitle(
  agent: { name?: string; subagentOf?: unknown } | null | undefined,
  agentId: string,
  chatTitle: string | null | undefined,
  conversations: readonly ChatConversation[],
): string {
  if (isSubagentRecord(agent) || isFirstChatAgent(agentId, conversations)) return agentDisplayTitle(agent, chatTitle)
  const own = conversations.find((conversation) => conversation.agentId === agentId)
  return firstMessageWords(own?.firstUserText) || copy.shared.agentState.newAgent
}
