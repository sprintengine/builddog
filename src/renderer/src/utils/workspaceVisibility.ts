import { isDogChat } from '../../../shared/dog'
import { isResidentChat } from '../../../shared/residents'
import type { WorkspaceMode } from '../../../shared/workspace-mode'
import { getRendererHost, selectModuleEnabled } from '../modules'
import type { ModuleEnablementOverrides } from '../../../shared/modules/manifest'

// Workspace-mode predicates so the sidebar rail, the palette and tests can all
// import them. Callers pass any object carrying a `mode`; a record's `agents`
// are read too, for Dog's mark. Rail-hidden-ness for a module-registered type
// is a registered-type query (`hiddenFromRail`), so this file reads the
// renderer host.
type WorkspaceModeInput = {
  mode: WorkspaceMode
  agents?: Parameters<typeof isDogChat>[0]['agents'] & Parameters<typeof isResidentChat>[0]['agents']
}

function moduleEnabledFromOverrides(
  moduleOverrides?: ModuleEnablementOverrides,
): ((moduleId: string) => boolean) | undefined {
  return moduleOverrides ? (moduleId) => selectModuleEnabled(moduleOverrides, moduleId) : undefined
}

// True for a workspace whose registered type set `hiddenFromRail` and whose
// owning module is enabled. When the module is disabled (or the type is not
// registered) this is false, so a persisted workspace of that type can appear
// on the rail as an absence surface rather than vanishing with its door.
export function isRailHiddenModuleWorkspace(
  workspace: WorkspaceModeInput,
  moduleOverrides?: ModuleEnablementOverrides,
): boolean {
  const types = getRendererHost().getWorkspaceTypes(moduleEnabledFromOverrides(moduleOverrides))
  return types.some((type) => type.id === workspace.mode && type.hiddenFromRail === true)
}

// True when the workspace should not appear in the normal workspace rail.
// Hidden-ness is derived from a registered type that set `hiddenFromRail` —
// never a persisted field. Such a type is a background residency for its
// module's agent terminals; its own door is how the work is found. The flag
// lives on the registered type, so disabling the module un-hides a persisted
// workspace of that type and the absence surface can name the module.
//
// Hidden means hidden from DISCOVERY, not disabled: they stay in the store, in
// window assignments, and mounted/activatable, and an active hidden workspace
// renders its own layout, header, and tabs exactly like any other. What they
// never do is render as a Projects-list row, a keyboard switch target, or a
// command-palette result.
//
// Dog's own chat is hidden the same way, by the mark on its agent's record: he
// is not one of the conversations, and his button on the app rail opens him. A
// long-lived agent's own chat is hidden so too.
export function isHiddenFromRail(workspace: WorkspaceModeInput, moduleOverrides?: ModuleEnablementOverrides): boolean {
  return isDogChat(workspace) || isResidentChat(workspace) || isRailHiddenModuleWorkspace(workspace, moduleOverrides)
}
