import { win32 } from 'node:path'

import type { DockerStatus } from '../../../shared/containers'
import { copy } from '../../../shared/copy'
import { resolveWindowsCommand } from '../../command-on-path'
import { runSpawnDescriptor, type RunOutcome } from '../../process-run'
import { listWslDistros } from '../../hosts/wsl-distro'
import type { HostResult } from './docker-host'
import { dockerStatusScript, parseDockerStatus } from './container-scripts'

// Finding Docker on a Windows PC (docs/windows-containers-plan.md, section 2).
// The PC is asked in this order, and the first Docker that answers is the one
// used:
//
//   1. `docker.exe` on Windows, on PATH or in Docker Desktop's install folder.
//      This build cannot drive it yet, so the place says so and is not ready.
//   2. Each WSL distribution except Docker Desktop's own, with the status
//      script that every other host runs. The first one whose Docker answers
//      is the one that containers are made with.
//
// It is worked out again each time that the status is asked, so starting or
// stopping an engine moves the place over. A container keeps the distribution
// that made it (`SavedContainer.wslDistro`) and is never looked for elsewhere.

/** Docker Desktop's own distributions, which hold its engine and never a person's Docker. */
export const DOCKER_DESKTOP_DISTROS: ReadonlySet<string> = new Set(['docker-desktop', 'docker-desktop-data'])

/** What finding Docker on Windows needs of the PC; a suite stands its own in. */
export type WindowsDockerProbe = {
  /** The full path of `docker.exe`, or null when there is none. */
  dockerExe(): Promise<string | null>
  /** `docker.exe` run with `args`, never through a shell. */
  runDockerExe(file: string, args: readonly string[], timeoutMs: number): Promise<RunOutcome>
  /** The WSL distributions, the default first; null when WSL did not answer. */
  distros(): Promise<string[] | null>
  /** A script run in a distribution with the WSL runner, to the end. */
  runInDistro(distro: string, script: string, timeoutMs: number): Promise<HostResult>
}

/** Where `docker.exe` is looked for after PATH: Docker Desktop's install folder. */
export function dockerDesktopBin(env: NodeJS.ProcessEnv): string {
  // not-copy: a folder on disk, used when Windows does not name it.
  const programFiles = env['ProgramFiles'] ?? env['PROGRAMFILES'] ?? 'C:\\Program Files'
  // not-copy: a path on disk.
  return win32.join(programFiles, 'Docker', 'Docker', 'resources', 'bin')
}

/** `docker.exe` on PATH, else in Docker Desktop's install folder; null when neither has it. */
export function findDockerExe(
  env: NodeJS.ProcessEnv,
  isFile?: (path: string) => Promise<boolean>,
): Promise<string | null> {
  const path = env['PATH'] ?? env['Path'] ?? ''
  const searched: NodeJS.ProcessEnv = { ...env, PATH: [path, dockerDesktopBin(env)].filter(Boolean).join(';') }
  // Windows spells it `Path`; one name is left, so the lookup reads the one with the install folder.
  delete searched['Path']
  return resolveWindowsCommand('docker.exe', searched, isFile)
}

/** The distributions to ask, in order: the default first, and never Docker Desktop's own. */
export function distrosToAsk(distros: ReadonlyArray<{ name: string; isDefault: boolean }>): string[] {
  const ordered = [...distros.filter((distro) => distro.isDefault), ...distros.filter((distro) => !distro.isDefault)]
  return ordered.map((distro) => distro.name).filter((name) => !DOCKER_DESKTOP_DISTROS.has(name.toLowerCase()))
}

/** This PC's own probe: the real `docker.exe` and `wsl.exe`. */
export function windowsDockerProbe(
  runInDistro: WindowsDockerProbe['runInDistro'],
  env: NodeJS.ProcessEnv = process.env,
): WindowsDockerProbe {
  return {
    dockerExe: () => findDockerExe(env),
    runDockerExe: (file, args, timeoutMs) => runSpawnDescriptor({ file, args: [...args] }, { timeoutMs }),
    distros: async () => {
      const listing = await listWslDistros()
      return listing.distros ? distrosToAsk(listing.distros) : null
    },
    runInDistro,
  }
}

const VERSION = /^\d+\.\d+\S*$/u

/**
 * Docker on this PC, in words, with the distribution whose Docker answered.
 * `image` and `context` are what the status script looks for in a
 * distribution; `where` is "this PC".
 */
export async function windowsDockerStatus(
  probe: WindowsDockerProbe,
  input: { image: string; context: string | null; where: string; timeoutMs: number; log?: (message: string) => void },
): Promise<DockerStatus> {
  const log = input.log ?? (() => undefined)
  const exe = await probe.dockerExe().catch(() => null)
  if (exe) {
    const asked = await probe
      .runDockerExe(exe, ['version', '--format', '{{.Server.Version}} {{.Server.Os}}'], input.timeoutMs)
      .catch((error: unknown): RunOutcome => ({ code: 1, stdout: '', stderr: String(error), timedOut: false }))
    const [version = '', os = ''] = asked.stdout.trim().split(/\s+/u)
    if (asked.code === 0 && !asked.timedOut && VERSION.test(version)) {
      return {
        state: 'unusable',
        words:
          os.toLowerCase() === 'windows'
            ? copy.main.environments.container.windowsDocker.needsLinuxContainers
            : copy.main.environments.container.windowsDocker.dockerOnWindowsNotYet(version),
        imageReady: false,
        canStart: null,
        version,
      }
    }
  }
  const distros = await probe.distros().catch(() => null)
  // A distribution whose `docker` is there but does not answer: a real engine
  // that is stopped, or Docker Desktop's stub with its WSL integration off.
  // Either way it is no answer, so the next distribution is asked.
  let installed = exe !== null
  for (const distro of distros ?? []) {
    let result: HostResult
    try {
      result = await probe.runInDistro(distro, dockerStatusScript(input.image, input.context), input.timeoutMs)
    } catch (error) {
      log(`Docker in ${distro} could not be asked: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    const status = parseDockerStatus(result.stdout, input.where)
    if (status.state === 'ready') {
      // A distribution's system and Homebrew are no place's: what to offer this PC is Windows's.
      const { os: _os, homebrew: _homebrew, ...rest } = status
      return { ...rest, wslDistro: distro }
    }
    if (status.state === 'not-running' || status.state === 'stopped') installed = true
  }
  // not-copy: the status script's own lines, read back into the words that every place says.
  return parseDockerStatus(installed ? '@@docker not-running' : '@@docker missing', input.where)
}
