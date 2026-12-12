import { useEffect, useMemo, useState } from 'react'

import { getRendererHost, onThirdPartyRendererModulesLoaded, selectModuleEnabled } from '../../modules'
import type { SurfaceIconComponent } from '../../modules/renderer-host'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { extensionContributionRows } from './extensionContributionRows'

// The rows under "Extensions" on the Extensions page: every
// installed extension's door, resolved against the live registry
// (what each is called, what it looks like, and what Open does). A row whose
// module is off is simply not there, because every lookup goes through the
// host's enablement filter.

export type ExtensionDoorRow = {
  /** Stable and unique in the list; a React key. */
  key: string
  /**
   * The name its count and news are filed under: an installed door's surface
   * id. Null for a row that has no news of its own.
   */
  rowId: string | null
  /** The module that contributed the row. */
  moduleId: string
  label: string
  /** What it is for, for the app's own parts; an installed door says nothing it did not declare. */
  summary?: string
  Icon?: SurfaceIconComponent
  /** Open it in the main area. */
  open: () => void
}

export function useExtensionDoorRows(): ExtensionDoorRow[] {
  const moduleOverrides = useWorkspaceStore((s) => s.appSettings.modules)
  const openGlobalSurface = useWorkspaceStore((s) => s.openGlobalSurface)
  // Third-party renderer modules can finish loading after the first render.
  // Without this bump their doors would stay off the page until an unrelated
  // module toggle or a reload.
  const [registryGeneration, setRegistryGeneration] = useState(0)
  useEffect(() => onThirdPartyRendererModulesLoaded(() => setRegistryGeneration((n) => n + 1)), [])
  const globalSurfaces = useMemo(
    () => getRendererHost().getGlobalSurfaces((id) => selectModuleEnabled(moduleOverrides, id)),
    [moduleOverrides, registryGeneration],
  )

  return useMemo(
    () => extensionContributionRows({ surfaces: globalSurfaces, openGlobalSurface }),
    [globalSurfaces, openGlobalSurface],
  )
}
