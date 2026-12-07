// `extension.open` (and `builddog-extension open`), and an extension's own
// `studio.openPanel`: show one of an installed extension's panels, or open a
// file in its custom editor, in a window of this machine's Studio. It never
// raises or focuses the window: the person sees it when they look. The server
// checks the extension and what it names; a window of this machine carries it
// out, in the workspace the request names (in the window showing it, else in
// one that holds it), or else in the workspace the window shows.

import { panelOpenArgsProblem } from '../../packages/extension-sdk/src/panels'
import type { JsonValue } from '../../packages/extension-sdk/src/json-value'

/** What to show: a panel by its id (the first panel when neither is named), or a file in a custom editor. */
export type ExtensionOpenRequest = {
  /** The extension's install key. */
  moduleId: string
  /** A panel's id in extension.json. */
  panel?: string
  /** An absolute path to open in the extension's custom editor. */
  file?: string
  /** The custom editor's id, when the server picked one for `file`. */
  editor?: string
  /** The panel's or editor's title, for the tab. */
  title?: string
  /**
   * The workspace whose pane shows the panel: an agent's own, or the one an
   * extension named. Absent, the workspace a window shows.
   */
  workspaceId?: string
  /** What the panel is handed when it opens (`PANEL_OPEN_ARGS_MAX_BYTES` of JSON at most); a panel only. */
  args?: JsonValue
  /**
   * Open the panel's tab behind, never in front: an extension's own work set
   * it off, not an agent's tool call or the person's window.
   */
  background?: true
  /**
   * A call from the person's own window set it off (a press in one of the
   * extension's surfaces): the person asked, so their being busy in the
   * workspace does not hold the tab behind.
   */
  personAsked?: true
}

/** Why nothing was shown: no window here, no workspace on screen, or the window does not have it. */
export type ExtensionOpenRefusal = 'no_window' | 'no_workspace' | 'not_found'

/**
 * What came of it. `revealed`: the tab is in front in a window showing the
 * workspace; false when a window that holds the workspace, but shows another,
 * has it waiting there.
 */
export type ExtensionOpenOutcome =
  { ok: true; workspaceId: string; revealed: boolean } | { ok: false; code: ExtensionOpenRefusal; message: string }

/** A window of this machine shows it: the in-process shell's, or the shell's over the control channel. */
export type ExtensionOpener = (request: ExtensionOpenRequest) => Promise<ExtensionOpenOutcome>

/** Whether `value` is a request a window may act on. */
export function isExtensionOpenRequest(value: unknown): value is ExtensionOpenRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { moduleId, panel, file, editor, title, workspaceId, args, background, personAsked } = value as Record<
    string,
    unknown
  >
  const optional = (field: unknown, max: number) =>
    field === undefined || (typeof field === 'string' && field.length > 0 && field.length <= max)
  return (
    typeof moduleId === 'string' &&
    moduleId.length > 0 &&
    moduleId.length <= 200 &&
    optional(panel, 200) &&
    optional(file, 4096) &&
    optional(editor, 200) &&
    optional(title, 200) &&
    optional(workspaceId, 200) &&
    (panel === undefined || file === undefined) &&
    (background === undefined || background === true) &&
    (personAsked === undefined || personAsked === true) &&
    // An argument is a panel's, and is held to the panel's limit wherever it travels.
    (args === undefined || (file === undefined && panelOpenArgsProblem(args) === null))
  )
}
