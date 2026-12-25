import { isDraft, original } from 'immer'

import type { PluginCatalogEntry, PluginCatalogStatus } from '../../../../shared/workspace'
import { reuseUnchanged } from '../../utils/reuseUnchanged'
import { rememberCustomAgentNames } from '../../utils/customAgentNames'
import { extensionsApi, type ExtensionsApi, windowHasStudio } from '../../studio/extensions'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import { refreshGate } from './refreshGate'

// `resumeCapabilitiesForCli` moved to the shared resume-capability module
// (main-process consumers resolve caps from
// the same catalog shape); this re-export keeps every existing import site
// working unchanged.
export { resumeCapabilitiesForCli } from '../../../../shared/agent-cli-resume'

export interface PluginsSliceState {
  pluginCatalogEntries: PluginCatalogEntry[]
  pluginCatalogStatus: PluginCatalogStatus
  pluginCatalogError: string | null
}

interface RefreshPluginCatalogOptions {
  // Background re-sync (e.g. window focus): don't flip the catalog to `loading`
  // and don't wipe a working catalog on a transient failure. The explicit
  // startup load and Settings retry stay foreground so their loading/error
  // states still surface.
  background?: boolean
}

interface PluginsSliceActions {
  refreshPluginCatalog: (options?: RefreshPluginCatalogOptions) => Promise<void>
}

export type PluginsSlice = PluginsSliceState & PluginsSliceActions

type PluginsSliceSet = (mutator: (state: PluginsSliceState) => void) => void

type PluginsApi = Pick<ExtensionsApi, 'pluginsList'>

function getPluginsApi(): PluginsApi | null {
  return windowHasStudio() ? extensionsApi : null
}

export function createPluginsSlice(
  set: PluginsSliceSet,
  deps: { getApi?: () => PluginsApi | null } = {},
): PluginsSlice {
  const getApi = deps.getApi ?? getPluginsApi
  const runRefresh = async ({ background = false }: RefreshPluginCatalogOptions): Promise<void> => {
    if (!background) {
      set((state) => {
        state.pluginCatalogStatus = 'loading'
        state.pluginCatalogError = null
      })
    }

    const api = getApi()
    if (!api) {
      // A background re-sync keeps the last-known-good catalog; only the
      // foreground load reports the unavailable API as an error state.
      if (!background) {
        set((state) => {
          state.pluginCatalogEntries = []
          state.pluginCatalogStatus = 'error'
          state.pluginCatalogError = copy.store.slices.pluginsSlice.pluginRegistryAPIIsUnavailable
        })
      }
      return
    }

    try {
      const result = await api.pluginsList()
      if (result.ok)
        rememberCustomAgentNames(
          result.plugins.flatMap(({ id, displayName, source }) =>
            source === 'custom' ? [{ id, name: displayName }] : [],
          ),
        )
      set((state) => {
        if (result.ok) {
          // Main hands back the whole answer on every read, and a background
          // re-read usually finds nothing new: what reads the same keeps its
          // object, so the window's return re-renders only what moved.
          const previous = isDraft(state.pluginCatalogEntries)
            ? original(state.pluginCatalogEntries)
            : state.pluginCatalogEntries
          const next = reuseUnchanged(previous, result.plugins)
          if (next !== previous) state.pluginCatalogEntries = next
          state.pluginCatalogStatus = 'ready'
          state.pluginCatalogError = null
        } else if (!background) {
          state.pluginCatalogEntries = []
          state.pluginCatalogStatus = 'error'
          state.pluginCatalogError = result.message
        }
      })
    } catch (error) {
      if (!background) {
        set((state) => {
          state.pluginCatalogEntries = []
          state.pluginCatalogStatus = 'error'
          state.pluginCatalogError = errorMessage(error)
        })
      }
    }
  }

  const refresh = refreshGate(runRefresh)

  return {
    pluginCatalogEntries: [],
    pluginCatalogStatus: 'loading',
    pluginCatalogError: null,

    refreshPluginCatalog: (options = {}) => refresh(options),
  }
}

interface EventTargetLike {
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

interface VisibilityDocLike extends EventTargetLike {
  readonly visibilityState: DocumentVisibilityState
}

// Wires window focus + document visibility ("visible") to a catalog refresh,
// the approved v1 substitute for a `plugins:changed` push event so plugins
// installed/removed while the user was away show up when they return. Returns a
// cleanup that removes both listeners. Guarded for non-browser execution and
// injectable for tests.
export function subscribePluginCatalogRefreshOnFocus(
  refresh: () => void,
  overrides: { win?: EventTargetLike | null; doc?: VisibilityDocLike | null } = {},
): () => void {
  const win = overrides.win ?? (typeof window === 'undefined' ? null : window)
  const doc = overrides.doc ?? (typeof document === 'undefined' ? null : document)
  if (!win && !doc) return () => {}

  const onFocus = (): void => refresh()
  const onVisibility = (): void => {
    if (!doc || doc.visibilityState === 'visible') refresh()
  }

  win?.addEventListener('focus', onFocus)
  doc?.addEventListener('visibilitychange', onVisibility)

  return () => {
    win?.removeEventListener('focus', onFocus)
    doc?.removeEventListener('visibilitychange', onVisibility)
  }
}
