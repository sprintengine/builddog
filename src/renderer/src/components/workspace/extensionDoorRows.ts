import { useEffect, useMemo, useState } from 'react'

import { getRendererHost, onThirdPartyRendererModulesLoaded, selectModuleEnabled } from '../../modules'
import type { SurfaceIconComponent } from '../../modules/renderer-host'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { selectActiveWorkspaceId } from '../../store/windowChatViews'
import { extensionContributionRows } from './extensionContributionRows'
import { BacklogGlyph } from './pane/paneKinds'
import { copy } from '../../../../shared/copy'

// The rows under "Extensions" on the Extensions page: Design, the Backlog,
// then every installed extension's door, resolved against the live registry
// (what each is called, what it looks like, and what Open does). A row whose
// module is off is simply not there, because every lookup goes through the
// host's enablement filter.

export type ExtensionDoorRow = {
  /** Stable and unique in the list; a React key. */
  key: string
  /**
   * The name its count and news are filed under: `design`, or an installed
   * door's surface id. Null for the Backlog, which has no news of its own.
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
  const closeGlobalSurface = useWorkspaceStore((s) => s.closeGlobalSurface)
  const openPaneTab = useWorkspaceStore((s) => s.openPaneTab)
  const hasChat = useWorkspaceStore((s) => selectActiveWorkspaceId(s) !== null)
  // Third-party renderer modules can finish loading after the first render.
  // Without this bump their doors would stay off the page until an unrelated
  // module toggle or a reload.
  const [registryGeneration, setRegistryGeneration] = useState(0)
  useEffect(() => onThirdPartyRendererModulesLoaded(() => setRegistryGeneration((n) => n + 1)), [])
  const globalSurfaces = useMemo(
    () => getRendererHost().getGlobalSurfaces((id) => selectModuleEnabled(moduleOverrides, id)),
    [moduleOverrides, registryGeneration],
  )

  return useMemo(() => {
    const rows: ExtensionDoorRow[] = []
    const design = globalSurfaces.find((surface) => surface.id === 'design')
    if (design) {
      rows.push({
        key: 'design',
        rowId: 'design',
        moduleId: design.moduleId,
        label: design.label ?? copy.workspace.extensionDoorRows.design,
        summary: copy.workspace.extensionDoorRows.designSummary,
        ...(design.Icon ? { Icon: design.Icon } : {}),
        open: () => {
          design.onOpen?.()
          openGlobalSurface(design.id)
        },
      })
    }
    // The Backlog is a tab of the chat's pane rather than a door (owner
    // ruling 2026-11-07). Open leaves the page for the chat beside it and
    // opens the tab there. With no chat in the window there is nothing to
    // open it on, so the row is not offered.
    if (hasChat && selectModuleEnabled(moduleOverrides, 'backlog')) {
      rows.push({
        key: 'pane:backlog',
        rowId: null,
        moduleId: 'backlog',
        label: copy.workspace.extensionDoorRows.backlog,
        summary: copy.workspace.extensionDoorRows.backlogSummary,
        Icon: BacklogGlyph,
        open: () => {
          const activeWorkspaceId = selectActiveWorkspaceId(useWorkspaceStore.getState())
          if (!activeWorkspaceId) return
          closeGlobalSurface()
          openPaneTab(activeWorkspaceId, { kind: 'backlog' })
        },
      })
    }
    return [...rows, ...extensionContributionRows({ surfaces: globalSurfaces, openGlobalSurface })]
  }, [closeGlobalSurface, globalSurfaces, hasChat, moduleOverrides, openGlobalSurface, openPaneTab])
}
