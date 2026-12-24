import { useMemo } from 'react'

import { useModuleRegistryGeneration } from '../../hooks/useModuleRegistryGeneration'
import { getRendererHost, selectModuleEnabled } from '../../modules'
import type { RegisteredGlobalSurface } from '../../modules/renderer-host'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { doorLabelForSurfaceId } from './globalSurface/absentDoorSurface'
import { EXTENSIONS_CATALOGUE_SURFACE_ID, EXTENSIONS_PAGE_SURFACE_ID } from './extensionsPage'

// The rows under "Extensions" on the Extensions page: every
// installed extension's door, resolved against the live registry
// (what each is called, what it looks like, and what Open does). A row whose
// module is off is simply not there, because every lookup goes through the
// host's enablement filter.

// The surfaces that are not an installed extension's door: the Extensions
// page itself and the catalogue it browses.
const NOT_CONTRIBUTIONS = new Set([EXTENSIONS_PAGE_SURFACE_ID, EXTENSIONS_CATALOGUE_SURFACE_ID])

export type ExtensionDoorRow = {
  /** Stable and unique in the list; a React key. */
  key: string
  /**
   * The door's surface id, which is the one name that its module's door badge,
   * its `notify` targets and the page's count share. A door with several views
   * is still one row: the page lists extensions, and Open lands on the door's
   * own first view.
   */
  rowId: string
  /** The module that contributed the row. */
  moduleId: string
  label: string
  Icon?: RegisteredGlobalSurface['Icon']
  /** Open it in the main area. */
  open: () => void
}

export function extensionContributionRows({
  surfaces,
  openGlobalSurface,
}: {
  surfaces: readonly RegisteredGlobalSurface[]
  openGlobalSurface: (surfaceId: string) => void
}): ExtensionDoorRow[] {
  return surfaces
    .filter((surface) => !NOT_CONTRIBUTIONS.has(surface.id))
    .map((surface) => ({
      key: `contribution:${surface.id}`,
      rowId: surface.id,
      moduleId: surface.moduleId,
      // A door that named itself only through a sidebar row of its own still
      // needs a name here; the shell's fallback is its capitalised id.
      label: doorLabelForSurfaceId(surface.id, surface.label),
      ...(surface.Icon ? { Icon: surface.Icon } : {}),
      open: () => {
        // A plain open: the door discards any stale deep-link latch first.
        surface.onOpen?.()
        openGlobalSurface(surface.id)
      },
    }))
}

export function useExtensionDoorRows(): ExtensionDoorRow[] {
  const moduleOverrides = useWorkspaceStore((s) => s.appSettings.modules)
  const openGlobalSurface = useWorkspaceStore((s) => s.openGlobalSurface)
  const registryGeneration = useModuleRegistryGeneration()
  const globalSurfaces = useMemo(
    () => getRendererHost().getGlobalSurfaces((id) => selectModuleEnabled(moduleOverrides, id)),
    [moduleOverrides, registryGeneration],
  )

  return useMemo(
    () => extensionContributionRows({ surfaces: globalSurfaces, openGlobalSurface }),
    [globalSurfaces, openGlobalSurface],
  )
}
