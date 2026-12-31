import type { ConversationRuntimeOptions } from '../../main/conversation-runtime'
import { abandonAgentWorktreeCleanup, cleanupAgentWorktreesOnce } from '../../main/agent-worktree-cleanup'
import { createAgentWorktreeSweeps } from '../../main/agent-worktree-sweeps'
import { setAgentWorktreeLockProfile } from '../../main/agent-worktree-lock'
import { diagnosticLogger } from '../../main/diagnostics-service'
import { restoreGitWorktree, seedWorktreeIncludedFiles } from '../../main/git'
import { createMainCheckoutCatchUp } from '../../main/main-checkout-catch-up'
import type { SettledChatDeletionDeps } from '../../main/settled-chat-deletion'
import { createAppSettledChatDeletion } from '../../main/settled-chat-deletion-app'
import type { WorkspaceRegistryService } from '../../main/workspace-registry-service'
import type { WorkspaceSyncService } from '../../main/workspace-sync-service'
import { installWorktreePool } from '../../main/worktree-pool/active-pool'
import { createWorktreeBranchLedger, installWorktreeBranchLedger } from '../../main/worktree-branch-ledger'
import type { StudioDatabase } from '../db/database'
import { createAgentLeaseRelease } from '../../main/worktree-pool/agent-lease-release'
import { createChatFolderGuard } from '../../main/worktree-pool/chat-folder-guard'
import { createDependencyInstaller, installDependencyInstaller } from '../../main/worktree-pool/dependency-install'
import { cachedDependencyInstallEnvironment } from '../../main/worktree-pool/install-environment'
import { markChatsReclaimed, poolChatsOf } from '../../main/worktree-pool/pool-chats'
import { createPoolStore } from '../../main/worktree-pool/pool-store'
import { createWorktreePoolService } from '../../main/worktree-pool/worktree-pool-service'
import { holdIfIdle, worktreeLeases, type WorktreeHold } from '../../main/worktree-leases'
import { createWorktreePoolTools } from '../../main/worktree-pool/worktree-pool-tools'
import {
  dependencyInstallSettingFor,
  type WorktreeDependencyInstallView,
  type WorktreePoolSnapshot,
} from '../../shared/ipc/worktree-pool'
import { agentWorktreeCleanupPlan } from '../../shared/agent-worktree-cleanup-plan'
import { shownWorkspaceIds } from '../../shared/workspace-sync'
import type { StudioPlatform } from '../platform/platform'

// The worktree pool, its dependency installs and the `worktree.*` tools, as
// the Studio core owns them: beside
// the agents that work in the slots, so the turn that checks a chat's folder,
// the pool that hands it out or takes it back, and the holds between them
// (worktree-leases.ts) are one process's. Built by `createStudioCore` in every
// mode: the desktop's main in process, the desktop's server out of process, a
// standalone, WSL or SSH machine's server. One pool per data directory and
// machine; nothing else in the app keeps one. Clients reach it through the
// Studio protocol's `worktrees.*` and `settledChats.*`
// (server/worktrees/studio-worktrees.ts).
//
// It does nothing on its own: reading its records is all that happens here,
// and a pool recovers from an interrupted run the first time it is used.

/** What one of this core's terminals says about where it works. */
export type WorktreeTerminalPaths = {
  /**
   * False once its process has exited, or while it is suspended. A tab still
   * showing a shell that exited keeps no slot; a suspended one, which resumes
   * in place on a keystroke, keeps its slot, as the shell's own live list does.
   */
  processAlive?: boolean
  suspended?: boolean
  /** The agent that runs in it, when it is one's rather than a shell. */
  agentId?: string
  workspaceId?: string
  cwd?: string | null
  observedCheckout?: { cwd?: string | null; gitRoot?: string | null } | null
}

export type StudioWorktreePoolDeps = {
  platform: Pick<StudioPlatform, 'paths'>
  /** The data folder's database: the pools' records and the branches Studio made are kept there. */
  database: StudioDatabase
  workspaceRegistry: Pick<WorkspaceRegistryService, 'getRecord' | 'getRecords'>
  workspaceSyncService: WorkspaceSyncService
  /** Where a chat's session works now (a running turn, a live child). Read lazily: the backend is built after. */
  liveConversationPaths: () => Promise<string[]>
  /** The chats' backend, for deleting a settled chat's history. Read lazily, as above. */
  conversations: () => SettledChatDeletionDeps['conversations']
  /**
   * The terminals this core runs (studio-agent-terminals.ts), read directly.
   * One still starting is not listed yet: it holds its folder shared
   * (worktree-leases.ts) until it is, which every step here meets.
   */
  listTerminalSessions?: () => ReadonlyArray<WorktreeTerminalPaths>
  /**
   * The chats here that a desktop's windows have in front, or null while the
   * desktop that owns this server has not said yet (studio-settlement.ts). Read
   * lazily, as above. Left out: this Studio's own windows are all there are.
   */
  shownElsewhere?: () => ReadonlySet<string> | null
}

/**
 * How long after its start a server that a desktop owns waits for a desktop
 * to say which chats are on screen. Until then every chat may be, and keeps
 * its worktree. A desktop that is awake says so within a minute of the
 * server's start. After this no desktop is taken to be watching, so that a
 * server which none ever connects to still cleans up.
 */
export const SHOWN_ELSEWHERE_WAIT_MS = 60 * 60_000

/**
 * How long the pool and its installs may wait for steps in flight when a
 * server stops: well inside every stop budget (eight seconds, less when the
 * desktop leaves for an update), so the legs after them still run. A step cut
 * short is recovered at the next start, as after a crash.
 */
export const WORKTREE_QUIT_WAIT_MS = 2_000

export type StudioWorktreePool = ReturnType<typeof createStudioWorktreePool>

export function createStudioWorktreePool(deps: StudioWorktreePoolDeps) {
  const { platform, workspaceRegistry, workspaceSyncService } = deps
  const dataDir = platform.paths.dataDir()
  // The profile this process's agent worktree locks name, so its own locks
  // are told from another profile's (agent-worktree-lock.ts): every process
  // that cuts agent worktrees for this data directory names the same one.
  setAgentWorktreeLockProfile(dataDir)
  // The branches this server makes for worktrees, which its cleanup may
  // delete: every agent worktree made here (git.ts) records into it.
  const branchLedger = createWorktreeBranchLedger({
    database: deps.database,
    log: diagnosticLogger('worktree-branches'),
  })
  installWorktreeBranchLedger(branchLedger)

  const liveConversationPaths = (): Promise<string[]> => deps.liveConversationPaths().catch(() => [])
  // Where live work sits, for the pool and the agent worktree cleanup alike:
  // every live terminal, the checkout it observes, and the folder of every
  // chat whose provider session is working now. One list, so neither
  // recycles a folder the other would have kept.
  const liveTerminals = () =>
    (deps.listTerminalSessions?.() ?? []).filter(
      (session) => session.processAlive !== false || session.suspended === true,
    )
  const liveWorkPaths = async (): Promise<string[]> => {
    return [
      ...liveTerminals().flatMap((session) =>
        [session.cwd, session.observedCheckout?.cwd, session.observedCheckout?.gitRoot].filter(
          (path): path is string => typeof path === 'string' && path.length > 0,
        ),
      ),
      ...(await liveConversationPaths()),
    ]
  }
  const startedAt = Date.now()
  // The chats that are on screen, here or on a desktop that owns this server;
  // null while a desktop may still say. The pool and the cleanup ask this one.
  const shownChats = (state: Parameters<typeof shownWorkspaceIds>[0]): ReadonlySet<string> | null => {
    const elsewhere = deps.shownElsewhere ? deps.shownElsewhere() : new Set<string>()
    if (elsewhere === null && Date.now() - startedAt < SHOWN_ELSEWHERE_WAIT_MS) return null
    return new Set([...shownWorkspaceIds(state), ...(elsewhere ?? [])])
  }
  // Who hears a pool move or an install run: the protocol's
  // `worktrees.poolChanged` and `worktrees.installChanged` streams, one
  // listener per connection that follows them.
  const poolListeners = new Set<(snapshot: WorktreePoolSnapshot) => void>()
  const installListeners = new Set<(view: WorktreeDependencyInstallView) => void>()
  const tell = <T>(listeners: Set<(value: T) => void>, value: T) => {
    for (const listener of [...listeners]) {
      try {
        listener(value)
      } catch {
        // One connection's failure is not the pool's.
      }
    }
  }
  const follow =
    <T>(listeners: Set<(value: T) => void>) =>
    (listener: (value: T) => void): (() => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }

  // The pool of reusable agent worktrees (main/worktree-pool/). Every agent
  // worktree made with `fromPool` (git.ts) is leased from it, and the agent
  // worktree cleanup hands back the slots nothing uses.
  const pool = createWorktreePoolService({
    store: createPoolStore({ dataDir, database: deps.database }),
    branchLedger,
    livePaths: liveWorkPaths,
    liveSessionPaths: liveConversationPaths,
    liveTerminalAgents: () =>
      liveTerminals().flatMap(({ agentId, workspaceId }) => (agentId && workspaceId ? [{ agentId, workspaceId }] : [])),
    // Recovery, holds and evictions are what a person asks about later.
    log: diagnosticLogger('worktree-pool'),
    onChange: (snapshot) => tell(poolListeners, snapshot),
    seedIncludedFiles: seedWorktreeIncludedFiles,
    // What a slot given back while its chat lives is weighed against
    // (worktree-pool/pool-idle.ts): which chats work in it, whether one is on
    // screen, and when each was last active.
    chats: () => {
      const { state } = workspaceSyncService.getSnapshot()
      return poolChatsOf(state, shownChats(state))
    },
    // The chat whose worktree it was is marked as the cleanup's report marks
    // it (`chatsReclaimedBy`), so opening it brings the worktree back: a slot
    // a lease gave back to make room is in no report. Given back on the
    // branch its agent moved to, the chat is moved to that branch too.
    onGivenBack: (slot) => markChatsReclaimed(workspaceSyncService, slot),
  })
  installWorktreePool(pool)
  void pool.load()
  // An agent's own leases (`worktree.lease`) go back once its work is over:
  // its chat settled or removed, the agent removed, a sub-agent's task ended.
  // Here, beside the records, rather than in a window's sweep, so it happens
  // with no window open too (agent-lease-release.ts).
  const log = diagnosticLogger('worktree-pool')
  workspaceSyncService.subscribeEvents(
    createAgentLeaseRelease({ release: (owner) => pool.releaseLeasesOf(owner), log }),
  )
  // The agent worktree cleanup, unattended: here rather than in a window, so
  // that it runs with no window open, and every sweep and every failure is in
  // the diagnostics log (agent-worktree-sweeps.ts). The Worktree manager's
  // "Clean up" asks for the same sweep through `worktrees.cleanupAgents`.
  const sweeps = createAgentWorktreeSweeps({
    records: () => workspaceSyncService.getSnapshot().state,
    shown: shownChats,
    cleanup: (input) => cleanupAgentWorktreesOnce(input, { livePaths: liveWorkPaths, pool }),
    abandon: abandonAgentWorktreeCleanup,
    // Pools of projects that no chat mentions any more, which `worktree.cleanup` covers too.
    poolProjects: async () => (await pool.snapshots()).map((snapshot) => snapshot.repoRoot),
    markReclaimed: (workspaceIds, at) => {
      for (const workspace of workspaceSyncService.getSnapshot().state.workspaces) {
        const worktree = workspace.worktree
        if (!workspaceIds.includes(workspace.id) || !worktree || worktree.reclaimedAt !== undefined) continue
        workspaceSyncService.updateWorkspaceFields(
          workspace.id,
          { worktree: { ...worktree, reclaimedAt: at } },
          'system',
        )
      }
    },
    log: diagnosticLogger('worktree-cleanup'),
  })
  workspaceSyncService.subscribeEvents((event) => sweeps.onEvent(event))
  sweeps.start()

  // The dependency install an agent worktree runs when its project opted in
  // and its lockfile changed (worktree-pool/dependency-install.ts), with the
  // environment the person's own terminal has and none of the app's own
  // variables (worktree-pool/install-environment.ts): one login shell's,
  // kept for the leases of the next few minutes.
  const installEnvironment = cachedDependencyInstallEnvironment()
  const installer = createDependencyInstaller({
    env: () => installEnvironment.read(),
    forgetEnv: () => installEnvironment.forget(),
    log: diagnosticLogger('worktree-install'),
    onChange: (view) => tell(installListeners, view),
  })
  installDependencyInstaller(installer)

  const findWorkspace = (workspaceId: string) =>
    workspaceSyncService.getSnapshot().state.workspaces.find((workspace) => workspace.id === workspaceId) ?? null
  // `worktree.lease`, `worktree.release` and `worktree.cleanup`, among the
  // gateway's own tools. The cleanup is the sweep above, asked for by an agent
  // for the person, so this machine's pool is the one it cleans.
  const tools = createWorktreePoolTools({
    pool,
    findWorkspace,
    cleanUp: (options) => sweeps.cleanUp(options),
    // The install a chat's own leased worktree gets, when the project opted in.
    installDependencies: async (request) =>
      installer.prepare({
        ...request,
        setting: dependencyInstallSettingFor(await pool.getSettings(), request.repoRoot),
      }),
  })

  // The last word before an agent runs in a chat's folder, whoever sent the
  // turn (a window, a paired phone, a schedule, a pull request's wake): a
  // worktree chat whose slot was given back while it sat idle gets its branch
  // checked out again at the same path (chat-folder-guard.ts), and a new chat
  // in a project's own checkout starts on the default branch as origin has
  // it, when that touches no one's work (main-checkout-catch-up.ts).
  const chatFolderGuard = createChatFolderGuard({
    pool: () => pool,
    chat: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
    restore: restoreGitWorktree,
  })
  const catchUpMainCheckout = createMainCheckoutCatchUp({
    chat: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
    liveSessionPaths: liveConversationPaths,
  })
  const prepareChatFolder: NonNullable<ConversationRuntimeOptions['prepareChatFolder']> = async (input) => {
    const folder = await chatFolderGuard(input)
    // Never refused for the catch-up: it logs what stopped it.
    if (folder.ok && input.fresh) await catchUpMainCheckout(input)
    return folder
  }

  /**
   * The exclusive hold on a folder that no chat records, settled or not, and
   * nothing runs in; null when one does. The caller may remove the folder
   * while it has the hold.
   */
  const holdUnused = async (path: string, reason: string): Promise<WorktreeHold | null> => {
    const inUse = async () => {
      const records = workspaceRegistry.getRecords()
      const every = records.map(({ id }) => id)
      return [...agentWorktreeCleanupPlan(records, every).protectedPaths, ...(await liveWorkPaths())]
    }
    const hold = await holdIfIdle(worktreeLeases, path, reason, inUse)
    return 'release' in hold ? hold : null
  }

  return {
    pool,
    /** Stop the unattended cleanup's timers, before the pool stops. */
    stopSweeps: () => sweeps.stop(),
    installer,
    tools,
    prepareChatFolder,
    liveWorkPaths,
    holdUnused,
    /** Hear every pool's snapshot as it moves. */
    onPoolChanged: follow(poolListeners),
    /** Hear every dependency install as it starts, runs and ends. */
    onInstallChanged: follow(installListeners),
    /** Deleting settled chats, their worktrees given back to this pool; the record removed as `actor`. */
    settledChatDeletion: (actor: 'ui' | 'mobile') =>
      createAppSettledChatDeletion(
        { workspaceSyncService, conversations: deps.conversations(), worktreePool: pool, liveWorkPaths },
        actor,
      ),
  }
}
