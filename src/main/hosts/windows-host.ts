// This PC, natively: PowerShell for launches and probes, CIM for process reads.
//
// Everything here existed before hosts did, split across the launch builder,
// the CLI prober and the reaper, each of which asked `process.platform` and a
// per-CLI "run through WSL" switch. The switch is gone: a folder on this PC
// that belongs to a WSL workspace runs on that workspace's `WslHost`, and this
// host is what "This PC (Windows)" means.

import { wslToWindowsPath } from '../../shared/host-paths'
import { withGitExecutable } from '../git-executable'
import { runSpawnDescriptor } from '../process-run'
import { probeWindowsSubtrees } from '../terminal-subtree-probe'
import type { ExecutionHost } from './execution-host'
import { bySession, createLocalHost } from './posix-local-host'

export function createWindowsHost(): ExecutionHost {
  return {
    ...createLocalHost('windows', 'win32'),
    // A `/mnt/<drive>/…` path names a Windows drive; anything else already is
    // one, or is a Linux path this PC cannot open without knowing its
    // distribution (and that path belongs to a `WslHost`).
    toHostPath: (nativePath) => wslToWindowsPath(nativePath),
    toNativePath: (hostPath) => wslToWindowsPath(hostPath),
    probeSubtrees: (refs, deps) => bySession(refs, (pids) => probeWindowsSubtrees(pids, deps)),
    // The real git.exe rather than Git for Windows' launcher; see git-executable.ts.
    runGit: (cwd, args, options) => {
      const env = { ...process.env, ...options.env }
      return withGitExecutable(
        env,
        (file) =>
          runSpawnDescriptor(
            { file, args: ['-C', cwd, ...args], ...(options.stdin !== undefined ? { stdin: options.stdin } : {}) },
            { env, ...(options.timeoutMs !== null ? { timeoutMs: options.timeoutMs } : {}) },
          ),
        { didNotStart: (outcome) => outcome.spawnFailed === true },
      )
    },
  }
}
