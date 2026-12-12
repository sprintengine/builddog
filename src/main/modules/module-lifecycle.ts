import { copy } from '../../shared/copy'
import { lstat, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import type { StudioExtensionApproval, StudioExtensionDevFolder } from '../../../packages/studio-protocol/src/public'
import { basename, dirname, join } from 'node:path'

import type {
  ModuleRegistrySnapshotWriteResult,
  StudioModuleDeclaredMethod,
  StudioModulesMethodMap,
  StudioModuleSummary,
  ExtensionContributionsResult,
  StudioExtensionContentRequest,
  StudioExtensionFrameRequest,
  ThirdPartyModuleListResult,
  ExtensionSettingValueView,
} from '../../../packages/studio-protocol/src/public'
import { extensionSettingValues, settingValueProblem } from '../../../packages/extension-sdk/src/extension-manifest'
import { moduleAppStateMirrorFor } from '../module-host/module-app-state-mirror'
import { readExtensionContent, type ContentAnswer } from './extension-content'
import { EXTENSION_FRAME_THEMES } from '../../shared/extension-frame-themes.generated'
import { extensionFrameDocuments } from '../../server/extensions/frames/frame-cache'
import { buildExtensionFrameDocument, extensionFrameHash } from '../../server/extensions/frames/frame-document'
import {
  LIVE_ENABLED_MODULE_IDS,
  type CapabilityManifest,
  type ModuleResolutionErrorCode,
} from '../../shared/modules/manifest'
import { readModuleOverridesSync, writeModuleOverrides } from '../module-host/enablement-store'
import { forgetModules, isModuleIdSegment } from './forget-modules'
import type { ModuleRegistryMirror } from './registry-mirror'
import { approvalView } from './extension-approval-view'
import { toThirdPartyModuleView, type ExtensionRunView } from './third-party-module-view'
import { createBoundedCache } from './bounded-cache'
import { collectExtensionContributions, readSurfaceModules } from './extension-surface-entries'
import { noteReplacementLosers, withInstallOrder } from './extension-replacement-log'
import { readInstallRecordsSync } from '../../server/extensions/catalogue/catalogue-files'
import { formatSourceProblem } from '../../../packages/extension-sdk/src/source-modules'
import { isExtensionRunnable } from './module-signature'
import { pinExtensionFrame } from './extension-frame-grant'
import { readExtensionStandingContextSync } from './extension-standing-context'
import {
  accessGrowth,
  extensionAccess,
  readExtensionApprovalsSync,
  writeExtensionApproval,
} from './extension-approvals'
import {
  discoverUserModules,
  installModuleFolder,
  loadDevelopmentManifest,
  type InstalledModule,
  type UserModuleListResult,
} from './user-module-registry'
import {
  createExtensionDiscovery,
  discoveryStamp,
  type ExtensionDiscovery,
} from '../../server/extensions/extension-discovery'
import { MAX_DEV_FOLDERS, readDevFoldersSync, resolveDevFolder, writeDevFolders } from './extension-dev-folders'
import { contentFileIssues } from './extension-content'
import { unpackExtensionArchive } from './extension-archive'
import { resolveContainedPath } from './entry-containment'
import { agentContributionIssues } from '../../server/extensions/agent-contributions/install-checks'
import { extensionDevEvents } from '../../server/extensions/dev/dev-events'
import { readFile } from 'node:fs/promises'
import { reconcileInstalledAgentContributions } from '../../server/extensions/agent-contributions/reconcile-installed'
import {
  createExtensionCatalogue,
  type ExtensionCatalogue,
  type ExtensionCatalogueDeps,
} from '../../server/extensions/catalogue/extension-catalogue'

// What runs on a Studio, changed through its server (`extension.setEnabled`,
// `extension.install`, `extension.approve`, `extension.uninstall`) and read
// (`extension.list`): the same steps in process and out of process, over the
// data folder and the module root the server reads at load. Nothing here
// needs Electron.
//
// - Switching a module on or off writes the person's choice to the data
//   folder, then has the running kernel apply it: at once for an installed
//   extension and the bundled modules that can (`liveModuleIds`), at the next
//   start otherwise.
// - Installing, approving and uninstalling change what is on disk and in the
//   approvals (extension-approvals.ts); the kernel reads them at its next
//   start. `changed` tells the clients, which list what the approved
//   extensions add again, and the server, which stops a worker whose
//   approval is gone or changed since it started. Installing a new version of an approved extension keeps
//   the approval when it asks for no more access; otherwise it waits.
// - Listing the installed extensions (`extension.installed`), what the
//   approved extensions add to a client (`extension.contributions`), their
//   settings, their content and their frames all look an extension up in the
//   server's discovery (extension-discovery.ts), which digests every file once
//   per change and not once per request. The next read digests the files
//   again after a change made here, after a watcher hears the folders
//   change, and when a file's size or times, the approvals, the kill list,
//   the development folders or the install records are not what they were
//   when it was read. The changes themselves read the disk fresh, so an
//   uninstall still applies at once.
// - A surface's frame document (`extension.frame`) is built per request from
//   its entry, read and checked against its verified bytes then, and kept by
//   hash for the web listener to serve (server/extensions/frames), so a file
//   that changed since discovery read it is refused, never served under the
//   digest that was approved. The files are read and checked on every
//   request; a document built from the same checked bytes for the same
//   surface and theme is kept, with its hash, and served again unbuilt.
// - The registry a window resolved (`extension.reportRegistry`) is kept in
//   memory for the agents' tools.
// Every change runs one at a time: two switches arriving together must not
// each write the overrides they read before the other's.

/**
 * The modules whose switch applies at once: the bundled ones that can
 * (`LIVE_ENABLED_MODULE_IDS`) and every installed extension, whose main half
 * is unloaded when it is switched off (its methods, tools, services and
 * sidecars go with it) and loaded again when it is switched back on. An
 * extension whose main half failed to load at start waits for the next one:
 * a switch of some other module must not retry it, and ring the bell again.
 */
export function liveModuleIds(
  extensionIds: readonly string[],
  failedAtStart: readonly { id: string }[] = [],
): string[] {
  const failed = new Set(failedAtStart.map((error) => error.id))
  return [...new Set([...LIVE_ENABLED_MODULE_IDS, ...extensionIds.filter((id) => !failed.has(id))])]
}

type Answer<M extends keyof StudioModulesMethodMap> = StudioModulesMethodMap[M]['result']

/** The folder under a server's data folder that an extension sent over the connection is unpacked in, for its install alone. */
export const EXTENSION_UPLOADS_FOLDER = 'extension-uploads'

/** Which modules a Studio's kernel holds, and how each stands. Null before it has loaded. */
export type ModuleLifecycleView = {
  manifests(): readonly CapabilityManifest[]
  enabled(moduleId: string): boolean
  running(moduleId: string): boolean
  /** Why a module the kernel holds may not run (its approval, its signature, its dependencies). */
  ineligible(moduleId: string): ModuleResolutionErrorCode | undefined
  /** Why a module failed to load. */
  loadError(moduleId: string): string | undefined
  declaredMethods(moduleId: string): readonly StudioModuleDeclaredMethod[]
}

export type ModuleLifecycleDeps = {
  /** The data folder: enablement, approvals and plugin receipts. */
  dataDir: string
  /**
   * An extension is about to leave for good: uninstalled, or its version
   * killed. What it opened that outlives a switch-off (its terminals) closes.
   */
  removing?: (moduleId: string, why: 'uninstalled' | 'killed') => void
  /** Where installed extensions live. */
  moduleRoot: () => string
  /**
   * The name of the machine that this server runs on, which the installed list
   * names (`machine`). Every server gives it (server-modules.ts); without it
   * the list names none, and a question says "this machine".
   */
  machine?: () => string
  view: () => ModuleLifecycleView | null
  /** Apply these overrides to the running kernel; written first. */
  applyEnablement: (overrides: Record<string, boolean>) => Promise<{ ok: true } | { ok: false; message: string }>
  /** What is installed or approved changed: tell the windows. */
  changed: () => void
  /**
   * The extensions as they stand, which the reads look an extension up in:
   * the server's own discovery, which its workers and its watchers share
   * (server-modules.ts). Without it the lifecycle keeps one of its own.
   */
  discovery?: ExtensionDiscovery
  /** An extension's settings values changed, here or in another process holding the same data folder. */
  settingsChanged?: (moduleId: string) => void
  /** What this server run did with its extensions: their workers and their tools. */
  run: () => ExtensionRunView
  /** The registry a window resolved, kept for the agents' `module.*` tools. */
  registry: Pick<ModuleRegistryMirror, 'write'>
  /** Something worth a line in the log. */
  warn?: (message: string) => void
  /** The catalogue's own seams and its notices (catalogue/extension-catalogue.ts). */
  catalogue?: Omit<ExtensionCatalogueDeps, 'dataDir' | 'installChecked' | 'installed' | 'killListChanged' | 'warn'>
}

export type ModuleLifecycle = {
  /** Browsing, installing from a catalogue or a git URL, updates and the kill list. */
  readonly catalogue: ExtensionCatalogue
  list(): StudioModuleSummary[]
  setEnabled(moduleId: string, enabled: boolean | null): Promise<Answer<'extension.setEnabled'>>
  install(path: string): Promise<Answer<'extension.install'>>
  /**
   * Install the extension in an archive that its owner sent over the
   * connection (extension-archive.ts): unpacked into a fresh folder under the
   * data folder, installed from there as a folder is, and removed whether the
   * install succeeded or not.
   */
  installArchive(archive: Buffer): Promise<Answer<'extension.install'>>
  approve(moduleId: string, fingerprint: string): Promise<Answer<'extension.approve'>>
  uninstall(moduleId: string): Promise<Answer<'extension.uninstall'>>
  installed(): Promise<ThirdPartyModuleListResult>
  contributions(): Promise<ExtensionContributionsResult>
  /** One piece of what an extension adds, checked, or why it is not served here. */
  content(request: StudioExtensionContentRequest): Promise<ContentAnswer>
  /** The values of an extension's declared settings, or why there are none here. */
  settings(
    moduleId: string,
  ): Promise<{ ok: true; values: Record<string, ExtensionSettingValueView> } | { ok: false; message: string }>
  setSetting(
    moduleId: string,
    key: string,
    value: ExtensionSettingValueView | null,
  ): Promise<Answer<'extension.setSetting'>>
  /** One surface's frame document, or why it is not drawn here. */
  frame(
    request: StudioExtensionFrameRequest,
  ): Promise<{ ok: true; hash: string; html: string } | { ok: false; message: string }>
  reportRegistry(snapshot: unknown): ModuleRegistrySnapshotWriteResult
  /** The development folders registered here, in their order, each with the extension it holds or why none. */
  devFolders(): Promise<StudioExtensionDevFolder[]>
  /**
   * Register a development folder (or read one already registered again).
   * Nothing here approves it: the person does, in Studio's window
   * (`approve`), and an agent may register one.
   */
  devLoad(path: string): Promise<DevLoadAnswer>
  /** Take a development folder out, by its path or its extension's key: only takes access away. */
  devUnload(target: { path: string } | { moduleId: string }): Promise<DevUnloadAnswer>
  /**
   * Project what the extensions hand agents again, from the folder as it is
   * now: for a change made outside these calls (the drop-in folder's watcher
   * hears one), so an extension rewritten, removed or copied in by hand is
   * retracted or handed out at once. `modules`: what the caller discovered
   * for this change already, so one change is discovered once.
   */
  reproject(modules?: readonly InstalledModule[]): Promise<void>
  /**
   * An install from outside the window waits for the person: their window
   * asks them now (`reviewAsked`), while it waits. Nothing here approves it.
   */
  askReview(moduleId: string): void
}

/** `extension.devLoad`'s answer: the key it loads under, and how its approval stands. */
export type DevLoadAnswer =
  | {
      ok: true
      moduleId: string
      path: string
      /** False when the folder was registered already, and this read it again. */
      added: boolean
      approval: StudioExtensionApproval
    }
  | {
      ok: false
      code: 'invalid_argument' | 'extension_invalid' | 'unavailable'
      message: string
      issues?: Array<{ path: string; message: string }>
    }

export type DevUnloadAnswer =
  | { ok: true; path: string; moduleId: string | null }
  | { ok: false; code: 'not_found' | 'unavailable'; message: string; loaded?: string[] }

const INELIGIBLE_WORDS: Record<ModuleResolutionErrorCode, string> = {
  duplicate_id: copy.main.modules.moduleLifecycle.anotherModuleHasTheSame,
  missing_dependency: copy.main.modules.moduleLifecycle.aModuleItNeedsIs,
  disabled_dependency: copy.main.modules.moduleLifecycle.aModuleItNeedsIs2,
  conflict: copy.main.modules.moduleLifecycle.itConflictsWithAModule,
  dependency_cycle: copy.main.modules.moduleLifecycle.itsDependenciesDependOnIt,
  unapproved: copy.main.modules.moduleLifecycle.itWaitsForYourApproval,
  invalid_signature: copy.main.modules.moduleLifecycle.itsSignatureOrItsFiles,
}

/** Every module a kernel holds, as `extension.list` answers it. */
export function summarizeModules(view: ModuleLifecycleView): StudioModuleSummary[] {
  return view.manifests().map((manifest) => summarize(view, manifest))
}

function summarize(view: ModuleLifecycleView, manifest: CapabilityManifest): StudioModuleSummary {
  const id = manifest.id
  const enabled = view.enabled(id)
  const running = view.running(id)
  const ineligible = view.ineligible(id)
  const blocked = view.loadError(id) ?? (ineligible ? INELIGIBLE_WORDS[ineligible] : undefined)
  return {
    id,
    name: manifest.displayName?.trim() || id,
    version: manifest.version,
    source: manifest.source === 'third-party' ? 'third-party' : 'bundled',
    enabled,
    running,
    ...(enabled && !running && blocked ? { blocked } : {}),
    methods: running ? view.declaredMethods(id).map((method) => ({ name: method.name, access: method.access })) : [],
  }
}

export function createModuleLifecycle(deps: ModuleLifecycleDeps): ModuleLifecycle {
  let queue: Promise<unknown> = Promise.resolve()
  const oneAtATime = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return next
  }
  const standingContext = () => readExtensionStandingContextSync(deps.dataDir)
  if (deps.settingsChanged) {
    const heard = deps.settingsChanged
    moduleAppStateMirrorFor(deps.dataDir).subscribeAll((moduleId) => heard(moduleId))
  }
  // The reads look an extension up here, so a read digests no file when
  // nothing changed. What discovery was read against is checked on every
  // read (discoveryStamp: the standing context, which the reads always read,
  // and a stat of every file in the extensions folder and the development
  // folders, which reads no file): when any of it differs, everything is
  // read again. The stamp is taken before the files are digested, so a file
  // changed meanwhile is read again the next time.
  const discovery = deps.discovery ?? createExtensionDiscovery({ moduleRoot: deps.moduleRoot, dataDir: deps.dataDir })
  const stampNow = () => discoveryStamp(deps.moduleRoot(), standingContext())
  let judgedAgainst: string | null = null
  // The frame documents built here, by everything they were built from
  // (`frame` below), so that a surface opened again unchanged is not built
  // or hashed again.
  const frameDocuments = createBoundedCache<{ html: string; hash: string }>({
    maxEntries: 64,
    maxWeight: 32 * 1024 * 1024,
    sizeOf: (built) => built.html.length,
  })
  const discovered = (): UserModuleListResult => {
    const now = stampNow()
    if (now !== judgedAgainst) {
      discovery.invalidate()
      judgedAgainst = now
    }
    return discovery.current()
  }
  // A change made here is read fresh by the next read, before the windows hear of it.
  const changed = () => {
    judgedAgainst = stampNow()
    discovery.invalidate()
    deps.changed()
  }
  const installed = async (moduleId: string) => discovered().modules.find((module) => module.key === moduleId)
  // The installed extensions alone, as if no development folder were
  // registered: what an install updates and an uninstall removes.
  const installedOnly = async () =>
    (await discoverUserModules(deps.moduleRoot(), { ...standingContext(), devFolders: [] })).modules
  // What an install checks of a folder's content and of what it hands agents,
  // checked of a development folder when it is registered and when it is read again.
  const developmentIssues = async (
    folder: string,
    extension: Parameters<typeof contentFileIssues>[0] & Parameters<typeof agentContributionIssues>[0],
  ) => [
    ...(await contentFileIssues(extension, async (path, maxBytes) => {
      try {
        const file = resolveContainedPath(folder, path, path)
        const info = await lstat(file)
        if (!info.isFile() || info.size > maxBytes) return null
        return await readFile(file, 'utf8')
      } catch {
        return null
      }
    })),
    ...(await agentContributionIssues(extension, folder)),
  ]
  const failed = (error: unknown) => ({
    ok: false as const,
    message: error instanceof Error ? error.message : String(error),
  })
  // What the extensions hand agents and chats (their skills, MCP servers and
  // providers) follows every change here, and is put right at every start:
  // a projection a crash interrupted is finished or undone before anything
  // reads it (agent-contributions/projection.ts).
  const project = async (modules?: readonly InstalledModule[]): Promise<void> => {
    try {
      await reconcileInstalledAgentContributions({
        dataDir: deps.dataDir,
        moduleRoot: deps.moduleRoot(),
        ...(modules ? { modules } : {}),
        ...(deps.warn ? { warn: deps.warn } : {}),
      })
    } catch (error) {
      // not-copy: This warning goes only to the server log, so no person reads it.
      deps.warn?.(`What extensions hand agents could not be projected: ${failed(error).message}`)
    }
  }
  void oneAtATime(() => project())
  // Studio's own folders, which no development folder may be inside.
  const refusedRoots = () => [deps.moduleRoot(), deps.dataDir]
  // Every development folder discovered now: those running, and those waiting
  // to stand in for an installed extension with their key.
  const developmentModules = (result: { modules: InstalledModule[]; waiting?: InstalledModule[] }) => [
    ...result.modules.filter((module) => module.development),
    ...(result.waiting ?? []),
  ]

  // Install the extension in a folder: a folder the person picked (`local`),
  // or one the catalogue checked out (its publisher, the repository's owner).
  const installFolder = async (
    path: string,
    {
      before: checkFirst,
      ...options
    }: {
      publisher?: string
      official?: boolean
      /** Run first, in the queue with the copy (the catalogue's check and record); an answer refuses. */
      before?: () => Promise<Answer<'extension.install'> | null>
    } = {},
  ): Promise<Answer<'extension.install'>> => {
    try {
      const stop = await checkFirst?.()
      if (stop) return stop
      const context = standingContext()
      // Read before the copy replaces it: the version an update replaces,
      // and whether the person approved it as it is.
      const before = await installedOnly()
      const result = await installModuleFolder(path, deps.moduleRoot(), context, {
        ...options,
      })
      if (!result.ok)
        return {
          ok: false as const,
          message: result.message,
          ...(result.rejected.issues.length > 0 ? { issues: result.rejected.issues } : {}),
        }
      let approval = approvalView(result.standing.approval)
      const previous = before.find((module) => module.key === result.id)
      const record = readExtensionApprovalsSync(deps.dataDir).get(result.id)
      // An update of an approved extension that asks for no more access
      // keeps its approval, its new code included: trust once per access.
      if (
        result.standing.approval.state === 'pending' &&
        previous?.standing.approval.state === 'approved' &&
        record &&
        record.devFolder === undefined &&
        accessGrowth(record.access, extensionAccess(result.extension, result.standing.verifiedFiles)).length === 0
      ) {
        const carried = await writeExtensionApproval(deps.dataDir, result.id, {
          fingerprint: result.standing.approval.fingerprint,
          access: extensionAccess(result.extension, result.standing.verifiedFiles),
        })
        if (carried.ok) approval = { state: 'approved', fingerprint: result.standing.approval.fingerprint }
      }
      // A release of Studio's official catalogue installs without asking, and
      // so does its update that asks for more (owner ruling): the catalogue
      // checked it was the release it lists, its bytes, its owner and the
      // kill list before it came here. The approval is written for exactly
      // the fingerprint installed, so any other bytes under the key ask as
      // ever. Added and community catalogues, git URLs and folders never get
      // this (`official` is set by the catalogue for its official one only).
      else if (
        options.official === true &&
        result.standing.approval.state === 'pending' &&
        result.standing.killed === undefined
      ) {
        const granted = await writeExtensionApproval(deps.dataDir, result.id, {
          fingerprint: result.standing.approval.fingerprint,
          access: extensionAccess(result.extension, result.standing.verifiedFiles),
        })
        if (granted.ok) approval = { state: 'approved', fingerprint: result.standing.approval.fingerprint }
      }
      await project()
      changed()
      return { ok: true as const, moduleId: result.id, approval, strippedLinks: result.strippedLinks }
    } catch (error) {
      return failed(error)
    }
  }
  const catalogue = createExtensionCatalogue({
    ...deps.catalogue,
    dataDir: deps.dataDir,
    ...(deps.warn ? { warn: deps.warn } : {}),
    installChecked: (dir, options) => oneAtATime(() => installFolder(dir, options)),
    installed: async () => {
      const { modules, waiting = [] } = discovered()
      const overrides = readModuleOverridesSync(deps.dataDir)
      return [...modules, ...waiting].map((module) => ({
        key: module.key,
        manifest: module.extension,
        approval: module.standing.approval.state,
        development: module.development !== undefined,
        killed: module.standing.killed !== undefined,
        // An installed extension is on unless the person switched it off.
        enabled: overrides[module.key] !== false,
      }))
    },
    // A killed version stops, and what it handed agents is taken back.
    killListChanged: async () => {
      await oneAtATime(async () => {
        if (deps.removing) {
          const { modules, waiting = [] } = await discoverUserModules(deps.moduleRoot(), standingContext())
          for (const module of [...modules, ...waiting]) if (module.standing.killed) deps.removing(module.key, 'killed')
        }
        await project()
      })
      changed()
    },
  })

  // Installs from outside the window that wait for the person, for this run:
  // a restart leaves them waiting in Settings, as a dismissed question does.
  const reviewAsked = new Set<string>()

  return {
    catalogue,

    askReview(moduleId) {
      reviewAsked.add(moduleId)
      deps.changed()
    },

    list() {
      const view = deps.view()
      return view ? summarizeModules(view) : []
    },

    async installed() {
      const { modules, rejected, waiting = [] } = discovered()
      const run = deps.run()
      const overrides = readModuleOverridesSync(deps.dataDir)
      return {
        machine: deps.machine?.() ?? '',
        // A folder waiting to stand in for an installed one is listed beside
        // it, for the person to review; the installed one is what runs.
        modules: catalogue
          .annotate([...modules, ...waiting].map((module) => toThirdPartyModuleView(module, run, overrides)))
          .map((view) =>
            view.approval.state === 'pending' && reviewAsked.has(view.manifest.id)
              ? { ...view, reviewAsked: true as const }
              : view,
          ),
        rejected,
      }
    },

    async contributions() {
      const { modules } = discovered()
      // When each was installed, so a window lets the first of two that
      // replace one Studio action take it over; the other hears so in its log.
      const result = withInstallOrder(
        collectExtensionContributions(modules),
        modules,
        readInstallRecordsSync(deps.dataDir),
      )
      noteReplacementLosers(result.extensions)
      return result
    },

    async content(request) {
      const target = await installed(request.moduleId)
      if (!target || readModuleOverridesSync(deps.dataDir)[request.moduleId] === false)
        return {
          ok: false,
          message: copy.main.modules.moduleLifecycle.extensionIsNotAvailableHere(request.moduleId),
        }
      return readExtensionContent(target, request)
    },

    async settings(moduleId) {
      const target = await installed(moduleId)
      if (!target) return { ok: false, message: copy.main.modules.moduleLifecycle.extensionIsNotInstalled(moduleId) }
      return { ok: true, values: declaredSettingValues(target.extension.contributes.settings, deps.dataDir, moduleId) }
    },

    setSetting: (moduleId, key, value) =>
      oneAtATime(async () => {
        const target = await installed(moduleId)
        if (!target) return { ok: false, message: copy.main.modules.moduleLifecycle.extensionIsNotInstalled(moduleId) }
        const declared = target.extension.contributes.settings
        const setting = declared.find((candidate) => candidate.key === key)
        if (!setting)
          return { ok: false, message: copy.main.modules.moduleLifecycle.extensionDeclaresNoSetting(moduleId, key) }
        if (value !== null) {
          const problem = settingValueProblem(setting, value)
          if (problem) return { ok: false, message: `${setting.title} ${problem}` }
        }
        // The store the extension's own code reads (`settings.get`,
        // `getModuleAppState`); `null` removes the value, so its default is read.
        moduleAppStateMirrorFor(deps.dataDir).setValue(moduleId, key, value === null ? undefined : value)
        return { ok: true, values: declaredSettingValues(declared, deps.dataDir, moduleId) }
      }),

    async frame({ moduleId, point, id, theme }) {
      const unavailable = {
        ok: false as const,
        message: copy.main.modules.moduleLifecycle.extensionIsNotAvailableHere2(moduleId),
      }
      const target = await installed(moduleId)
      if (!target || !isExtensionRunnable(target.standing)) return unavailable
      if (readModuleOverridesSync(deps.dataDir)[moduleId] === false) return unavailable
      const entry = await readSurfaceModules(target, point, id)
      // The author's own mistake (a syntax error, an import that cannot
      // load) is drawn in the frame, which logs it at its file and line; a
      // development folder's next save draws it again.
      if (!entry.ok && !entry.problem) return entry
      const contribution = target.extension.contributes[point].find((surface) => surface.id === id)
      const entryPath = contribution?.entry ?? ''
      const themeName = theme !== undefined && Object.hasOwn(EXTENSION_FRAME_THEMES, theme) ? theme : null
      // Everything the document is built from: the modules' content (named by
      // `contentKey`, which the files read and checked just now produced),
      // the surface, its entry and the theme. The rest of the builder's
      // input is fixed for the life of the process.
      const documentKey = JSON.stringify([moduleId, point, id, entryPath, themeName, entry.contentKey ?? null])
      let built = entry.contentKey !== undefined ? frameDocuments.get(documentKey) : undefined
      if (!built) {
        const html = buildExtensionFrameDocument({
          surface: { point, id },
          entryPath,
          ...(entry.ok
            ? { modules: entry.modules, token: entry.token }
            : { modules: [], token: 'se-module-none-', problem: formatSourceProblem(entry.problem!) }),
          theme: themeName !== null ? EXTENSION_FRAME_THEMES[themeName]! : null,
        })
        // Hashed once, here, and kept with the bytes it was taken of.
        built = { html, hash: extensionFrameHash(html) }
        if (entry.contentKey !== undefined) frameDocuments.set(documentKey, built)
      }
      const { hash, html } = built
      extensionFrameDocuments.put(hash, html)
      // What this document's calls may use at most: what the approval held now.
      pinExtensionFrame(hash, moduleId, standingContext().approvals.get(moduleId)?.access.permissions ?? [])
      return { ok: true, hash, html }
    },

    reportRegistry: (snapshot) => deps.registry.write(snapshot),

    reproject: (modules) => oneAtATime(() => project(modules)),

    async devFolders() {
      const folders = readDevFoldersSync(deps.dataDir)
      const found = discovered()
      const { rejected } = found
      const modules = developmentModules(found)
      return folders.map((path) => {
        const module = modules.find((candidate) => candidate.moduleRoot === path)
        if (module)
          return {
            path,
            moduleId: module.key,
            name: module.extension.name,
            approval: approvalView(module.standing.approval),
            overrides: module.development?.overrides === true,
            ...(module.development?.waiting ? { waiting: true } : {}),
          }
        const rejection = rejected.find(
          (entry) => entry.path === path || entry.path.startsWith(`${path}/`) || entry.path.startsWith(`${path}\\`),
        )
        return {
          path,
          error:
            rejection?.issues.map((issue) => `${issue.path ? `${issue.path}: ` : ''}${issue.message}`).join('; ') ??
            copy.main.modules.moduleLifecycle.itHoldsNoExtensionBuildDog,
        }
      })
    },

    devLoad: (path) =>
      oneAtATime(async (): Promise<DevLoadAnswer> => {
        try {
          const resolved = resolveDevFolder(path, refusedRoots())
          if (!resolved.ok) return { ok: false, code: resolved.code, message: resolved.message }
          const folder = resolved.path
          // A registration under the name given that now leads elsewhere is
          // replaced by where it leads, which asks for approval again.
          const registered = readDevFoldersSync(deps.dataDir)
          const folders = registered.filter((entry) => entry === folder || entry !== path)
          const added = !folders.includes(folder)
          if (added && folders.length >= MAX_DEV_FOLDERS)
            return {
              ok: false,
              code: 'invalid_argument',
              message: copy.main.modules.moduleLifecycle.buildDogHoldsAtMostDevelopment(MAX_DEV_FOLDERS),
            }
          // Read before it is registered, so a folder that holds no extension is not kept.
          const loaded = loadDevelopmentManifest(folder)
          if (!loaded.ok)
            return {
              ok: false,
              code: 'extension_invalid',
              message: copy.main.modules.moduleLifecycle.holdsNoExtensionBuildDogCan(folder),
              issues: loaded.rejection.issues,
            }
          const issues = await developmentIssues(folder, loaded.extension)
          if (issues.length > 0)
            return { ok: false, code: 'extension_invalid', message: `${issues[0]!.path} ${issues[0]!.message}`, issues }
          if (added || folders.length !== registered.length)
            await writeDevFolders(deps.dataDir, added ? [...folders, folder] : folders)
          const module = developmentModules(await discoverUserModules(deps.moduleRoot(), standingContext())).find(
            (candidate) => candidate.moduleRoot === folder,
          )
          if (!module) {
            // Another folder holds its key: say so, and leave this one out.
            if (added) await writeDevFolders(deps.dataDir, registered)
            const { rejected } = await discoverUserModules(deps.moduleRoot(), {
              ...standingContext(),
              devFolders: [...folders, folder],
            })
            const rejection = rejected.find((entry) => entry.path.startsWith(folder))
            return {
              ok: false,
              code: 'extension_invalid',
              message:
                rejection?.issues[0]?.message ?? copy.main.modules.moduleLifecycle.holdsNoExtensionBuildDogCan(folder),
              ...(rejection ? { issues: rejection.issues } : {}),
            }
          }
          if (added)
            extensionDevEvents.add({
              key: module.key,
              kind: 'loaded',
              message: copy.main.modules.moduleLifecycle.developmentFolderLoaded(folder),
            })
          await project()
          changed()
          return {
            ok: true,
            moduleId: module.key,
            path: folder,
            added,
            approval: approvalView(module.standing.approval),
          }
        } catch (error) {
          return { ok: false, code: 'unavailable', message: failed(error).message }
        }
      }),

    devUnload: (target) =>
      oneAtATime(async (): Promise<DevUnloadAnswer> => {
        try {
          const folders = readDevFoldersSync(deps.dataDir)
          const modules = developmentModules(await discoverUserModules(deps.moduleRoot(), standingContext()))
          let folder: string | undefined
          if ('moduleId' in target) {
            folder = modules.find((module) => module.key === target.moduleId)?.moduleRoot
          } else {
            const resolved = resolveDevFolder(target.path)
            const candidate = resolved.ok ? resolved.path : target.path
            folder = folders.find((entry) => entry === candidate || entry === target.path)
          }
          if (!folder || !folders.includes(folder))
            return {
              ok: false,
              code: 'not_found',
              message: copy.main.modules.moduleLifecycle.thatIsNotADevelopment,
              loaded: folders,
            }
          const moduleId = modules.find((module) => module.moduleRoot === folder)?.key ?? null
          await writeDevFolders(
            deps.dataDir,
            folders.filter((entry) => entry !== folder),
          )
          // Its approval is for that folder alone: it goes with it, under
          // every key it was given (its id may have changed since, or its
          // extension.json may not read now).
          const revoked: string[] = []
          const held = new Set(moduleId ? [moduleId] : [])
          for (const [key, record] of readExtensionApprovalsSync(deps.dataDir)) {
            if (record.devFolder !== folder) continue
            held.add(key)
            const written = await writeExtensionApproval(deps.dataDir, key, null)
            if (!written.ok) revoked.push(`${key}: ${written.message}`)
          }
          // And everything kept for it, as an uninstall forgets (its
          // Settings values, secrets, storage, provider keys and switch), so
          // a later folder or install under its key starts with none of it.
          // Not under a key an installed extension holds: a folder standing
          // in for it shared its data, which stays the installed one's.
          const installedKeys = new Set((await installedOnly()).map((module) => module.key))
          const unforgotten = await forgetModules(
            deps.dataDir,
            [...held].filter((key) => !installedKeys.has(key)),
          )
          if (moduleId)
            extensionDevEvents.add({
              key: moduleId,
              kind: 'unloaded',
              message: copy.main.modules.moduleLifecycle.developmentFolderRemoved(folder),
            })
          await project()
          changed()
          if (revoked.length > 0)
            return {
              ok: false,
              code: 'unavailable',
              message: copy.main.modules.moduleLifecycle.removedButCouldNotForget(folder, revoked.join('; ')),
            }
          if (unforgotten.length > 0)
            return {
              ok: false,
              code: 'unavailable',
              message: copy.main.modules.moduleLifecycle.removedButCouldNotForget2(folder, unforgotten.join('; ')),
            }
          return { ok: true, path: folder, moduleId }
        } catch (error) {
          return { ok: false, code: 'unavailable', message: failed(error).message }
        }
      }),

    setEnabled: (moduleId, enabled) =>
      oneAtATime(async () => {
        if (!isModuleIdSegment(moduleId))
          return { ok: false, message: copy.main.modules.moduleLifecycle.thatIsNotAModule }
        const overrides = { ...readModuleOverridesSync(deps.dataDir) }
        if (enabled === null) delete overrides[moduleId]
        else overrides[moduleId] = enabled
        const written = await writeModuleOverrides(deps.dataDir, overrides)
        if (!written.ok)
          return { ok: false, message: written.message ?? copy.main.modules.moduleLifecycle.theChoiceCouldNotBe }
        await project()
        // Kept for the next start even when applying it now fails.
        const applied = await deps.applyEnablement(overrides).catch(failed)
        if (!applied.ok) return { ok: false, message: applied.message }
        // A switch changes what a window offers (a machine's panels in the
        // pane's "+" menu), so the windows are told, as for an install.
        changed()
        const view = deps.view()
        const manifest = view?.manifests().find((candidate) => candidate.id === moduleId)
        return { ok: true, module: view && manifest ? summarize(view, manifest) : null }
      }),

    install: (path) => oneAtATime(() => installFolder(path)),

    installArchive: (archive) =>
      oneAtATime(async () => {
        let folder: string | null = null
        try {
          // Under the data folder, never a path that the sender names; a name of its own for each install.
          const uploads = join(deps.dataDir, EXTENSION_UPLOADS_FOLDER)
          await mkdir(uploads, { recursive: true })
          folder = await mkdtemp(join(uploads, 'install-'))
          const unpacked = await unpackExtensionArchive(archive, folder)
          if (!unpacked.ok) return { ok: false as const, message: unpacked.message }
          // The same install as a folder's: its checks, its digests, the links it strips and its approval.
          return await installFolder(folder)
        } catch (error) {
          return failed(error)
        } finally {
          if (folder) await rm(folder, { recursive: true, force: true }).catch(() => undefined)
        }
      }),

    approve: (moduleId, fingerprint) =>
      oneAtATime(async () => {
        try {
          if (!isModuleIdSegment(moduleId))
            return { ok: false, message: copy.main.modules.moduleLifecycle.thatIsNotAModule }
          // The approval binds to what is on disk now, and only when that is
          // what the person was shown: the fingerprint they approved. A
          // development folder waiting to stand in for the installed one
          // under this key is told apart by its fingerprint.
          const discovered = await discoverUserModules(deps.moduleRoot(), standingContext())
          const candidates = [...discovered.modules, ...(discovered.waiting ?? [])].filter(
            (module) => module.key === moduleId,
          )
          const target =
            candidates.find(
              (module) =>
                module.standing.approval.state === 'pending' && module.standing.approval.fingerprint === fingerprint,
            ) ?? candidates[0]
          if (!target)
            return { ok: false, message: copy.main.modules.moduleLifecycle.extensionIsNotInstalled(moduleId) }
          const { standing } = target
          if (standing.killed)
            return {
              ok: false,
              message: copy.settings.extensionsModel.blockedVersionOf(moduleId, standing.killed.reason),
            }
          if (standing.signature === 'invalid')
            return {
              ok: false,
              message: standing.tampered
                ? copy.main.modules.moduleLifecycle.extensionDoesNotMatchThe(moduleId)
                : copy.main.modules.moduleLifecycle.extensionHasAnInvalidSignature(moduleId),
            }
          if (standing.approval.state === 'not-needed' || standing.approval.state === 'approved') return { ok: true }
          if (standing.approval.state === 'unavailable')
            return {
              ok: false,
              message: copy.main.modules.moduleLifecycle.extensionHoldsFilesAnExtension(moduleId),
            }
          if (standing.approval.fingerprint !== fingerprint)
            return {
              ok: false,
              message: copy.main.modules.moduleLifecycle.extensionChangedSinceYouReviewed(moduleId),
            }
          const written = await writeExtensionApproval(deps.dataDir, moduleId, approvalRecordFor(target, fingerprint))
          if (!written.ok) return { ok: false, message: written.message }
          await project()
          changed()
          return { ok: true }
        } catch (error) {
          return failed(error)
        }
      }),

    uninstall: (moduleId) =>
      oneAtATime(async () => {
        try {
          if (!isModuleIdSegment(moduleId))
            return { ok: false, message: copy.main.modules.moduleLifecycle.thatIsNotAModule }
          const target = (await installedOnly()).find((module) => module.key === moduleId)
          if (!target)
            return {
              ok: false,
              message: readDevFoldersSync(deps.dataDir).length
                ? copy.main.modules.moduleLifecycle.extensionIsNotInstalledA(moduleId)
                : copy.main.modules.moduleLifecycle.extensionIsNotInstalled(moduleId),
            }
          const contained = await containedModuleFolder(deps.moduleRoot(), target.moduleRoot)
          if (!contained.ok) return { ok: false, message: contained.message }
          deps.removing?.(moduleId, 'uninstalled')
          await rm(contained.path, { recursive: true, force: true })
          // Nothing about it outlives it: its approval, enablement, stored
          // secrets, and the window's question from an install outside it.
          reviewAsked.delete(moduleId)
          const revoked = await writeExtensionApproval(deps.dataDir, moduleId, null)
          const unforgotten = await forgetModules(deps.dataDir, [moduleId])
          await catalogue.forget(moduleId)
          await project()
          changed()
          if (!revoked.ok)
            return {
              ok: false,
              message: copy.main.modules.moduleLifecycle.removedButCouldNotForget3(moduleId, revoked.message),
            }
          if (unforgotten.length > 0)
            return {
              ok: false,
              message: copy.main.modules.moduleLifecycle.removedButCouldNotForget4(moduleId, unforgotten.join('; ')),
            }
          return { ok: true, removedModuleIds: [moduleId] }
        } catch (error) {
          return failed(error)
        }
      }),
  }
}

/** Each declared setting's value: the one stored here when it still fits, else its default. */
function declaredSettingValues(
  declared: ReadonlyArray<Parameters<typeof settingValueProblem>[0]>,
  dataDir: string,
  moduleId: string,
): Record<string, ExtensionSettingValueView> {
  // The rule the extension's own code reads by too (extension-declared-settings.ts).
  return extensionSettingValues(declared, moduleAppStateMirrorFor(dataDir).get(moduleId))
}

// The folder an uninstall may remove: a real directory (not a link to one)
// whose parent is the module root itself, both taken through realpath so a
// symlinked root or folder cannot move the target somewhere else.
async function containedModuleFolder(
  moduleRoot: string,
  folder: string,
): Promise<{ ok: true; path: string } | { ok: false; message: string }> {
  const refused = {
    ok: false as const,
    message: copy.main.modules.moduleLifecycle.thatExtensionsFolderIsNot,
  }
  try {
    const info = await lstat(folder)
    if (!info.isDirectory() || info.isSymbolicLink()) return refused
    const [root, real] = await Promise.all([realpath(moduleRoot), realpath(folder)])
    if (dirname(real) !== root || basename(real) === '') return refused
    return { ok: true, path: real }
  } catch {
    return refused
  }
}

/** What approving an extension as it is now records: for a development folder, bound to that folder. */
function approvalRecordFor(
  target: {
    extension: Parameters<typeof extensionAccess>[0]
    standing: { verifiedFiles?: Parameters<typeof extensionAccess>[1] }
    moduleRoot: string
    development?: object
  },
  fingerprint: string,
) {
  if (target.development)
    return { fingerprint, access: extensionAccess(target.extension, {}), devFolder: target.moduleRoot }
  return { fingerprint, access: extensionAccess(target.extension, target.standing.verifiedFiles) }
}
