import {
  createSurfacePanelSession as createSharedPanelSession,
  createSurfaceSession as createSharedSession,
  type SurfacePanelSession,
  type SurfacePanelSessionOptions as SharedPanelOptions,
  type SurfacePanelWords,
  type SurfaceSessionOptions as SharedOptions,
} from '../../../../../../packages/surface-reader/src/session'
import { copy } from '../../../../../shared/copy'
import { randomId } from '../../../../../shared/random-id'

// A surface as a window holds it: the session that every client draws a
// surface through (packages/surface-reader/src/session.ts), with the window's
// words and its command ids. A surface panel comes over the Studio that runs
// its extension, and a surface that a chat's agent drew comes over the chat's
// own channel (`createSurfaceSession`). The command id comes from
// `getRandomValues`, since a browser tab that reaches its server over plain
// HTTP is not a secure context and has no `randomUUID`.

export type { SurfacePanelSession } from '../../../../../../packages/surface-reader/src/session'

/** The sentences that a session says itself, when the surface cannot be drawn or an action cannot be sent. */
export type SurfaceSessionWords = SurfacePanelWords

export type SurfacePanelSessionOptions = Omit<SharedPanelOptions, 'words' | 'commandId'> & {
  /** A door's sentences, in place of a panel's. */
  words?: SurfaceSessionWords
}

export type SurfaceSessionOptions = Omit<SharedOptions, 'words' | 'commandId'> & { words?: SurfaceSessionWords }

export function createSurfacePanelSession(options: SurfacePanelSessionOptions): SurfacePanelSession {
  return createSharedPanelSession({
    ...options,
    words: options.words ?? copy.extensions.surfacePanel,
    commandId: () => randomId(),
  })
}

export function createSurfaceSession(options: SurfaceSessionOptions): SurfacePanelSession {
  return createSharedSession({
    ...options,
    words: options.words ?? copy.extensions.surfacePanel,
    commandId: () => randomId(),
  })
}
