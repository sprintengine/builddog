import { copy } from '../../shared/copy'
import { policyAllows } from '../../shared/policy/policy-limits'
import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { machinePolicy } from './machine-policy'

// Remote control under this machine's managed policy
// (docs/managed-policy.md, `limits.remoteControl`). With it switched off, the
// tailnet gateway does not listen, nothing is published over Tailscale Serve,
// no dev server is shared, nothing can be paired, and the devices that were
// paired before are forgotten when the app starts.
//
// It stops this machine's own connections to the machines that it is paired
// with too. Those pairings are kept, so they work again once the policy
// allows remote control.

/** Why remote control is refused on this machine, in words for the person, or null when it is allowed. */
export function remoteControlRefusal(policy: ManagedPolicy | null = machinePolicy()): string | null {
  if (policyAllows(policy, 'remoteControl')) return null
  return copy.server.policy.remoteControlOff(policy!.organization)
}

/** Why this machine may not connect to the machines that it is paired with, in words for the person, or null when it may. */
export function pairedMachinesRefusal(policy: ManagedPolicy | null = machinePolicy()): string | null {
  if (policyAllows(policy, 'remoteControl')) return null
  return copy.server.policy.pairedMachinesOff(policy!.organization)
}
