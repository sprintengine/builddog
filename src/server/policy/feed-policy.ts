import { policyAllowsFeedOverrides, policyFeedSource } from '../../shared/policy/policy-limits'
import type { ManagedPolicy, PolicyFeedId } from '../../shared/policy/policy-schema'
import { machinePolicy } from './machine-policy'

// Where a hosted feed is read from, with this machine's managed policy
// applied (docs/managed-policy.md).
//
// Each feed has the address that the app ships with, and most of them also
// have an environment variable that points them elsewhere while the app is
// being developed. Under a policy the variable is ignored, so that a shell
// profile cannot route around what IT chose, and the policy decides alone:
// the shipped address, a mirror that IT runs, or nothing at all.

/** Where a feed is read from: an address, or nowhere, because the policy switched it off. */
export type ManagedFeedUrl = { kind: 'url'; url: string } | { kind: 'off' }

export function managedFeedUrl(
  feed: PolicyFeedId,
  shipped: string,
  override: string | null | undefined,
  policy: ManagedPolicy | null = machinePolicy(),
): ManagedFeedUrl {
  const source = policyFeedSource(policy, feed)
  if (source.kind === 'off') return { kind: 'off' }
  if (source.kind === 'mirror') return { kind: 'url', url: source.url }
  const chosen = policyAllowsFeedOverrides(policy) ? override?.trim() : undefined
  return { kind: 'url', url: chosen || shipped }
}

/** Whether a feed may be fetched at all under this machine's policy. */
export function managedFeedIsOff(feed: PolicyFeedId, policy: ManagedPolicy | null = machinePolicy()): boolean {
  return policyFeedSource(policy, feed).kind === 'off'
}
