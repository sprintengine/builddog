import { copy } from '../../../shared/copy'
import { policyAllows } from '../../../shared/policy/policy-limits'
import { useManagedPolicy } from './managedPolicy'

/**
 * Why BuildDog installs and updates no programs on this window's machine, in
 * words, or null when it may (docs/managed-policy.md, `limits.installs`). That
 * machine refuses the install as well, so a window asks this only to say so
 * before a press. A WSL distribution's server is given the same policy.
 */
export function useInstallsRefusal(): string | null {
  const managed = useManagedPolicy()
  if (!managed || policyAllows(managed.policy, 'installs')) return null
  return copy.server.policy.installsOff(managed.organization)
}
