import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { win32 } from 'node:path'

import type { DockerStatus } from '../../../shared/containers'
import { copy } from '../../../shared/copy'
import { resolveWindowsCommand } from '../../command-on-path'
import { listRunningWslDistros, listWslDistros } from '../../hosts/wsl-distro'
import type { StatusEnd } from './docker-driver'
import { parseDockerStatus } from './container-scripts'

// Finding Docker on a Windows PC (docs/windows-containers-plan.md, section 2).
// The PC is asked in this order, and the first Docker that answers is the one
// used:
//
//   1. `docker.exe` on Windows, on PATH or in Docker Desktop's install folder.
//      When it answers with Linux containers, containers are made with Docker
//      on Windows, driven by direct calls (windows-docker-driver.ts).
//   2. WSL distributions, never Docker Desktop's own, with the status script
//      that every other host runs: those running now, then the one that
//      answered last time and the default, even when stopped. No other is
//      booted. The first one whose Docker answers is the one that containers
//      are made with. The whole round has one time limit.
//
// When neither answers and Docker Desktop is installed, the place offers to
// start it. It is worked out again each time that the status is asked, so
// starting or stopping an engine moves the place over. A container keeps the
// Docker that made it (`SavedContainer.dockerOnWindows`, or
// `SavedContainer.wslDistro` for a distribution's) and is never looked for
// elsewhere.

/** Docker Desktop's own distributions, which hold its engine and never a person's Docker. */
export const DOCKER_DESKTOP_DISTROS: ReadonlySet<string> = new Set(['docker-desktop', 'docker-desktop-data'])

/** What finding Docker on Windows needs of the PC; a suite stands its own in. */
export type WindowsDockerProbe = {
  /** The full path of `docker.exe`, or null when there is none. */
  dockerExe(): Promise<string | null>
  /** The status of Docker on Windows, asked with `docker.exe` (windows-docker-driver.ts). */
  exeStatus(input: { image: string; context: string | null; where: string }, timeoutMs: number): Promise<StatusEnd>
  /** Whether Docker Desktop is installed, so that a place where nothing answers can offer to start it. */
  dockerDesktopInstalled(): Promise<boolean>
  /** The WSL distributions as they are now, read afresh; null when WSL did not answer. */
  distros(): Promise<WslDistroNow[] | null>
  /** The status of the Docker in a distribution, asked there with the status step that every other host takes. */
  statusInDistro(
    distro: string,
    input: { image: string; context: string | null; where: string },
    timeoutMs: number,
  ): Promise<StatusEnd>
}

/** A WSL distribution, whether it is the default, and whether it is running now. */
export type WslDistroNow = { name: string; isDefault: boolean; running: boolean }

/**
 * The folders that Docker Desktop installs into, in the order that they are
 * looked in: the one for every user of the PC, then the one for one user
 * (Docker's install guide, its `--user` mode). Its own program is at the top
 * of each, and its commands are in `resources\bin`.
 */
export function dockerDesktopFolders(env: NodeJS.ProcessEnv): string[] {
  // not-copy: a folder on disk, used when Windows does not name it.
  const programFiles = env['ProgramFiles'] ?? env['PROGRAMFILES'] ?? 'C:\\Program Files'
  const localAppData = env['LOCALAPPDATA'] ?? env['LocalAppData']
  // not-copy: folders on disk.
  return [
    win32.join(programFiles, 'Docker', 'Docker'),
    ...(localAppData ? [win32.join(localAppData, 'Programs', 'DockerDesktop')] : []),
  ]
}

const isFileOnDisk = (path: string): Promise<boolean> =>
  stat(path).then(
    (found) => found.isFile(),
    () => false,
  )

/** Docker Desktop's own program, in whichever of its install folders it is; null when it is in neither. */
export async function findDockerDesktop(
  env: NodeJS.ProcessEnv,
  isFile: (path: string) => Promise<boolean> = isFileOnDisk,
): Promise<string | null> {
  for (const folder of dockerDesktopFolders(env)) {
    // not-copy: a file name on disk.
    const program = win32.join(folder, 'Docker Desktop.exe')
    if (await isFile(program)) return program
  }
  return null
}

/**
 * Open Docker Desktop, the program that detection found, as the person would
 * from the Start menu: on its own, so that it outlives BuildDog. Resolved
 * once Windows has started it.
 */
export async function openDockerDesktop(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const program = await findDockerDesktop(env)
  if (!program) throw new Error(copy.main.environments.container.windowsDocker.dockerDesktopNotFound)
  await new Promise<void>((resolve, reject) => {
    const child = spawn(program, [], { detached: true, stdio: 'ignore', windowsHide: false })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

/** `docker.exe` on PATH, else in one of Docker Desktop's install folders; null when none has it. */
export function findDockerExe(
  env: NodeJS.ProcessEnv,
  isFile?: (path: string) => Promise<boolean>,
): Promise<string | null> {
  const path = env['PATH'] ?? env['Path'] ?? ''
  const bins = dockerDesktopFolders(env).map((folder) => win32.join(folder, 'resources', 'bin'))
  const searched: NodeJS.ProcessEnv = { ...env, PATH: [path, ...bins].filter(Boolean).join(';') }
  // Windows spells it `Path`; one name is left, so the lookup reads the one with the install folder.
  delete searched['Path']
  return resolveWindowsCommand('docker.exe', searched, isFile)
}

/**
 * The distributions to ask, in order: those running now, then the one whose
 * Docker answered last time and the default, even when stopped, since asking
 * boots them. No other is booted, and Docker Desktop's own are never asked.
 */
export function distrosToAsk(distros: readonly WslDistroNow[], lastAnswered: string | null = null): string[] {
  const listed = distros.filter((distro) => !DOCKER_DESKTOP_DISTROS.has(distro.name.toLowerCase()))
  const wanted = [
    ...listed.filter((distro) => distro.running).map((distro) => distro.name),
    ...listed.filter((distro) => distro.name === lastAnswered).map((distro) => distro.name),
    ...listed.filter((distro) => distro.isDefault).map((distro) => distro.name),
  ]
  return [...new Set(wanted)]
}

/** This PC's own probe: the real `docker.exe` and `wsl.exe`, with the status steps that the caller gives. */
export function windowsDockerProbe(
  steps: Pick<WindowsDockerProbe, 'statusInDistro' | 'exeStatus'>,
  env: NodeJS.ProcessEnv = process.env,
): WindowsDockerProbe {
  return {
    dockerExe: () => findDockerExe(env),
    dockerDesktopInstalled: async () => (await findDockerDesktop(env)) !== null,
    distros: async () => {
      // Read afresh each time, so that a distribution just installed or renamed is seen.
      const [listing, running] = await Promise.all([listWslDistros({ force: true }), listRunningWslDistros()])
      if (!listing.distros) return null
      return listing.distros.map((distro) => ({
        name: distro.name,
        isDefault: distro.isDefault,
        running: running.includes(distro.name),
      }))
    },
    ...steps,
  }
}

/**
 * Docker on this PC, in words, with the distribution whose Docker answered.
 * `image` and `context` are what the status script looks for in a
 * distribution; `where` is "this PC". `timeoutMs` is for `docker.exe`, and
 * once more for the whole round of distributions. `lastAnswered` is the
 * distribution whose Docker answered last time.
 */
export async function windowsDockerStatus(
  probe: WindowsDockerProbe,
  input: {
    image: string
    context: string | null
    where: string
    timeoutMs: number
    lastAnswered?: string | null
    log?: (message: string) => void
    now?: () => number
  },
): Promise<DockerStatus> {
  const now = input.now ?? Date.now
  const log = input.log ?? (() => undefined)
  const exe = await probe.dockerExe().catch(() => null)
  if (exe) {
    // Docker on Windows wins when it answers (owner ruling 2026-12-13), with Linux containers or not.
    const asked = await probe
      .exeStatus({ image: input.image, context: input.context, where: input.where }, input.timeoutMs)
      .catch((error: unknown) => {
        log(`Docker on Windows could not be asked: ${error instanceof Error ? error.message : String(error)}`)
        return null
      })
    const status = asked?.status
    if (status?.state === 'ready' || status?.state === 'unusable') {
      const { os: _os, homebrew: _homebrew, ...rest } = status
      return rest
    }
  }
  const listed = await probe.distros().catch(() => null)
  const distros = listed ? distrosToAsk(listed, input.lastAnswered ?? null) : []
  const deadline = now() + input.timeoutMs
  // A distribution whose `docker` is there but does not answer: a real engine
  // that is stopped, or Docker Desktop's stub with its WSL integration off.
  // Either way it is no answer, so the next distribution is asked.
  let installed = exe !== null
  for (const distro of distros) {
    const left = deadline - now()
    if (left <= 0) {
      log(`Docker was not asked in ${distro}: the time for finding Docker on ${input.where} ran out.`)
      break
    }
    let status: DockerStatus
    try {
      status = (
        await probe.statusInDistro(distro, { image: input.image, context: input.context, where: input.where }, left)
      ).status
    } catch (error) {
      log(`Docker in ${distro} could not be asked: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    if (status.state === 'ready') {
      // A distribution's system and Homebrew are no place's: what to offer this PC is Windows's.
      const { os: _os, homebrew: _homebrew, ...rest } = status
      return { ...rest, wslDistro: distro }
    }
    if (status.state === 'not-running' || status.state === 'stopped') installed = true
  }
  if (await probe.dockerDesktopInstalled().catch(() => false))
    return {
      state: 'stopped',
      words: copy.main.environments.container.windowsDocker.dockerDesktopIsInstalled(input.where),
      imageReady: false,
      canStart: 'docker-desktop',
    }
  // not-copy: the status script's own lines, read back into the words that every place says.
  const status = parseDockerStatus(installed ? '@@docker not-running' : '@@docker missing', input.where)
  // The system is Windows's, so that a PC with no Docker at all is linked to Docker's installers.
  return { ...status, os: WINDOWS_OS }
}

/** How a Windows PC names its system in a place's status, as Node's `os.type()` does. */
// not-copy: a system's name that the row compares, which no person reads.
export const WINDOWS_OS = 'Windows_NT'
