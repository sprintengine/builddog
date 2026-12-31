/**
 * ConversationLaunchService — starting a chat agent is a main-process
 * capability, as starting a terminal agent is (`agent-launch-service.ts`).
 *
 * A window starts a chat by adding a conversation-runtime agent to its store
 * and letting the chat view start the session and send the first message. That
 * needs a window showing the chat. A paired machine asking this one to start a
 * chat over the tailnet has no window here to lean on, so the same three steps
 * run in main:
 *
 * 1. The agent record is written to the workspace registry, so every window
 *    here lists the chat and a later-opened one shows it with its history.
 * 2. The conversation session is started, on the CLI's chat provider.
 * 3. The prompt is sent as the chat's first message. The send is NOT awaited:
 *    the runtime answers a send when the whole turn has finished, and the
 *    caller is a person waiting on a pane that follows the turn live.
 *
 * A session that cannot start takes its record back out, so a refused launch
 * never leaves a chat nobody can open. A sub-agent whose CLI is not signed in
 * keeps its record: its parent's chat offers the sign-in beside it.
 *
 * A workspace here is one chat, and its name is the chat's title. So a caller
 * that means "a new chat in this project" — a phone's or a paired machine's
 * New chat, which names a project by one of the workspaces in its folder —
 * asks for `newChat`: the chat is then born in a workspace of its own, in that
 * workspace's folder, instead of joining the chat that workspace already is.
 * A refused start then takes that whole workspace back out.
 *
 * The same three steps start every chat main starts for someone else: a module's
 * `create`, and an automation run's agent. Those callers add what a window's
 * New chat also carries — skills installed before the session starts and
 * attached to the first message, pictures on it — plus what only they need: the
 * module that owns the chat, and a run worktree the chat works in instead of
 * the workspace checkout.
 */
import { ExtensionHookDenied, runExtensionHook, type ExtensionHooks } from '../server/extensions/hooks/extension-hooks'
import { activeInvoker, nobodyInvoker, type ExtensionInvoker } from './module-host/extension-invocation'
import { randomUUID } from 'crypto'

import { readAgentFailure, type AgentFailure } from '../../packages/conversation-protocol/src/failure'

import { newAgentIdSuffix } from '../shared/agent-ids'
import { pickRandomAgentName } from '../shared/agent-names'
import { copy } from '../shared/copy'
import { defaultAgent, type AgentStarter, type AgentState } from '../shared/agent-state'
import {
  CONVERSATION_DEFAULT_MODEL_ID,
  conversationPermissionModes,
  conversationProviderForCli,
} from '../shared/conversation-harness'
import type {
  ConversationCliRuntimeOverrides,
  ConversationImageAttachment,
  ConversationMcpServer,
  ConversationPromptHookAs,
  ConversationSendTurnInput,
  ConversationSessionActionResult,
  ConversationStartSessionInput,
  ConversationStartSessionResult,
} from '../shared/conversation-runtime'
import type { EnsureSkillInstalledResult } from '../shared/modules/skills'
import type { WorktreeDependencyInstallView } from '../shared/ipc/worktree-pool'
import type { StartedDependencyInstall } from './worktree-pool/dependency-install'
import type { CliPermissionPreset } from '../shared/cli-permission-preset'
import { parseCliPermissionModeId } from '../shared/cli-permission-mode'
import { executionHostLabel, isWslHostId, workspaceHostIdOf, type ExecutionHostId } from '../shared/execution-host'
import { resolveConnectorLaunchFrom } from '../shared/connector-launch'
import { conversationCliRuntimesForHost } from '../shared/conversation-cli-runtimes'
import type { McpServerConfig } from '../shared/ipc/mcp'
import { mcpServersUnderPolicy } from '../server/policy/skill-sources-policy'
import { SOLO_CHAT_TEMPLATE_AGENT_ID, SOLO_CHAT_TEMPLATE_ID } from '../shared/layouts/templates'
import { deriveWorkspaceTitle, nextNewChatName } from '../shared/workspace-title'
import { agentWorktreePaths, newChatWorktreeName, workspaceProjectRootOf } from '../shared/worktree-paths'
import { firstMessageCommandId, firstMessageSettled, type PendingFirstMessages } from './conversation-first-messages'
import type { ChatLayoutRow, WorkspaceWorktree } from '../shared/workspace'
import type { WorkspaceCreateRequest } from './workspace-registry-service'
import { isMachinePath } from '../shared/machine-paths'
import {
  effectiveAgentLaunchSettings,
  resolveAgentSpawnPermission,
  type AgentLaunchSettings,
} from '../shared/launch-settings'
import { errorMessage } from '../shared/errors'
import { trimMessageText } from '../shared/conversation/messageText'

/** A workspace as the chat launch needs to see it. */
export type ConversationLaunchWorkspace = {
  id: string
  name?: string
  folderPath?: string | null
  hostId?: ExecutionHostId | null
  worktree?: WorkspaceWorktree | null
  agents?: Record<string, { name?: string }>
}

/** Who a sub-agent's first message is from: Studio, giving it the task, not the person. */
export const SUBAGENT_TASK_ORIGIN = { kind: 'studio', reason: 'subagent-task' } as const

/** A new chat's worktree before it is cut: where, and on which branch. */
type NewChatWorktreePlan = {
  repoRoot: string
  projectFolder: string
  hostId: ExecutionHostId | null
  containerPath: string
  destinationPath: string
  branchName: string
}

export type ConversationLaunchRequest = {
  /** The workspace the chat joins (or, with `newChat`, whose folder a new one starts in). */
  workspaceId?: string
  /**
   * Start the chat in a new workspace of its own in this folder, on this
   * machine, with no workspace to borrow them from: a scheduled agent's run,
   * or a chat started under no project.
   * Takes the place of `workspaceId` and implies `newChat`.
   */
  newChatIn?: {
    folderPath: string
    hostId?: ExecutionHostId | null
    worktree?: WorkspaceWorktree | null
  }
  /**
   * Start the chat in a new workspace of its own, in `workspaceId`'s folder
   * (on its machine, and marked as the same worktree), rather than in that
   * workspace. The new workspace takes an app-minted name, so the chat's
   * first message titles it.
   */
  newChat?: boolean
  /**
   * Start the new chat in a worktree of its own, cut the way a window's New
   * chat cuts one with Worktree on: from the worktree pool where this process
   * keeps one, on the default branch, under the project's worktree container,
   * with the new workspace marked as a worktree of the project it was cut from.
   * Read only beside `newChat`, or beside `subagentOf`: then the worktree is
   * the sub-agent's alone, on its record with its branch, and its parent's chat
   * stays in its own folder. A project that is not a git repository refuses
   * the launch (`worktree_unavailable`) rather than starting the chat in the
   * checkout it was asked to keep clean.
   */
  newWorktree?: boolean
  /**
   * What the new chat's worktree is named from, with `newWorktree`: its branch
   * is `<prefix>/<name>-<suffix>` (the branch prefix from Settings ▸
   * Worktrees, `agent` unless changed), the short suffix keeping each chat's
   * branch its own. Absent, the name a window's New chat gives one
   * (`chat-<suffix>`).
   */
  worktreeName?: string
  /**
   * Start the new chat in a worktree the project's repository already has,
   * by its path as `workspace.checkout` lists it, rather than in the
   * workspace folder or a worktree cut for it. A path the repository does not
   * list as one of its worktrees refuses the launch (`worktree_unavailable`):
   * the caller may be a paired device, and a path is not a way to start a
   * chat in any folder of this disk. The repository's main worktree is its
   * own checkout, and starts the chat there as if no path were named. Read
   * only beside `newChat`, and never with `newWorktree`.
   */
  existingWorktreePath?: string
  /** The agent CLI the chat drives; the last-selected CLI when absent. */
  cli?: string
  /** The CLI's model id; the CLI's own default when absent. */
  cliModel?: string
  /**
   * The effort level the chat runs at, one of the levels its CLI declares.
   * Kept on the agent record, as a window's New chat keeps its effort pick,
   * and sent with each turn the chat's provider can run at that level. A CLI
   * that declares no levels ignores it; one outside the declared levels
   * refuses the launch (`unsupported_effort`).
   */
  reasoningEffort?: string
  /**
   * At its model's faster speed, which can cost more: a person's pick in New
   * chat. The first turn on a model that has none runs at the standard speed
   * and clears it.
   */
  fast?: true
  /**
   * Refuse a `reasoningEffort` that the chat would not run, instead of
   * starting the chat without it: one for a CLI that declares no levels, and
   * one that the CLI declares but its chat provider does not run (Codex's
   * `max`). An extension's `create` asks for this: it has no picker of its
   * own to show which levels a chat takes, so a dropped effort would be a
   * chat that is not what it asked for.
   */
  refuseIgnoredEffort?: boolean
  /** Absent, the preset chosen for that CLI here, else the app default — as the launcher would. */
  permissionPreset?: CliPermissionPreset
  /** The CLI's own mode at `permissionPreset`, read only beside it. */
  permissionMode?: string
  /**
   * The ceiling of whoever asked for the chat, below which `permissionPreset`
   * already is: its start and its first message are held to it, so neither
   * falls back to the CLI's own configuration.
   */
  limit?: CliPermissionPreset
  /**
   * The mode every turn of the chat runs in, the first included, kept on its
   * record. `ask` and `plan` are read-only. A provider that cannot run one
   * refuses the launch (`unsupported_mode`), never running the chat without it.
   */
  mode?: 'default' | 'plan' | 'ask'
  /**
   * The chat is a sub-agent of this agent in the same workspace, written on its
   * record (`AgentState.subagentOf`). Its task is Studio's message, not the
   * person's, so it moves nothing that follows what the person last wrote.
   * Read only without `newChat`.
   */
  subagentOf?: { agentId: string; startedAt: number; task?: string }
  /**
   * The id that a sub-agent which waited for its turn is already listed under
   * (`AgentState.subagentQueued`). Its record is written over with the chat's,
   * and stays when the chat could not start. Or the id that a new chat's agent
   * takes, for a caller that lists the chat before it is there. Read only
   * beside `subagentOf`, or for a new chat.
   */
  agentId?: string
  /**
   * Whether that sub-agent is still to start, asked again after each step that
   * takes a while: it can be stopped, or deleted with its chat, meanwhile. One
   * that is not is refused as `LAUNCH_NOT_WANTED`, or is sent nothing where
   * its session had started.
   */
  stillWanted?: () => boolean
  /**
   * With `newWorktree`, the repository that a sub-agent's worktree is cut of,
   * when that is another than its workspace's: a project can hold several.
   */
  worktreeOf?: string
  /** A sub-agent started read-only, kept on its record. */
  subagentReadOnly?: boolean
  /**
   * Tools the chat's session may use without asking, by its CLI's names for
   * them. They hold for the session this launch starts, as `connectorId`'s
   * servers do; a session started again later (after a restart) asks as its
   * preset says. A CLI whose chat cannot take the list ignores it.
   */
  allowedTools?: string[]
  /** The chat's first message. */
  prompt?: string
  name?: string
  /**
   * A new chat's own name, kept as given: its first message does not title it
   * (the registry locks a name that is not app-minted). Read only with
   * `newChat` or `newChatIn`. Absent, the name the first message gives.
   */
  chatName?: string
  /** The chat is a long-lived agent's own (shared/residents.ts), by its id, marked on its agent's record. */
  resident?: string
  /**
   * Skill ids installed into the chat's working root before its session
   * starts, attached to the first message and kept on the chat as its skill
   * chips. An id no skill answers to refuses the launch (`unknown_skill`).
   */
  skills?: string[]
  /** Pictures sent with the first message. */
  attachments?: ConversationImageAttachment[]
  /**
   * Files on this machine that the first message attaches by their paths. A
   * scheduled run sends them, and its own record sends them again after a
   * stop, so they are not part of the first message kept for that.
   */
  files?: string[]
  /** The module that started the chat; only that module reaches it through the module service. */
  ownerModuleId?: string
  /**
   * Who asked for the chat: kept on its record, and what its hooks run as.
   * Absent, the extension whose call this is, else no one.
   */
  startedBy?: AgentStarter
  /**
   * What the first message is when nobody typed it (an agent's, an
   * extension's or a schedule's launch): it meets the extensions'
   * `agent.prompt.before` in the runtime, as `startedBy`. Absent, the prompt is
   * a person's own and is never hooked.
   */
  promptHookAs?: Omit<ConversationPromptHookAs, 'starter'>
  /** The caller's namespaced id for this create, kept on the chat so a retry can find it. */
  launchCommandId?: string
  /**
   * The scheduled agent whose run this is. Written on the workspace a new
   * chat is born in (`Workspace.scheduledAgentId`), so the chat says where it
   * came from; a chat joining a workspace that already exists is not a run,
   * and the field is ignored there.
   */
  scheduledAgentId?: string
  /**
   * The label the scheduled agent's creator gave it (`ScheduledAgent.tag`),
   * kept on the run's chat agent (`AgentState.scheduledAgentTag`) beside the
   * workspace's `scheduledAgentId`, so the extension that made the schedule
   * can tell its runs apart. Read only beside `scheduledAgentId`.
   */
  scheduledAgentTag?: string
  /** The project that a new chat is the one chat of (`Workspace.projectId`). Ignored when joining a workspace. */
  projectId?: string
  /**
   * The layout a new chat opens with (`Workspace.openLayout`): a scheduled
   * run's, or the one that another desktop's New chat picked. Ignored when
   * joining a workspace that already exists.
   */
  openLayout?: ChatLayoutRow
  /**
   * Open the new chat without bringing it to the front of the window: it
   * joins the list and waits there. For a chat nobody is watching start, like
   * a scheduled run; ignored when joining an existing workspace.
   */
  background?: boolean
  /**
   * The folder the chat works in instead of the workspace checkout: an
   * automation run's worktree. The chat still lives in the workspace.
   */
  worktreePath?: string
  /**
   * The installed MCP server (a connector) the chat runs with, on top of the
   * person's own configuration: an automation that runs with a connector.
   * Resolved as a terminal connector launch resolves it; one that is not
   * installed and enabled refuses the launch (`connector_unavailable`), and a
   * CLI whose chats take no MCP servers of their own refuses the start.
   */
  connectorId?: string
  /** More installed MCP servers the chat runs with, each resolved and refused as `connectorId` is. */
  connectorIds?: string[]
  /**
   * Send `prompt` as the first message (the default). False starts the session
   * and sends nothing, for a caller that sends the first turn itself.
   */
  sendFirst?: boolean
  /**
   * Told when the first message was refused or failed. The launch has already
   * answered by then, so this is the only way a caller waiting on the chat's
   * first turn learns that none is coming.
   */
  onFirstSendFailed?: (message: string, failure?: AgentFailure) => void
  /**
   * The command id the first message goes under: a caller that wrote it down
   * before the launch (a scheduled run) can send that message again after a
   * restart, and the chat's receipt answers the repeat. Absent, one is made.
   */
  firstCommandId?: string
  /** Told when the chat answered the first message, as a send is answered: when its turn ended. */
  onFirstSent?: () => void
}

/** The code of a launch that was called off while it was under way (`stillWanted`). */
export const LAUNCH_NOT_WANTED = 'not_wanted'

export type ConversationLaunchResult =
  | {
      ok: true
      workspaceId: string
      agentId: string
      name: string
      cli: string
      providerId: string
      modelId: string
      sessionId: string
      /**
       * The new worktree's dependency install, still running: the chat and its
       * session are there, and its first message is sent once the install
       * ends, however it ends. Absent when nothing was installing.
       */
      dependencyInstall?: WorktreeDependencyInstallView
      /**
       * The worktree a new chat was started in, cut for it or picked: its
       * folder and branch, for a caller that shows where the chat runs.
       * Absent for a chat in the workspace's own folder.
       */
      worktree?: { path: string; branch: string | null }
    }
  | {
      ok: false
      code: string
      message: string
      /** With `worktree_unavailable`: the folder is in no repository, or in one with no commit yet. */
      nothingToCut?: true
      /**
       * A sub-agent whose CLI is not signed in, and so could not start. Its
       * record stays, for its parent's chat to offer the sign-in beside it,
       * with `task` as what its first turn was to be.
       */
      signedOut?: { agentId: string; name: string; task: string; failure: AgentFailure }
    }

export type ConversationLaunchServiceDeps = {
  getWorkspace: (workspaceId: string) => ConversationLaunchWorkspace | null
  /** Read at launch time, never cached, as the terminal launch reads it. */
  getLaunchSettings: () => AgentLaunchSettings
  /** An installed server as a chat's session takes it, with the values that the person saved for it. */
  mcpServer?: (server: McpServerConfig) => Promise<ConversationMcpServer>
  /** Write (or, with null, remove) an agent record through the sequenced workspace bus. */
  writeAgent: (workspaceId: string, agentId: string, agent: AgentState | null) => { ok: boolean; message?: string }
  /** Every workspace, for the name a `newChat` takes beside the others in its folder. */
  listWorkspaces: () => ConversationLaunchWorkspace[]
  /** Create a workspace through the sequenced workspace bus, as a headless create does. */
  createWorkspace: (
    request: WorkspaceCreateRequest,
  ) => { ok: true; workspaceId: string } | { ok: false; message: string }
  removeWorkspace: (workspaceId: string) => void
  /**
   * Settles once the chat's record is on disk. Awaited before the session is
   * started, so nothing of a chat (its conversation, its first message sent)
   * exists that a crash could leave with no record listing it. Absent, the
   * record's own write delay applies.
   */
  persisted?: () => Promise<void>
  startSession: (input: ConversationStartSessionInput) => Promise<ConversationStartSessionResult>
  /**
   * Where a first message is written down before the launch answers, and let
   * go of once it is: the next start sends one a stop cut off
   * (`conversation-first-messages.ts`). Absent, a stop loses it.
   */
  firstMessages?: PendingFirstMessages
  /**
   * Whether a session's command has a receipt in its chat's log
   * (`ConversationRuntime.commandReceipt`): a refused first message is let go
   * of only when the chat recorded the refusal. Absent, a refusal keeps it.
   */
  commandReceipt?: (sessionId: string, commandId: string) => Promise<'kept' | 'none' | 'no_session'>
  send: (
    input: Pick<
      ConversationSendTurnInput,
      | 'sessionId'
      | 'commandId'
      | 'message'
      | 'skills'
      | 'attachments'
      | 'files'
      | 'reasoningEffort'
      | 'mode'
      | 'origin'
      | 'hookAs'
    >,
  ) => Promise<ConversationSessionActionResult>
  /**
   * Make a skill present in the chat's working root, as a terminal launch does
   * (`ensureSkillInstalled`). Absent, requested skills are left to the
   * runtime's own resolver at the first send, and no id is refused up front.
   */
  ensureSkillInstalled?: (workingRoot: string, skillId: string) => Promise<EnsureSkillInstalledResult>
  /** Whether a provider can run a turn in `ask` or `plan`. Absent, a launch naming one is refused. */
  runsTurnMode?: (providerId: string, mode: 'plan' | 'ask') => boolean
  /**
   * The effort levels a CLI declares (its manifest's `reasoningSelection`),
   * which a requested effort must be one of. Absent, or empty for a CLI, and
   * an effort is not taken.
   */
  reasoningLevels?: (cli: string) => readonly string[]
  /**
   * The effort levels that a chat runs on its model (`modelEfforts`). With `refuseIgnoredEffort`, a requested
   * effort must be one of these as well as one of the CLI's levels. Absent,
   * the CLI's levels alone are checked.
   */
  providerEfforts?: (providerId: string, modelId: string) => Promise<readonly string[] | null | undefined>
  /** The repository root a folder is in, asked of the machine's own git; null when it is not in one. */
  getRepoRoot?: (folderPath: string, hostId: ExecutionHostId | null) => Promise<string | null>
  /**
   * Cut an agent worktree on the machine that runs the chat, as a window's New
   * chat does (`createGitWorktree` with `fromPool`). Absent, `newWorktree` is
   * refused as unavailable.
   */
  createWorktree?: (input: {
    repoRoot: string
    containerPath: string
    destinationPath: string
    branchName: string
    hostId: ExecutionHostId | null
    /** The ref to fork from, when an extension's hook named one; absent, the project's default branch. */
    baseRef?: string
  }) => Promise<
    | {
        ok: true
        path: string
        branch: string
        baseRef: string
        /** The project's dependency install, started in the worktree and still running. */
        dependencyInstall?: StartedDependencyInstall
      }
    | {
        ok: false
        message: string
        /** The repository has no commit that a worktree could start from. */
        noCommits?: true
      }
  >
  /**
   * The worktrees a repository holds, main worktree first, as `git worktree
   * list` names them on the machine that runs the chat. Absent, a launch
   * into an existing worktree is refused as unavailable.
   */
  listWorktrees?: (
    repoRoot: string,
    hostId: ExecutionHostId | null,
  ) => Promise<Array<{ path: string; branch: string | null }> | null>
  /**
   * Count a new chat in the project at this folder, for the project pickers'
   * order (`shared/project-frecency.ts`). Told after a `newChat` launch has
   * started, which is a phone's or a paired machine's New chat: the same use a
   * window's New chat records. A scheduled run (`newChatIn`) is not a person
   * choosing the project, and is not told.
   */
  recordProjectUse?: (folderPath: string) => void
  /** Where a first message the runtime refused is reported; the chat itself shows a failed turn. */
  warn?: (message: string) => void
  /** Agent id suffix. Injected so tests get stable ids. */
  newAgentSuffix?: () => string
  /** The random tail of a new chat's worktree name. Injected so tests get stable names. */
  newWorktreeSuffix?: () => string
  newCommandId?: () => string
  /**
   * Extensions' hooks: `agent.launch.before` before anything of the chat is
   * made, and a new chat's `workspace.create.before` and `.after`, run as
   * `hookInvoker` says whoever asked for the launch is.
   */
  extensionHooks?: ExtensionHooks
  hookInvoker?: (startedBy: AgentStarter) => ExtensionInvoker
}

export type ConversationLaunchService = {
  launch: (request: ConversationLaunchRequest) => Promise<ConversationLaunchResult>
}

export function createConversationLaunchService(deps: ConversationLaunchServiceDeps): ConversationLaunchService {
  const newAgentSuffix = deps.newAgentSuffix ?? newAgentIdSuffix
  const newCommandId = deps.newCommandId ?? (() => randomUUID())
  const newWorktreeSuffix = deps.newWorktreeSuffix ?? (() => newAgentIdSuffix().slice(0, 4))

  // The worktree a window's New chat cuts with Worktree on
  // (`createNewChatWorktree` in WorkspaceManager.tsx), cut here for a caller
  // with no window: the same repository, name, container, branch and pool, and
  // the same marker, which files the chat under the project it was cut from
  // rather than founding a header named after the slug. Everything works off
  // the project behind the folder, so a chat started from a worktree chat gets
  // a sibling worktree, not one nested inside the other's container.
  /** Where a new chat's worktree would be cut, and on which branch: nothing is made yet. */
  async function planNewChatWorktree(
    workspace: ConversationLaunchWorkspace,
    folderPath: string,
    worktreeName: string | undefined,
  ): Promise<{ ok: true; plan: NewChatWorktreePlan } | { ok: false; message: string; nothingToCut?: true }> {
    if (!deps.getRepoRoot || !deps.createWorktree) {
      return { ok: false, message: copy.main.conversationLaunchService.thisBuildDogCannotMakeWorktrees }
    }
    const projectFolder = workspaceProjectRootOf(workspace) ?? folderPath
    // The machine the chat runs on makes its worktree too: a worktree made by
    // another machine's git names a gitdir this one cannot follow.
    const hostId = workspace.hostId ?? null
    const repoRoot = await deps.getRepoRoot(projectFolder, hostId).catch(() => null)
    if (!repoRoot) {
      return {
        ok: false,
        message: copy.main.conversationLaunchService.isNotAGitRepository(projectFolder),
        nothingToCut: true,
      }
    }
    const suffix = newWorktreeSuffix()
    const name = worktreeName ? `${worktreeName}-${suffix.toLowerCase()}` : newChatWorktreeName(suffix)
    const { worktreeBranchPrefix } = effectiveAgentLaunchSettings(deps.getLaunchSettings())
    const paths = agentWorktreePaths(repoRoot, name, worktreeBranchPrefix)
    if (!paths) return { ok: false, message: copy.main.conversationLaunchService.doesNotReduceToA(name) }
    return { ok: true, plan: { repoRoot, projectFolder, hostId, ...paths } }
  }

  /** Cut the planned worktree, on the branch and from the base the extensions' hooks left (null: the default). */
  async function cutNewChatWorktree(
    plan: NewChatWorktreePlan,
    branchName: string,
    baseRef: string | null,
  ): Promise<
    | { ok: true; folderPath: string; worktree: WorkspaceWorktree; dependencyInstall?: StartedDependencyInstall }
    | { ok: false; message: string; nothingToCut?: true }
  > {
    const { repoRoot, projectFolder, hostId } = plan
    const made = await deps.createWorktree!({
      repoRoot,
      containerPath: plan.containerPath,
      destinationPath: plan.destinationPath,
      branchName,
      hostId,
      ...(baseRef ? { baseRef } : {}),
    }).catch((error: unknown) => ({
      ok: false as const,
      message: errorMessage(error),
    }))
    if (!made.ok)
      return {
        ok: false,
        message: copy.main.conversationLaunchService.theChatsWorktreeCouldNot(made.message),
        ...('noCommits' in made && made.noCommits ? { nothingToCut: true as const } : {}),
      }
    return {
      ok: true,
      folderPath: made.path,
      worktree: { branch: made.branch, baseRef: made.baseRef, repoRoot: projectFolder },
      ...(made.dependencyInstall ? { dependencyInstall: made.dependencyInstall } : {}),
    }
  }

  // A worktree the project already has, named by a caller that read it off
  // `workspace.checkout`: the chat is born in it, marked as a worktree of the
  // project as the Worktree panel's Open marks one, so it files under that
  // project. Only a path git lists for the repository is taken. The main
  // worktree is the project's own checkout and answers null: no worktree.
  async function findExistingWorktree(
    workspace: ConversationLaunchWorkspace,
    folderPath: string,
    requestedPath: string,
  ): Promise<
    { ok: true; worktree: { folderPath: string; marker: WorkspaceWorktree } | null } | { ok: false; message: string }
  > {
    if (!deps.getRepoRoot || !deps.listWorktrees) {
      return { ok: false, message: copy.main.conversationLaunchService.thisBuildDogCannotStartA }
    }
    const projectFolder = workspaceProjectRootOf(workspace) ?? folderPath
    const hostId = workspace.hostId ?? null
    const repoRoot = await deps.getRepoRoot(projectFolder, hostId).catch(() => null)
    if (!repoRoot)
      return { ok: false, message: copy.main.conversationLaunchService.isNotAGitRepository2(projectFolder) }
    const worktrees = await deps.listWorktrees(repoRoot, hostId).catch(() => null)
    if (!worktrees)
      return { ok: false, message: copy.main.conversationLaunchService.theWorktreesOfCouldNot(projectFolder) }
    const wanted = trimTrailingSeparators(requestedPath)
    const index = worktrees.findIndex((entry) => trimTrailingSeparators(entry.path) === wanted)
    if (index < 0) {
      return {
        ok: false,
        message: copy.main.conversationLaunchService.isNotAWorktreeOf(requestedPath, projectFolder),
      }
    }
    if (index === 0) return { ok: true, worktree: null }
    const entry = worktrees[index]!
    return {
      ok: true,
      worktree: {
        folderPath: entry.path,
        marker: { ...(entry.branch ? { branch: entry.branch } : {}), repoRoot: projectFolder },
      },
    }
  }

  async function launch(request: ConversationLaunchRequest): Promise<ConversationLaunchResult> {
    // A chat born in a folder has no workspace to read the folder, machine and
    // worktree off, so it stands in for one that has no agents yet.
    const newChat = request.newChat === true || request.newChatIn !== undefined
    const workspace: ConversationLaunchWorkspace | null = request.newChatIn
      ? {
          id: '',
          folderPath: request.newChatIn.folderPath,
          hostId: request.newChatIn.hostId ?? null,
          worktree: request.newChatIn.worktree ?? null,
          agents: {},
        }
      : request.workspaceId
        ? deps.getWorkspace(request.workspaceId)
        : null
    if (!workspace) {
      return {
        ok: false,
        code: 'unknown_workspace',
        message: copy.main.conversationLaunchService.workspaceIsNotKnownTo(request.workspaceId ?? ''),
      }
    }
    const workspaceRoot = workspace.folderPath?.trim()
    if (!workspaceRoot) {
      return {
        ok: false,
        code: 'workspace_folder_missing',
        message: copy.main.conversationLaunchService.workspaceHasNoProjectFolder(workspace.id),
      }
    }
    // A folder on an SSH machine (`ssh://…`) is that machine's Studio's: its
    // chats start there, as a client of it asks,
    // never in this core's runtime.
    if (isMachinePath(workspaceRoot)) {
      return {
        ok: false,
        code: 'unavailable',
        message: copy.main.conversationLaunchService.thatFolderIsOnAn,
      }
    }
    // A chat agent in a WSL distribution is that distribution's own chat, made
    // and run by its BuildDog server. A chat of this computer whose terminals
    // run there takes terminal agents only, so none is started for it here,
    // where the runtime would refuse it every time.
    const host = workspaceHostIdOf(workspace)
    if (isWslHostId(host)) {
      return {
        ok: false,
        code: 'unavailable',
        message: copy.main.conversationLaunchService.thatChatsTerminalsRunIn(executionHostLabel(host, 'win32')),
      }
    }

    const settings = effectiveAgentLaunchSettings(deps.getLaunchSettings())
    const cli = request.cli?.trim() || settings.lastSelectedCli || ''
    if (!cli) {
      return { ok: false, code: 'no_cli_selected', message: copy.main.conversationLaunchService.noCLIWasRequestedAnd }
    }
    // Never another CLI in its place: the caller picked this one on its own
    // launcher, and a chat on a different CLI would not be what it showed.
    const providerId = conversationProviderForCli(cli)
    if (!providerId) {
      return {
        ok: false,
        code: 'cli_not_conversational',
        message: copy.main.conversationLaunchService.cannotRunAsAChat(cli),
      }
    }
    // Never a chat that silently runs without a connector it was asked for.
    const connectorIds = [
      ...new Set([request.connectorId, ...(request.connectorIds ?? [])].map((id) => id?.trim()).filter(Boolean)),
    ] as string[]
    const mcpServers: ConversationMcpServer[] = []
    for (const connectorId of connectorIds) {
      const connector = resolveConnectorLaunchFrom({
        connectorId,
        installedServers: mcpServersUnderPolicy(settings.mcp?.servers ?? {}),
      })
      if (!connector.ok) return { ok: false, code: 'connector_unavailable', message: connector.message }
      for (const server of Object.values(connector.resolved.mcpSettings.servers))
        mcpServers.push(await (deps.mcpServer ?? conversationMcpServer)(server))
    }
    // The levels the CLI declares are the ones its picker offers. A CLI that
    // declares none has no effort to set, and the request is not taken.
    const requestedEffort = request.reasoningEffort?.trim() || undefined
    const declaredLevels = deps.reasoningLevels?.(cli) ?? []
    // A caller that refuses a dropped effort is held to the levels that the
    // chat will really run: the CLI's levels that its provider runs too.
    const providerLevels =
      request.refuseIgnoredEffort && deps.providerEfforts
        ? await deps.providerEfforts(providerId, request.cliModel?.trim() || CONVERSATION_DEFAULT_MODEL_ID)
        : undefined
    const effortLevels =
      providerLevels === undefined
        ? declaredLevels
        : declaredLevels.filter((level) => (providerLevels ?? []).includes(level))
    if (requestedEffort && effortLevels.length === 0 && request.refuseIgnoredEffort) {
      return {
        ok: false,
        code: 'unsupported_effort',
        message: copy.server.conversationLaunch.noEffortLevels(cli, requestedEffort),
      }
    }
    if (requestedEffort && effortLevels.length > 0 && !effortLevels.includes(requestedEffort)) {
      return {
        ok: false,
        code: 'unsupported_effort',
        message: copy.main.conversationLaunchService.hasNoEffortLevelIts(cli, requestedEffort, effortLevels.join(', ')),
      }
    }
    const reasoningEffort = requestedEffort && effortLevels.length > 0 ? requestedEffort : undefined
    if (request.newWorktree === true && request.newChat !== true && !request.subagentOf) {
      return {
        ok: false,
        code: 'invalid_arguments',
        message: copy.main.conversationLaunchService.aWorktreeIsCutOnly,
      }
    }
    const existingWorktreePath = request.existingWorktreePath?.trim() || undefined
    if (existingWorktreePath && request.newChat !== true) {
      return {
        ok: false,
        code: 'invalid_arguments',
        message: copy.main.conversationLaunchService.aChatStartsInAn,
      }
    }
    if (existingWorktreePath && request.newWorktree === true) {
      return {
        ok: false,
        code: 'invalid_arguments',
        message: copy.main.conversationLaunchService.askForANewWorktree,
      }
    }
    const modelId = request.cliModel?.trim() || CONVERSATION_DEFAULT_MODEL_ID
    const permission = resolveAgentSpawnPermission(settings, cli, request.permissionPreset)
    const permissionPreset = permission.preset
    // A mode of the CLI's own only where its chat runs it; elsewhere the
    // preset's own mode.
    const ownMode = request.permissionPreset ? parseCliPermissionModeId(request.permissionMode) : permission.mode
    const permissionMode = ownMode && conversationPermissionModes(cli).includes(ownMode) ? ownMode : undefined
    const subagentOf = newChat ? undefined : request.subagentOf
    const turnMode = request.mode === 'plan' || request.mode === 'ask' ? request.mode : undefined
    if (turnMode && !deps.runsTurnMode?.(providerId, turnMode)) {
      return {
        ok: false,
        code: 'unsupported_mode',
        message: copy.main.conversationLaunchService.aChatCannotRunIn(cli, turnMode),
      }
    }
    const allowedTools = [...new Set((request.allowedTools ?? []).map((tool) => tool.trim()).filter(Boolean))]
    // A new chat's own worktree, last of the checks and before anything is
    // written: it is the folder the chat is born in, so the skills below are
    // installed into it. A launch refused after this leaves the worktree
    // behind, as a window's New chat that fails after cutting one does; a pool
    // slot comes back with the pool's return sweep, which takes back a lease
    // no chat has been seen to hold.
    const startedBy: AgentStarter = request.startedBy ?? activeInvoker()?.starter ?? { kind: 'nobody' }
    const hookInvoker = () => deps.hookInvoker?.(startedBy) ?? nobodyInvoker()
    let chatFolder: string = workspaceRoot
    let chatWorktree = workspace.worktree ?? null
    let installing: StartedDependencyInstall | null = null
    // The worktree the new chat runs in, for the answer: one cut for it here,
    // or one the project already had.
    let launchedWorktree: { path: string; branch: string | null } | null = null
    let planned: NewChatWorktreePlan | null = null
    if (request.newWorktree === true) {
      const other = subagentOf ? request.worktreeOf?.trim() : undefined
      const plan = await planNewChatWorktree(
        other ? { ...workspace, folderPath: other, worktree: null } : workspace,
        other ?? workspaceRoot,
        request.worktreeName?.trim() || undefined,
      )
      if (!plan.ok) return worktreeUnavailable(plan)
      planned = plan.plan
    } else if (existingWorktreePath) {
      const found = await findExistingWorktree(workspace, workspaceRoot, existingWorktreePath)
      if (!found.ok) return { ok: false, code: 'worktree_unavailable', message: found.message }
      if (found.worktree) {
        chatFolder = found.worktree.folderPath
        chatWorktree = found.worktree.marker
        launchedWorktree = { path: found.worktree.folderPath, branch: found.worktree.marker.branch ?? null }
      }
    }

    // A new chat's workspace meets the extensions' `workspace.create.before`
    // before anything of it is made: a hook may rename it, refuse it, or put
    // its new worktree on another branch or base. The name is the one the
    // first message gives, else the next free "Chat N" among the folder's.
    const firstTitle = request.sendFirst !== false && request.prompt ? deriveWorkspaceTitle(request.prompt) : null
    let derivedName = ''
    let hookedName: string | null = null
    let worktreeBranch = planned?.branchName ?? null
    let worktreeBase: string | null = null
    if (newChat) {
      const chatName = request.chatName?.trim()
      derivedName =
        chatName ||
        (firstTitle ??
          nextNewChatName(
            planned
              ? []
              : deps
                  .listWorkspaces()
                  .filter((other) => other.folderPath === chatFolder)
                  .map((other) => other.name ?? ''),
          ))
      try {
        const hooked = await runExtensionHook(
          deps.extensionHooks,
          'workspace.create.before',
          {
            for: 'chat',
            name: derivedName,
            folderPath: planned ? null : chatFolder,
            project:
              planned?.projectFolder ?? workspaceProjectRootOf({ folderPath: chatFolder, worktree: chatWorktree }),
            worktree: planned !== null || chatWorktree !== null,
            branch: planned ? planned.branchName : (chatWorktree?.branch ?? null),
            base: planned ? null : (chatWorktree?.baseRef ?? null),
          },
          hookInvoker,
        )
        hookedName = hooked.name
        // A branch or base a hook named is taken only for the worktree cut now.
        if (planned) {
          worktreeBranch = hooked.branch ?? planned.branchName
          worktreeBase = hooked.base
        }
      } catch (error) {
        if (error instanceof ExtensionHookDenied) return { ok: false, code: error.code, message: error.message }
        throw error
      }
    }
    if (planned) {
      const cut = await cutNewChatWorktree(planned, worktreeBranch ?? planned.branchName, worktreeBase)
      if (!cut.ok) return worktreeUnavailable(cut)
      if (newChat) {
        chatFolder = cut.folderPath
        chatWorktree = cut.worktree
      }
      installing = cut.dependencyInstall ?? null
      launchedWorktree = { path: cut.folderPath, branch: cut.worktree.branch ?? null }
    }
    // The run worktree when there is one: the session starts there, so the
    // agent's edits, its transcript and the skills below all stay inside it.
    // A sub-agent's own worktree is its alone, and the chat stays in its folder.
    const ownWorktree = newChat ? null : launchedWorktree
    const worktreePath = ownWorktree?.path ?? (request.worktreePath?.trim() || undefined)
    const workingRoot = worktreePath ?? chatFolder

    // Skills first, before anything is written: an id nothing answers to is
    // the caller's mistake and refuses the launch, where a copy that could not
    // be written is only reported — the runtime installs a missing skill again
    // when the first message attaches it.
    const skills = [...new Set((request.skills ?? []).map((id) => id.trim()).filter(Boolean))]
    if (deps.ensureSkillInstalled) {
      for (const skillId of skills) {
        const installed = await deps
          .ensureSkillInstalled(workingRoot, skillId)
          .catch((error: unknown): EnsureSkillInstalledResult => ({
            ok: false,
            status: 'install-failed',
            message: errorMessage(error),
          }))
        if (installed.ok) continue
        if (installed.status === 'unknown-skill') {
          return {
            ok: false,
            code: 'unknown_skill',
            message: copy.main.conversationLaunchService.noSkillIsAvailableTo(skillId),
          }
        }
        deps.warn?.(
          `Skill "${skillId}" could not be installed for a chat in "${workspace.id}": ${installed.message ?? installed.status}`,
        )
      }
    }

    // An id of its own either way, unique across workspaces. A new chat's agent
    // fills its workspace's one template tab (`templateAgentIds` below), so the
    // tab names it rather than the template's placeholder every chat shared.
    const listedAs = subagentOf ? request.agentId : undefined
    const agentId = listedAs ?? (newChat ? request.agentId : undefined) ?? `agent-${cli}-${newAgentSuffix()}`
    const name =
      request.name?.trim() ||
      pickRandomAgentName(
        newChat
          ? []
          : Object.values(workspace.agents ?? {})
              .map((agent) => agent?.name)
              .filter((taken): taken is string => Boolean(taken)),
      )
    // The same record a window's New chat writes (`conversationNewChatSeed`),
    // minus the startup prompt: that field asks a mounting chat view to send
    // it, and here main sends it itself.
    const agent: AgentState = {
      ...defaultAgent(agentId, name),
      runtimeKind: 'conversation',
      conversation: { providerId, modelId },
      cliPermissionPreset: permissionPreset,
      ...(permissionMode ? { cliPermissionMode: permissionMode } : {}),
      ...(turnMode ? { conversationMode: turnMode, conversationModeHeld: true as const } : {}),
      // Where a window's New chat keeps its effort pick, and where every
      // window's chat view and a paired device's send read it for each turn.
      ...(reasoningEffort ? { conversationReasoningEffort: reasoningEffort } : {}),
      ...(request.fast ? { conversationFast: true as const } : {}),
      // Where a window's chat view finds the session: a worktree chat is keyed
      // by the worktree, not the workspace folder (`conversationWorkingRoot`).
      ...(worktreePath
        ? {
            execution: {
              mode: 'worktree' as const,
              worktreeId: null,
              cwd: worktreePath,
              ...(ownWorktree?.branch ? { branch: ownWorktree.branch } : {}),
            },
          }
        : {}),
      ...(skills.length > 0 ? { conversationSkills: skills } : {}),
      ...(subagentOf ? { subagentOf } : {}),
      // Its wait is over, whatever comes of the start.
      ...(listedAs ? { subagentQueued: undefined } : {}),
      ...(subagentOf && request.subagentReadOnly ? { subagentReadOnly: true as const } : {}),
      ...(request.ownerModuleId?.trim() ? { ownerModuleId: request.ownerModuleId.trim() } : {}),
      ...(request.launchCommandId ? { launchCommandId: request.launchCommandId } : {}),
      startedBy,
      ...(request.resident ? { resident: request.resident } : {}),
      ...(newChat && request.scheduledAgentId?.trim() && request.scheduledAgentTag?.trim()
        ? { scheduledAgentTag: request.scheduledAgentTag.trim() }
        : {}),
    }
    // The first message, whole (its pictures too), is written down and
    // flushed before the chat is: the launch answers only once nothing it
    // promised can be lost to a stop, and the next start sends one a stop cut
    // off under the id it was meant to go under. One that cannot be written
    // refuses the launch, before anything is made. A scheduled run keeps its
    // own record.
    const prompt = request.prompt === undefined ? undefined : trimMessageText(request.prompt)
    const firstCommandId =
      request.firstCommandId ??
      (request.launchCommandId ? firstMessageCommandId(request.launchCommandId) : newCommandId())
    const kept =
      prompt &&
      request.sendFirst !== false &&
      deps.firstMessages &&
      request.launchCommandId &&
      !request.scheduledAgentId
        ? deps.firstMessages
        : null
    if (kept) {
      const written = await kept
        .keep(
          firstCommandId,
          {
            launchCommandId: request.launchCommandId!,
            message: prompt!,
            ...(skills.length > 0 ? { skills } : {}),
            ...(turnMode ? { mode: turnMode } : {}),
            ...(subagentOf ? { subagentTask: true as const } : {}),
            ...(request.promptHookAs ? { from: request.promptHookAs.from } : {}),
            ...(request.limit ? { limit: request.limit } : {}),
            at: Date.now(),
          },
          request.attachments ?? [],
        )
        .then(() => null, errorMessage)
      if (written !== null)
        return {
          ok: false,
          code: 'agent_write_failed',
          message: copy.main.conversationLaunchService.theChatsFirstMessageCould(written),
        }
    }
    // Let go of the first message of a launch refused from here on: no chat holds it.
    const unkeep = () => {
      if (kept) void kept.done(firstCommandId).catch(() => undefined)
    }
    const calledOff = (): boolean => request.stillWanted?.() === false
    const notWanted = () => ({
      ok: false as const,
      code: LAUNCH_NOT_WANTED,
      message: copy.main.conversationLaunchService.theConversationCouldNotStart,
    })
    if (calledOff()) {
      unkeep()
      return notWanted()
    }
    let chatWorkspaceId = workspace.id
    if (newChat) {
      // Named after the message it is about to be sent, so the chat has its
      // title the moment it is listed anywhere, a phone included, rather than
      // "Chat N" until its first message has gone. The name stays open: the
      // chat's titler (`text-generation/chat-titler.ts`) hears that message
      // like any other, locks the name, and replaces it with a model-written
      // title when one is on. A chat made with no prompt (a phone's New chat
      // with pictures, whose first message follows through its ordinary send)
      // is named by the titler from that message instead.
      // A name an extension's hook or the caller gave is kept, so the titler does not replace it.
      const hooked = { name: hookedName }
      const renamed = hooked.name !== null && hooked.name !== derivedName
      // Born with its agent, in one event, so a window never shows the
      // template's tab with no agent behind it.
      const created = deps.createWorkspace({
        name: renamed ? hooked.name! : derivedName,
        ...(firstTitle && !renamed && !request.chatName?.trim() ? { titleOpen: true } : {}),
        folderPath: chatFolder,
        templateId: SOLO_CHAT_TEMPLATE_ID,
        ...(workspace.hostId ? { hostId: workspace.hostId } : {}),
        ...(chatWorktree ? { worktree: chatWorktree } : {}),
        ...(request.scheduledAgentId?.trim() ? { scheduledAgentId: request.scheduledAgentId.trim() } : {}),
        ...(request.projectId ? { projectId: request.projectId } : {}),
        ...(request.openLayout ? { openLayout: request.openLayout } : {}),
        ...(request.background ? { background: true } : {}),
        templateAgentIds: { [SOLO_CHAT_TEMPLATE_AGENT_ID]: agentId },
        agents: { [agentId]: agent },
      })
      if (!created.ok) {
        unkeep()
        return { ok: false, code: 'workspace_create_failed', message: created.message }
      }
      chatWorkspaceId = created.workspaceId
      if (deps.extensionHooks?.wants('workspace.create.after'))
        deps.extensionHooks.notify(
          'workspace.create.after',
          {
            for: 'chat',
            workspaceId: created.workspaceId,
            name: renamed ? hooked.name! : derivedName,
            folderPath: chatFolder,
            project: workspaceProjectRootOf({ folderPath: chatFolder, worktree: chatWorktree }),
            worktree: chatWorktree !== null,
            branch: chatWorktree?.branch ?? null,
            base: chatWorktree?.baseRef ?? null,
          },
          hookInvoker(),
        )
    } else {
      const written = deps.writeAgent(workspace.id, agentId, agent)
      if (!written.ok) {
        unkeep()
        return {
          ok: false,
          code: 'agent_write_failed',
          message: written.message ?? copy.main.conversationLaunchService.theChatCouldNotBe(workspace.id),
        }
      }
    }

    // On disk before anything else of the chat is made: a stop from here on
    // finds the chat listed, with its first message kept beside it. A write
    // that fails is reported by the registry, which keeps the chat in memory.
    await deps.persisted?.()
    if (calledOff()) {
      unkeep()
      return notWanted()
    }

    // The chat's CLI on the machine the chat runs on: a WSL workspace's chat
    // runs that distribution's CLI, whichever it is, as a window's chat would.
    // A workspace that records no machine runs where its folder defaults to,
    // as the router and Studio's git read it (owner ruling 2026-10-03).
    const cliRuntimes = conversationCliRuntimesForHost(
      settings.cliRuntimes,
      workspaceHostIdOf(workspace),
      settings.hosts,
    )
    const started = await deps
      .startSession({
        // What the launch hooks see as the chat's first message.
        ...(prompt && request.sendFirst !== false ? { openingPrompt: prompt } : {}),
        workspaceRoot: workingRoot,
        workspaceId: chatWorkspaceId,
        agentId,
        providerId,
        modelId,
        // The person's command overrides, as a window's chat passes them.
        ...(Object.keys(cliRuntimes ?? {}).length > 0
          ? { cliRuntimes: cliRuntimes as ConversationCliRuntimeOverrides }
          : {}),
        permissionPreset,
        ...(permissionMode ? { permissionMode } : {}),
        ...(request.limit ? { limit: request.limit } : {}),
        ...(mcpServers.length > 0 ? { mcpServers } : {}),
        ...(allowedTools.length > 0 ? { allowedTools } : {}),
      })
      .catch((error: unknown): ConversationStartSessionResult => ({
        ok: false,
        message: errorMessage(error, copy.main.conversationLaunchService.theConversationCouldNotStart),
      }))
    if (!started.ok) {
      unkeep()
      if (subagentOf && !newChat && prompt && started.failure?.kind === 'auth_expired')
        return {
          ok: false,
          code: 'conversation_start_failed',
          message: started.message,
          signedOut: { agentId, name, task: prompt, failure: started.failure },
        }
      if (newChat) deps.removeWorkspace(chatWorkspaceId)
      else if (!listedAs) deps.writeAgent(workspace.id, agentId, null)
      return { ok: false, code: 'conversation_start_failed', message: started.message }
    }

    // The folder the person picked, as its project list showed it: not the
    // worktree this chat may have been given.
    if (request.newChat === true) deps.recordProjectUse?.(workspaceRoot)

    if (prompt && request.sendFirst !== false && !calledOff()) {
      const sessionId = started.session.sessionId
      const failed = (message: string, failure?: AgentFailure | null): void => {
        deps.warn?.(message)
        request.onFirstSendFailed?.(message, failure ?? undefined)
      }
      // The chat's worktree is still installing its dependencies: the chat
      // and its session are there, and say so (the chat view shows the
      // install), and the first message goes once the install ends, however
      // it ends — a failure is the person's toast and log row, never a chat
      // that never starts. Nothing goes while the app quits.
      const ready: Promise<boolean> = installing
        ? installing.settled.then(
            (ended) => ended !== null,
            () => true,
          )
        : Promise.resolve(true)
      // Let go of once the chat has answered it for good: taken, or refused
      // in an answer its log keeps. A refusal it did not keep (the chat busy,
      // its agent not starting, a failure on the way) leaves it kept, and the
      // next start sends it again (`firstMessageSettled`).
      const settle = async (sent: ConversationSessionActionResult | null): Promise<boolean> => {
        if (!kept) return true
        const settled = sent
          ? await firstMessageSettled(sent, async () => {
              const receipt = await deps.commandReceipt?.(sessionId, firstCommandId)
              return receipt === 'kept'
            })
          : false
        if (settled) await kept.done(firstCommandId).catch(() => undefined)
        return settled
      }
      void ready
        .then(async (go) => {
          if (!go || calledOff()) return
          const sent = await deps.send({
            sessionId,
            commandId: firstCommandId,
            message: prompt,
            // The runtime fits it to what the chat's model runs.
            ...(reasoningEffort ? { reasoningEffort } : {}),
            ...(turnMode ? { mode: turnMode } : {}),
            ...(subagentOf ? { origin: SUBAGENT_TASK_ORIGIN } : {}),
            ...(skills.length > 0 ? { skills: skills.map((id) => ({ id })) } : {}),
            ...(request.attachments?.length ? { attachments: request.attachments } : {}),
            ...(request.files?.length ? { files: request.files.map((path) => ({ path })) } : {}),
            ...(request.limit ? { limit: request.limit } : {}),
            ...(request.promptHookAs ? { hookAs: { ...request.promptHookAs, starter: startedBy } } : {}),
          })
          const settled = await settle(sent)
          if (!sent.ok)
            failed(
              copy.main.conversationLaunchService.firstMessageRefused(agentId, sent.message, settled),
              readAgentFailure(sent.event?.payload?.failure),
            )
          else request.onFirstSent?.()
        })
        .catch(async (error: unknown) => {
          await settle(null)
          failed(copy.main.conversationLaunchService.theFirstMessageOfChat(agentId, errorMessage(error)))
        })
    }

    return {
      ok: true,
      workspaceId: chatWorkspaceId,
      agentId,
      name,
      cli,
      providerId,
      modelId,
      sessionId: started.session.sessionId,
      ...(installing ? { dependencyInstall: installing.current() } : {}),
      ...(launchedWorktree ? { worktree: launchedWorktree } : {}),
    }
  }

  return { launch }
}

function worktreeUnavailable({ message, nothingToCut }: { message: string; nothingToCut?: true }) {
  return {
    ok: false as const,
    code: 'worktree_unavailable',
    message,
    ...(nothingToCut ? { nothingToCut } : {}),
  }
}

/** A path as two spellings of the same folder compare: without the separators that end it. */
function trimTrailingSeparators(path: string): string {
  return path.trim().replace(/(.)[\\/]+$/u, '$1')
}

/**
 * Whether a server is the person's for every project. One that they described
 * by hand, or imported from their own CLI settings, is: it is kept with a
 * `workspace` scope only because a terminal launch writes it into the project
 * that the terminal opens in, whichever project that is, and nothing asked them
 * for one. A plugin's server that is kept with that scope belongs to the
 * project whose folder holds the plugin's files. Neither is ever read from a
 * repository, so a repository cannot switch one on.
 */
function forEveryProject(server: McpServerConfig): boolean {
  return server.scope === 'user' || server.source === 'custom'
}

/**
 * The servers that the person added for every project and that every chat gets,
 * whichever agent runs it: each one that is switched on. A server's `clients`
 * are only the CLIs whose own config files a terminal launch writes it into.
 */
export function userWideChatMcpServers(
  servers: Readonly<Record<string, McpServerConfig>> | undefined,
  asChatServer: (server: McpServerConfig) => ConversationMcpServer = conversationMcpServer,
): ConversationMcpServer[] {
  return Object.values(mcpServersUnderPolicy(servers ?? {}))
    .filter((server) => server.enabled && forEveryProject(server))
    .map((server) => ({ ...asChatServer(server), addedByPerson: true as const }))
}

// An installed server as a session takes it: what the CLI needs to start or
// reach it, without the settings-only fields.
export function conversationMcpServer(server: McpServerConfig): ConversationMcpServer {
  return {
    id: server.id,
    name: server.name,
    transport: server.transport,
    ...(server.command ? { command: server.command } : {}),
    ...(server.args?.length ? { args: server.args } : {}),
    ...(server.env && Object.keys(server.env).length > 0 ? { env: server.env } : {}),
    ...(server.url ? { url: server.url } : {}),
    ...(server.headers && Object.keys(server.headers).length > 0 ? { headers: server.headers } : {}),
    ...(server.envVarNames?.length ? { envVarNames: server.envVarNames } : {}),
  }
}
