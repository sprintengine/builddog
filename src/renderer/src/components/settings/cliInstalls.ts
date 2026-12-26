import { useSyncExternalStore } from 'react'

import type {
  CliDetectResult,
  CliInstallMethodInfo,
  CliInstallProblem,
  CliInstallResult,
} from '../../../../shared/electron-api'
import { copy } from '../../../../shared/copy'
import { emptyExecutionHostSettings, isWslHostId, LOCAL_HOST_ID } from '../../../../shared/execution-host'
import type { ExecutionHostId } from '../../../../shared/execution-host'
import { agentSettingsApi } from '../../studio/agentSettings'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { plainReason } from '../../utils/reportFailure'
import { cliRuntimeOnMachine } from '../workspace/newWorkspace/cliRuntimeOptions'

// The installs of agent CLIs that this window started, one for each CLI on each
// machine: first-run setup, the first-run card and Settings ▸ Agents all start
// one here and draw it from here (CliInstall.tsx).
//
// An install is held here rather than in the row that started it, because the
// row goes away: setup moves to its next step, and Settings closes. The install
// goes on in the server, its output is still followed, and what it found is
// kept, whichever screen shows then. Coming back shows it where it has got to.

const words = copy.settings.cliInstall

/** An installer as a sentence names it, with the command that it runs. */
export type CliInstaller = { id: string; name: string; command: string }

/** Why an install failed: what the server read, or one of this window's own reasons. */
export type CliInstallWhy = CliInstallProblem | 'no_installer' | 'could_not_look' | 'no_answer'

export type CliInstallRun =
  | {
      status: 'installing'
      /** Null for the moment that it takes to look the installers up. */
      installer: CliInstaller | null
      /** Said when the recommended installer cannot run here and another one took its place. */
      insteadOf: string | null
      log: string
      startedAt: number
      lastOutputAt: number
      stopping: boolean
    }
  | { status: 'installed'; version: string | null; finishedAt: number; signedIn: boolean }
  | {
      status: 'failed'
      why: CliInstallWhy
      /** The sentence to say instead of the one for `why`, where something said more. */
      detail: string | null
      installer: CliInstaller | null
      /** The other installers that can run here, the recommended one first. */
      others: CliInstaller[]
      log: string
    }

/** How often a running install's output reaches the screen. A package manager can print hundreds of lines a second. */
const OUTPUT_FLUSH_MS = 150

/** How a sentence names an installer: by what it is, without the notes that its own label carries in brackets. */
export function installerName(method: Pick<CliInstallMethodInfo, 'id' | 'label'>): string {
  return words.installers[method.id] ?? method.label.replace(/\s*\([^)]*\)\s*$/u, '')
}

const installerOf = (method: CliInstallMethodInfo): CliInstaller => ({
  id: method.id,
  name: installerName(method),
  command: method.commandPreview,
})

/** The installer to use when nobody picked one: the recommended one that can run, else any that can. */
export function preferredMethod(methods: readonly CliInstallMethodInfo[]): CliInstallMethodInfo | null {
  const able = methods.filter((method) => method.available)
  return able.find((method) => method.recommended) ?? able[0] ?? null
}

/** What a look for a CLI found, and why it could not look when it could not. */
export type CliInstallCheck =
  { found: 'installed' | 'nothing' | 'does_not_start' } | { found: 'could_not_look'; reason: unknown }

type CliInstallsDeps = {
  methods(cli: string, hostId: ExecutionHostId): Promise<CliInstallMethodInfo[]>
  install(cli: string, methodId: string, hostId: ExecutionHostId): Promise<CliInstallResult>
  cancel(cli: string, hostId: ExecutionHostId): Promise<void>
  /** Look for it as an install does when it ends. */
  detect(cli: string, hostId: ExecutionHostId): Promise<CliDetectResult>
  follow(cli: string, hostId: ExecutionHostId, onChunk: (chunk: string) => void): () => void
  /** Keep what an install found: the path it put the CLI at, and the fresh availability. */
  installed(cli: string, hostId: ExecutionHostId, result: Pick<CliInstallResult, 'resolvedPath'>): void
}

export type CliInstalls = ReturnType<typeof createCliInstalls>

/** The installs of one window, and the ways to start, stop and steer one. Exported for its tests. */
export function createCliInstalls(deps: CliInstallsDeps) {
  const runs = new Map<string, CliInstallRun>()
  const chosen = new Map<string, string>()
  const stopAsked = new Set<string>()
  const listeners = new Set<() => void>()
  let version = 0

  const keyOf = (cli: string, hostId: ExecutionHostId) => `${hostId}\0${cli}`
  const changed = () => {
    version += 1
    for (const listener of listeners) listener()
  }
  const put = (key: string, run: CliInstallRun | null) => {
    if (run) runs.set(key, run)
    else runs.delete(key)
    changed()
  }

  /**
   * Install a CLI: with `methodId`, else the installer that the person chose,
   * else the recommended one that can run here. A second press while one runs
   * does nothing.
   */
  async function install(cli: string, options: { hostId?: ExecutionHostId; methodId?: string } = {}): Promise<void> {
    const hostId = options.hostId ?? LOCAL_HOST_ID
    const key = keyOf(cli, hostId)
    if (runs.get(key)?.status === 'installing') return
    stopAsked.delete(key)
    const now = Date.now()
    let running: Extract<CliInstallRun, { status: 'installing' }> = {
      status: 'installing',
      installer: null,
      insteadOf: null,
      log: '',
      startedAt: now,
      lastOutputAt: now,
      stopping: false,
    }
    put(key, running)

    let installer: CliInstaller | null = null
    let others: CliInstaller[] = []
    const fail = (why: CliInstallWhy, detail: string | null, log = '') =>
      put(key, { status: 'failed', why, detail, installer, others, log })
    let pending = ''
    let timer: ReturnType<typeof setTimeout> | null = null
    const flush = () => {
      if (timer) clearTimeout(timer)
      timer = null
      if (!pending) return
      const log = running.log + pending
      pending = ''
      // `stopping` is set on the entry itself, so it is read back from there.
      running = { ...(runs.get(key) as typeof running), log, lastOutputAt: Date.now() }
      put(key, running)
    }
    let unfollow = () => {}
    let started = false
    try {
      const methods = await deps.methods(cli, hostId)
      if (stopAsked.has(key)) return put(key, null)
      const wanted = methods.find((method) => method.recommended) ?? methods[0]
      const asked = methods.find((method) => method.id === (options.methodId ?? chosen.get(key)) && method.available)
      const method = asked ?? preferredMethod(methods)
      if (!wanted) return fail('no_installer', null)
      if (!method) {
        installer = installerOf(wanted)
        return fail('missing_tool', wanted.needs ? words.needsTool(sentenceCase(installer.name), wanted.needs) : null)
      }
      installer = installerOf(method)
      others = methods
        .filter((each) => each.available && each.id !== method.id)
        .sort((a, b) => Number(b.recommended) - Number(a.recommended))
        .map(installerOf)
      running = {
        ...running,
        installer,
        insteadOf:
          asked || wanted.available ? null : words.insteadOf(installerName(wanted), wanted.needs, installer.name),
      }
      put(key, running)
      unfollow = deps.follow(cli, hostId, (chunk) => {
        pending += chunk
        timer ??= setTimeout(flush, OUTPUT_FLUSH_MS)
      })
      started = true
      const result = await deps.install(cli, method.id, hostId)
      flush()
      if (result.cancelled) return put(key, null)
      if (!result.installed) {
        // An install that another window started and this one joined has its whole output in the answer.
        return fail(result.problem ?? 'failed', result.problem ? null : result.error, result.log || running.log)
      }
      deps.installed(cli, hostId, result)
      put(key, { status: 'installed', version: result.version, finishedAt: Date.now(), signedIn: false })
    } catch (error) {
      flush()
      if (started) fail('no_answer', null, running.log)
      else fail('could_not_look', words.couldNotLook(plainReason(words.couldNotLook('').trim(), error)))
    } finally {
      unfollow()
      if (timer) clearTimeout(timer)
      stopAsked.delete(key)
    }
  }

  return {
    install,
    /** Stop a running install. Its row goes back to Install once the server says that it has ended. */
    async cancel(cli: string, hostId: ExecutionHostId = LOCAL_HOST_ID): Promise<void> {
      const key = keyOf(cli, hostId)
      const run = runs.get(key)
      if (run?.status !== 'installing' || run.stopping) return
      stopAsked.add(key)
      put(key, { ...run, stopping: true })
      try {
        await deps.cancel(cli, hostId)
      } catch {
        // The install goes on, so the row offers Cancel again.
        const still = runs.get(key)
        if (still?.status === 'installing') put(key, { ...still, stopping: false })
      }
    },
    /** Look for a CLI again, for a person who ran the command themselves. */
    async check(cli: string, hostId: ExecutionHostId = LOCAL_HOST_ID): Promise<CliInstallCheck> {
      const key = keyOf(cli, hostId)
      let result: CliDetectResult
      try {
        result = await deps.detect(cli, hostId)
      } catch (error) {
        return { found: 'could_not_look', reason: error }
      }
      const run = runs.get(key)
      if (result.doesNotStart) {
        // It may have failed for another reason before the person installed it themselves.
        if (run?.status === 'failed') put(key, { ...run, why: 'does_not_start', detail: null })
        return { found: 'does_not_start' }
      }
      if (!result.installed) {
        return result.error ? { found: 'could_not_look', reason: result.error } : { found: 'nothing' }
      }
      if (run?.status !== 'installing') {
        deps.installed(cli, hostId, result)
        put(key, { status: 'installed', version: result.version, finishedAt: Date.now(), signedIn: false })
      }
      return { found: 'installed' }
    },
    /** Remember that the person signed in to a CLI that was just installed, for when its row is drawn again. */
    signedIn(cli: string, hostId: ExecutionHostId = LOCAL_HOST_ID): void {
      const key = keyOf(cli, hostId)
      const run = runs.get(key)
      if (run?.status === 'installed') put(key, { ...run, signedIn: true })
    },
    /** Use this installer the next time that the CLI is installed on that machine. */
    choose(cli: string, methodId: string, hostId: ExecutionHostId = LOCAL_HOST_ID): void {
      chosen.set(keyOf(cli, hostId), methodId)
      changed()
    },
    chosen: (cli: string, hostId: ExecutionHostId = LOCAL_HOST_ID): string | null =>
      chosen.get(keyOf(cli, hostId)) ?? null,
    methods: deps.methods,
    /** Forget how an install ended. One that runs is kept. */
    forget(cli: string, hostId: ExecutionHostId = LOCAL_HOST_ID): void {
      const key = keyOf(cli, hostId)
      if (runs.has(key) && runs.get(key)?.status !== 'installing') put(key, null)
    },
    get: (cli: string, hostId: ExecutionHostId = LOCAL_HOST_ID): CliInstallRun | undefined =>
      runs.get(keyOf(cli, hostId)),
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version,
  }
}

/** An installer's name at the start of a sentence. `npm` keeps its own small letter. */
export function sentenceCase(name: string): string {
  return name.startsWith('the ') ? `T${name.slice(1)}` : name
}

const runtimeOn = (cli: string, hostId: ExecutionHostId) =>
  cliRuntimeOnMachine(cli, hostId, useWorkspaceStore.getState().appSettings)

export const cliInstalls = createCliInstalls({
  methods: (cli, hostId) => agentSettingsApi.cliInstallMethods(cli, runtimeOn(cli, hostId)),
  install: (cli, methodId, hostId) => agentSettingsApi.cliInstall({ cli, methodId }, runtimeOn(cli, hostId)),
  cancel: (cli, hostId) => agentSettingsApi.cliCancelInstall(cli, runtimeOn(cli, hostId)),
  detect: (cli, hostId) => agentSettingsApi.cliDetectAfterInstall(cli, runtimeOn(cli, hostId)),
  follow: (cli, hostId, onChunk) => agentSettingsApi.onCliInstallOutput(cli, onChunk, hostId),
  installed: (cli, hostId, result) => {
    const store = useWorkspaceStore.getState()
    // An install that put the CLI somewhere is remembered there, unless a
    // command was set by hand: the folder is not always on the person's PATH.
    const keep = result.resolvedPath && !runtimeOn(cli, hostId).command ? result.resolvedPath : null
    if (isWslHostId(hostId)) {
      const own = store.appSettings.hosts?.[hostId] ?? emptyExecutionHostSettings()
      if (keep) store.setHostSettings(hostId, { ...own, cliCommands: { ...own.cliCommands, [cli]: keep } })
      return
    }
    if (keep) store.setCliRuntime(cli, { command: keep })
    void store.refreshPluginCatalog()
    // Main recorded what the install found for this CLI, so this read shows it
    // on its row and in the pickers without probing every other CLI again.
    void store.refreshCliAvailability({ cliRuntimes: useWorkspaceStore.getState().appSettings.cliRuntimes })
  },
})

/** Every install that this window started, redrawn as one moves. */
export function useCliInstalls(): CliInstalls {
  useSyncExternalStore(cliInstalls.subscribe, cliInstalls.version, cliInstalls.version)
  return cliInstalls
}
