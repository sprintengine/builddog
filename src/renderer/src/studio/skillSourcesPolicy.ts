import { copy } from '../../../shared/copy'
import { policyAllowsSkillSource } from '../../../shared/policy/skill-sources'
import { useManagedPolicy } from './managedPolicy'

// What this window's machine lets people take skills and plugins from
// (docs/managed-policy.md, `limits.skills.allowSources`). That machine refuses
// the rest as well, so a window asks this only to say so before a press.

export type SkillSourcesPolicy = {
  /** Whether a source, by its id or its repository, is refused. */
  refuses: (source: string) => boolean
  /** Which sources are allowed, in words, or null when all are. */
  words: string | null
}

export function useSkillSourcesPolicy(): SkillSourcesPolicy {
  const managed = useManagedPolicy()
  const allow = managed?.policy.limits?.skills?.allowSources
  const words = copy.server.policy
  return {
    refuses: (source) => !policyAllowsSkillSource(managed?.policy ?? null, source),
    words: !allow
      ? null
      : allow.length === 0
        ? words.skillSourcesNone(managed!.organization)
        : words.skillSourcesOnly(managed!.organization, allow.join(', ')),
  }
}
