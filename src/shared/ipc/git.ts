// Part of the IPC contract: Git status, history, worktrees and the GitHub surfaces.
// ../electron-api.ts re-exports everything here.

export type {
  GitStatusEntry,
  GitRepoOperation,
  GitResetMode,
  GitStatusSnapshot,
  GitRowSummary,
  ChangedFileCounts,
  WorkspaceChangeSummary,
  BranchStep,
  BranchStepsSnapshot,
  BranchStepSelection,
  BranchStepFile,
  RevFileResult,
  BranchStepDiff,
  GitStashEntry,
  GitBranchSnapshot,
  GitGraphCommit,
  GitGraphSnapshot,
  GitCommandResult,
  GitWorktreeEntry,
  GitWorktreeOperationResult,
  GitCheckoutChangeKind,
  GitCheckoutChange,
  GitHubRepoSummary,
  GitHubRepoListResult,
  RepositoryCloneInput,
  RepositoryCloneResult,
  NewProjectInput,
  NewProjectResult,
  GitHubOwnerListResult,
  CloneProgressStage,
  CloneProgress,
  GitConflictFileContent,
} from '../../../packages/studio-protocol/src/public'

/** Where a patch was written, or `null` when the person dismissed the dialog —
 *  a cancel is not a failure, so `ok` stays true. */
export type GitPatchSaveResult = { ok: boolean; path: string | null; message: string | null }

// The agents' worktrees: the Studio protocol's (`worktree-types.ts`).
export type {
  AgentWorktreeCleanupEntry,
  AgentWorktreeCleanupInput,
  AgentWorktreeCleanupReport,
  GitWorktreeCreateInput,
  GitWorktreeRestoreInput,
  GitWorktreeRestoreResult,
} from '../../../packages/studio-protocol/src/public'

export type DiagnosticLevel = 'info' | 'warning' | 'error'
