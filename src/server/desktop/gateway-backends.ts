import type { AutomationBackends } from '../../main/automation/automation-tools'
import { createGitWorktree } from '../../main/git'
import { startedDependencyInstall } from '../../main/worktree-pool/dependency-install'
import { worktreeBranchPrefix } from '../../main/worktree-branch-prefix'
import { getPluginRegistry } from '../../main/plugin-registry-instance'
import { readRepositoryIdentity } from '../../main/repository-identity'
import { effectiveAgentLaunchSettings, type AgentLaunchSettings } from '../../shared/launch-settings'
import { agentWorktreePaths } from '../../shared/worktree-paths'
import { copy } from '../../shared/copy'

// The gateway's automation backends that are the server's own: the mobile
// companion's snapshot and command lane, agent worktrees, a folder's
// repository identity and the CLI plugins. Built here, free of Electron, so
// the desktop composes them in process and the Studio server composes the same
// ones out of process; only what reaches a screen, a terminal or the shell's
// caches is handed in.

export type GatewayBackendDeps = Pick<
  AutomationBackends,
  | 'getWorkspaceSyncSnapshot'
  | 'listTerminalSessions'
  | 'readTerminalOutputTail'
  | 'launchAgent'
  | 'linkLaunchedAgent'
  | 'resolveAgentPermissionPreset'
  | 'agentStarterOf'
  | 'getScheduledAgents'
  | 'machineSchedules'
  | 'defaultChatCli'
  | 'readMarketplaceRegistry'
> & {
  /** Where an agent-at-launch worktree is cut; this process's own pool when left out. */
  createAgentWorktree?: AutomationBackends['createAgentWorktree']
}

/**
 * An agent-at-launch worktree (agent.launch isolation + every connector
 * launch), cut in this process: derive the `<prefix>/<slug>` branch (the
 * person's branch prefix) and container the Worktree manager uses, then create
 * through the shared git helper, from the worktree pool this process's core
 * keeps. Mirrors WorkspaceManager's own worktree-agent spawn
 * (copyIncludedFiles carries the repo's worktree-include set into the
 * isolated tree).
 */
export const createAgentWorktreeHere: AutomationBackends['createAgentWorktree'] = async ({
  workspaceRoot,
  name,
  baseRef,
}) => {
  const paths = agentWorktreePaths(workspaceRoot, name, worktreeBranchPrefix())
  if (!paths) return { error: copy.server.desktop.gatewayBackends.doesNotReduceToA(name) }
  const named = baseRef?.trim()
  const created = await createGitWorktree({
    repoRoot: workspaceRoot,
    containerPath: paths.containerPath,
    destinationPath: paths.destinationPath,
    branchName: paths.branchName,
    // A remote launch names the branch to fork from (its picker lists
    // this checkout's branches); a launch that names none forks the
    // default branch, from the worktree pool.
    baseRef: named || 'HEAD',
    fromPool: !named,
    copyIncludedFiles: true,
    // The agent's id is minted after this, by the launch; the branch
    // names the owner until then.
    agentLockOwner: paths.branchName,
    // A gateway call answers while the project's dependency install
    // runs, and the launch waits on it instead (`agent.launch`): the
    // call's client would give up long before an install ends.
    dependencyInstall: 'start',
  })
  if (!created.ok) return { error: created.message ?? copy.server.desktop.gatewayBackends.gitWorktreeCreationFailed }
  const installing = startedDependencyInstall(created.data.dependencyInstall)
  return {
    worktreePath: created.data.path,
    branch: created.data.branch ?? paths.branchName,
    ...(installing ? { dependencyInstall: installing } : {}),
  }
}

/**
 * What the gateway reads from the launch settings this process holds: the
 * CLI a new chat starts with, read as the settings are when asked.
 */
export function launchSettingsGatewayDeps(settings: {
  get(): AgentLaunchSettings
}): Pick<GatewayBackendDeps, 'defaultChatCli'> {
  return {
    defaultChatCli: () => effectiveAgentLaunchSettings(settings.get()).lastSelectedCli ?? null,
  }
}

export function createServerGatewayBackends(deps: GatewayBackendDeps): AutomationBackends {
  const { createAgentWorktree, ...backends } = deps
  return {
    ...backends,
    // Agent-at-launch worktrees (agent.launch isolation + every connector
    // launch), cut where the worktree pool is: here, unless the caller is the
    // shell out of process, which asks the server (agent-worktree-rpc.ts).
    createAgentWorktree: createAgentWorktree ?? createAgentWorktreeHere,
    readRepositoryIdentity: (folderPath) => readRepositoryIdentity(folderPath),
    // agent.launch reads a CLI's own permission modes from the loaded plugin
    // manifests.
    listPlugins: () => getPluginRegistry().loaded(),
  }
}
