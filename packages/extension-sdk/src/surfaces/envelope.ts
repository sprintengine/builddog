// The envelope that carries a surface's A2UI messages between the worker that
// owns a panel and one viewer of it. A2UI 1.0 has no ordering and no
// acknowledgement, and its messages refuse extra fields, so the revision and
// the edit numbers travel beside the message and never inside it.
//
// A viewer applies a local change to shared data at once (a card moved on a
// board), numbers it, and sends it. Every message that comes down says which
// of that viewer's edits the worker has already dealt with, so the viewer
// replays only the ones that are still on their way and a late update cannot
// undo a move.

/** One A2UI 1.0 message, as the surface reader takes it and makes it. */
export type SurfaceMessage = Record<string, unknown>

/** From the worker to one viewer. */
export type SurfaceDown = {
  /** The panel's surface id. */
  surface: string
  /** The revision of the panel's shared model after this message. It only grows. */
  revision: number
  /** The highest edit number from this viewer that the worker has applied or refused. Zero before any. */
  appliedEdit: number
  /** An A2UI message to apply, when there is one. An answer to an edit may carry none. */
  message?: SurfaceMessage
  /** Set when the edit numbered `appliedEdit` was refused: a sentence for the person. The viewer drops that edit. */
  refused?: string
}

/** From one viewer to the worker: an A2UI `action` message. */
export type SurfaceUp = {
  /** The panel's surface id. */
  surface: string
  /**
   * The viewer's number for this action when it has already applied the
   * change locally and is waiting for the worker to agree. It starts at one
   * and grows by one. Absent for an action that changed nothing locally.
   */
  edit?: number
  /** The revision that the viewer had applied when the person acted. */
  revision: number
  /** The A2UI `action` message. */
  message: SurfaceMessage
}
