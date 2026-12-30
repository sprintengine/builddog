// What modules put in the window's band: the controls registered with
// `registerTopBarItem` (the microphone and its siblings). The shell's own
// controls live on the rail, behind the avatar, or on the panel.
//
// The at-rest control groups are capped via `{/* top-bar-group: <name> */}`
// markers asserted by scripts/lint-panel-composition.mjs; keep this file and
// CANONICAL_TOP_BAR_GROUPS (the TopBar inventory) in lockstep.

import React from 'react'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { getRendererHost, selectModuleEnabled } from '../../modules'
import { useModuleRegistryGeneration } from '../../hooks/useModuleRegistryGeneration'
import { ModuleContributionBoundary } from '../../modules/ModuleContributionBoundary'

export function BandActions() {
  const moduleOverrides = useWorkspaceStore((state) => state.appSettings.modules)
  const moduleRegistryGeneration = useModuleRegistryGeneration()
  // Module-contributed top-bar controls, gated on live enablement so a module
  // toggle adds/removes its control without a reload (registry references are
  // stable; the memo recomputes when enablement or the extensions change).
  const moduleTopBarItems = React.useMemo(
    () => getRendererHost().getTopBarItems((moduleId) => selectModuleEnabled(moduleOverrides, moduleId)),
    // moduleRegistryGeneration is the signal, not an input the body reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [moduleOverrides, moduleRegistryGeneration],
  )
  return (
    <div className="app-no-drag flex shrink-0 items-center gap-1.5">
      {/* top-bar-group: module-items */}
      {/* Module-contributed top-bar controls (registerTopBarItem): the mic
       * button and its siblings. Enablement-filtered above, so a module toggle
       * adds/removes its control live. A control that crashes drops out of
       * the bar rather than taking the bar with it. */}
      {moduleTopBarItems.map((item) => (
        <ModuleContributionBoundary
          key={item.id}
          moduleId={item.moduleId}
          surface={`top-bar item "${item.id}"`}
          variant="inline"
        >
          <React.Suspense fallback={null}>
            <item.Component />
          </React.Suspense>
        </ModuleContributionBoundary>
      ))}
    </div>
  )
}
