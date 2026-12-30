import { COMING_SOON_MODULE_MANIFESTS } from '../../modules'
import { EmptyState, PrimaryButton } from '../ui'
import { copy as appCopy } from '../../../../shared/copy'

// Explicit absence surfaces for module-owned UI. A workspace whose
// mode's module is not installed — fresh machine, uninstalled — must render a
// labeled state with a way to the extensions, never a blank pane or a grid of
// dead tabs. Data-safe by construction: nothing here
// mutates the workspace; installing the module renders it again.

// Last-known display label for a mode with no registered workspace type: the
// bundled-but-inactive (dev-only) manifests still know their names; anything
// else (an extension) falls back to the capitalized mode id.
export function moduleLabelForMode(mode: string): string {
  const comingSoon = COMING_SOON_MODULE_MANIFESTS.find((manifest) => manifest.id === mode)
  if (comingSoon) return comingSoon.displayName
  return mode.charAt(0).toUpperCase() + mode.slice(1)
}

/**
 * What to call the module that a workspace's mode needs, or null for a
 * workspace that renders its own layout.
 *
 * `standard` is the shell's own mode. Any other mode is a saved chat of a
 * workspace type that nothing here registers any more, and the mode string is
 * all there is to name it by. Absence is a surface, never a blank (epic rule).
 */
export function absentWorkspaceModule(mode: string): string | null {
  return mode === 'standard' ? null : moduleLabelForMode(mode)
}

export function ModuleNotInstalledSurface({
  label,
  onOpenMarketplace,
}: {
  label: string
  onOpenMarketplace: () => void
}) {
  // The kit's empty state: this and the door surface below
  // were their own dialect — `text-meta` title, `text-micro` body, and one of
  // them painting `bg-app` while the other painted nothing. The wrapper keeps
  // the `role="note"` labelling, which is this surface's own contract.
  return (
    <div
      role="note"
      aria-label={appCopy.workspace.moduleAbsenceSurfaces.moduleNotInstalled}
      className="h-full bg-[color:var(--bg-app)]"
    >
      <EmptyState
        title={appCopy.workspace.moduleAbsenceSurfaces.isnTInstalled(label)}
        body={appCopy.workspace.moduleAbsenceSurfaces.thisWorkspaceNeedsTheModule2(label)}
        action={
          <PrimaryButton size="sm" onClick={onOpenMarketplace}>
            {appCopy.workspace.moduleAbsenceSurfaces.findItInPlugins}
          </PrimaryButton>
        }
      />
    </div>
  )
}

// A top-level door whose owning module is absent: the persisted
// `activeGlobalSurface` id names a surface that never registered (module not
// installed) or whose module is disabled. Same rule as the workspace surface
// above — a labeled state with a way to the extensions, never a blank pane — and the
// persisted id is never cleared: reinstalling lands the user back on this door.
export function DoorModuleNotInstalledSurface({
  label,
  installed = false,
  onOpenExtensions,
}: {
  label: string
  /** True when the module is on the machine but disabled — the copy stays honest. */
  installed?: boolean
  onOpenExtensions: () => void
}) {
  return (
    <div role="note" aria-label={appCopy.workspace.moduleAbsenceSurfaces.doorModuleNotInstalled} className="h-full">
      <EmptyState
        title={label}
        body={
          installed
            ? appCopy.workspace.moduleAbsenceSurfaces.theModuleIsTurnedOff(label)
            : appCopy.workspace.moduleAbsenceSurfaces.theModuleIsnTInstalled(label)
        }
        action={
          <PrimaryButton size="sm" onClick={onOpenExtensions}>
            {appCopy.workspace.moduleAbsenceSurfaces.findItInPlugins}
          </PrimaryButton>
        }
      />
    </div>
  )
}
