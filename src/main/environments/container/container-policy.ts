import { copy } from '../../../shared/copy'
import { policyAllows } from '../../../shared/policy/policy-limits'
import { machinePolicy } from '../../../server/policy/machine-policy'

// Container chats under the managed policy (docs/managed-policy.md). A policy
// that turns containers off refuses making a container, and starting or
// connecting one that was made before. The desktop's main process holds the
// containers, so this is where every client's request ends, a paired
// window's and the phone's included.

/** Why the policy refuses containers, in words, or null when it allows them. */
export function containerPolicyRefusal(): string | null {
  const policy = machinePolicy()
  if (!policy || policyAllows(policy, 'containers')) return null
  return copy.main.environments.container.containerMachines.offByPolicy(policy.organization)
}
