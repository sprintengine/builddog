import { LOCAL_SKILL_SOURCE_ID_PREFIX } from '../skills'
import { DEFAULT_SKILL_REPO_HOST } from '../skill-repo'
import type { ManagedPolicy } from './policy-schema'

// Which sources of skills and plugins a managed policy allows
// (docs/managed-policy.md, `limits.skills.allowSources`), for the server that
// refuses one and for the window that says so before anyone presses.

const GITHUB_ID_PREFIX = 'github:'

/**
 * A repository as `host/owner/name` in small letters, however it was written:
 * a source's id, `owner/name`, or a clone address over https or ssh, with or
 * without `.git`. Two spellings of one repository give the same answer. The
 * host is github.com when none is named. A link to a page inside a github.com
 * repository is cut back to the repository.
 */
export function skillRepositoryAddress(written: string): string {
  const text = written.trim().toLowerCase()
  const bare = text.startsWith(GITHUB_ID_PREFIX) ? text.slice(GITHUB_ID_PREFIX.length) : text
  const withoutScheme = bare.replace(/^[a-z][a-z0-9+.-]*:\/\//u, '')
  // `git@host:owner/name` writes a colon where an address has a slash.
  const scp = withoutScheme === bare ? /^[^@/]+@([^:/]+):(.+)$/u.exec(bare) : null
  const path = scp ? `${scp[1]}/${scp[2]}` : withoutScheme.replace(/^[^@/]*@/u, '')
  const [first = '', ...rest] = path
    .replace(/[?#].*$/u, '')
    .split('/')
    .filter((segment) => segment !== '')
  // No account name on github.com holds a dot, so a first part with one is a host.
  const host = first.includes('.') ? first.replace(/:\d+$/u, '').replace(/^www\.(?=github\.com$)/u, '') : null
  const segments = host === null ? [first, ...rest] : rest
  const kept = (host ?? DEFAULT_SKILL_REPO_HOST) === DEFAULT_SKILL_REPO_HOST ? segments.slice(0, 2) : segments
  return [host ?? DEFAULT_SKILL_REPO_HOST, ...kept].join('/').replace(/\.git$/u, '')
}

/** Whether the policy says where skills and plugins may come from at all. */
export function policyListsSkillSources(policy: ManagedPolicy | null): boolean {
  return policy?.limits?.skills?.allowSources !== undefined
}

/**
 * Whether skills and plugins may come from a source, given its id or its
 * repository. An entry is a repository, or everything under an owner as
 * `owner/*`. An empty list allows none. A folder on the machine is in no
 * repository, so a list never allows one.
 */
export function policyAllowsSkillSource(policy: ManagedPolicy | null, source: string): boolean {
  const allow = policy?.limits?.skills?.allowSources
  if (!allow) return true
  if (source.startsWith(LOCAL_SKILL_SOURCE_ID_PREFIX)) return false
  const address = skillRepositoryAddress(source)
  return allow.some((entry) => {
    const wanted = skillRepositoryAddress(entry)
    return wanted.endsWith('/*') ? address.startsWith(wanted.slice(0, -1)) : address === wanted
  })
}
