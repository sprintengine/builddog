import { machinePolicy } from '../../server/policy/machine-policy'
import type { ExtensionLoadedApproval } from '../../server/extensions/extension-plan'
import type { ExtensionMcpToolContribution } from '../../../packages/extension-sdk/src/extension-manifest'
import type {
  CapabilityManifest,
  ModuleEnablementOverrides,
  ModuleFileDigests,
  ModuleResolutionErrorCode,
} from '../../shared/modules/manifest'
import { sanitizeNotificationText } from '../../shared/modules/notifications'
import { resolveModuleEnablement } from '../../shared/modules/resolve'
import { createMainKernel, type MainHost, type MainKernel, type MainKernelOptions } from './main-host'
import { errorMessage } from '../../shared/errors'
import { copy } from '../../shared/copy'

export type CapabilityModule = {
  manifest: CapabilityManifest
  /**
   * Wire the module's services, IPC, sidecars, and lifecycle into the host. A
   * returned promise is awaited (bounded; see REGISTER_MAIN_TIMEOUT_MS) before
   * the app runs startup hooks.
   */
  registerMain?: (host: MainHost) => void | Promise<void>
}

export type MainModuleLoadError = {
  id: string
  message: string
}

export type MainModuleLoadReport = {
  loaded: string[]
  manifestOnly: string[]
  disabled: string[]
  errors: MainModuleLoadError[]
}

type MainModuleLiveUpdateReport = {
  loaded: string[]
  disabled: string[]
  errors: MainModuleLoadError[]
}

type MainModuleLiveUpdateOptions = {
  /** Modules whose tracked main-process registrations can be changed without restart. */
  liveModuleIds: readonly string[]
}

export type LoadMainModulesResult = {
  report: MainModuleLoadReport
  kernel: MainKernel
  /**
   * Settles once every asynchronous `registerMain` has resolved, failed, or
   * timed out. A failure unregisters that module and lands in
   * `report.errors`, so read the report after this. Never rejects.
   */
  ready: Promise<void>
  /** Whether a module runs here now: its main half loaded, or its manifest alone. */
  isRunning(moduleId: string): boolean
  applyEnablement(
    overrides: ModuleEnablementOverrides,
    options: MainModuleLiveUpdateOptions,
  ): Promise<MainModuleLiveUpdateReport>
  /**
   * Load these modules again, or for the first time, and let go of `removed`:
   * an extension whose files, approval or folder changed while Studio runs (a
   * save in a development folder, an install, an approval). Each one's main
   * half is unregistered (its worker stops, its tools and methods leave) and
   * registered again from its new `CapabilityModule`, where it is enabled and
   * eligible. The maps the kernel reads (roots, files, tools, approvals,
   * ineligible) are the caller's, already updated in place.
   */
  replaceModules(
    update: { modules: readonly CapabilityModule[]; removed: readonly string[] },
    overrides: ModuleEnablementOverrides,
  ): Promise<MainModuleLiveUpdateReport>
}

// How long an asynchronous registerMain may take before its module is dropped.
// Startup waits on it, so one hung module must not hold the app's boot.
export const REGISTER_MAIN_TIMEOUT_MS = 10_000

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

// The returned promise of a registerMain, raced against the timeout. The
// timer is cleared on settle so a quick module leaves nothing behind.
async function settleRegistration(id: string, pending: PromiseLike<unknown>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(copy.main.moduleHost.loadModules.extensionDidNotFinishStarting(id, timeoutMs / 1000))),
      timeoutMs,
    )
  })
  try {
    await Promise.race([pending, timeout])
  } finally {
    clearTimeout(timer)
  }
}

// The organisation whose managed policy blocks an extension, which the reason names.
function policyOrganization(): { organization?: string } {
  const organization = machinePolicy()?.organization
  return organization ? { organization } : {}
}

/** What the loader hands the kernel as it is; the rest of the kernel's options it resolves from the modules. */
type KernelPassThrough = Pick<
  MainKernelOptions,
  | 'deliverModuleEvent'
  | 'deliverModuleNotification'
  | 'now'
  | 'skillRegistry'
  | 'coreMcpToolNames'
  | 'frameFileExclusions'
  | 'frameEditorSaveHooks'
  | 'resolveFrameGrant'
  | 'openExtensionPanel'
  | 'panelOpenBudgets'
  | 'hiddenPages'
  | 'publishDoorNav'
>

type LoadMainModulesOptions = KernelPassThrough & {
  modules: CapabilityModule[]
  overrides?: ModuleEnablementOverrides
  provideServices?: (host: MainHost) => void
  /**
   * Modules that must not load regardless of enablement, keyed by id to the
   * reason. The approval gate for extensions: every installed extension that
   * may not run (`'unapproved'` / `'invalid_signature'`) is passed here so its
   * `registerMain` never runs. Bundled modules never appear here.
   */
  ineligible?: Record<string, ModuleResolutionErrorCode>
  /** Pre-resolution launch errors from module discovery/validation. */
  launchErrors?: MainModuleLoadError[]
  /**
   * Root directory per module id, for containment-checking the files a module
   * names. Third-party modules have one (their install folder); bundled
   * modules do not appear here.
   */
  moduleRoots?: Record<string, string>
  /** Async registerMain bound override, for tests. */
  registerTimeoutMs?: number
  /** Verified file digests per third-party module id, for `MainHost.getAssetPath`. */
  moduleVerifiedFiles?: Record<string, ModuleFileDigests>
  /** The MCP tools each installed extension declares (`contributes.mcpTools`). */
  moduleMcpTools?: Record<string, readonly ExtensionMcpToolContribution[]>
  /** What each extension that runs was approved for, as loaded (server/extensions/extension-plan.ts). */
  extensionApprovals?: Record<string, ExtensionLoadedApproval>
  /**
   * The person's approvals as they stand now, read at each host call: an
   * extension whose approval is gone (uninstalled) is refused
   * `approval_required`, and one holds only what both what it was loaded with
   * and its approval now cover. An update that kept the approval (its files
   * changed, its access did not grow) leaves the running version as it was.
   * Absent (tests), what was loaded stands.
   */
  currentApprovals?: () => ReadonlyMap<string, { access: { permissions: readonly string[] } }>
  /** Handed the kernel as soon as it exists, before any module registers (the workers bind to it). */
  onKernel?: (kernel: MainKernel) => void
}

// Resolve enablement, then register each enabled module through the kernel in
// dependency-safe order. A module whose `registerMain` throws is recorded as an
// error and skipped — one bad module must not abort the rest of startup.
//
// `provideServices` runs first (on a synthetic host) so the host's existing
// services — terminal runtime, token stores — are available for modules to
// requireService before any module registers.
export function loadMainModules(options: LoadMainModulesOptions): LoadMainModulesResult {
  const { overrides = {}, provideServices, ineligible, launchErrors = [] } = options
  // Changed in place by `replaceModules`.
  const modules = [...options.modules]
  const registerTimeoutMs = options.registerTimeoutMs ?? REGISTER_MAIN_TIMEOUT_MS
  const byId = new Map(modules.map((module) => [module.manifest.id, module]))
  const resolve = (nextOverrides: ModuleEnablementOverrides) =>
    resolveModuleEnablement(
      modules.map((module) => module.manifest),
      nextOverrides,
      { ineligible, ...policyOrganization() },
    )
  const resolution = resolve(overrides)

  const activeMainModules = new Set<string>()
  const activeManifestOnlyModules = new Set<string>()
  // An extension with surfaces only still runs: it calls the host from its frames.
  const isRunning = (moduleId: string): boolean =>
    activeMainModules.has(moduleId) || activeManifestOnlyModules.has(moduleId)

  const kernel = createMainKernel({
    ...options,
    resolveModuleManifest: (moduleId) => byId.get(moduleId)?.manifest,
    // A module that runs and declares no such method is told apart from one not running.
    isModuleActive: (moduleId) => activeMainModules.has(moduleId),
    isModulePresent: isRunning,
    resolveModuleRoot: (moduleId) => options.moduleRoots?.[moduleId],
    resolveModuleVerifiedFiles: (moduleId) => options.moduleVerifiedFiles?.[moduleId],
    resolveDeclaredMcpTools: (moduleId) => options.moduleMcpTools?.[moduleId],
    resolveExtensionGrant: (moduleId) => {
      // Without the loader's record (tests), an extension holds what its manifest asks.
      if (!options.extensionApprovals) return byId.get(moduleId)?.manifest.permissions ?? []
      const loadedAs = options.extensionApprovals[moduleId]
      if (!loadedAs) return null
      if (!loadedAs.approved || !options.currentApprovals) return loadedAs.permissions
      const now = options.currentApprovals().get(moduleId)
      if (!now) return null
      return loadedAs.permissions.filter((permission) => now.access.permissions.includes(permission))
    },
  })
  options.onKernel?.(kernel)
  const hostScope = kernel.hostFor('@host')
  provideServices?.(hostScope)
  const errors: MainModuleLoadError[] = launchErrors.concat(
    resolution.errors.map((error) => ({
      id: error.id,
      message: error.message,
    })),
  )
  const pendingRegistrations: Promise<void>[] = []

  // Blocked or failed third-party modules graduate from log lines to
  // user-visible status: every load error attributable to an installed
  // third-party module becomes an error notification under that module's
  // identity. Manifest-rejection launch errors are keyed by file path, not
  // module id, so they stay out (no identity to stamp, and the path would
  // leak the install location). Bundled-module failures remain log-only.
  const notifyLoadError = (loadError: MainModuleLoadError): void => {
    if (byId.get(loadError.id)?.manifest.source !== 'third-party') return
    kernel.emitNotification(loadError.id, {
      severity: 'error',
      title: copy.main.moduleHost.loadModules.extensionFailedToLoad(loadError.id),
      body: sanitizeNotificationText(loadError.message, copy.main.moduleHost.loadModules.moduleStartupFailed),
    })
  }

  // A registerMain that fails once it has begun takes back whatever it had
  // already registered, exactly as a module that never loaded.
  const dropFailed = async (id: string, err: unknown): Promise<MainModuleLoadError> => {
    await kernel.unregisterModule(id)
    activeMainModules.delete(id)
    const loadError = { id, message: errorMessage(err) }
    notifyLoadError(loadError)
    return loadError
  }

  // Load modules while the app runs, in the order given, skipping those that run
  // already; answers what failed, each unregistered again.
  const loadLive = async (ids: readonly string[]): Promise<MainModuleLoadError[]> => {
    const failed: MainModuleLoadError[] = []
    for (const id of ids) {
      const module = byId.get(id)
      if (!module || isRunning(id)) continue
      if (!module.registerMain) {
        activeManifestOnlyModules.add(id)
        continue
      }
      try {
        const registered = module.registerMain(kernel.hostFor(id))
        if (isThenable(registered)) await settleRegistration(id, registered, registerTimeoutMs)
        activeMainModules.add(id)
        if (kernel.isStarted()) await kernel.runStartupForModule(id)
      } catch (err) {
        failed.push(await dropFailed(id, err))
      }
    }
    return failed
  }

  // The app's own modules first, in dependency order, then every installed
  // extension: an extension's activate may resolve any service the app's
  // modules provide, and declares no dependencies to order it after them.
  const appFirst = [
    ...resolution.order.filter((id) => byId.get(id)?.manifest.source !== 'third-party'),
    ...resolution.order.filter((id) => byId.get(id)?.manifest.source === 'third-party'),
  ]
  for (const id of appFirst) {
    const module = byId.get(id)
    if (!module) continue
    if (!module.registerMain) {
      activeManifestOnlyModules.add(id)
      continue
    }
    try {
      const registered = module.registerMain(kernel.hostFor(id))
      activeMainModules.add(id)
      if (isThenable(registered)) {
        pendingRegistrations.push(
          settleRegistration(id, registered, registerTimeoutMs).catch(async (err) => {
            errors.push(await dropFailed(id, err))
          }),
        )
      }
    } catch (err) {
      errors.push({ id, message: errorMessage(err) })
    }
  }

  for (const loadError of errors) notifyLoadError(loadError)

  return {
    report: {
      // Read live: an async registerMain can fail after this returns, and a module can be switched since.
      get loaded() {
        return [...activeMainModules]
      },
      get manifestOnly() {
        return [...activeManifestOnlyModules]
      },
      disabled: resolution.disabled,
      errors,
    },
    kernel,
    ready: Promise.all(pendingRegistrations).then(() => undefined),
    isRunning,
    async applyEnablement(
      nextOverrides: ModuleEnablementOverrides,
      liveOptions: MainModuleLiveUpdateOptions,
    ): Promise<MainModuleLiveUpdateReport> {
      const liveModuleIds = new Set(liveOptions.liveModuleIds)
      const liveErrors: MainModuleLoadError[] = []
      const nextResolution = resolve(nextOverrides)
      const nextEnabled = new Set(nextResolution.order)

      for (const error of nextResolution.errors) {
        if (liveModuleIds.has(error.id)) liveErrors.push({ id: error.id, message: error.message })
      }

      const currentLiveOrder = modules.map((module) => module.manifest.id).filter((id) => liveModuleIds.has(id))
      for (const id of [...currentLiveOrder].reverse()) {
        if (!activeMainModules.has(id) || nextEnabled.has(id)) continue
        await kernel.unregisterModule(id)
        activeMainModules.delete(id)
      }
      for (const id of [...activeManifestOnlyModules]) {
        if (!liveModuleIds.has(id) || nextEnabled.has(id)) continue
        activeManifestOnlyModules.delete(id)
      }

      liveErrors.push(...(await loadLive(nextResolution.order.filter((id) => liveModuleIds.has(id)))))

      return {
        loaded: [...activeMainModules].filter((id) => liveModuleIds.has(id)).sort(),
        disabled: [...liveModuleIds].filter((id) => !nextEnabled.has(id)).sort(),
        errors: liveErrors,
      }
    },
    async replaceModules(update, nextOverrides): Promise<MainModuleLiveUpdateReport> {
      const touched = new Set([...update.removed, ...update.modules.map((module) => module.manifest.id)])
      // Taken down first, the newest last loaded first.
      for (const id of [...touched].reverse()) {
        if (activeMainModules.has(id)) {
          await kernel.unregisterModule(id)
          activeMainModules.delete(id)
        }
        activeManifestOnlyModules.delete(id)
      }
      for (const id of update.removed) {
        const at = modules.findIndex((module) => module.manifest.id === id)
        if (at >= 0) modules.splice(at, 1)
        byId.delete(id)
      }
      for (const module of update.modules) {
        const at = modules.findIndex((candidate) => candidate.manifest.id === module.manifest.id)
        if (at >= 0) modules[at] = module
        else modules.push(module)
        byId.set(module.manifest.id, module)
      }
      const nextResolution = resolve(nextOverrides)
      const liveErrors = await loadLive(nextResolution.order.filter((id) => touched.has(id)))
      // What failed before and loads now is no longer an error.
      for (const id of touched) {
        for (let at = errors.length - 1; at >= 0; at -= 1) if (errors[at]!.id === id) errors.splice(at, 1)
      }
      errors.push(...liveErrors)
      return {
        loaded: [...touched].filter((id) => activeMainModules.has(id)).sort(),
        disabled: [...touched].filter((id) => !nextResolution.order.includes(id)).sort(),
        errors: liveErrors,
      }
    },
  }
}
