// What both ways of opening an extension's panel check before a window is
// asked: the app's `extension.open` tool, which any agent may call for any
// installed extension, and an extension's own `studio.openPanel`, which opens
// only its own panels (main-host.ts stamps the extension's id). The extension
// must be installed and loaded here, not on the kill list, approved and
// switched on, and it must have the panel named (its first when none is).

import type { ExtensionOpenRequest, ExtensionOpener } from '../../shared/extension-open'
import type { ExtensionPanelOpenAnswer, ExtensionPanelOpenOrder } from '../module-host/main-host'
import type { ModuleLifecycle } from './module-lifecycle'
import { copy } from '../../shared/copy'

const words = copy.main.modules.extensionPanelOpen

type Refusal = { ok: false; code: string; message: string }

/** What an installed extension's extension.json contributes, as the lifecycle lists it. */
type InstalledContributions = Awaited<
  ReturnType<ModuleLifecycle['installed']>
>['modules'][number]['extension']['contributes']

/** The extension's contributions, when it may be opened now; or why not. */
export async function openableExtension(
  lifecycle: Pick<ModuleLifecycle, 'installed' | 'list'>,
  moduleId: string,
): Promise<{ ok: true; contributes: InstalledContributions } | Refusal> {
  const view = (await lifecycle.installed()).modules.find((module) => module.manifest.id === moduleId)
  if (!view || view.development?.waiting) return refusal('not_found', words.notInstalled(moduleId))
  if (view.killed) return refusal('extension_unavailable', words.killed(moduleId))
  if (view.approval.state === 'pending') return refusal('approval_required', words.waitsForApproval(moduleId))
  if (lifecycle.list().some((module) => module.id === moduleId && !module.enabled))
    return refusal('extension_unavailable', words.switchedOff(moduleId))
  return { ok: true, contributes: view.extension.contributes }
}

/** The panel `panelId` names, or the extension's first; or why there is none. */
export function panelToOpen(
  moduleId: string,
  panels: ReadonlyArray<{ id: string; title: string }>,
  panelId: string | undefined,
): { ok: true; panel: { id: string; title: string } } | Refusal {
  const panel = panelId ? panels.find((candidate) => candidate.id === panelId) : panels[0]
  if (panel) return { ok: true, panel }
  return refusal('not_found', panelId ? words.noPanelNamed(moduleId, panelId) : words.noPanel(moduleId))
}

/**
 * An extension's own `openPanel`, carried out: checked as above, then shown
 * by a window. A panel no window could show (no window open, none holding the
 * workspace) is not a failure: it was not revealed. A panel the extension's
 * extension.json does not list is `invalid_params`, the extension's own mistake.
 */
export async function openExtensionPanel(
  deps: {
    lifecycle: () => Pick<ModuleLifecycle, 'installed' | 'list'> | null
    opener: ExtensionOpener | null
  },
  order: ExtensionPanelOpenOrder,
): Promise<ExtensionPanelOpenAnswer> {
  const lifecycle = deps.lifecycle()
  if (!lifecycle) return refusal('unavailable', words.notLoaded)
  const { moduleId } = order
  const openable = await openableExtension(lifecycle, moduleId)
  if (!openable.ok) return openable
  const found = panelToOpen(moduleId, openable.contributes.panels, order.panel)
  if (!found.ok)
    return refusal(
      'invalid_params',
      order.panel ? words.notInManifestNamed(moduleId, order.panel) : words.notInManifest(moduleId),
    )
  if (!deps.opener) return { ok: true, revealed: false, panel: found.panel.id }
  const request: ExtensionOpenRequest = {
    moduleId,
    panel: found.panel.id,
    title: found.panel.title,
    ...(order.workspaceId ? { workspaceId: order.workspaceId } : {}),
    ...(order.args !== undefined ? { args: order.args } : {}),
    ...(order.background ? { background: true as const } : {}),
    ...(order.personAsked ? { personAsked: true as const } : {}),
  }
  const outcome = await deps.opener(request)
  if (outcome.ok) return { ok: true, revealed: outcome.revealed, panel: found.panel.id }
  // A window that shows the workspace but has not loaded the extension yet is
  // the same answer for the extension: the panel is not on screen.
  return { ok: true, revealed: false, panel: found.panel.id }
}

function refusal(code: string, message: string): Refusal {
  return { ok: false, code, message }
}
