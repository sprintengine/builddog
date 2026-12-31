import { machinePolicy } from '../../server/policy/machine-policy'
import { copy } from '../../shared/copy'
import {
  policyAllowsSkillSource,
  policyListsSkillSources,
  skillRepositoryAddress,
} from '../../shared/policy/skill-sources'
import { DEFAULT_SKILL_REPO_HOST, isGithubDotComRepo } from '../../shared/skill-repo'
import type { SkillFetch } from './github-tree'
import type { SkillRepoReader } from './repo-reader'

// github.com goes on answering for a repository under the name that it had
// before it was renamed or given to another account, over git and for raw
// files, and says nothing of it. A policy's list of sources names
// repositories, so while there is one, a repository is read only once
// github.com has said that it still lives at the name that the list allows.
// Its page is what says so, or the API for a private one.

const TIMEOUT_MS = 15_000

/** Where a github.com repository lives now, as `host/owner/name`, or null when that cannot be told. */
async function livesAt(repo: string, token: string, fetcher: SkillFetch): Promise<string | null> {
  const ask = (url: string, init: RequestInit): Promise<Response | null> =>
    fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null)
  const page = await ask(`https://${DEFAULT_SKILL_REPO_HOST}/${repo}`, { method: 'HEAD', redirect: 'manual' })
  if (page?.ok) return skillRepositoryAddress(repo)
  const moved = page && page.status >= 300 && page.status < 400 ? page.headers.get('location') : null
  if (moved) return skillRepositoryAddress(new URL(moved, `https://${DEFAULT_SKILL_REPO_HOST}`).toString())
  if (!token) return null
  const answer = await ask(`https://api.github.com/repos/${repo}`, {
    // not-copy: an HTTP header that the server reads, not words for a person
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}` },
  })
  const name = answer?.ok
    ? ((await answer.json().catch(() => null)) as { full_name?: unknown } | null)?.full_name
    : null
  return typeof name === 'string' ? skillRepositoryAddress(name) : null
}

/** Throws, in words for the person, when an allowed repository has moved to a name that the policy does not allow. */
async function assertRepositoryNotMovedAway(repo: string, token: string, fetcher: SkillFetch = fetch): Promise<void> {
  const policy = machinePolicy()
  // A plugin's own repository that a listed marketplace links to is not on the
  // list itself. The marketplace vouches for it, wherever it lives.
  if (!policyListsSkillSources(policy) || !isGithubDotComRepo(repo) || !policyAllowsSkillSource(policy, repo)) return
  const now = await livesAt(repo, token, fetcher)
  if (now === null) throw new Error(copy.server.policy.skillSourceUnchecked(repo))
  if (!policyAllowsSkillSource(policy, now))
    throw new Error(copy.server.policy.skillSourceMoved(policy!.organization, repo, now))
}

/** How long an answer about where a repository lives is good for. */
const ANSWER_MS = 5 * 60_000

/**
 * Wraps a reader so that it asks where a repository lives before it reads
 * from it. An install reads many files, so an answer is kept for a while.
 */
export function createMovedRepositoryGuard(
  fetcher?: SkillFetch,
): (reader: SkillRepoReader, token: string) => SkillRepoReader {
  const asked = new Map<string, { at: number; answer: Promise<void> }>()
  return (reader, token) => {
    if (!policyListsSkillSources(machinePolicy())) return reader
    const check = (repo: string): Promise<void> => {
      const before = asked.get(repo)
      if (before && Date.now() - before.at < ANSWER_MS) return before.answer
      const answer = assertRepositoryNotMovedAway(repo, token, fetcher)
      asked.set(repo, { at: Date.now(), answer })
      answer.catch(() => asked.delete(repo))
      return answer
    }
    return {
      resolveCommit: (repo, ref) => check(repo).then(() => reader.resolveCommit(repo, ref)),
      readTree: (repo, sha) => check(repo).then(() => reader.readTree(repo, sha)),
      readFile: (repo, sha, path) => check(repo).then(() => reader.readFile(repo, sha, path)),
    }
  }
}
