import type { AgentWorktreeCleanupEntry } from '../../shared/ipc/git'
import type { WorktreeDependencyInstallView, WorktreePoolSnapshot } from '../../shared/ipc/worktree-pool'
import { comparablePath } from '../../shared/host-paths'
import { toolError, toolSuccess, type McpToolRegistration } from '../../shared/modules/mcp-tools'
import { workspaceProjectRootOf } from '../../shared/worktree-paths'
import { gatewayConversation } from '../../server/tools/client-tool-gateway'
import type { AgentWorktreeCleanUpAnswer } from '../agent-worktree-sweeps'
import type { WorktreePoolService } from './worktree-pool-service'
import { copy } from '../../shared/copy'

// The worktree pool's tools: how an agent that wants a worktree of its own
// gets one from the pool instead of running `git worktree add` itself (owner
// ruling 2026-10-05). A worktree an agent makes itself is a fresh checkout with
// nothing installed, forked from whatever its checkout is on, and nobody
// cleans it up; one leased here is on the default branch, keeps the last
// agent's dependencies, and goes back to the pool when the agent is gone.
//
// Whose lease it is comes from the CONNECTION, never from the arguments: the
// calling agent, as the launch token the connection presented proves it.
// Anything else calling, a connection that only declared an agent included,
// is refused, because a lease nobody owns is returned the moment the cleanup
// next looks.

export const WORKTREE_LEASE_TOOL = 'worktree.lease'
export const WORKTREE_RELEASE_TOOL = 'worktree.release'
const WORKTREE_CLEANUP_TOOL = 'worktree.cleanup'

/** The worktree-name rule `agentWorktreePaths` applies, said to the agent. */
const NAME_DESCRIPTION =
  'A short name for the work, e.g. "fix-login-redirect". The worktree is put on the branch `<prefix>/<name>`, ' +
  'the prefix being the one set in BuildDog’s Settings ▸ Worktrees (`agent` unless changed, possibly none); the ' +
  'lease answers with the branch it made. It must not exist yet.'

export type WorktreePoolToolsDeps = {
  pool: Pick<WorktreePoolService, 'lease' | 'release' | 'leaseAt' | 'snapshot'>
  /** The folder and project the calling agent's workspace is on, or null when the registry has no such workspace. */
  findWorkspace(workspaceId: string): { folderPath?: string | null; worktree?: { repoRoot?: string } | null } | null
  /**
   * The project's dependency install in the leased worktree, waited for, when
   * the project opted in (Settings ▸ Worktrees) and its lockfile changed since
   * that worktree last installed: what a chat's own leased worktree gets
   * (git.ts `withDependencyInstall`). Null when none ran; left out, none runs.
   */
  installDependencies?: (input: {
    repoRoot: string
    path: string
    branch: string
  }) => Promise<WorktreeDependencyInstallView | null>
  /**
   * The agent worktree cleanup that the person asks for through an agent
   * (agent-worktree-sweeps.ts `cleanUp`): the core's own sweep, with the idle
   * period skipped and worktrees BuildDog did not make left alone. Left out,
   * `worktree.cleanup` is not offered.
   */
  cleanUp?: (options: { repoRoot?: string; dryRun: boolean }) => Promise<AgentWorktreeCleanUpAnswer>
}

/** What the agent is told about the worktree's dependencies. */
function dependenciesNote(install: WorktreeDependencyInstallView | null): string {
  if (!install) {
    return copy.main.worktreePool.worktreePoolTools.notInstalledForYouThisTime
  }
  if (install.state === 'succeeded') return copy.main.worktreePool.worktreePoolTools.installedSucceeded(install.command)
  return copy.main.worktreePool.worktreePoolTools.installDidNotSucceed(install.command, install.state, install.lastLine)
}

/**
 * The agent the connection's launch token proved, not the ids it declared:
 * any local connection can declare an agent id, and a lease (or a release)
 * made under one would act on another agent's worktree.
 */
function callingAgent(context: Parameters<McpToolRegistration['handler']>[1]) {
  return gatewayConversation(context) ?? null
}

const NOT_AN_AGENT = copy.main.worktreePool.worktreePoolTools.onlyAnAgentBuildDogStarted

/** Why the cleanup kept a worktree, said to the agent that will tell the person. */
function keptReason(entry: AgentWorktreeCleanupEntry, defaultRef: string | null): string {
  const kept = copy.main.worktreePool.worktreePoolTools.cleanupKept
  switch (entry.verdict) {
    case 'dirty':
      return kept.dirty(entry.changedPaths ?? null)
    case 'unmerged':
      return kept.unmerged(entry.uniqueCommits ?? null, defaultRef)
    case 'held':
      return kept.held(entry.detail)
    case 'in-use':
      return kept.inUse(entry.detail)
    case 'locked':
      return kept.locked(entry.detail)
    case 'missing':
      return kept.missing
    case 'recent':
      return kept.recent(entry.detail)
    case 'ignored-files':
      return kept.ignoredFiles(entry.detail)
    case 'hidden-edits':
      return kept.hiddenEdits(entry.detail)
    case 'not-owned':
      return kept.notOwned(entry.detail)
    case 'no-default-branch':
      return kept.noDefaultBranch
    default:
      return kept.couldNotBeChecked(entry.detail)
  }
}

/**
 * One project's report as the agent reads it: what went, what stayed and why,
 * and the branches deleted. The pool's held slots are kept too, though the
 * sweep reports only the ones it took back: they are leftovers with work in
 * them, which the person has to look at.
 */
function projectAnswer(
  result: AgentWorktreeCleanUpAnswer['results'][number],
  pool: WorktreePoolSnapshot | null,
): Record<string, unknown> {
  if ('error' in result) return { project: result.repoRoot, error: result.error }
  const { report } = result
  const kept = copy.main.worktreePool.worktreePoolTools.cleanupKept
  const gone = (entry: AgentWorktreeCleanupEntry) => entry.verdict === 'removed' || entry.verdict === 'returned'
  const listed = (path: string) => report.entries.some((entry) => comparablePath(entry.path) === comparablePath(path))
  const held = (pool?.slots ?? []).flatMap((slot) =>
    slot.state === 'held' && slot.held && !listed(slot.path)
      ? [
          {
            path: slot.path,
            branch: slot.held.branch,
            reason: kept.held(
              slot.held.reason === 'dirty'
                ? kept.dirty(slot.held.changedPaths)
                : (slot.held.detail ?? slot.held.reason),
            ),
          },
        ]
      : [],
  )
  return {
    project: result.repoRoot,
    removed: report.entries.filter(gone).map((entry) => ({
      path: entry.path,
      branch: entry.branch,
      how:
        entry.detail ??
        (entry.verdict === 'removed'
          ? copy.main.worktreePool.worktreePoolTools.cleanupRemoved
          : copy.main.agentWorktreeCleanup.givenBackToTheWorktree(undefined)),
    })),
    kept: [
      ...report.entries
        .filter((entry) => !gone(entry))
        .map((entry) => ({ path: entry.path, branch: entry.branch, reason: keptReason(entry, report.defaultRef) })),
      ...held,
    ],
    deletedBranches: report.deletedBranches ?? [],
  }
}

function cleanupTool(
  pool: WorktreePoolToolsDeps['pool'],
  cleanUp: NonNullable<WorktreePoolToolsDeps['cleanUp']>,
): McpToolRegistration {
  return {
    name: WORKTREE_CLEANUP_TOOL,
    description:
      'Remove every BuildDog worktree on this machine that is safe to remove. Use it when the person asks you to ' +
      'clean up worktrees, for example because they have no work in progress. It is not a step of your own ' +
      'work. It covers the worktrees that agents and chats leased and left behind, the worktree pool’s ready ' +
      'spares, and the worktrees parked for a chat that is not working; the pool makes new ones when a lease ' +
      'needs them, and a parked chat gets its worktree back at the same path when it is opened. A worktree is ' +
      'kept while a chat working in it or parked for it is running or open on screen, while an agent turn or a ' +
      'terminal is in it, while the agent that leased it has its own terminal open, while it has uncommitted or untracked changes, and while a chat or agent that still ' +
      'exists has commits on it that are not on a remote or the default branch. Branches are kept, except the ' +
      'ones BuildDog made whose work is on the default branch, which are deleted. A project’s own checkout, ' +
      'worktrees that BuildDog did not make, and the worktree you are working in now are left alone. It covers ' +
      'every project on the machine that you run on, including projects that no chat mentions any more, or ' +
      'the one that `project` names. Other machines have worktrees of their own, which an agent there cleans ' +
      'up. Call it with `dryRun: true` first to see what it would do. The answer lists, for each project, ' +
      'every worktree it removed and every one it kept, with the reason. Files that git ignores are deleted with ' +
      'their worktree, and the answer names the ones that may exist nowhere else, such as an edited `.env`. When ' +
      'the dry run names any, tell the person and ask before you go on. A person can choose in Settings ▸ ' +
      'Worktrees to keep the worktrees that have such files; those are then listed as kept.',
    inputSchema: {
      type: 'object',
      properties: {
        project: {
          type: 'string',
          description:
            "The folder of the project's own checkout, to clean up that project only. Left out: every project.",
        },
        dryRun: {
          type: 'boolean',
          description: 'Report what would be removed and kept, and change nothing.',
        },
      },
      additionalProperties: false,
    },
    mutates: true,
    handler: async (args, context) => {
      if (!callingAgent(context)) {
        return toolError('not_an_agent', copy.main.worktreePool.worktreePoolTools.onlyAnAgentCanCleanUp)
      }
      const project = args.project
      if (project !== undefined && (typeof project !== 'string' || !project.trim())) {
        return toolError('invalid_arguments', copy.main.worktreePool.worktreePoolTools.projectIsAFolder)
      }
      if (args.dryRun !== undefined && typeof args.dryRun !== 'boolean') {
        return toolError('invalid_arguments', copy.main.worktreePool.worktreePoolTools.dryRunIsTrueOrFalse)
      }
      const dryRun = args.dryRun === true
      const answer = await cleanUp({ ...(project ? { repoRoot: project.trim() } : {}), dryRun })
      if (project && answer.results.length === 0) {
        return toolError(
          'invalid_arguments',
          copy.main.worktreePool.worktreePoolTools.noProjectAt(project.trim(), answer.projects),
        )
      }
      const projects = await Promise.all(
        answer.results.map(async (result) =>
          projectAnswer(result, 'report' in result ? await pool.snapshot(result.report.repoRoot) : null),
        ),
      )
      return toolSuccess({ dryRun, projects })
    },
  }
}

export function createWorktreePoolTools(deps: WorktreePoolToolsDeps): McpToolRegistration[] {
  return [
    {
      name: WORKTREE_LEASE_TOOL,
      description:
        'Get a git worktree of your own for this repository, on a new branch forked from the default branch ' +
        '(origin/main, fetched now). Use this instead of `git worktree add` whenever you want to work apart from ' +
        'the checkout you were started in. The worktree may be one an earlier agent used: it is clean and on the ' +
        "default branch, but its ignored files (node_modules, build output, a virtual environment) are that agent's. " +
        'When the project has turned dependency installs on, BuildDog runs the install before answering if the ' +
        'lockfile changed; the answer says whether it did, and otherwise run the project install yourself if ' +
        'dependencies are missing or the lockfile changed. Work in the returned path; the worktree stays yours ' +
        'while you exist, and you can give it back early with worktree.release. Once it has sat clean, with ' +
        'every commit pushed and nothing running in it, while your chat is idle, BuildDog may take it back for ' +
        'another agent: your branch is kept, and if the path is gone when you return, lease a worktree again and ' +
        'check your branch out there.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: NAME_DESCRIPTION },
        },
        required: ['name'],
        additionalProperties: false,
      },
      mutates: true,
      handler: async (args, context) => {
        const caller = callingAgent(context)
        if (!caller) return toolError('not_an_agent', NOT_AN_AGENT)
        if (typeof args.name !== 'string' || !args.name.trim() || args.name.length > 80) {
          return toolError('invalid_arguments', copy.main.worktreePool.worktreePoolTools.nameIsAShortName)
        }
        const workspace = deps.findWorkspace(caller.workspaceId)
        const repoRoot = workspace ? workspaceProjectRootOf(workspace) : null
        if (!repoRoot) {
          return toolError('no_repository', copy.main.worktreePool.worktreePoolTools.yourWorkspaceHasNoProject)
        }
        const leased = await deps.pool.lease({
          repoRoot,
          name: args.name.trim(),
          owner: caller.agentId,
          agentId: caller.agentId,
          workspaceId: caller.workspaceId,
          copyIncludedFiles: true,
        })
        if (!leased.ok) {
          const code =
            leased.reason === 'branch-exists' || leased.reason === 'invalid-name'
              ? 'invalid_arguments'
              : leased.reason === 'not-a-repo' || leased.reason === 'no-base'
                ? 'no_repository'
                : 'unavailable'
          // A full pool is where agents used to clone the repository or run
          // `git worktree add` themselves: a checkout nobody cleans up, with
          // nothing installed. The refusal names every slot and what holds
          // it; this says what to do with that instead.
          if (leased.reason === 'full') {
            return toolError(
              code,
              copy.main.worktreePool.worktreePoolTools.thePoolIsFull(leased.message, leased.retryInMs),
            )
          }
          return toolError(code, leased.message)
        }
        // An install that cannot even start is the agent's to run, as with no install at all.
        const install = deps.installDependencies
          ? await deps
              .installDependencies({ repoRoot: leased.repoRoot, path: leased.path, branch: leased.branch })
              .catch(() => null)
          : null
        return toolSuccess({
          path: leased.path,
          branch: leased.branch,
          baseRef: leased.baseRef,
          baseCommit: leased.baseSha,
          // Offline, or the fetch failed: the base may be behind the remote.
          ...(leased.baseNote ? { baseNote: leased.baseNote } : {}),
          reused: !leased.created,
          dependencies: dependenciesNote(install),
        })
      },
    },
    {
      name: WORKTREE_RELEASE_TOOL,
      description:
        'Give back a worktree you leased with worktree.lease, once you are done with it. Commit or push your work ' +
        'first: a worktree with uncommitted changes is held for the person to decide about, not reused. Your branch ' +
        'is kept either way. Leave the worktree directory before releasing it.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'The path worktree.lease returned.' },
        },
        required: ['path'],
        additionalProperties: false,
      },
      mutates: true,
      handler: async (args, context) => {
        const caller = callingAgent(context)
        if (!caller) return toolError('not_an_agent', NOT_AN_AGENT)
        if (typeof args.path !== 'string' || !args.path.trim()) {
          return toolError('invalid_arguments', copy.main.worktreePool.worktreePoolTools.pathIsThePathWorktree)
        }
        const lease = deps.pool.leaseAt(args.path.trim())
        // The agent AND its chat: another chat's agent may carry the same id.
        if (
          !lease ||
          lease.agentId !== caller.agentId ||
          (lease.workspaceId !== null && lease.workspaceId !== caller.workspaceId)
        ) {
          return toolError('not_leased', copy.main.worktreePool.worktreePoolTools.youHoldNoLeasedWorktree)
        }
        const outcome = await deps.pool.release(lease.leaseId)
        switch (outcome) {
          case 'returned':
            return toolSuccess({ released: true, branch: lease.branch })
          case 'held':
            return toolSuccess({
              released: true,
              branch: lease.branch,
              note: copy.main.worktreePool.worktreePoolTools.itStillHeldChangesSo,
            })
          case 'postponed':
            return toolSuccess({
              released: false,
              branch: lease.branch,
              note: copy.main.worktreePool.worktreePoolTools.somethingIsRunningOrStarting,
            })
          default:
            return toolError('unavailable', copy.main.worktreePool.worktreePoolTools.theWorktreeIsBusyTry)
        }
      },
    },
    ...(deps.cleanUp ? [cleanupTool(deps.pool, deps.cleanUp)] : []),
  ]
}
