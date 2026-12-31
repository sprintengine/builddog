import { copy } from '../../shared/copy'
import { policyAllows } from '../../shared/policy/policy-limits'
import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { machinePolicy } from './machine-policy'

// Installing and updating other programs, under this machine's managed policy
// (docs/managed-policy.md, `limits.installs`): the agent CLIs, the agents of the
// public registry, the tools of GitHub, GitLab and Gitea, the tools that an
// agent offers, and Colima with Docker's command. Each place that would run an
// installer asks here first, whoever asked for it.
//
// What BuildDog needs for itself is not covered: its own updates, which have a
// key, its server and Node on a WSL distribution or an SSH machine, and what
// it puts in a container that it made.

/** Why BuildDog installs and updates no programs on this machine, in words for the person, or null when it may. */
export function installsRefusal(policy: ManagedPolicy | null = machinePolicy()): string | null {
  if (policyAllows(policy, 'installs')) return null
  return copy.server.policy.installsOff(policy!.organization)
}
