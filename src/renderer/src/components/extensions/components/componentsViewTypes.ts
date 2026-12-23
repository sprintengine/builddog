// What the window's drawing of a surface panel's tree (ComponentsView)
// needs from the panel's host (SurfacePanelView): the checked tree, where
// a press or an edit goes, and the window's own services for the few things
// a panel cannot do itself (opening a link, reading one of its images).

import type { ComponentNode, UnsupportedNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import type { SurfacePanelSession } from '../../../../../../packages/surface-reader/src/session'
import type { CliRuntimeOption } from '../../ui/cliRuntimeCatalog'

export type ComponentsTree = ComponentNode | UnsupportedNode | null

export type ComponentsDispatch = (
  callback: string,
  args: unknown[],
  /** A value control's edit number: the window owns typed text until the panel has seen it (the edit protocol). */
  options?: { edit?: number },
) => void

/** Saves what the person typed in a SecretField; `callback` is its `onSaved`, which carries nothing. */
export type ComponentsSaveSecret = SurfacePanelSession['saveSecret']

export type ComponentsViewProps = {
  tree: ComponentsTree
  /** Bumped with every accepted tree; a press names the revision it saw (the host adds it). */
  revision: number
  dispatch: ComponentsDispatch
  /**
   * A press on a Button, IconButton, ListItem or Link that had stood still
   * for 500 ms (the stationary rule): the host grants the panel one
   * gesture-gated call within a second.
   */
  grantGesture(stood: boolean): void
  /** Open an `https:`, `http:` or `mailto:` URL from a Link's `href` or a Markdown link; only after the stationary rule. */
  openLink(href: string): void
  /** One of the extension's images as a `data:` URL, or null when it cannot be shown. */
  readImage(src: string): Promise<string | null>
  /** Absent where a SecretField cannot be saved: it then draws no box, and says why. */
  saveSecret?: ComponentsSaveSecret
  /** The last tree that loaded, kept after a save that did not: it answers no press until the next one loads. */
  inert: boolean
  /** Studio's language, for relative times and numbers. */
  locale: string
  /**
   * The run that drew the tree (the surface's snapshot). A fresh snapshot
   * counts its edits from nothing, so the window's count of what it sent
   * starts over with it.
   */
  run?: string
  /**
   * The chat runtimes an AgentPicker lists, with their models and effort
   * levels: what this window's BuildDog can start a chat on, read by the host
   * (`useLaunchableCliOptions`). Never sent to the panel. None by default.
   */
  agentRuntimes?: ReadonlyArray<CliRuntimeOption>
  /** The layer over the panel's frame that a Dialog or a Drawer is drawn in; none covers the window. */
  overlayRoot?: HTMLElement | null
  /** The column beside the panel's content that a Drawer placed there is drawn in; none while there is no room. */
  besideRoot?: HTMLElement | null
  /**
   * The edits that the tree draws ahead of the worker (the reader's
   * `pendingEdits`). Absent, the view does not know when an edit settles,
   * and a board does not follow a keyboard move past its first render.
   */
  pendingEdits?: readonly number[]
}
