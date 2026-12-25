import type { StudioManagedPolicy } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import { policyAllows } from '../../shared/policy/policy-limits'
import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { validateManagedPolicy } from '../../shared/policy/policy-validate'
import { machinePolicy } from './machine-policy'

// The home machine under a managed policy (docs/managed-policy.md,
// `limits.homeMachine`). With it switched off, this machine asks no other
// desktop for settings and sends it none, and it refuses the calls that
// another desktop makes to read or write them here. The person's choice of
// home machine is kept, so it works again once the policy allows it.
//
// The push of a desktop's settings to the WSL, SSH and container servers that
// it starts (person-settings-push.ts) is another feature, which this key does
// not touch.

/** Why this machine shares no settings with other desktops, in words for the person, or null when it may. */
export function homeMachineRefusal(policy: ManagedPolicy | null = machinePolicy()): string | null {
  if (policyAllows(policy, 'homeMachine')) return null
  return copy.server.policy.homeMachineOff(policy!.organization)
}

/** The same for another desktop, by the policy that its welcome carries. */
export function peerHomeMachineRefusal(policy: StudioManagedPolicy | undefined, machineName: string): string | null {
  if (!policy) return null
  const checked = validateManagedPolicy(policy.document)
  if (!checked.ok || policyAllows(checked.policy, 'homeMachine')) return null
  return copy.server.policy.homeMachineOffThere(policy.organization, machineName)
}
