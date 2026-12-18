import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { StudioManagedPolicy } from '../../../packages/studio-protocol/src/public'
import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { nodePolicySourceDeps, readMachinePolicy, type MachinePolicy, type PolicySourceDeps } from './policy-source'

// The policy of the machine that this process runs on, read once when the
// process starts.
//
// The main process and the server each read it for themselves, from the same
// source, before they do anything that the policy governs: main before it
// opens a window or starts the server, and the server before it builds its
// core. A policy that cannot be applied stops each of them
// (`ManagedPolicyError`). The policy is not read again while the app runs. A
// change that IT deploys applies the next time that the app starts, as
// `policy show` says.

let current: MachinePolicy = { state: 'unmanaged' }

/** Read this machine's policy and keep it for `machinePolicy`. Throws `ManagedPolicyError`. */
export async function loadMachinePolicy(
  options: { packaged: boolean; env?: NodeJS.ProcessEnv },
  deps: PolicySourceDeps = nodePolicySourceDeps(options),
): Promise<MachinePolicy> {
  current = await readMachinePolicy(deps)
  return current
}

/** The policy in force, or null on an unmanaged machine. */
export function machinePolicy(): ManagedPolicy | null {
  return current.state === 'managed' ? current.policy : null
}

/** The policy in force with where it came from, for `policy show` and the welcome. */
export function machinePolicyState(): MachinePolicy {
  return current
}

/**
 * What a server records in its data directory about the policy that it
 * loaded, so that `policy show` can tell whether the running server has the
 * policy that is installed now. It is written once the server holds the
 * directory's run lock.
 */
export const LOADED_POLICY_FILE = join('run', 'policy.json')

export type LoadedPolicyRecord = {
  pid: number
  /** When the server wrote the record, as an ISO time. */
  at: string
  /** The fingerprint of the policy that it loaded, or null when it runs unmanaged. */
  fingerprint: string | null
}

/** Record the policy in force in a data directory, for `policy show`. Never throws. */
export async function recordLoadedPolicy(dataDir: string): Promise<void> {
  const record: LoadedPolicyRecord = {
    pid: process.pid,
    at: new Date().toISOString(),
    fingerprint: current.state === 'managed' ? current.fingerprint : null,
  }
  const target = join(dataDir, LOADED_POLICY_FILE)
  try {
    await mkdir(join(dataDir, 'run'), { recursive: true, mode: 0o700 })
    await writeFile(`${target}.tmp`, `${JSON.stringify(record)}\n`, { mode: 0o600 })
    await rename(`${target}.tmp`, target)
  } catch {
    // Only `policy show` reads it, and it says that it cannot tell.
  }
}

/** The record that a server left in a data directory, or null when there is none that can be read. */
export async function readLoadedPolicy(dataDir: string): Promise<LoadedPolicyRecord | null> {
  try {
    const parsed = JSON.parse(await readFile(join(dataDir, LOADED_POLICY_FILE), 'utf8')) as Partial<LoadedPolicyRecord>
    if (typeof parsed.pid !== 'number' || typeof parsed.at !== 'string') return null
    if (parsed.fingerprint !== null && typeof parsed.fingerprint !== 'string') return null
    return { pid: parsed.pid, at: parsed.at, fingerprint: parsed.fingerprint }
  } catch {
    return null
  }
}

/** Put a policy in force without reading one, for tests. */
export function setMachinePolicyForTests(next: MachinePolicy): void {
  current = next
}

/**
 * The policy as a Studio's welcome carries it to its clients, or undefined on
 * an unmanaged machine. The values of the environment variables that it sets
 * for agents stay on this machine, because they may name accounts.
 */
export function welcomePolicy(): StudioManagedPolicy | undefined {
  if (current.state !== 'managed') return undefined
  const { policy, fingerprint } = current
  const env = policy.limits?.agents?.env
  const document: ManagedPolicy = env
    ? {
        ...policy,
        limits: {
          ...policy.limits,
          agents: {
            ...policy.limits?.agents,
            env: Object.fromEntries(
              Object.entries(env).map(([cli, variables]) => [
                cli,
                Object.fromEntries(Object.keys(variables).map((name) => [name, ''])),
              ]),
            ),
          },
        },
      }
    : policy
  return {
    organization: policy.organization,
    ...(policy.supportUrl ? { supportUrl: policy.supportUrl } : {}),
    fingerprint,
    document: document as unknown as Record<string, unknown>,
  }
}
