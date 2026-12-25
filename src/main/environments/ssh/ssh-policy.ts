import { machinePolicy } from '../../../server/policy/machine-policy'
import { copy } from '../../../shared/copy'
import { policyAllows } from '../../../shared/policy/policy-limits'

// SSH machines under the managed policy (docs/managed-policy.md). A policy
// that turns them off refuses adding one and connecting to one, for its own
// chats and for a container on it. The machines that are saved are kept, and
// each says why it is not connected. The desktop's main process holds every
// SSH session, so this is where every client's request ends, an agent's, a
// paired window's and the phone's included.

/** Why the policy refuses SSH machines, in words, or null when it allows them. */
export function sshMachinesRefusal(): string | null {
  const policy = machinePolicy()
  if (!policy || policyAllows(policy, 'sshMachines')) return null
  return copy.main.environments.ssh.sshPolicy.offByPolicy(policy.organization)
}
