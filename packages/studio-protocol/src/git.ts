import { boolean, COMMAND_ID, type Commanded, commandedBy, gitRef, id, optional, shaped } from './checks.js'
import { studioNoParams, type StudioMethodTable, type StudioTopicTable } from './contract.js'
import { STUDIO_GIT_CAPABILITY } from './handshake.js'
import { isStudioPath } from './key.js'
import type { StudioScope } from './scopes.js'
import { CLI_TOOL_IDS } from './git-types.js'
import type {
  BranchStepDiff,
  CliToolCheck,
  CliToolId,
  BranchStepSelection,
  BranchStepsSnapshot,
  Changelist,
  CloneProgress,
  GitBranchSnapshot,
  GitCheckoutChange,
  GitCommandResult,
  GitConflictFileContent,
  GitFileBaseResult,
  GitFileHunksResult,
  GitFileStage,
  GitFileStageResult,
  GitGraphSnapshot,
  GitHubOwnerListResult,
  GitHubRepoListResult,
  GitHubTokenStatus,
  GitHunkRef,
  GitHunkScope,
  GitPatchResult,
  GitRepoOperation,
  GitResetMode,
  GitStashListSnapshot,
  GitStatusSnapshot,
  GitWorkingChat,
  GitWorktreeListSnapshot,
  GitWorktreeOperationResult,
  HostGhStatus,
  ModuleWorkspaceGitInfoResult,
  NewProjectInput,
  NewProjectResult,
  RepositoryCloneInput,
  RepositoryCloneResult,
  RepositoryIdentityRead,
  RevFileResult,
  VersionControlForgeId,
  VersionControlInstallResult,
  VersionControlProviderProbe,
  VersionControlRepositoryPage,
  WorkspaceChangeSummary,
} from './git-types.js'

// Git on a Studio's machine, by the repository's folder: what the Git pane,
// the diff view, the editor's gutter, the commit window, the sidebar's
// grouping and Settings › Version control read and run. Offered as `git` by
// every Studio's core, so each machine's server answers for its own
// checkouts. The repository root a file's diff is read from is `files.repoRoot`.
//
// Grants.
// - Reading a repository is `files:read`.
// - What changes the index or records work (staging, a commit, a stash, a
//   resolved conflict, the app's changelists) is `files:write`.
// - Anything that moves a branch, rewrites history, discards work, talks to
//   a remote with this machine's credentials, or removes the worktrees agents
//   run in is an owner's as well, each with its reason below.
// - The GitHub account Studio holds (its token, its repositories, cloning
//   with it) is an owner's.
// - What the machine's version-control CLIs are is `providers:read`.
//
// A client that is not an owner names a repository only inside the folders
// the Studio knows. A ref, a branch or a commit never starts with `-`, so
// nothing a client sends reaches git as an option.

type Repo = { repoRoot: string }
type Stoppable = Repo & { actionId?: string }
type Unknown = 'not_found'
type Read<P, R> = { params: P; result: R; errors: Unknown }
type Write<P, R> = { params: Commanded<P>; result: R; errors: Unknown }

export type StudioGitMethodMap = {
  'git.status': Read<Repo, GitStatusSnapshot>
  /** Which of these repository-relative paths git ignores. */
  'git.checkIgnored': Read<Repo & { paths: string[] }, { paths: string[] }>
  'git.changeSummary': Read<{ checkoutPath: string }, WorkspaceChangeSummary>
  'git.branchSteps': Read<{ checkoutPath: string }, BranchStepsSnapshot>
  'git.branchStepDiff': Read<{ checkoutPath: string; selection: BranchStepSelection }, BranchStepDiff>
  'git.fileAtRev': Read<Repo & { rev: string; path: string }, RevFileResult>
  'git.fileBase': Read<Repo & { path: string }, GitFileBaseResult>
  'git.fileAtStage': Read<Repo & { path: string; stage: GitFileStage }, GitFileStageResult>
  'git.branches': Read<Repo, GitBranchSnapshot>
  /** Which repository a folder is a clone of, and whether that could be told. */
  'git.repositoryIdentity': Read<{ folderPath: string }, RepositoryIdentityRead>
  /** A folder's branch and remotes, as a module's host asks for them. */
  'git.moduleWorkspaceInfo': Read<{ folderPath: string }, ModuleWorkspaceGitInfoResult>
  'git.commitGraph': Read<Repo & { limit?: number; skip?: number }, GitGraphSnapshot>
  'git.conflictFile': Read<Repo & { path: string }, { file: GitConflictFileContent | null }>
  'git.fileHunks': Read<Repo & { path: string; scope: GitHunkScope }, GitFileHunksResult>
  'git.stashList': Read<Repo, GitStashListSnapshot>
  'git.worktrees': Read<Repo, GitWorktreeOperationResult<GitWorktreeListSnapshot>>
  'git.changelists': Read<Repo, { changelists: Changelist[] }>
  /** `git diff` of these paths as text, staged with `cached`. */
  'git.createPatch': Read<Repo & { paths: string[]; cached?: boolean }, GitPatchResult>

  /**
   * The chats whose agent is working in this checkout now, by name: what is
   * asked about before a branch switch or a pull moves the files under them.
   */
  'git.workingChats': Read<Repo, { chats: GitWorkingChat[] }>

  'git.stage': Write<Repo & { paths: string[] }, GitCommandResult>
  'git.unstage': Write<Repo & { paths: string[] }, GitCommandResult>
  'git.stageHunk': Write<{ ref: GitHunkRef }, GitCommandResult>
  'git.unstageHunk': Write<{ ref: GitHunkRef }, GitCommandResult>
  'git.commit': Write<Repo & { message: string }, GitCommandResult>
  /**
   * `replaces`: the file's text as the window last read or saved it. A file that holds
   * something else by now is left alone, and the answer's `failureStep` is `reload`.
   */
  'git.resolveConflict': Write<Repo & { path: string; content: string; replaces?: string }, GitCommandResult>
  'git.stashPush': Write<Repo & { message: string; includeUntracked?: boolean }, GitCommandResult>
  'git.setActiveChangelist': Write<Repo & { id: string }, { changelists: Changelist[] }>
  'git.createChangelist': Write<
    Repo & { name: string; comment?: string; activate?: boolean; paths?: string[] },
    { changelists: Changelist[] }
  >
  'git.renameChangelist': Write<Repo & { id: string; name: string; comment?: string }, { changelists: Changelist[] }>
  'git.deleteChangelist': Write<Repo & { id: string }, { changelists: Changelist[] }>
  'git.moveChangelistPaths': Write<Repo & { id: string; paths: string[] }, { changelists: Changelist[] }>

  /** Throws away these paths' changes in the working tree. */
  'git.revertPaths': Write<Repo & { paths: string[] }, GitCommandResult>
  /** `actionId` names it for `git.stopAction`, as it does for a fetch and a pull. */
  'git.push': Write<Stoppable, GitCommandResult>
  'git.fetch': Write<Stoppable, GitCommandResult>
  'git.pullWithStash': Write<Stoppable, GitCommandResult>
  /**
   * Ends a push, fetch or pull that is under way. `stopping` is false when it
   * can no longer be stopped: it has finished, or a pull has begun to change
   * files, which it is let finish.
   */
  'git.stopAction': Write<Repo & { actionId: string }, { stopping: boolean }>
  /** `create`: the branch is new, and starts from what is checked out; uncommitted work comes along. */
  'git.switchBranch': Write<Repo & { branch: string; create?: boolean }, GitCommandResult>
  'git.mergeRef': Write<Repo & { ref: string }, GitCommandResult>
  'git.rebase': Write<Repo & { onto: string }, GitCommandResult>
  'git.cherryPick': Write<Repo & { commit: string }, GitCommandResult>
  'git.revertCommit': Write<Repo & { commit: string }, GitCommandResult>
  'git.resetToCommit': Write<Repo & { commit: string; mode: GitResetMode }, GitCommandResult>
  'git.deleteBranch': Write<Repo & { branch: string; force?: boolean }, GitCommandResult>
  'git.renameBranch': Write<Repo & { branch: string; newName: string }, GitCommandResult>
  'git.continueOperation': Write<Repo & { operation: GitRepoOperation }, GitCommandResult>
  'git.abortOperation': Write<Repo & { operation: GitRepoOperation }, GitCommandResult>
  'git.stashApply': Write<Repo & { index: number; expectedHash: string; pop?: boolean }, GitCommandResult>
  'git.stashDrop': Write<Repo & { index: number; expectedHash: string }, GitCommandResult>
  'git.checkoutCommit': Write<Repo & { commit: string }, GitCommandResult>
  'git.checkoutCommitAsBranch': Write<Repo & { branch: string; commit: string }, GitCommandResult>
  'git.tagCommit': Write<Repo & { tag: string; commit: string }, GitCommandResult>
  'git.pruneWorktrees': Write<Repo, GitWorktreeOperationResult<GitCommandResult>>
  'git.unlockAgentWorktree': Write<Repo & { worktreePath: string }, GitWorktreeOperationResult<GitCommandResult>>

  'github.tokenStatus': { params: Record<string, never>; result: GitHubTokenStatus }
  'github.setToken': { params: Commanded<{ token: string }>; result: GitHubTokenStatus }
  'github.clearToken': { params: Commanded<Record<never, never>>; result: GitHubTokenStatus }
  'github.listRepos': { params: Record<string, never>; result: GitHubRepoListResult }
  'github.listOwners': { params: Record<string, never>; result: GitHubOwnerListResult }
  /** Clone into a folder here; `cloneId` names it for `github.cloneProgress` and `github.cancelClone`. */
  'github.clone': Write<{ input: RepositoryCloneInput }, RepositoryCloneResult>
  'github.cancelClone': { params: Commanded<{ cloneId: string }>; result: Record<string, never> }
  'github.newProject': Write<{ input: NewProjectInput }, NewProjectResult>

  /** The machine's git, gh, glab and tea, and the login each forge CLI holds. */
  'versionControl.probeProviders': {
    params: Record<string, never>
    result: { providers: VersionControlProviderProbe[] }
  }
  /** `gh` on one of this desktop's other machines (a WSL distribution, an SSH machine). */
  'versionControl.probeHostGh': { params: { hostId: string }; result: { status: HostGhStatus | null } }
  /** Install a forge's own tool here: with Homebrew where it is, else GitHub's checked release of `gh`. */
  'versionControl.install': Write<{ providerId: VersionControlForgeId }, VersionControlInstallResult>
  /** Whether one of the command-line tools that an agent may offer is installed here, and signed in. */
  'commandLineTools.check': Read<{ toolId: CliToolId }, CliToolCheck>
  /** A page of the repositories that a forge tool's sign-in reaches, from 1, with where a clone of them goes. */
  'versionControl.listRepositories': Read<
    { providerId: VersionControlForgeId; page: number },
    VersionControlRepositoryPage
  >
}

export type StudioGitMethod = keyof StudioGitMethodMap

export type StudioGitTopicMap = {
  /** A checkout's working tree or refs moved; a client re-reads what it shows. */
  'git.checkoutChanged': { params: { checkoutPath: string }; payload: GitCheckoutChange; stream: 'push' }
  /** A repository's changelists changed; a client re-reads them. */
  'git.changelistsChanged': { params: Record<string, never>; payload: { repoRoot: string }; stream: 'push' }
  /** How each clone in progress is going. */
  'github.cloneProgress': { params: Record<string, never>; payload: CloneProgress; stream: 'push' }
}

// ── Validation ──────────────────────────────────────────────────────────────

const MAX_TEXT = 4 * 1024 * 1024
const MAX_PATHS = 10_000

function text(value: unknown, max = MAX_TEXT): value is string {
  return typeof value === 'string' && value.length <= max && !value.includes('\0')
}
function relative(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 && !value.includes('\0')
}
function paths(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_PATHS && value.every(relative)
}
function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1_000_000
}
function oneOf<T extends string>(values: readonly T[]) {
  return (value: unknown): value is T => typeof value === 'string' && (values as readonly string[]).includes(value)
}

const commanded = commandedBy(id, COMMAND_ID)

const REPO = [isStudioPath, '"repoRoot" is the repository’s folder.'] as const
const CHECKOUT = [isStudioPath, '"checkoutPath" is the checkout’s folder.'] as const
const FOLDER = [isStudioPath, '"folderPath" is a folder on BuildDog’s machine.'] as const
const PATH = [relative, '"path" names a file in the repository.'] as const
const PATHS = [paths, '"paths" lists files in the repository.'] as const
const COMMIT = [gitRef, '"commit" is a commit, never starting with "-".'] as const
const BRANCH = [gitRef, '"branch" is a branch name, never starting with "-".'] as const
const MESSAGE = [text, '"message" is text.'] as const
const LIST_ID = [id, '"id" names a changelist.'] as const
const OPERATION = [
  oneOf(['merge', 'rebase', 'cherry-pick', 'revert'] as const),
  '"operation" is merge, rebase, cherry-pick or revert.',
] as const
const STASH = [count, '"index" is the stash’s place in the list.'] as const
const HASH = [gitRef, '"expectedHash" is the stash’s commit as listed.'] as const

function selection(value: unknown): value is BranchStepSelection {
  if (value === null || typeof value !== 'object') return false
  const kind = (value as { kind?: unknown }).kind
  if (kind === 'span' || kind === 'uncommitted') return true
  return kind === 'commit' && gitRef((value as { hash?: unknown }).hash)
}

function hunkRef(value: unknown): value is GitHunkRef {
  if (value === null || typeof value !== 'object') return false
  const at = value as Record<string, unknown>
  return (
    isStudioPath(at.repoRoot) &&
    relative(at.filePath) &&
    (at.scope === 'staged' || at.scope === 'unstaged') &&
    count(at.index) &&
    text(at.fingerprint, 200)
  )
}

function cloneInput(value: unknown): value is RepositoryCloneInput {
  if (value === null || typeof value !== 'object') return false
  const input = value as Record<string, unknown>
  return (
    text(input.url, 2000) &&
    !input.url.startsWith('-') &&
    isStudioPath(input.parentDir) &&
    relative(input.folderName) &&
    (input.branch === undefined || input.branch === null || gitRef(input.branch)) &&
    optional(input.cloneId, id)
  )
}

function newProjectInput(value: unknown): value is NewProjectInput {
  if (value === null || typeof value !== 'object') return false
  const input = value as Record<string, unknown>
  if (!isStudioPath(input.parentDir) || !relative(input.name)) return false
  const publish = input.publish
  if (publish === undefined || publish === null) return true
  if (typeof publish !== 'object') return false
  const at = publish as Record<string, unknown>
  return (
    (at.owner === null || id(at.owner)) &&
    (at.visibility === 'private' || at.visibility === 'public') &&
    boolean(at.confirmed)
  )
}

const MOVES_WORK =
  'It moves a branch, rewrites history or discards work in a checkout, which only BuildDog’s own connections may.'
const USES_REMOTE = 'It reaches the repository’s remote with this machine’s git credentials.'
/** Why removing or unlocking the agents' worktrees is an owner's; `worktrees.ts` gives the same reason. */
export const STUDIO_AGENT_WORKTREES_OWNER = 'It removes or unlocks the worktrees BuildDog’s agents run in.'
const AGENT_WORKTREES = STUDIO_AGENT_WORKTREES_OWNER
const GITHUB_ACCOUNT = 'It is this BuildDog’s GitHub account: its token, and what that account can see and create.'
const FORGE_TOOLS = 'It installs a forge’s command-line tool on this machine, or reads what its sign-in here can see.'
const FORGE = [oneOf(['gh', 'glab', 'tea'] as const), '"providerId" is gh, glab or tea.'] as const
const CLI_TOOL = [oneOf(CLI_TOOL_IDS), '"toolId" is gh, wrangler or adb.'] as const
const PAGE = [
  (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 1000,
  '"page" counts from 1.',
] as const

const held = (scope: StudioScope, mutation: boolean) =>
  ({ scope, mutation, capability: STUDIO_GIT_CAPABILITY }) as const
const reading = held('files:read', false)
const writing = held('files:write', true)
const owners = (reason: string, scope: StudioScope = 'files:write', mutation = true) =>
  ({ ...held(scope, mutation), owner: reason }) as const

const repo = shaped<Repo>({ repoRoot: REPO })
const ACTION = [id, '"actionId" names a push, fetch or pull.'] as const
const stoppable = shaped<Stoppable>({ repoRoot: REPO, actionId: [...ACTION, 'optional'] })

export const STUDIO_GIT_METHODS: StudioMethodTable<StudioGitMethodMap> = {
  'git.status': { ...reading, params: repo },
  'git.checkIgnored': { ...reading, params: shaped({ repoRoot: REPO, paths: PATHS }) },
  'git.changeSummary': { ...reading, params: shaped({ checkoutPath: CHECKOUT }) },
  'git.branchSteps': { ...reading, params: shaped({ checkoutPath: CHECKOUT }) },
  'git.branchStepDiff': {
    ...reading,
    params: shaped({
      checkoutPath: CHECKOUT,
      selection: [selection, '"selection" is a span, the uncommitted work, or a commit.'],
    }),
  },
  'git.fileAtRev': {
    ...reading,
    params: shaped({ repoRoot: REPO, rev: [gitRef, '"rev" is a revision.'], path: PATH }),
  },
  'git.fileBase': { ...reading, params: shaped({ repoRoot: REPO, path: PATH }) },
  'git.fileAtStage': {
    ...reading,
    params: shaped({
      repoRoot: REPO,
      path: PATH,
      stage: [oneOf(['head', 'index'] as const), '"stage" is head or index.'],
    }),
  },
  'git.branches': { ...reading, params: repo },
  'git.repositoryIdentity': { ...reading, params: shaped({ folderPath: FOLDER }) },
  'git.moduleWorkspaceInfo': { ...reading, params: shaped({ folderPath: FOLDER }) },
  'git.commitGraph': {
    ...reading,
    params: shaped({
      repoRoot: REPO,
      limit: [count, '"limit" is a count.', 'optional'],
      skip: [count, '"skip" is a count.', 'optional'],
    }),
  },
  'git.conflictFile': { ...reading, params: shaped({ repoRoot: REPO, path: PATH }) },
  'git.fileHunks': {
    ...reading,
    params: shaped({
      repoRoot: REPO,
      path: PATH,
      scope: [oneOf(['staged', 'unstaged'] as const), '"scope" is staged or unstaged.'],
    }),
  },
  'git.stashList': { ...reading, params: repo },
  'git.worktrees': { ...reading, params: repo },
  'git.changelists': { ...reading, params: repo },
  'git.createPatch': {
    ...reading,
    params: shaped({ repoRoot: REPO, paths: PATHS, cached: [boolean, '"cached" is true or false.', 'optional'] }),
  },

  'git.stage': { ...writing, params: commanded(shaped({ repoRoot: REPO, paths: PATHS })) },
  'git.unstage': { ...writing, params: commanded(shaped({ repoRoot: REPO, paths: PATHS })) },
  'git.stageHunk': { ...writing, params: commanded(shaped({ ref: [hunkRef, '"ref" names one hunk of a file.'] })) },
  'git.unstageHunk': { ...writing, params: commanded(shaped({ ref: [hunkRef, '"ref" names one hunk of a file.'] })) },
  'git.commit': { ...writing, params: commanded(shaped({ repoRoot: REPO, message: MESSAGE })) },
  'git.resolveConflict': {
    ...writing,
    params: commanded(
      shaped({
        repoRoot: REPO,
        path: PATH,
        content: [text, '"content" is the resolved file.'],
        replaces: [text, '"replaces" is the file as it was read.', 'optional'],
      }),
    ),
  },
  'git.stashPush': {
    ...writing,
    params: commanded(
      shaped({
        repoRoot: REPO,
        message: MESSAGE,
        includeUntracked: [boolean, '"includeUntracked" is true or false.', 'optional'],
      }),
    ),
  },
  'git.setActiveChangelist': { ...writing, params: commanded(shaped({ repoRoot: REPO, id: LIST_ID })) },
  'git.createChangelist': {
    ...writing,
    params: commanded(
      shaped({
        repoRoot: REPO,
        name: [(value: unknown) => text(value, 200), '"name" is the list’s name.'],
        comment: [(value: unknown) => text(value, 10_000), '"comment" is text.', 'optional'],
        activate: [boolean, '"activate" is true or false.', 'optional'],
        paths: [paths, '"paths" lists files in the repository.', 'optional'],
      }),
    ),
  },
  'git.renameChangelist': {
    ...writing,
    params: commanded(
      shaped({
        repoRoot: REPO,
        id: LIST_ID,
        name: [(value: unknown) => text(value, 200), '"name" is the list’s name.'],
        comment: [(value: unknown) => text(value, 10_000), '"comment" is text.', 'optional'],
      }),
    ),
  },
  'git.deleteChangelist': { ...writing, params: commanded(shaped({ repoRoot: REPO, id: LIST_ID })) },
  'git.moveChangelistPaths': { ...writing, params: commanded(shaped({ repoRoot: REPO, id: LIST_ID, paths: PATHS })) },

  'git.workingChats': { ...owners(MOVES_WORK, 'files:read', false), params: repo },
  'git.revertPaths': { ...owners(MOVES_WORK), params: commanded(shaped({ repoRoot: REPO, paths: PATHS })) },
  'git.push': { ...owners(USES_REMOTE), params: commanded(stoppable) },
  'git.fetch': { ...owners(USES_REMOTE), params: commanded(stoppable) },
  'git.pullWithStash': { ...owners(USES_REMOTE), params: commanded(stoppable) },
  'git.stopAction': { ...owners(USES_REMOTE), params: commanded(shaped({ repoRoot: REPO, actionId: ACTION })) },
  'git.switchBranch': {
    ...owners(MOVES_WORK),
    params: commanded(
      shaped({ repoRoot: REPO, branch: BRANCH, create: [boolean, '"create" is true or false.', 'optional'] }),
    ),
  },
  'git.mergeRef': {
    ...owners(MOVES_WORK),
    params: commanded(shaped({ repoRoot: REPO, ref: [gitRef, '"ref" is a ref.'] })),
  },
  'git.rebase': {
    ...owners(MOVES_WORK),
    params: commanded(shaped({ repoRoot: REPO, onto: [gitRef, '"onto" is a ref.'] })),
  },
  'git.cherryPick': { ...owners(MOVES_WORK), params: commanded(shaped({ repoRoot: REPO, commit: COMMIT })) },
  'git.revertCommit': { ...owners(MOVES_WORK), params: commanded(shaped({ repoRoot: REPO, commit: COMMIT })) },
  'git.resetToCommit': {
    ...owners(MOVES_WORK),
    params: commanded(
      shaped({
        repoRoot: REPO,
        commit: COMMIT,
        mode: [oneOf(['soft', 'mixed', 'hard'] as const), '"mode" is soft, mixed or hard.'],
      }),
    ),
  },
  'git.deleteBranch': {
    ...owners(MOVES_WORK),
    params: commanded(
      shaped({ repoRoot: REPO, branch: BRANCH, force: [boolean, '"force" is true or false.', 'optional'] }),
    ),
  },
  'git.renameBranch': {
    ...owners(MOVES_WORK),
    params: commanded(shaped({ repoRoot: REPO, branch: BRANCH, newName: [gitRef, '"newName" is a branch name.'] })),
  },
  'git.continueOperation': {
    ...owners(MOVES_WORK),
    params: commanded(shaped({ repoRoot: REPO, operation: OPERATION })),
  },
  'git.abortOperation': { ...owners(MOVES_WORK), params: commanded(shaped({ repoRoot: REPO, operation: OPERATION })) },
  'git.stashApply': {
    ...owners(MOVES_WORK),
    params: commanded(
      shaped({
        repoRoot: REPO,
        index: STASH,
        expectedHash: HASH,
        pop: [boolean, '"pop" is true or false.', 'optional'],
      }),
    ),
  },
  'git.stashDrop': {
    ...owners(MOVES_WORK),
    params: commanded(shaped({ repoRoot: REPO, index: STASH, expectedHash: HASH })),
  },
  'git.checkoutCommit': { ...owners(MOVES_WORK), params: commanded(shaped({ repoRoot: REPO, commit: COMMIT })) },
  'git.checkoutCommitAsBranch': {
    ...owners(MOVES_WORK),
    params: commanded(shaped({ repoRoot: REPO, branch: BRANCH, commit: COMMIT })),
  },
  'git.tagCommit': {
    ...owners(MOVES_WORK),
    params: commanded(shaped({ repoRoot: REPO, tag: [gitRef, '"tag" is a tag name.'], commit: COMMIT })),
  },
  'git.pruneWorktrees': { ...owners(AGENT_WORKTREES), params: commanded(repo) },
  'git.unlockAgentWorktree': {
    ...owners(AGENT_WORKTREES),
    params: commanded(
      shaped({ repoRoot: REPO, worktreePath: [isStudioPath, '"worktreePath" is the worktree’s folder.'] }),
    ),
  },

  'github.tokenStatus': { ...owners(GITHUB_ACCOUNT, 'settings:write', false), params: studioNoParams },
  'github.setToken': {
    ...owners(GITHUB_ACCOUNT, 'settings:write'),
    params: commanded(shaped({ token: [(value: unknown) => text(value, 1000), '"token" is the GitHub token.'] })),
  },
  'github.clearToken': { ...owners(GITHUB_ACCOUNT, 'settings:write'), params: commanded(shaped({})) },
  'github.listRepos': { ...owners(GITHUB_ACCOUNT, 'workspaces:read', false), params: studioNoParams },
  'github.listOwners': { ...owners(GITHUB_ACCOUNT, 'workspaces:read', false), params: studioNoParams },
  'github.clone': {
    ...owners(GITHUB_ACCOUNT),
    params: commanded(shaped({ input: [cloneInput, '"input" is { url, parentDir, folderName, branch?, cloneId? }.'] })),
  },
  'github.cancelClone': {
    ...owners(GITHUB_ACCOUNT),
    params: commanded(shaped({ cloneId: [id, '"cloneId" names the clone.'] })),
  },
  'github.newProject': {
    ...owners(GITHUB_ACCOUNT),
    params: commanded(shaped({ input: [newProjectInput, '"input" is { parentDir, name, publish? }.'] })),
  },

  'versionControl.probeProviders': { ...held('providers:read', false), params: studioNoParams },
  'versionControl.probeHostGh': {
    ...held('providers:read', false),
    params: shaped({ hostId: [id, '"hostId" names the machine.'] }),
  },
  'versionControl.install': {
    ...owners(FORGE_TOOLS, 'settings:write'),
    params: commanded(shaped({ providerId: FORGE })),
  },
  'commandLineTools.check': {
    ...held('providers:read', false),
    params: shaped({ toolId: CLI_TOOL }),
  },
  'versionControl.listRepositories': {
    ...owners(FORGE_TOOLS, 'workspaces:read', false),
    params: shaped({ providerId: FORGE, page: PAGE }),
  },
}

export const STUDIO_GIT_TOPICS: StudioTopicTable<StudioGitTopicMap> = {
  'git.checkoutChanged': {
    scope: 'files:read',
    capability: STUDIO_GIT_CAPABILITY,
    push: true,
    params: shaped({ checkoutPath: CHECKOUT }),
  },
  'git.changelistsChanged': {
    scope: 'files:read',
    capability: STUDIO_GIT_CAPABILITY,
    push: true,
    params: studioNoParams,
  },
  'github.cloneProgress': {
    scope: 'files:write',
    capability: STUDIO_GIT_CAPABILITY,
    push: true,
    owner: GITHUB_ACCOUNT,
    params: studioNoParams,
  },
}
