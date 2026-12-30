import type { CapabilityManifest, ModuleEnablementOverrides } from '../../../shared/modules/manifest'
import { activeForChannel } from '../../../shared/modules/dev-only'
import { resolveModuleEnablement } from '../../../shared/modules/resolve'
import { windowModuleMethodCaller } from '../studio/moduleMethods'
import { markStartup } from '../utils/startupTimeline'
import { agentRuntimeRendererModule } from './agent-runtime-module'
import { devToolsRendererModule } from './dev-tools-module'
import { gitRendererModule } from './git-module'
import { scheduledAgentsRendererModule } from './scheduled-agents-module'
import { createRendererHost, type RendererModule } from './renderer-host'
import { setWindowOpener, setWindowTabFocuser } from './window-tab-focus'
import { setContributedSyntaxes } from '../lib/highlight/contributedSyntaxes'
import { setServedThemes } from '../utils/servedThemes'
import { extensionsApi } from '../studio/extensions'
import { watchWindowStudio, windowHasStudio, windowStudioState } from '../studio/windowStudioClient'
import type { Workspace } from '../../../shared/workspace'
import { activeWorkspaceIdOfWindow } from '../store/windowChatViews'

// Bundled renderer capability modules. Features migrate onto the host one at a
// time; this list grows as each renderer surface is extracted from the
// hardcoded factory switch / panel rail.
const BUNDLED_RENDERER_MODULES: RendererModule[] = [
  agentRuntimeRendererModule,
  devToolsRendererModule,
  gitRendererModule,
  scheduledAgentsRendererModule,
]

// Full bundled manifest list. Kept complete in every build channel: it backs
// the reserved-id drift guard (bundled-ids.test.ts) and the anti-impersonation
// set, so a third-party module can never claim a bundled id even in a build
// where the feature itself is absent. Do NOT narrow this to the active set.
export const BUNDLED_RENDERER_MODULE_MANIFESTS: ReadonlyArray<CapabilityManifest> = BUNDLED_RENDERER_MODULES.map(
  (module) => module.manifest,
)

// True only in a real packaged (production) vite renderer build. We key on
// vite's `import.meta.env.PROD` rather than `DEV` on purpose: the test suite
// runs with `DEV` false (tests/setup.ts), which would fold into this gate and
// wrongly drop dev-only modules under test. `PROD` is false there, so the full
// module set stays active under both dev runs and tests, and only the
// production-channel suite (dev-only-gate.test.ts) turns it on. Do NOT
// "simplify" this back to `import.meta.env.DEV`.
const IS_PRODUCTION_BUILD: boolean = import.meta.env.PROD === true

// Active renderer modules for this build channel. Dev-only modules (none today)
// are dropped from a packaged (production) renderer bundle so they are absent everywhere downstream: host registration, the
// enablement universe, profiles, and the Settings → Extensions manager. In a dev
// build the full set is active and the modules remain user-toggleable. See
// src/shared/modules/dev-only.ts.

const ACTIVE_RENDERER_MODULES: ReadonlyArray<RendererModule> = activeForChannel(
  BUNDLED_RENDERER_MODULES,
  (module) => module.manifest.id,
  !IS_PRODUCTION_BUILD,
)

export const ACTIVE_RENDERER_MODULE_MANIFESTS: ReadonlyArray<CapabilityManifest> = ACTIVE_RENDERER_MODULES.map(
  (module) => module.manifest,
)

// Bundled modules that exist but are not active in this build channel — i.e. the
// feature-flagged (dev-only) modules in a production build; empty in a dev build
// where every bundled module is active. The Settings → Extensions manager shows
// these as greyed-out "Coming soon" rows so users can see what's on the way
// without being able to turn them on (they are absent from the enablement
// universe, so they can never resolve enabled).
const ACTIVE_RENDERER_MODULE_IDS = new Set(ACTIVE_RENDERER_MODULE_MANIFESTS.map((m) => m.id))
export const COMING_SOON_MODULE_MANIFESTS: ReadonlyArray<CapabilityManifest> = BUNDLED_RENDERER_MODULE_MANIFESTS.filter(
  (manifest) => !ACTIVE_RENDERER_MODULE_IDS.has(manifest.id),
)

// Eager singleton: registering a panel only stores a (lazy) component reference,
// so there's no render cost. The actual bundle loads when the panel renders.
// Each module registers through a scoped host so its panels record their owning
// module id (used by the factory to gate a host panel by enablement). Only the
// active set registers, so a dev-only module's panels/commands/settings never
// exist on the host in a production build.
const rendererHost = createRendererHost()
for (const module of ACTIVE_RENDERER_MODULES) {
  module.registerRenderer?.(rendererHost.hostFor(module.manifest.id, module.manifest))
}

// The kernel's backends. The store import is deferred so the eager
// module-registry graph stays store-free (unit-test bundles construct this
// module without the store); until it lands (a microtask after boot, before the
// React root renders any panel) the kernel treats every module as enabled. The
// rest rides the same batch, because importing it statically would make boot
// evaluate it before the first paint, for nothing that paint shows.
if (typeof window !== 'undefined') {
  Promise.all([
    import('../store/workspaceStore'),
    import('../utils/modelRegistry'),
    import('../utils/workspaceWorktree'),
    import('./workspace-tabs'),
    import('./registry-snapshot'),
    import('../components/workspace/otherMachines/listedChatAgents'),
    import('../utils/agentEditorReveal'),
    import('../utils/openFileSurface'),
    import('../components/panels/agentChat/subagentViewStack'),
    import('../components/workspace/otherMachines/pairedSubagents'),
  ])
    .then(
      ([
        { useWorkspaceStore },
        modelRegistry,
        workspaceWorktree,
        { createWindowOpener, createWindowTabFocuser, heldChatOfWindow },
        { buildModuleRegistrySnapshot, collectModuleSurfaces, startModuleRegistrySnapshotMirror },
        { listedAgentsOfChat },
        { queueEditorLanding, SURFACE_LANDING_LIFETIME_MS },
        { openFileSurface },
        { openLinkedSubagent },
        { agentsAboveOnRoute },
      ]) => {
        rendererHost.setModuleEnablementResolver((moduleId) =>
          selectModuleEnabled(useWorkspaceStore.getState().appSettings.modules, moduleId),
        )
        const currentWindowId = new URL(window.location.href).searchParams.get('windowId')?.trim() || 'primary'
        if (windowHasStudio()) {
          extensionsApi.onThirdPartyModulesChanged(() => {
            void refreshThirdPartyRendererModules().catch((error) => {
              console.error('[modules] could not refresh installed renderer modules:', error)
            })
          })
        }
        // Mirror the module registry to main, the same way enablement
        // is already mirrored: this process is the only one that knows the whole
        // universe (channel-narrowed bundled modules + loaded third-party ones)
        // and the overrides that resolve it, and main's `module.*` gateway tools
        // must report what the user sees rather than main's own half. It rides
        // the deferred batch above rather than a static import, like every other
        // wiring here — a top-level import would put it on the path to the first
        // paint, which it has no part in. Rebuilt
        // only when the overrides object changes identity — the store hands out a
        // new one exactly when enablement changes — and once more when the
        // third-party modules finish loading, which widens the universe.
        if (windowHasStudio()) {
          const pushSnapshot = extensionsApi.setModuleRegistrySnapshot
          startModuleRegistrySnapshotMirror({
            build: () =>
              buildModuleRegistrySnapshot({
                manifests: enablementUniverse(),
                overrides: useWorkspaceStore.getState().appSettings.modules ?? {},
                surfaces: collectModuleSurfaces(rendererHost),
                channel: IS_PRODUCTION_BUILD ? 'production' : 'development',
                now: Date.now(),
              }),
            push: async (snapshot) => {
              // A refused (malformed) or failed push is reported as undelivered so
              // the mirror re-sends it rather than treating it as landed; main
              // keeps whatever snapshot it already had.
              try {
                return (await pushSnapshot(snapshot)).ok !== false
              } catch {
                return false
              }
            },
            subscribe: (onChange) => {
              let lastOverrides = useWorkspaceStore.getState().appSettings.modules
              const stopStore = useWorkspaceStore.subscribe((state) => {
                if (state.appSettings.modules === lastOverrides) return
                lastOverrides = state.appSettings.modules
                onChange()
              })
              const stopThirdParty = onThirdPartyRendererModulesLoaded(onChange)
              return () => {
                stopStore()
                stopThirdParty()
              }
            },
            // The Studio keeps the registry in memory: one that restarted is
            // told again when the window's connection opens.
            resendOn: (resend) =>
              watchWindowStudio(window.api, () => {
                if (windowStudioState(window.api) === 'open') resend()
              }),
          })
        }
        // A module's renderer half calls its own declared methods over the
        // same client: `extension.read` and `extension.operate`.
        rendererHost.setModuleMethodCaller(windowModuleMethodCaller())
        // Tab focus reaches only the chats that this window holds, through
        // their views (workspace-tabs.ts): a chat on this machine by its
        // record, and a chat on a paired machine by the agents that its
        // machine lists. A chat comes to the front only in this window, and
        // only once its agent or its file tab is known to be there. Bringing
        // a chat forward closes an open door or modal surface
        // (utils/agentTabReveal.ts), which must not happen for a call that
        // then answers false. Its agent's tab comes forward as the sidebar
        // brings one forward for a chat opened by its address: a paired
        // machine's chat has no record here for `revealAgentTerminalTab` to
        // read, so every chat takes that one path.
        const chatSources = {
          listedAgents: listedAgentsOfChat,
          workingRoot: (record: Workspace) => workspaceWorktree.workspaceWorkingRoot(record),
        }
        const windowTabFocuser = createWindowTabFocuser({
          windowId: currentWindowId,
          state: () => useWorkspaceStore.getState(),
          sources: chatSources,
          bringForward: (layerId) => useWorkspaceStore.getState().setActiveWorkspaceForWindow(currentWindowId, layerId),
          revealAgentTab: (layerId, agentId, name, viewKey) =>
            modelRegistry.revealAgentTabOnMount(layerId, agentId, name, viewKey),
          openSubagent: openLinkedSubagent,
          selectFileTab: (layerId, absolutePath) => modelRegistry.focusFileTab(layerId, absolutePath),
          // A surface's open of a file at a line lands as the person's own
          // open of a search hit does: the caret goes there, and the
          // keyboard follows it. Only for a moment, though: a tab that
          // shows no editor now (a Markdown preview) must not move the
          // caret when the person switches it to the source later.
          landFileAt: (layerId, absolutePath, at) =>
            queueEditorLanding(layerId, absolutePath, {
              range: { startLine: at.line, ...(at.column === undefined ? {} : { startColumn: at.column }) },
              takeFocus: true,
              highlight: false,
              until: Date.now() + SURFACE_LANDING_LIFETIME_MS,
            }),
        })
        rendererHost.setTabFocuser(windowTabFocuser)
        // A surface panel's own press reaches the window's tabs without an extension's host (window-tab-focus.ts).
        setWindowTabFocuser(
          windowTabFocuser,
          (workspaceId) =>
            heldChatOfWindow(useWorkspaceStore.getState(), currentWindowId, workspaceId, chatSources)?.layerId ?? null,
          async ({ workspaceId, agentId }) => {
            const held = heldChatOfWindow(useWorkspaceStore.getState(), currentWindowId, workspaceId, chatSources)
            if (!held?.paired) return null
            const under = await agentsAboveOnRoute(held.paired.route, held.paired.chatId, agentId)
            if (!under?.[0] || !windowTabFocuser({ workspaceId, kind: 'chat', id: under[0] })) return null
            openLinkedSubagent(held.layerId, under, agentId)
            return held.layerId
          },
        )
        // A door, which is in no workspace, names the chat or the file's workspace: the chat comes into this
        // window first, in front of the door, as a chat opened from the sidebar does, and then its agent or file.
        setWindowOpener(
          createWindowOpener({
            bringChat: (workspaceId) =>
              useWorkspaceStore.getState().openWorkspaceInWindow(currentWindowId, workspaceId),
            workingRoot: (workspaceId) => {
              const record = useWorkspaceStore.getState().workspaces.find((entry) => entry.id === workspaceId)
              return record ? workspaceWorktree.workspaceWorkingRoot(record) : null
            },
            focusTab: windowTabFocuser,
            openFile: ({ line, ...file }) =>
              openFileSurface({ ...file, ...(line === undefined ? {} : { lineNumber: line }) }),
          }),
        )
        // A module opens its own doors through the store action a rail glyph
        // calls; the kernel has already checked the id is its own.
        rendererHost.setSurfaceOpener((id) => useWorkspaceStore.getState().openGlobalSurface(id))
        // The app's own external-link path: main opens http(s) in the system
        // browser (window:open-external), never in this window.
        if (typeof window.api?.openExternal === 'function') {
          rendererHost.setExternalLinkOpener((url) => window.api.openExternal(url))
        }
        // The workspace this window is showing: its own window record's
        // active workspace, the record WorkspaceManager reads, and null when
        // that id names no open workspace.
        rendererHost.setActiveWorkspaceSource(() => {
          const state = useWorkspaceStore.getState()
          const windowState =
            state.workspaceWindows.find((entry) => entry.id === currentWindowId) ??
            state.workspaceWindows.find((entry) => entry.id === (state.primaryWorkspaceWindowId || 'primary'))
          return activeWorkspaceIdOfWindow(state, windowState)
        })
        // Boot measurement: the deferred batch above is the one part of
        // boot that was moved OUT of the eager chunk to reach the first paint
        // sooner, so how long it takes to settle — and whether it lands before or
        // after first paint — is the evidence for whether that trade was worth
        // making.
        markStartup('renderer.module-wiring-settled')
      },
    )
    .catch((error) => {
      // Windowless bundles (unit tests) have no store; the kernel default
      // applies. Anything else here means module reads run unwired app-wide —
      // say so instead of failing silently.
      if (typeof document !== 'undefined') {
        console.error('[modules] failed to wire kernel resolvers from the workspace store:', error)
      }
    })
}

export function getRendererHost(): ReturnType<typeof createRendererHost> {
  return rendererHost
}

// Approved extensions' contributions join the same host and the same
// enablement universe as bundled modules. Initial loading runs before the
// React root renders; later install/trust changes can add renderer-only
// modules. Consumers are signalled after complete batches, never during a
// half-registered module; enablement toggles gate contributions
// reactively exactly like bundled ones — no reload. Only cleanly loaded
// modules' manifests enter the resolution universe (a module that failed
// mid-registration stays gated off everywhere).
let thirdPartyRendererManifests: ReadonlyArray<CapabilityManifest> = []

// Boot normally awaits loadThirdPartyRendererModules before the React root
// renders, but there is a timeout race: a slow load can land after first
// render. Registry-derived UI (panel scopes, command contributions)
// subscribes here so late-registered types still take effect without a reload.
let thirdPartyRendererModulesLoaded = false
const thirdPartyLoadedListeners = new Set<() => void>()

// The extensions that only other servers have, whose doors the window shows
// (machine-doors.tsx), under module ids of their own.
let machineDoorManifests: ReadonlyArray<CapabilityManifest> = []

function tellRegistryListeners(): void {
  for (const listener of [...thirdPartyLoadedListeners]) {
    try {
      listener()
    } catch (error) {
      console.error('[modules] registry listener failed:', error)
    }
  }
}

/**
 * Follow the doors of every other server that the window reaches, for as long
 * as the window lives, so that each extension's door is merged from all of
 * them. A browser tab has no list of machines, so its doors are drawn from its
 * own server alone.
 */
export function startMachineDoorsInWindow(): void {
  void import('./machine-doors').then(
    ({ startMachineDoors }) =>
      startMachineDoors({
        kernel: rendererHost,
        changed: (manifests) => {
          machineDoorManifests = manifests
          // The enablement universe changed, so every set resolved before it is stale.
          enabledSetCache = new WeakMap()
          tellRegistryListeners()
        },
      }),
    (error) => console.error('[modules] could not follow the doors of other machines:', error),
  )
}

export function onThirdPartyRendererModulesLoaded(listener: () => void): () => void {
  thirdPartyLoadedListeners.add(listener)
  if (thirdPartyRendererModulesLoaded) {
    listener()
  }
  return () => {
    thirdPartyLoadedListeners.delete(listener)
  }
}

let rendererLoadQueue: Promise<void> = Promise.resolve()

export function loadThirdPartyRendererModules(): Promise<void> {
  rendererLoadQueue = rendererLoadQueue.catch(() => undefined).then(() => loadRendererModuleBatch(false))
  return rendererLoadQueue
}

/** Add newly installed renderer-only modules; never replace evaluated code. */
export function refreshThirdPartyRendererModules(): Promise<void> {
  rendererLoadQueue = rendererLoadQueue.catch(() => undefined).then(() => loadRendererModuleBatch(true))
  return rendererLoadQueue
}

async function loadRendererModuleBatch(refresh: boolean): Promise<void> {
  try {
    if (!windowHasStudio()) return
    const [served, drawsFrames, drawsEditors] = await Promise.all([
      extensionsApi.listExtensionContributions(),
      extensionsApi.drawsExtensionFrames(),
      extensionsApi.opensExtensionEditors(),
    ])
    const {
      loadExtensionContributions,
      reconcileExtensionContributions,
      contributionsForRefresh,
      forgetChangedExtensions,
    } = await import('./extension-contributions')
    // What the Studio no longer serves (uninstalled, not approved) leaves first.
    const before = thirdPartyRendererManifests
    const reconciled = reconcileExtensionContributions(before, served)
    // What it serves changed (a development folder's save, an update) is taken out, to register again.
    const changed = refresh ? forgetChangedExtensions(served, (id) => rendererHost.forgetModule(id)) : []
    const kept = reconciled.filter((manifest) => !changed.includes(manifest.id))
    const loaded = loadExtensionContributions(
      rendererHost,
      refresh ? contributionsForRefresh(served) : served,
      drawsFrames,
      drawsEditors,
    )
    thirdPartyRendererManifests = [...kept, ...loaded]
    if (loaded.length > 0 || kept.length !== before.length || kept.some((manifest, i) => manifest !== before[i])) {
      // The memoized enabled-set is keyed per overrides object; the universe just
      // changed, so any set resolved before it is stale. It is cleared before the
      // syntaxes and themes below ask what is switched on.
      enabledSetCache = new WeakMap()
    }
    // The languages they contribute: data, so every served extension's join
    // and leave at once, each while it is switched on.
    setContributedSyntaxes(
      served.extensions.map((entry) => ({
        extensionId: entry.id,
        extensionName: entry.extension.name,
        syntaxes: entry.extension.contributes.syntaxes,
      })),
      (id) => rendererHost.isModuleEnabled(id),
    )
    // And their colour themes, for the picker and for painting the chosen one.
    setServedThemes(
      served.extensions.map((entry) => ({ extensionId: entry.id, themes: entry.extension.contributes.themes })),
      (id) => rendererHost.isModuleEnabled(id),
    )
  } finally {
    thirdPartyRendererModulesLoaded = true
    tellRegistryListeners()
  }
}

// Resolving the module graph is pure but non-trivial (map build + dependency
// fixpoint + topo sort), and `selectModuleEnabled` runs inside many Zustand
// selectors on every store update. Memoize the resolved enabled-set per
// overrides object: the store hands out a new `appSettings.modules` reference
// only when enablement actually changes, so this is one resolution per change
// rather than one per call site per render.
let enabledSetCache = new WeakMap<object, Set<string>>()

function enablementUniverse(): CapabilityManifest[] {
  // Active set only: a dev-only module excluded from this build channel must not
  // resolve as enabled, so it never surfaces a panel, command, or workspace mode.
  return [...ACTIVE_RENDERER_MODULE_MANIFESTS, ...thirdPartyRendererManifests, ...machineDoorManifests]
}

function enabledModuleSet(overrides: ModuleEnablementOverrides): Set<string> {
  if (!overrides || typeof overrides !== 'object') {
    return new Set(resolveModuleEnablement(enablementUniverse(), {}).order)
  }
  let set = enabledSetCache.get(overrides)
  if (!set) {
    set = new Set(resolveModuleEnablement(enablementUniverse(), overrides).order)
    enabledSetCache.set(overrides, set)
  }
  return set
}

// Reactive enablement selector for store subscriptions. Returns a boolean, so
// it's safe to use directly inside useWorkspaceStore selectors.
export function selectModuleEnabled(overrides: ModuleEnablementOverrides, moduleId: string): boolean {
  return enabledModuleSet(overrides).has(moduleId)
}
