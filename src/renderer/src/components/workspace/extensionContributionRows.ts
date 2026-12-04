import type { RegisteredGlobalSurface } from '../../modules/renderer-host'
import { doorLabelForSurfaceId } from './globalSurface/absentDoorSurface'
import { EXTENSIONS_CATALOGUE_SURFACE_ID, EXTENSIONS_PAGE_SURFACE_ID } from './extensionsPage'

// The surfaces that are not an installed extension's door: the Extensions
// page itself, the catalogue it browses, and Design, which the page lists
// first under its own name.
const NOT_CONTRIBUTIONS = new Set([EXTENSIONS_PAGE_SURFACE_ID, EXTENSIONS_CATALOGUE_SURFACE_ID, 'design'])

// An installed door's row on the Extensions page. Its `rowId` is its surface
// id, which is the one name that its module's door badge, its `notify` targets
// and the page's count share. A door with several views is still one row: the
// page lists extensions, and Open lands on the door's own first view.
export type ExtensionContributionRow = {
  key: string
  rowId: string
  surfaceId: string
  moduleId: string
  label: string
  Icon?: RegisteredGlobalSurface['Icon']
  open: () => void
}

export function extensionContributionRows({
  surfaces,
  openGlobalSurface,
}: {
  surfaces: readonly RegisteredGlobalSurface[]
  openGlobalSurface: (surfaceId: string) => void
}): ExtensionContributionRow[] {
  return surfaces.flatMap((surface): ExtensionContributionRow[] => {
    if (NOT_CONTRIBUTIONS.has(surface.id)) return []
    return [
      {
        key: `contribution:${surface.id}`,
        rowId: surface.id,
        surfaceId: surface.id,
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
      },
    ]
  })
}
