import { copy } from '../../shared/copy'
import { policyAllows } from '../../shared/policy/policy-limits'
import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { machinePolicy } from './machine-policy'

// Agent work at a set time, under this machine's managed policy
// (docs/managed-policy.md, `limits.schedules`). With it switched off, nothing
// that somebody saved for a time runs here: scheduled agents, the routines of
// projects and of dog bots, and messages that a person scheduled for later.
// They are kept, and each says why it does not run.
//
// The policy that counts is the one of the machine that keeps the schedule,
// because that machine is the one that would run it. A policy holds for the
// life of a process, so each keeper asks once at its start what to do with the
// times that passed: a time that passed while this was off is never made up.

/** Why nothing runs at a set time on this machine, in words for the person, or null when it may. */
export function schedulesRefusal(policy: ManagedPolicy | null = machinePolicy()): string | null {
  if (policyAllows(policy, 'schedules')) return null
  return copy.server.policy.schedulesOff(policy!.organization)
}
