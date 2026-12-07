// What a window does with an `extension.open` ask (useExtensionOpenRequests),
// decided apart from doing it so the rules are testable without a window: the
// server checked that the extension is installed and names what it asks for,
// but whether this window has it registered, and shows a workspace to open it
// in, only the window knows.
//
// An ask that names a workspace opens in that workspace's pane and no other:
// at once when the window shows it (`shown`), and when main asks again
// (`held`), in the pane of a workspace the window holds but does not show.
//
// A panel's tab comes to the front of its pane unless the person is busy
// there (typing in the workspace, or with the keyboard in its pane), or the
// extension's own work asked (`background`). Then it opens behind the tab in
// front, the pane stays open or closed as it was, and it is not revealed.

import type { JsonValue } from '../../../../packages/extension-sdk/src/json-value'
import type { ExtensionOpenRequest } from '../../../shared/extension-open'
import type { ExtensionOpenPlace, ExtensionOpenWindowOutcome } from '../../../shared/extension-open-ipc'

/** A panel this window has registered, as the plan needs it. */
export type PlannedPanel = { id: string; title: string }

export type ExtensionOpenContext = {
  /** The workspace this window shows, or null. */
  activeWorkspaceId: string | null
  /** Whether this window holds a workspace (among its chats), shown or not. Absent, only the one it shows. */
  holds?: (workspaceId: string) => boolean
  /** The live panels of one extension in this window, in their order. */
  panelsOf: (moduleId: string) => readonly PlannedPanel[]
  /** The custom editor view ids (`<key>/<editor id>`) that open `file` here, best match first. */
  editorViewsFor: (file: string) => readonly string[]
  /** Whether the person is typing in the workspace, or has the keyboard in its pane. Absent, never. */
  busyIn?: (workspaceId: string) => boolean
}

export type ExtensionOpenPlan =
  | { kind: 'refuse'; outcome: Extract<ExtensionOpenWindowOutcome, { ok: false }> }
  | {
      kind: 'panel'
      workspaceId: string
      moduleId: string
      panel: string
      title: string
      /** Whether the window shows the workspace and the tab comes to the front, where the person can see it. */
      revealed: boolean
      /** Whether the tab comes to the front of its pane (and the pane opens), or waits behind the one in front. */
      activate: boolean
      args?: JsonValue
    }
  | { kind: 'file'; workspaceId: string; file: string; name: string; viewId: string; revealed: boolean }

/**
 * What a window offers `extension.open`, from what it holds: the workspace it
 * shows, when that is a workspace recorded on this machine, and the recorded
 * workspaces it holds that its rail lists. Another machine's chat, held by its
 * address, is no workspace here: a panel cannot open in it, since this window
 * draws only this machine's extensions. A workspace hidden from the rail (the
 * one that hosts scheduled runs) is held only while the window shows it, so a
 * panel never waits where the person cannot go. A workspace that Settings, a
 * door or New chat covers is not shown, only held: an open waits in its pane.
 */
export function extensionOpenScope(window: {
  activeId: string | null
  recordIds: ReadonlySet<string>
  railIds: ReadonlySet<string>
  covered?: boolean
}): { activeWorkspaceId: string | null; heldWorkspaceIds: ReadonlySet<string> } {
  const active = window.activeId !== null && window.recordIds.has(window.activeId) ? window.activeId : null
  const held = new Set([...window.railIds].filter((id) => window.recordIds.has(id)))
  if (active !== null) held.add(active)
  return { activeWorkspaceId: window.covered ? null : active, heldWorkspaceIds: held }
}

export function planExtensionOpen(
  request: ExtensionOpenRequest & { place?: ExtensionOpenPlace },
  context: ExtensionOpenContext,
): ExtensionOpenPlan {
  const where = placeOf(request, context)
  if ('refuse' in where) return where.refuse
  const { workspaceId, revealed } = where
  const { moduleId } = request

  if (request.file !== undefined) {
    const views = context.editorViewsFor(request.file)
    const prefix = `${moduleId}/`
    // The server picks the editor when the extension has several; without
    // one, the extension's best match for the file is the one it means.
    const viewId = request.editor
      ? views.find((view) => view === `${prefix}${request.editor}`)
      : views.find((view) => view.startsWith(prefix))
    if (!viewId) {
      return refuse(
        'not_found',
        request.editor
          ? `The custom editor "${request.editor}" of ${moduleId} is not loaded in this BuildDog window, or does not open this file.`
          : `No custom editor of ${moduleId} is loaded in this BuildDog window for this file.`,
      )
    }
    return { kind: 'file', workspaceId, file: request.file, name: baseName(request.file), viewId, revealed }
  }

  const panels = context.panelsOf(moduleId)
  // Neither a panel nor a file named: the extension's first panel.
  const panel = request.panel ? panels.find((candidate) => candidate.id === request.panel) : panels[0]
  if (!panel) {
    return refuse(
      'not_found',
      request.panel
        ? `The panel "${request.panel}" of ${moduleId} is not loaded in this BuildDog window.`
        : `${moduleId} has no panel loaded in this BuildDog window.`,
    )
  }
  // The person's own press is never their being busy: they asked for it.
  const busy = request.personAsked !== true && (context.busyIn?.(workspaceId) ?? false)
  const behind = request.background === true || busy
  return {
    kind: 'panel',
    workspaceId,
    moduleId,
    panel: panel.id,
    title: request.title ?? panel.title,
    revealed: revealed && !behind,
    activate: !behind,
    ...(request.args !== undefined ? { args: request.args } : {}),
  }
}

/** The workspace this window opens it in, and whether it shows it; or why this window does not. */
function placeOf(
  request: ExtensionOpenRequest & { place?: ExtensionOpenPlace },
  context: ExtensionOpenContext,
): { workspaceId: string; revealed: boolean } | { refuse: ExtensionOpenPlan } {
  const shown = context.activeWorkspaceId
  const named = request.workspaceId
  if (named === undefined) {
    return shown
      ? { workspaceId: shown, revealed: true }
      : { refuse: refuse('no_workspace', 'This BuildDog window is not showing a workspace.') }
  }
  if (shown === named && request.place !== 'held') return { workspaceId: named, revealed: true }
  const holds = context.holds?.(named) ?? shown === named
  if (!holds) return { refuse: refuse('no_workspace', 'This BuildDog window does not hold that workspace.') }
  if (request.place === 'held') return { workspaceId: named, revealed: shown === named }
  return { refuse: refuse('not_shown', 'This BuildDog window holds that workspace but shows another.') }
}

function refuse(code: 'no_workspace' | 'not_found' | 'not_shown', message: string): ExtensionOpenPlan {
  return { kind: 'refuse', outcome: { ok: false, code, message } }
}

/** The file's name, on either separator: a Windows path arrives with backslashes. */
function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, '')
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return cut >= 0 ? trimmed.slice(cut + 1) : trimmed
}
