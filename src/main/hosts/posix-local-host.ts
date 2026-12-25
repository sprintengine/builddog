// This Mac, or this Linux machine: the only host there is on macOS and Linux.
//
// It is a move, not a change. Every method is what those platforms did before
// hosts existed — the POSIX launch script, `ps` and `lsof` for the reaper, a
// login-shell PATH for CLI detection — reached through the host interface so a
// caller no longer asks `process.platform` itself.

import { homedir } from 'node:os'

import type { CliRuntimeSettings } from '../../shared/electron-api'
import { executionHostLabel, LOCAL_HOST_ID, type ExecutionHostSummary } from '../../shared/execution-host'
import { detectCliBatch } from '../cli-runtime-install'
import { runSpawnDescriptor } from '../process-run'
import { killCliSessionSurvivors, probeSubtreesForLiveWork, type SubtreeLiveReason } from '../terminal-subtree-probe'
import type { ExecutionHost, HostProcessRef } from './execution-host'

/** What a probe by root pid found, by session; a session whose pid it could not read is left out. */
export async function bySession(
  refs: readonly HostProcessRef[],
  probe: (rootPids: number[]) => Promise<Map<number, SubtreeLiveReason | null>>,
): Promise<Map<string, SubtreeLiveReason | null>> {
  const verdicts = await probe(refs.map((ref) => ref.rootPid))
  const result = new Map<string, SubtreeLiveReason | null>()
  for (const ref of refs) {
    if (verdicts.has(ref.rootPid)) result.set(ref.sessionId, verdicts.get(ref.rootPid) ?? null)
  }
  return result
}

/** The CLI runtime with only what a launch reads: this machine's command, and the models. */
function localCliRuntime(runtime: Partial<CliRuntimeSettings> | undefined): CliRuntimeSettings {
  return {
    command: typeof runtime?.command === 'string' ? runtime.command.trim() : '',
    ...(runtime?.models ? { models: runtime.models } : {}),
  }
}

export function createPosixLocalHost(platform: NodeJS.Platform = process.platform): ExecutionHost {
  return createLocalHost('posix', platform)
}

/** This computer as a host. What Windows does its own way, `createWindowsHost` replaces. */
export function createLocalHost(kind: 'posix' | 'windows', platform: NodeJS.Platform): ExecutionHost {
  const summary: ExecutionHostSummary = {
    id: LOCAL_HOST_ID,
    kind,
    label: executionHostLabel(LOCAL_HOST_ID, platform),
    pathStyle: kind,
    state: 'ready',
  }
  return {
    id: LOCAL_HOST_ID,
    kind,
    pathStyle: kind,
    summary: () => summary,
    toHostPath: (nativePath) => nativePath,
    toNativePath: (hostPath) => hostPath,
    homeDir: async () => {
      const home = homedir()
      return { host: home, native: home }
    },
    prepare: async () => undefined,
    retainSession: () => undefined,
    releaseSession: () => undefined,
    agentIntegration: () => null,
    launchTarget: () => ({ kind }),
    cliRuntime: (_cli, runtime) => localCliRuntime(runtime),
    probeSubtrees: (refs, deps) => bySession(refs, (pids) => probeSubtreesForLiveWork(pids, { platform, ...deps })),
    killSessionSurvivors: (cliSessionId) =>
      killCliSessionSurvivors(cliSessionId, { platform, host: { pathStyle: kind } }),
    detectClis: (requests, options = {}) =>
      detectCliBatch(
        requests.map(({ cli, runtime }) => ({ cli, runtime: localCliRuntime(runtime) })),
        { platform, ...(options.force ? { force: true } : {}) },
      ),
    runCommand: (argv, options) =>
      runSpawnDescriptor(
        { file: argv[0] ?? '', args: argv.slice(1) },
        { timeoutMs: options.timeoutMs, ...(options.cwd ? { cwd: options.cwd } : {}) },
      ),
    runGit: (cwd, args, options) =>
      runSpawnDescriptor(
        { file: 'git', args: ['-C', cwd, ...args], ...(options.stdin !== undefined ? { stdin: options.stdin } : {}) },
        {
          env: { ...process.env, ...options.env },
          ...(options.timeoutMs !== null ? { timeoutMs: options.timeoutMs } : {}),
        },
      ),
    dispose: async () => undefined,
  }
}
