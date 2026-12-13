import type { Readable, Writable } from 'node:stream'

import type { ContainerWork, DockerStatus, RepoCache } from '../../../shared/containers'
import type { AgentRecipe } from './container-agents'
import {
  BUILD_READY_MARKER,
  buildImageFromContextScript,
  buildImageScript,
  CARRY_READY_MARKER,
  carriedExtensionsScript,
  clearRepoCacheScript,
  cloneScript,
  dockerArchScript,
  dockerStatusScript,
  EXEC_READY_MARKER,
  execSessionScript,
  gitHubSignedInScript,
  installAgentScript,
  installColimaScript,
  parseDockerStatus,
  parseRepoCache,
  parseUnpushed,
  prepareLoginsScript,
  pullImageScript,
  removeCarriedExtensionsScript,
  removeContainerScript,
  repoCacheScript,
  runContainerScript,
  startColimaScript,
  stopContainerScript,
  unpushedScript,
  type CloneCache,
} from './container-scripts'
import { runOnHost, type HostResult, type HostRunner } from './docker-host'

// The steps that a container's host takes, behind one interface
// (docs/windows-containers-plan.md, section 4). Each step returns what its
// callers use, already parsed, so that a caller never sees how the step was
// taken. `shellDocker` takes each one with today's POSIX shell scripts
// (container-scripts.ts) over a `HostRunner`, which serves a Mac, Linux, SSH
// machines and Docker inside a WSL distribution.
//
// Most of the work for a container runs as a script inside a container, so a
// new step mostly goes there. A step that the host itself takes has to be
// written for every implementation of this interface.

/** How long a step may take. */
export type StepOptions = { timeoutMs: number }

/**
 * How a step that makes or changes something ended: done, or not, with the
 * last line that it printed on stderr and whether its time ran out.
 */
export type StepEnd = { ok: true } | { ok: false; timedOut: boolean; said: string }

/** What a pull of the published image did: `ok`, a recipe that is not this build's, or a failure; null when it said nothing. */
export type PullEnd = { pulled: 'ok' | 'mismatch' | 'failed' | null; timedOut: boolean; said: string }

/** What removing a container said (`yes`, `absent`, `not-ours`, `no-docker`, `failed`), or null when it said nothing. */
export type RemoveEnd = { removed: string | null; timedOut: boolean; said: string }

/** What stopping a container said (`yes`, `absent`, `not-ours`, `failed`), or null when it said nothing. */
export type StopEnd = { stopped: string | null; said: string }

/** What installing an agent into the agent cache said, or null when it said neither. */
export type AgentInstallEnd = { installed: 'installed' | 'present' | null; timedOut: boolean; said: string }

/**
 * What a clone did: the path that it made, or a folder that was already
 * there, else neither. `cacheFailed` is why the repository cache did not work
 * when it did not, and the clone then went direct ('' when it gave no reason).
 */
export type CloneEnd = {
  path: string | null
  exists: string | null
  cacheFailed: string | null
  timedOut: boolean
  said: string
}

/** What the repository cache holds, or null; `failed` when the step itself failed. */
export type RepoCacheEnd = { cache: RepoCache | null; failed: boolean; said: string }

/** What clearing the repository cache said (`yes`, `busy`, `failed`, `none`, `no-image`), or null when it said nothing. */
export type ClearEnd = { cleared: string | null; said: string }

/** What a look for unpushed work found, or null when it did not finish. */
export type UnpushedEnd = { work: Omit<ContainerWork, 'chats'> | null; said: string }

/** The extensions' folder that a carry unpacked into, or null when it did not. */
export type CarryEnd = { dir: string | null; said: string }

/** A container to start, with its volumes. */
export type RunContainerInput = {
  name: string
  image: string
  machineId: string
  context: string | null
  loginsVolume?: string
  reposVolume?: string
  agentsVolume?: string
}

/**
 * A container's exec channel, the connection that its Studio server's relay
 * speaks over: what is written to `stdin` reaches a shell inside the
 * container, which reads its script from there, and its `stdout` is that
 * shell's.
 */
export type ExecChannel = {
  stdin: Writable
  stdout: Readable
  stderr: Readable
  kill(): void
  once(event: 'close', listener: (code: number | null) => void): unknown
  once(event: 'error', listener: (error: Error) => void): unknown
}

/**
 * On a Windows PC, which Docker a step uses: Docker on Windows itself, driven
 * with `docker.exe`, or the one in the WSL distribution named. Null, or
 * nothing named, is the host's own.
 */
export type DockerEngine = { wslDistro?: string | null; dockerOnWindows?: boolean | null }

/** Every step that a container's host takes. */
export type DockerDriver = {
  /** Docker on the host in words, and whether `image` is there (under `context`, else the default). */
  status(input: { image: string; context: string | null; where: string }, options: StepOptions): Promise<StatusEnd>
  /** The architecture that Docker runs containers for, as Go names it (`amd64`, `arm64`); '' when it did not say. */
  arch(context: string | null, options: StepOptions): Promise<string>
  /** Pull the published image and keep it under the build's own tag when its recipe is this build's. */
  pull(
    input: { published: string; image: string; recipe: string; context: string | null },
    options: StepOptions,
  ): Promise<PullEnd>
  /** Build the image from its Dockerfile alone. */
  build(input: { image: string; dockerfile: string; context: string | null }, options: StepOptions): Promise<StepEnd>
  /** Build the image from a context: a gzipped tar that holds the Dockerfile and the server's files. */
  buildFromContext(
    input: { image: string; archive: Buffer; context: string | null },
    options: StepOptions,
  ): Promise<StepEnd>
  /** Make a container's volumes and start it. */
  run(input: RunContainerInput, options: StepOptions): Promise<StepEnd>
  /** Ready the host's logins volume in a container. */
  prepareLogins(name: string, context: string | null, options: StepOptions): Promise<StepEnd>
  /** The container's exec channel: started again if Docker stopped it, then a shell inside it. */
  execChannel(name: string, context: string | null): ExecChannel
  /** Stop a container, only when it is Studio's. */
  stop(name: string, context: string | null, options: StepOptions): Promise<StopEnd>
  /** Remove a container and its home volume, only when it is Studio's. */
  remove(name: string, context: string | null, options: StepOptions): Promise<RemoveEnd>
  /** Install an agent into the host's agent cache; `onInstalling` is told when the cache lacks it. */
  installAgent(
    input: { agent: AgentRecipe; image: string; context: string | null; volume?: string; network?: string | null },
    options: StepOptions & { onInstalling?: () => void },
  ): Promise<AgentInstallEnd>
  /** Clone a repository into a container, through the repository cache when one is given. */
  clone(
    input: { name: string; address: string; folder: string; context: string | null; cache: CloneCache | null },
    options: StepOptions,
  ): Promise<CloneEnd>
  /** What the host's repository cache holds. */
  repoCache(input: { volume?: string }, options: StepOptions): Promise<RepoCacheEnd>
  /** Clear the host's repository cache. */
  clearRepoCache(input: { volume?: string }, options: StepOptions): Promise<ClearEnd>
  /** Whether GitHub is signed in on the host's logins volume; null when that could not be read. */
  gitHubSignedIn(input: { loginsVolume?: string }, options: StepOptions): Promise<boolean | null>
  /** What exists only inside a container. */
  unpushed(name: string, context: string | null, options: StepOptions): Promise<UnpushedEnd>
  /** Start a Docker that is installed and stopped (Colima on a Mac). */
  startDocker(options: StepOptions): Promise<StepEnd>
  /** Install Docker where nothing is installed (Colima with Homebrew on a Mac). */
  installDocker(options: StepOptions): Promise<StepEnd>
  /** Unpack the desktop's extensions, a tar, into a new folder in a container whose server predates `extension-upload`. */
  carryExtensions(
    input: { name: string; archive: Buffer; context: string | null },
    options: StepOptions,
  ): Promise<CarryEnd>
  /** Remove the folder that `carryExtensions` unpacked into; true when it is gone. */
  removeCarriedExtensions(
    input: { name: string; dir: string; context: string | null },
    options: StepOptions,
  ): Promise<boolean>
}

/** Docker's status, and the last line that the check printed on stderr, for the log. */
export type StatusEnd = { status: DockerStatus; said: string }

/** The last line of a step's stderr that holds anything, trimmed. */
export function lastLine(result: Pick<HostResult, 'stderr'>): string {
  return (
    result.stderr
      .trim()
      .split('\n')
      .filter((line) => line.trim())
      .pop()
      ?.trim() ?? ''
  )
}

/** How a step ended, from its exit code: a code of null is a step whose time ran out. */
export function stepEnd(result: HostResult): StepEnd {
  return result.code === 0 ? { ok: true } : { ok: false, timedOut: result.code === null, said: lastLine(result) }
}

/** What `removeContainerScript` printed. */
export function parseRemoval(result: HostResult): RemoveEnd {
  return {
    removed: /^@@removed (\S+)/mu.exec(result.stdout)?.[1] ?? null,
    timedOut: result.code === null,
    said: lastLine(result),
  }
}

/** What `cloneScript` printed. */
export function parseClone(result: HostResult): CloneEnd {
  const cacheFailed = /^@@cache failed ?(.*)$/mu.exec(result.stdout)
  return {
    path: /^@@clone ok (\S+)$/mu.exec(result.stdout)?.[1] ?? null,
    exists: /^@@clone exists (\S+)$/mu.exec(result.stdout)?.[1] ?? null,
    cacheFailed: cacheFailed ? (cacheFailed[1] ?? '') : null,
    timedOut: result.code === null,
    said: lastLine(result),
  }
}

/** What `installAgentScript` printed. */
export function parseAgentInstall(result: HostResult): AgentInstallEnd {
  const installed = /^@@agent (installed|present)$/mu.exec(result.stdout)?.[1]
  return {
    installed: installed === 'installed' || installed === 'present' ? installed : null,
    timedOut: result.code === null,
    said: lastLine(result),
  }
}

/** The line that an agent's install prints once it has found that the cache lacks the agent. */
// not-copy: a line that the install script prints and that this code compares, which no person reads.
export const AGENT_INSTALLING_LINE = '@@agent installing'

/**
 * Every step with today's shell scripts, run on the host by `run`.
 * `interactive` lets an SSH machine ask the person through Studio's dialogs.
 */
export function shellDocker(run: HostRunner, options: { interactive?: boolean } = {}): DockerDriver {
  const interactive = options.interactive ?? false
  const on = (
    script: string,
    step: StepOptions & { input?: Buffer; holdUntil?: string; onLine?: (line: string) => void },
  ): Promise<HostResult> => runOnHost(run, script, { ...step, interactive })
  return {
    async status(input, step) {
      const result = await on(dockerStatusScript(input.image, input.context), step)
      return { status: parseDockerStatus(result.stdout, input.where), said: lastLine(result) }
    },
    async arch(context, step) {
      const result = await on(dockerArchScript(context), step)
      return /^@@arch (\S*)$/mu.exec(result.stdout)?.[1] ?? ''
    },
    async pull(input, step) {
      const result = await on(pullImageScript(input), step)
      const pulled = /^@@pull (ok|mismatch|failed)$/mu.exec(result.stdout)?.[1]
      return {
        pulled: pulled === 'ok' || pulled === 'mismatch' || pulled === 'failed' ? pulled : null,
        timedOut: result.code === null,
        said: lastLine(result),
      }
    },
    async build(input, step) {
      return stepEnd(await on(buildImageScript(input.image, input.dockerfile, input.context), step))
    },
    async buildFromContext(input, step) {
      return stepEnd(
        await on(buildImageFromContextScript(input.image, input.context), {
          ...step,
          input: input.archive,
          holdUntil: BUILD_READY_MARKER,
        }),
      )
    },
    async run(input, step) {
      return stepEnd(await on(runContainerScript(input), step))
    },
    async prepareLogins(name, context, step) {
      return stepEnd(await on(prepareLoginsScript(name, context), step))
    },
    execChannel(name, context) {
      return run(execSessionScript(name, { context }), { interactive, holdUntil: EXEC_READY_MARKER })
    },
    async stop(name, context, step) {
      const result = await on(stopContainerScript(name, context), step)
      return { stopped: /^@@stopped (\S+)/mu.exec(result.stdout)?.[1] ?? null, said: lastLine(result) }
    },
    async remove(name, context, step) {
      return parseRemoval(await on(removeContainerScript(name, context), step))
    },
    async installAgent(input, step) {
      const { onInstalling, ...rest } = step
      const result = await on(installAgentScript(input), {
        ...rest,
        onLine: (line) => {
          if (line === AGENT_INSTALLING_LINE) onInstalling?.()
        },
      })
      return parseAgentInstall(result)
    },
    async clone(input, step) {
      return parseClone(await on(cloneScript(input), step))
    },
    async repoCache(input, step) {
      const result = await on(repoCacheScript(input), step)
      return { cache: parseRepoCache(result.stdout), failed: result.code !== 0, said: lastLine(result) }
    },
    async clearRepoCache(input, step) {
      const result = await on(clearRepoCacheScript(input), step)
      return { cleared: /^@@cleared (\S+)/mu.exec(result.stdout)?.[1] ?? null, said: lastLine(result) }
    },
    async gitHubSignedIn(input, step) {
      const result = await on(gitHubSignedInScript(input), step)
      const said = /^@@github (yes|no)$/mu.exec(result.stdout)?.[1]
      return said ? said === 'yes' : null
    },
    async unpushed(name, context, step) {
      const result = await on(unpushedScript(name, context), step)
      return { work: parseUnpushed(result.stdout), said: lastLine(result) }
    },
    async startDocker(step) {
      return stepEnd(await on(startColimaScript(), step))
    },
    async installDocker(step) {
      return stepEnd(await on(installColimaScript(), step))
    },
    async carryExtensions(input, step) {
      const result = await on(carriedExtensionsScript(input.name, input.context), {
        ...step,
        input: input.archive,
        holdUntil: CARRY_READY_MARKER,
      })
      const dir = /^@@carried (\S+)$/mu.exec(result.stdout)?.[1] ?? null
      return { dir: result.code === 0 ? dir : null, said: lastLine(result) }
    },
    async removeCarriedExtensions(input, step) {
      const result = await on(removeCarriedExtensionsScript(input.name, input.dir, input.context), step)
      return result.code === 0
    },
  }
}
