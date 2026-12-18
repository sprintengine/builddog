import { copy } from '../../shared/copy'
import { policyAllows } from '../../shared/policy/policy-limits'
import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { machinePolicy } from './machine-policy'

// Remote control under this machine's managed policy
// (docs/managed-policy.md, `limits.remoteControl`). With it switched off, the
// tailnet gateway does not listen, nothing is published over Tailscale Serve,
// no dev server is shared, nothing can be paired, and the devices that were
// paired before are forgotten when the app starts.

/** Why remote control is refused on this machine, in words for the person, or null when it is allowed. */
export function remoteControlRefusal(policy: ManagedPolicy | null = machinePolicy()): string | null {
  if (policyAllows(policy, 'remoteControl')) return null
  return copy.server.policy.remoteControlOff(policy!.organization)
}
