import { policyAllows, type PolicyFeature } from '../../../shared/policy/policy-limits'
import { windowManagedPolicy } from './managedPolicy'

// Whether the managed policy of this window's own Studio allows a feature
// (docs/managed-policy.md). A window asks it to leave out what the policy
// switches off. The machine that runs the feature refuses it as well, so this
// only decides what the window offers.

export function windowPolicyAllows(feature: PolicyFeature): boolean {
  if (typeof window === 'undefined') return true
  return policyAllows(windowManagedPolicy()?.policy ?? null, feature)
}
