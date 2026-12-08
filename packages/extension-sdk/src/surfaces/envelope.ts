// The envelope that carries a surface's A2UI messages between the worker that
// owns a panel and one viewer of it. A2UI 1.0 has no ordering and no
// acknowledgement, and its messages refuse extra fields, so the revision and
// the action numbers travel beside the messages and never inside them.
//
// A viewer numbers every action that it sends, and the worker answers every
// one, applied or refused. Some actions also change shared data locally at
// once (a card moved on a board). Every envelope that comes down says which of
// that viewer's actions the worker has already dealt with, so the viewer
// replays only the local changes that are still on their way, and a late
// update cannot undo a move. One envelope is one transaction: the viewer
// applies all of its messages or none of them, and draws once.

/** One A2UI 1.0 message, as the surface reader takes it and makes it. */
export type SurfaceMessage = Record<string, unknown>

/** From the worker to one viewer. */
export type SurfaceDown = {
  /** The panel's surface id. */
  surface: string
  /** The revision of the panel's shared model after these messages. It only grows. */
  revision: number
  /** The highest action number from this viewer that the worker has applied or refused. Zero before any. */
  appliedEdit: number
  /**
   * The A2UI messages to apply, at most 256, all of them or none. An answer to
   * an action that changed nothing may carry none.
   */
  messages?: SurfaceMessage[]
  /**
   * Set when the action numbered `appliedEdit` was refused: a sentence for the
   * person. The viewer drops that action's local change.
   */
  refused?: string
}

/** From one viewer to the worker: an A2UI `action` message. */
export type SurfaceUp = {
  /** The panel's surface id. */
  surface: string
  /**
   * The viewer's number for this action. It starts at one and grows by one,
   * and the worker answers every one, applied or refused.
   */
  edit: number
  /** The revision that the viewer had applied when the person acted. */
  revision: number
  /** The A2UI `action` message. */
  message: SurfaceMessage
}
