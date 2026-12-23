import { policyBlocksInstalled } from './extension-policy'
import { catalogueNotification } from './catalogue/extension-catalogue'
import { fetchCatalogueBytes, fetchCatalogueJson, type PublicFileReader } from './catalogue/catalogue-fetch'
import { GitHubTokenStore } from '../../main/github-token-store'
import { readModuleOverridesSync } from '../../main/module-host/enablement-store'
import { loadMainModules, type LoadMainModulesResult } from '../../main/module-host/load-modules'
import { gateExtensionHostCall } from '../../main/module-host/extension-host-gate'
import type { McpToolContribution } from '../../main/module-host/main-host'
import { ModuleSecretsServiceToken, ScheduledAgentsServiceToken } from '../../main/module-host/service-tokens'
import { AGENT_RUNTIME_MANIFEST, createAgentRuntimeModule } from '../../main/modules/agent-runtime-module'
import { modulePermissionsNow } from './module-permissions-now'
import { createModuleLifecycle, liveModuleIds } from '../../main/modules/module-lifecycle'
import { openExtensionPanel } from '../../main/modules/extension-panel-open'
import { extensionHostService } from '../../../packages/extension-sdk/src/services'
import type { PanelOpenBudgets } from '../../../packages/extension-sdk/src/panels'
import type { ExtensionOpener } from '../../shared/extension-open'
import type { ExtensionRunView } from '../../main/modules/third-party-module-view'
import { scheduledAgentsSwitchModule } from '../../main/modules/scheduled-agents-switch'
import {
  frameStandingOf,
  installedStandingOf,
  planInstalledExtensions,
  type InstalledExtensionsPlan,
} from './extension-plan'
import { createSpeechService } from '../speech/speech-service'
import { createExtensionSpeechSource, speechMethodOwner } from '../speech/extension-speech-source'
import { createExtensionUsageLimits } from '../usage-limits/extension-usage-limits'
import { usageLimitsStore } from '../../main/usage-limits/store'
import { createExtensionDiscovery } from './extension-discovery'
import { createExtensionReloader, type ExtensionReloader } from './extension-reload'
import { watchDevFolders } from './dev/dev-folder-watch'
import type { ExtensionDevBackend } from '../../main/automation/extension-dev-tools'
import type { ExtensionHookPoint } from '../../../packages/extension-sdk/src/hooks'
import { readDevFoldersSync } from '../../main/modules/extension-dev-folders'
import { flushWorkerLogs } from './workers/worker-log'
import { createExtensionWorkers } from './workers/worker-manager'
import { resolveExtensionSdkRoot, resolveWorkerEntryPath } from './workers/worker-process'
import { join } from 'node:path'
import { createExtensionApprovalReader } from '../../main/modules/extension-approvals'
import { createExtensionFrameGrant } from '../../main/modules/extension-frame-grant'
import { editorSaveDecision } from './hooks/extension-hooks'
import { watchUserModuleRoot } from '../../main/modules/user-module-watch'
import type { ScheduledAgentsService } from '../../main/scheduled-agents/service'
import { createStudioModuleHub, type StudioModules } from '../rpc/studio-modules'
import { createSurfacePanelHub } from './surfaces/surface-hub'
import { createModuleRegistryMirror, type ModuleRegistryMirror } from '../../main/modules/registry-mirror'
import type { ModuleRegistrySnapshot } from '../../shared/modules/registry-snapshot'
import type { CapabilityManifest, ModuleResolutionErrorCode } from '../../shared/modules/manifest'
import { resolveModuleEnablement } from '../../shared/modules/resolve'
import type { StudioCore } from '../core/studio-core'
import type { ServerPlace } from '../core/server-place'
import type { StudioGateway } from '../core/studio-gateway'
import type { StudioPlatform } from '../platform/platform'
import { copy } from '../../shared/copy'
import type { McpToolRegistration } from '../../shared/modules/mcp-tools'
import { EMPTY_MODULE_SURFACES, extensionContributedSurfaces } from '../../shared/modules/registry-snapshot'
import { createExtensionScaffoldHandlers, resolveScaffoldRoots } from '../../main/extension-scaffold'
import { createExtensionAgentTools } from './extension-agent-tools'
import { createServerHiddenPages, type HiddenPageShell } from './hidden-pages/hidden-pages'
import { createHiddenPageDocuments } from './hidden-pages/hidden-page-documents'

// The module kernel in a Studio server (phase 6 spec, 12.2): every module's
// server half, its MCP tools on the server's gateway, its events and bell rows
// on the Studio RPC's `module.*` streams, over the server's own services.
// Every kind of server composes it: the desktop's own, a standalone one, a WSL
// distribution's and an SSH machine's. An extension belongs to the server that
// it is installed on, so its worker, its storage and its tools run on that
// machine, beside the agents that use them.
//
// What runs here is changed through the Studio RPC (`extension.setEnabled`,
// `.install`, `.approve`, `.uninstall`, main/modules/module-lifecycle.ts):
// enablement applies live where a module can load live; what is installed
// and trusted is read at the next start. The marketplace installs here too
// (`marketplace.*`, the core's extensions).

export type ServerModules = {
  /** What the modules say to clients, for the Studio RPC. */
  readonly hub: StudioModules
  /** Register every enabled module. Called once the gateway exists. */
  load(gateway: StudioGateway): void
  mcpTools(): ReadonlyArray<McpToolContribution>
  /** The module registry a window resolved (`extension.reportRegistry`), for the agents' `module.*` tools. */
  readonly registry: ModuleRegistryMirror
  isEnabled(moduleId: string): boolean
  scheduledAgents(): ScheduledAgentsService | null
  /** What the extension dev loop's tools reach (extension-dev-tools.ts); null before the kernel loads. */
  devBackend(): ExtensionDevBackend | null
  /**
   * The app's own `extension.*` tools, over this server's extensions and its
   * own disk (extension-agent-tools.ts), for the gateway to serve its agents.
   */
  readonly agentTools: McpToolRegistration[]
  startup(): void
  shutdownBegin(): Promise<void>
  shutdown(): Promise<void>
}

export function createServerModules(deps: {
  platform: StudioPlatform
  core: StudioCore
  log: (message: string) => void
  /**
   * Where this server's installed extensions live: the desktop's in the
   * person's BuildDog folder, and any other server's in its own data directory,
   * so that two servers on one computer never list each other's extensions.
   */
  moduleRoot: () => string
  /**
   * Where this server runs. Its `machine` is what the installed list names,
   * so that a question asking the person to approve an extension names the
   * machine that its worker would run on. The agents' `extension.*` tools
   * name it too, and say when the desktop's rail does not show the doors of
   * what is installed here.
   */
  place: () => ServerPlace
  /**
   * The server's own windows, which report the module registry that they
   * resolved (`extension.reportRegistry`): the desktop's. Absent on a server
   * with no window of its own, which refuses a report, so that the registry of
   * another machine's window is never taken as this server's.
   */
  hasWindows?: boolean
  /** The shell's windows, which show an extension's panel when its worker asks (`studio.openPanel`). */
  extensionOpener?: ExtensionOpener
  /** Each extension's budget for its own `openPanel`. */
  panelOpenBudgets?: PanelOpenBudgets
  /**
   * The desktop shell, which runs the extensions' hidden pages in windows
   * that nobody sees. Absent on a server with no desktop app beside it, where
   * `supports('hiddenPages')` is false.
   */
  hiddenPageShell?: HiddenPageShell
  /**
   * How the extension catalogues are downloaded: through the desktop shell on
   * the desktop's server, so that they follow the system's proxy settings.
   * Absent: with Node's `fetch`, which a server on WSL or an SSH machine runs
   * with the proxy flags (node-network-flags.ts).
   */
  readCatalogueFile?: PublicFileReader
}): ServerModules {
  const { platform, core, moduleRoot } = deps
  const dataDir = platform.paths.dataDir()
  const readOverrides = (): Record<string, boolean> => {
    try {
      return readModuleOverridesSync(dataDir)
    } catch {
      return {}
    }
  }
  const enabled = new Set<string>()
  const hub = createStudioModuleHub()
  const registry: ModuleRegistryMirror = deps.hasWindows
    ? createModuleRegistryMirror()
    : {
        read: () => null,
        write: () => ({ ok: false, message: copy.server.extensions.noWindowToReport }),
      }
  hub.readRecentFrom(() => load?.kernel.recentNotifications() ?? [])
  // A module's declared methods, called over the Studio RPC's `extension.read`
  // and `extension.operate`. A speech provider's methods are BuildDog's own to
  // call: a client that could call one would hand the worker a path of its
  // choosing to read.
  hub.serveCallsFrom(async (request) => {
    const speechOwner = speechMethodOwner(plan, request.moduleId, request.method)
    if (speechOwner !== null)
      return {
        ok: false,
        code: 'extension_method_unknown',
        message: copy.server.speech.speechMethodIsBuildDogs(speechOwner, request.method),
      }
    return load
      ? load.kernel.callModuleMethod(request)
      : {
          ok: false,
          code: 'extension_unavailable',
          message: copy.server.desktop.serverModules.extensionIsNotRunningOn(request.moduleId),
        }
  })
  // The host calls an extension's frames make, over the Studio RPC's `extension.call`.
  hub.serveFrameCallsFrom(async (request) =>
    load
      ? load.kernel.callFrameMethod(request)
      : {
          ok: false,
          code: 'unavailable',
          message: copy.server.desktop.serverModules.extensionIsNotRunningOn(request.moduleId),
        },
  )
  let load: LoadMainModulesResult | null = null
  // What the kernel loaded the installed extensions as; the reloader keeps it in step with the disk.
  let plan: InstalledExtensionsPlan | null = null
  let gateway: StudioGateway | null = null
  const approvals = createExtensionApprovalReader(dataDir)
  // The extensions on disk, discovered once per change (extension-discovery.ts).
  const discovery = createExtensionDiscovery({ moduleRoot, dataDir })
  // The clients' viewers of the extensions' surface panels, which the workers own.
  const surfaces = createSurfacePanelHub({
    workers: () => workers,
    // A panel keeps a model for each workspace that it is opened in: only this server's workspaces are taken.
    workspaceExists: (workspaceId) => core.workspaceRegistry.getRecord(workspaceId) !== null,
    drawsOwnPage: (extensionId, panelId) =>
      discovery
        .current()
        .modules.some(
          (installed) =>
            installed.key === extensionId &&
            installed.extension.contributes.panels.some((panel) => panel.id === panelId && panel.ui !== 'surface'),
        ),
    // As the extension's own `set` is judged: its approval, and who the person's connection is.
    keepSecret: async (extensionId, secret, invoker) => {
      const said = copy.server.extensions.surfaces
      const decision = gateExtensionHostCall({
        extensionId,
        method: 'getSecretsService().set',
        requirement: extensionHostService(ModuleSecretsServiceToken.key)?.methods.set,
        grant: workers.grantOf(extensionId),
        invoker,
      })
      if (!decision.ok) return { ok: false, message: said.secretNotAllowed }
      const secrets = load?.kernel.hostFor('@host').getService(ModuleSecretsServiceToken)
      if (!secrets) return { ok: false, message: said.secretNotKept }
      const kept = await secrets.set(extensionId, secret.name, secret.value, { allowedOrigins: secret.sites })
      if (kept.ok) return kept
      return { ok: false, message: kept.code === 'storage_unavailable' ? kept.message : said.secretNotKept }
    },
    log: (message) => deps.log(`[extensions] ${message}`),
  })
  hub.serveSurfacesFrom(surfaces)
  // Dictation's speech providers: those of the extensions that are switched
  // on here, whose worker may run, and whose approval holds `speech:provide`
  // as it stands now.
  const speechSource = createExtensionSpeechSource({
    plan: () => plan,
    kernel: () => load?.kernel ?? null,
    running: (extensionId) => enabled.has(extensionId) && workers.status(extensionId)?.state !== 'stopped',
  })
  const speech = createSpeechService({
    source: speechSource,
    settings: () => core.agentLaunchSettings.get().speech,
    log: (message) => deps.log(`[speech] ${message}`),
  })
  hub.serveSpeechFrom(speech)
  // Clients show their microphone while there is a provider: what changes the
  // list (an install, an approval, a switch) or the choice is told to them.
  hub.onChanged(() => speech.recheck())
  // The usage limits that extensions provide, read into this server's store
  // on a timer, on the same terms as the speech providers above.
  const usageLimits = createExtensionUsageLimits({
    plan: () => plan,
    kernel: () => load?.kernel ?? null,
    running: (extensionId) => enabled.has(extensionId) && workers.status(extensionId)?.state !== 'stopped',
    store: usageLimitsStore(),
    log: (message) => deps.log(`[usage-limits] ${message}`),
  })
  hub.onChanged(() => usageLimits.recheck())
  const stopFollowingSpeechSettings = core.agentLaunchSettings.subscribe(() => speech.recheck())
  // The extensions' hidden pages, which the desktop shell runs where there is one.
  const hiddenPages = createServerHiddenPages({
    shell: deps.hiddenPageShell ?? null,
    document: createHiddenPageDocuments({
      installed: () => discovery.current().modules,
      switchedOff: (extensionId) => readOverrides()[extensionId] === false,
    }),
  })
  // Every worker extension's code runs in a process of its own.
  const { workers, bind: bindWorkers } = createExtensionWorkers({
    // A page runs while its extension's worker does.
    workerStopped: (moduleId) => hiddenPages.stop(moduleId),
    surfaces: surfaces.workers,
    entryPath: resolveWorkerEntryPath(),
    sdkRoot: resolveExtensionSdkRoot(platform.paths.resourcesDir(), platform.paths.appRoot() ?? process.cwd()),
    logDir: join(platform.paths.logsDir(), 'extensions'),
    approvals,
    installed: () => installedStandingOf(discovery.current()),
    // Switched off or no longer approved: its terminals stay open, the person's now.
    released: (moduleId) => {
      core.extensionTerminals.forget(moduleId)
      core.pullRequests.record.releaseHolder(moduleId)
    },
    toolsChanged: () => gateway?.notifyToolsListChanged(),
    stateChanged: () => hub.deliverChanged(),
    // Read again, it is no longer loaded: registering it again asks again.
    developmentFolderMoved: () => {
      discovery.invalidate()
      void lifecycle.reproject(discovery.current().modules)
      void reloader?.reload()
      hub.deliverChanged()
    },
  })
  // What a hidden page prints goes to its extension's log.
  const stopHearingHiddenPages = deps.hiddenPageShell?.onLog((line) =>
    workers.logHiddenPage(line.extensionId, line.pageId, line.message),
  )
  // The core's actions ask these workers' hooks (extension-hooks.ts).
  core.extensionHooks.bind(workers)
  // Studio's events reach these workers, and the frames these extensions draw (extension-events.ts).
  core.extensionEvents.bind(workers)
  // Terminal work an extension has on its way is held to its approval as it stands when carried out.
  core.extensionTerminals.bindGrants((moduleId) => workers.grantOf(moduleId))
  let stopWatchingModules: (() => void) | null = null
  let manifests: CapabilityManifest[] = []
  let ineligible: Record<string, ModuleResolutionErrorCode> = {}
  // The installed extensions, by id: each is switched on and off live.
  let moduleRootsById: Record<string, string> = {}
  // Keeps what the kernel loaded the extensions as in step with the disk while Studio runs.
  let reloader: ExtensionReloader | null = null
  const discoverNow = () => discovery.current()
  // Every save in a development folder: read that folder again, and load what changed.
  const devWatch = watchDevFolders((folder) => {
    discovery.folderChanged(folder)
    workers.reconcile()
    void lifecycle.reproject(discovery.current().modules)
    void reloader?.reload()
  })

  // The overrides, already written, applied to the running kernel.
  async function applyEnablement(
    overrides: Record<string, boolean>,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!load) return { ok: true }
    const report = await load.applyEnablement(overrides, {
      liveModuleIds: liveModuleIds(Object.keys(moduleRootsById), load.report.errors),
    })
    // The rest of the change was applied even when one module's half
    // failed, so the gate follows it either way.
    recompute(overrides)
    speech.recheck()
    usageLimits.recheck()
    // The gateway reads the registry and enablement per request; connected
    // clients only need telling that their lists changed.
    gateway?.notifyToolsListChanged()
    const scheduledAgentsError = report.errors.find((error) => error.id === 'scheduled-agents')
    if (scheduledAgentsError) return { ok: false, message: scheduledAgentsError.message }
    return { ok: true }
  }
  // What runs here, listed and changed over the Studio RPC (`module.*`).
  const lifecycle = createModuleLifecycle({
    dataDir,
    // Uninstalled or killed: the terminals it opened close (extension-terminals.ts).
    removing: (moduleId) => core.extensionTerminals.closeAll(moduleId),
    moduleRoot,
    machine: () => deps.place().machine,
    // Its reads look extensions up in the same discovery that the workers and the watchers use.
    discovery,
    applyEnablement,
    // Every client following `extension.changed` lists and loads them again,
    // and a worker whose approval is gone or changed stops.
    changed: () => {
      discovery.invalidate()
      workers.reconcile()
      hub.deliverChanged()
      devWatch.follow(readDevFoldersSync(dataDir))
      void reloader?.reload()
    },
    run: () => extensionRunView(),
    // Every client following `extension.settingsChanged` reads them again.
    settingsChanged: (moduleId) => hub.deliverSettingsChanged(moduleId),
    registry,
    warn: (message) => deps.log(`[extensions] ${message}`),
    // Kill-list and update notices ring the bell of every client, and are
    // kept for one that follows the bell later.
    catalogue: {
      notify: (notice) => hub.deliverKeptNotification(catalogueNotification(notice)),
      ...(deps.readCatalogueFile ? catalogueReads(deps.readCatalogueFile) : {}),
    },
    view: () => {
      const current = load
      if (!current) return null
      const overrides = readOverrides()
      return {
        manifests: () => manifests,
        enabled: (id) => overrides[id] ?? manifests.find((manifest) => manifest.id === id)?.defaultEnabled ?? false,
        running: (id) => current.isRunning(id),
        ineligible: (id) => ineligible[id],
        loadError: (id) => current.report.errors.find((error) => error.id === id)?.message,
        declaredMethods: (id) => current.kernel.declaredMethods(id),
      }
    },
  })
  hub.serveLifecycleFrom(lifecycle)
  // The kill list and automatic updates, for as long as this server runs.
  const stopCatalogue = lifecycle.catalogue.start()

  const extensionRunView = (): ExtensionRunView => {
    const current = load
    const tools = current?.kernel.mcpToolRegistrations() ?? []
    return {
      attached: (id) => workers.serves(id) && workers.status(id)?.state !== 'stopped',
      worker: (id) => workers.status(id),
      loadError: (id) => current?.report.errors.find((error) => error.id === id)?.message,
      mcpTools: (id) => tools.filter((tool) => tool.moduleId === id).map((tool) => tool.registration.name),
    }
  }

  /**
   * The registry that `extension.list` and `extension.status` read: the one
   * a window of this server reported, or, on a server with no window of its
   * own, the modules that its kernel resolved, each with what its
   * extension.json contributes. A window's registry carries the window's own
   * modules too; a server with none runs only what its kernel holds.
   */
  const agentRegistry = (): ModuleRegistrySnapshot | null => {
    if (deps.hasWindows) return registry.read()
    if (!load) return null
    const summaries = lifecycle.list()
    // What each extension's extension.json contributes, as a window would register it.
    const contributes = new Map(
      discovery.current().modules.map((module) => [module.manifest.id, module.extension.contributes] as const),
    )
    return {
      capturedAt: Date.now(),
      channel: platform.paths.isPackaged() ? 'production' : 'development',
      modules: manifests.map((manifest) => {
        const on = summaries.find((summary) => summary.id === manifest.id)?.enabled ?? false
        const declared = contributes.get(manifest.id)
        return {
          id: manifest.id,
          manifest,
          source: manifest.source === 'third-party' ? 'third-party' : 'bundled',
          enabled: on,
          absence: on ? null : { reason: 'disabled', message: copy.server.extensions.switchedOffHere(manifest.id) },
          surfaces: declared ? extensionContributedSurfaces(manifest.id, declared) : EMPTY_MODULE_SURFACES,
        }
      }),
    }
  }

  const devBackend = (): ExtensionDevBackend | null => {
    const current = load
    if (!current) return null
    return {
      lifecycle: () => lifecycle,
      callModuleMethod: (request) => current.kernel.callModuleMethod(request),
      runHook: async (moduleId, point, event, invoker) => {
        await workers.startForHook(moduleId)
        return workers.runHook(moduleId, point as ExtensionHookPoint, event, invoker, 10_000)
      },
      emit: (moduleId, topic, payload) =>
        hub.deliverEvent({ sourceModuleId: moduleId, topic, payload, emittedAt: Date.now() }),
      studioEvent: (moduleId, event, payload, invoker) =>
        core.extensionEvents.emitTo(moduleId, event, payload as never, invoker),
      surfaces: () => surfaces,
    }
  }

  // The app's own `extension.*` tools, over what this server hosts. The
  // scaffold makes a project on this machine, and refuses a name that an
  // extension installed on this server already has.
  const agentTools = createExtensionAgentTools({
    backend: devBackend,
    scaffold: createExtensionScaffoldHandlers({ moduleRoot }),
    guideRoot: () => resolveScaffoldRoots().guideRoot,
    read: {
      getModuleRegistrySnapshot: agentRegistry,
      listInstalledThirdPartyModules: () => lifecycle.installed(),
      listModuleContributedTools: () =>
        (load?.kernel.mcpToolRegistrations() ?? []).map((tool) => ({
          moduleId: tool.moduleId,
          toolName: tool.registration.name,
        })),
    },
    place: deps.place,
    ...(deps.extensionOpener ? { openInWindow: deps.extensionOpener } : {}),
  })

  const recompute = (overrides: Record<string, boolean>): void => {
    const { order } = resolveModuleEnablement(manifests, overrides)
    enabled.clear()
    for (const id of order) enabled.add(id)
  }

  return {
    hub,
    registry,
    load(nextGateway) {
      gateway = nextGateway
      const overrides = readOverrides()
      const planned = planInstalledExtensions(discoverNow(), () => workers, policyBlocksInstalled(dataDir))
      plan = planned
      ineligible = planned.ineligible
      moduleRootsById = planned.moduleRoots
      // The schedules are the core's; the kernel holds them under the
      // person's Scheduled agents switch.
      const bundled = [
        scheduledAgentsSwitchModule(
          core.scheduledAgents,
          // Read only once a module asks, by which time `byId` exists.
          (moduleId): readonly string[] | undefined => byId.get(moduleId)?.permissions,
        ),
      ]
      const byId = new Map<string, CapabilityManifest>(
        [AGENT_RUNTIME_MANIFEST, ...bundled.map((m) => m.manifest), ...planned.modules.map((m) => m.manifest)].map(
          (manifest) => [manifest.id, manifest],
        ),
      )
      const agentRuntime = createAgentRuntimeModule(
        {
          agentLaunchSettings: core.agentLaunchSettings,
          githubTokenStore: new GitHubTokenStore(),
          workspaceSyncService: core.workspaceSyncService,
          workspaceRegistry: core.workspaceRegistry,
          conversations: core.conversations,
          conversationLaunchService: core.conversationLaunchService,
          conversationModelCatalog: core.conversationModelCatalog,
          createConversationHost: core.createConversationHost,
          extensionHooks: core.extensionHooks,
          extensionTerminals: core.extensionTerminals,
          pullRequests: core.pullRequests,
          usageLimitResumes: core.usageLimitResumes,
        },
        {
          // What the approval grants now, not what the manifest asked for:
          // the ceiling of an extension's chats, its companions, and whether its
          // chats' summaries carry a usage-limit notice follow a narrowed approval.
          getModulePermissions: (moduleId) =>
            modulePermissionsNow(byId.get(moduleId), load ? (id) => load!.kernel.extensionGrant(id) : null),
          platform,
          moduleRoot,
          getTextGenerationSettings: () => core.textGenerationSettings.get(),
        },
      )
      load = loadMainModules({
        modules: [agentRuntime, ...bundled, ...planned.modules],
        overrides,
        moduleRoots: planned.moduleRoots,
        moduleVerifiedFiles: planned.verifiedFiles,
        moduleMcpTools: planned.mcpTools,
        // What each extension runs under; its calls are refused once that approval is gone.
        extensionApprovals: planned.approvals,
        currentApprovals: approvals,
        resolveFrameGrant: createExtensionFrameGrant({
          approvals,
          dataDir,
          standing: (moduleId) => frameStandingOf(discovery.current(), moduleId),
          // A folder changed where no watcher heard it: discovery reads it again.
          refresh: () => discovery.invalidate(),
        }),
        onKernel: bindWorkers,
        // An extension's own `openPanel`, checked as `extension.open` is and shown by the shell's windows.
        ...(deps.panelOpenBudgets ? { panelOpenBudgets: deps.panelOpenBudgets } : {}),
        ...(deps.extensionOpener
          ? {
              openExtensionPanel: (order) =>
                openExtensionPanel({ lifecycle: () => lifecycle, opener: deps.extensionOpener ?? null }, order),
            }
          : {}),
        hiddenPages,
        // A frame door's list, set by its worker, kept for every client that shows the door.
        publishDoorNav: ({ moduleId, doorId, nav }) => {
          const door = discoverNow()
            .modules.find((module) => module.key === moduleId)
            ?.extension.contributes.doors.find((each) => each.id === doorId)
          if (!door || door.ui === 'surface' || door.sidebarFromWorker !== true)
            return copy.server.desktop.serverModules.doorNavNotFromWorker(doorId)
          hub.setDoorNav(moduleId, doorId, nav)
          return null
        },
        frameFileExclusions: () => [dataDir, moduleRoot()],
        // A save in a custom text editor meets the save hooks as one in Studio's text editor does.
        frameEditorSaveHooks: ({ invoker, ...event }) => editorSaveDecision(core.extensionHooks, event, invoker),
        ineligible: planned.ineligible,
        launchErrors: planned.launchErrors,
        deliverModuleEvent: (event) => hub.deliverEvent(event),
        deliverModuleNotification: (notification) => hub.deliverNotification(notification),
        // A module tool that would shadow one of the gateway's own is refused
        // at registration, naming the tool it collides with.
        coreMcpToolNames: () => nextGateway.coreToolNames(),
      })
      manifests = [agentRuntime.manifest, ...bundled.map((m) => m.manifest), ...planned.modules.map((m) => m.manifest)]
      recompute(overrides)
      // An extension's schedules are held to its permissions, and wait while it is not here.
      core.attachModules({
        permissions: (moduleId) => byId.get(moduleId)?.permissions,
        loaded: () => [...enabled],
      })
      // Changes while it runs load live: a development folder's save, an install, an approval.
      reloader = createExtensionReloader({
        plan: planned,
        blockedByPolicy: policyBlocksInstalled(dataDir),
        discover: discoverNow,
        workers: () => workers,
        load: () => load,
        overrides: readOverrides,
        reloaded: ({ removed }) => {
          for (const key of removed) byId.delete(key)
          for (const module of planned.modules) byId.set(module.manifest.id, module.manifest)
          manifests = [
            agentRuntime.manifest,
            ...bundled.map((m) => m.manifest),
            ...planned.modules.map((m) => m.manifest),
          ]
          recompute(readOverrides())
          gateway?.notifyToolsListChanged()
          hub.deliverChanged()
        },
        log: (message) => deps.log(`[extensions] ${message}`),
      })
      devWatch.follow(readDevFoldersSync(dataDir))
      speech.recheck()
      usageLimits.recheck()
      if (load.report.errors.length > 0) {
        deps.log(`module load errors: ${load.report.errors.map((error) => `${error.id}: ${error.message}`).join('; ')}`)
      }
    },
    mcpTools: () => load?.kernel.mcpToolRegistrations() ?? [],
    isEnabled: (moduleId) => enabled.has(moduleId),
    scheduledAgents: () => load?.kernel.hostFor('@host').getService(ScheduledAgentsServiceToken) ?? null,
    devBackend,
    agentTools,
    startup() {
      const current = load
      if (current) void current.ready.then(() => current.kernel.runStartup())
      // A module copied into the drop-in folder while Studio runs is listed
      // at once, not after a reload.
      // A worker whose extension was removed from the folder (and its approval with it) stops.
      // What extensions hand agents follows the folder too: a server whose
      // files changed under its approval is retracted, not run until the next start.
      stopWatchingModules ??= watchUserModuleRoot(moduleRoot(), () => {
        discovery.invalidate()
        workers.reconcile()
        void lifecycle.reproject(discovery.current().modules)
        hub.deliverChanged()
        void reloader?.reload()
      })
    },
    shutdownBegin: () => load?.kernel.runShutdownBegin() ?? Promise.resolve(),
    shutdown: async () => {
      stopWatchingModules?.()
      stopWatchingModules = null
      stopFollowingSpeechSettings()
      usageLimits.stop()
      stopHearingHiddenPages?.()
      devWatch.close()
      stopCatalogue()
      await lifecycle.catalogue.dispose()
      await (load?.kernel.runShutdown() ?? Promise.resolve())
      await workers.close()
      // The workers' last lines, such as each one's stop, are still on their way to disk.
      await flushWorkerLogs()
    },
  }
}

/** The catalogue's two reads, both through one reader. */
function catalogueReads(read: PublicFileReader) {
  return {
    fetchJson: (url: string) => fetchCatalogueJson(url, undefined, read),
    fetchBytes: (url: string, maxBytes: number) => fetchCatalogueBytes(url, maxBytes, read),
  }
}
