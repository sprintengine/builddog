import type { GitBranchSnapshot, GitGraphCommit, GitGraphOptions, GitGraphSnapshot, GitRef } from './git'
import { getGitHubRepoWebUrl } from './git-github'
import { gitPushTarget } from './git-push-target'
import { runGit } from './git-utils'

/** The commits on this branch that no remote has, as `rev-list` is asked for them. */
export const NOT_ON_A_REMOTE: readonly string[] = ['HEAD', '--not', '--remotes']

/** The names of the repository's remotes. */
export async function gitRemotes(repoRoot: string): Promise<string[]> {
  const listed = await runGit(repoRoot, ['remote']).catch(() => '')
  return listed.split(/\r?\n/).filter(Boolean)
}

/**
 * Whether a branch that tracks nothing is on the remote that the person set
 * for pushes (`remote.pushDefault`, `branch.<name>.pushRemote`). A push there
 * leaves the branch tracking nothing, so the copy that git keeps of what it
 * pushed is what tells. With no such setting a push starts the tracking, and a
 * branch of that name on the remote is somebody else's.
 */
async function isOnItsPushRemote(repoRoot: string, branch: string): Promise<boolean> {
  const out = (cwd: string, args: string[]) =>
    runGit(cwd, args).then(
      (said) => said.trim(),
      () => null,
    )
  const target = await gitPushTarget(out, repoRoot, branch, null)
  if (!target.ok || target.setUpstream) return false
  return Boolean(await out(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/remotes/${target.remote}/${branch}`]))
}

export async function getGitBranches(repoRoot: string): Promise<GitBranchSnapshot> {
  // `lstrip=2`, not `short`: `short` keeps `heads/` on a branch that shares
  // its name with a tag, and that name is then shown and pushed as the branch.
  // `for-each-ref`, not `branch`: on a detached HEAD `branch` lists
  // `(HEAD detached at …)` first, as though it were the branch checked out.
  const branchOutput = await runGit(repoRoot, [
    'for-each-ref',
    // The newest work first: a repository keeps hundreds, and a person wants a recent one.
    '--sort=-committerdate',
    '--format=%(refname:lstrip=2)%09%(HEAD)%09%(upstream:short)',
    'refs/heads',
  ])
  const branches = branchOutput
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [name, head, upstream] = line.split('\t')
      return {
        name,
        current: head === '*',
        upstream: upstream || null,
      }
    })
  const currentBranch = branches.find((branch) => branch.current)
  const current = currentBranch?.name ?? null
  let ahead = 0
  let behind = 0
  let unpublished = false

  try {
    const counts = await runGit(repoRoot, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'])
    const [aheadText, behindText] = counts.trim().split(/\s+/)
    ahead = Number.parseInt(aheadText ?? '0', 10) || 0
    behind = Number.parseInt(behindText ?? '0', 10) || 0
  } catch {
    // No upstream, or one deleted on the remote: nothing to compare with, so
    // what is left to push is what no remote has.
    if (current && (await gitRemotes(repoRoot)).length > 0) {
      unpublished = currentBranch?.upstream === null && !(await isOnItsPushRemote(repoRoot, current))
      const left = await runGit(repoRoot, ['rev-list', '--count', ...NOT_ON_A_REMOTE]).catch(() => '0')
      ahead = Number.parseInt(left.trim(), 10) || 0
    }
  }

  return { current, branches, ahead, behind, unpublished }
}

async function collectGitRefs(repoRoot: string, headHash: string | null): Promise<GitRef[]> {
  const refsOutput = await runGit(repoRoot, [
    'for-each-ref',
    '--format=%(refname:short)%09%(objectname)%09%(refname)',
    'refs/heads',
    'refs/remotes',
    'refs/tags',
  ])
  const parsed = refsOutput
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line): GitRef => {
      const [shortName = '', hash = '', fullRef = ''] = line.split('\t')
      // Branches and tags are named from their full ref: the short form of a
      // branch and a tag that share a name is `heads/<name>` and `tags/<name>`.
      const name = /^refs\/(?:heads|tags)\//u.test(fullRef)
        ? fullRef.replace(/^refs\/(?:heads|tags)\//u, '')
        : shortName
      const type = fullRef.startsWith('refs/heads/')
        ? 'head'
        : fullRef.startsWith('refs/remotes/')
          ? 'remote'
          : fullRef.startsWith('refs/tags/')
            ? 'tag'
            : 'other'
      return { name, hash, type }
    })

  return headHash ? [{ name: 'HEAD', hash: headHash, type: 'other' }, ...parsed] : parsed
}

function groupRefsByHash(refs: GitRef[]): Map<string, string[]> {
  const refsByHash = new Map<string, string[]>()
  refs.forEach((ref) => {
    const names = refsByHash.get(ref.hash) ?? []
    names.push(ref.name)
    refsByHash.set(ref.hash, names)
  })
  return refsByHash
}

/**
 * Reads commit history across branches, remotes, and tags (plus HEAD, so a
 * detached checkout still appears) with parent hashes so the renderer can lay
 * out a branch graph. We deliberately do not use `--all`: that also walks
 * refs/stash and refs/notes, which would surface stash WIP commits in the graph
 * with no ref label. `--date-order` keeps commits in commit date order while
 * guaranteeing no parent is emitted before its children, which the lane-layout
 * algorithm relies on. Paginated via skip/limit so a large history stays bounded.
 */
export async function getGitCommitGraph(repoRoot: string, options: GitGraphOptions = {}): Promise<GitGraphSnapshot> {
  const emptySnapshot: GitGraphSnapshot = {
    commits: [],
    refs: [],
    headHash: null,
    detached: false,
    totalCount: 0,
    hasMore: false,
    updatedAt: Date.now(),
  }

  try {
    const limit = Math.min(Math.max(Math.floor(options.limit ?? 200), 1), 2000)
    const skip = Math.max(Math.floor(options.skip ?? 0), 0)
    // Reads that do not need one another: a graph opens as soon as the
    // slowest answers rather than after all of them in turn.
    const [githubRepoWebUrl, count, headHash, onBranch, stdout] = await Promise.all([
      getGitHubRepoWebUrl(repoRoot),
      runGit(repoRoot, ['rev-list', '--branches', '--remotes', '--tags', '--count', 'HEAD', '--']),
      runGit(repoRoot, ['rev-parse', 'HEAD'])
        .then((head) => head.trim() || null)
        .catch(() => null),
      runGit(repoRoot, ['symbolic-ref', '-q', 'HEAD'])
        .then(() => true)
        .catch(() => false),
      runGit(repoRoot, [
        'log',
        '--branches',
        '--remotes',
        '--tags',
        'HEAD',
        '--date-order',
        `--skip=${skip}`,
        `--max-count=${limit}`,
        '--pretty=format:%H%x1f%h%x1f%an%x1f%aI%x1f%P%x1f%D%x1f%s%x1e',
        '--',
      ]),
    ])
    const totalCount = Number.parseInt(count.trim(), 10) || 0
    const refs = await collectGitRefs(repoRoot, headHash)
    const refsByHash = groupRefsByHash(refs)

    const commits = stdout
      .split('\x1e')
      .map((record) => record.trim())
      .filter(Boolean)
      .map((record): GitGraphCommit => {
        const [hash = '', shortHash = '', author = '', date = '', parentsText = '', refsText = '', subject = ''] =
          record.split('\x1f')
        const decoratedRefs = refsText
          .split(',')
          .map((ref) => ref.trim())
          .filter(Boolean)
        const exactRefs = refsByHash.get(hash) ?? []
        return {
          hash,
          shortHash,
          author,
          date,
          parents: parentsText
            .split(' ')
            .map((parent) => parent.trim())
            .filter(Boolean),
          refs: [...new Set([...decoratedRefs, ...exactRefs])],
          subject,
          commitWebUrl: githubRepoWebUrl ? `${githubRepoWebUrl}/commit/${hash}` : null,
        }
      })

    return {
      commits,
      refs,
      headHash,
      detached: headHash !== null && !onBranch,
      totalCount,
      hasMore: skip + commits.length < totalCount,
      updatedAt: Date.now(),
    }
  } catch {
    return emptySnapshot
  }
}
