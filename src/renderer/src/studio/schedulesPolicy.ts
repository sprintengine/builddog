import { copy } from '../../../shared/copy'
import { policyAllows } from '../../../shared/policy/policy-limits'
import type { WindowManagedPolicy } from './managedPolicy'

/**
 * Why a machine lets no agent start work at a set time, in words, or null when
 * it does (docs/managed-policy.md, `limits.schedules`). `managed` is the policy
 * of the machine that keeps the schedule. That machine refuses what would make
 * or start one as well, so a window asks this only to leave those controls out.
 */
export function schedulesRefusalOf(managed: WindowManagedPolicy | null): string | null {
  if (!managed || policyAllows(managed.policy, 'schedules')) return null
  return copy.server.policy.schedulesOff(managed.organization)
}
