import {
  createSurfacePanelSession as createSharedSession,
  type SurfacePanelSession,
  type SurfacePanelSessionOptions as SharedOptions,
} from '../../../../../../packages/surface-reader/src/session'
import { copy } from '../../../../../shared/copy'
import { randomId } from '../../../../../shared/random-id'

// A surface panel as a window holds it: the session that every client draws a
// surface panel through (packages/surface-reader/src/session.ts), with the
// window's words and its command ids. The command id comes from
// `getRandomValues`, since a browser tab that reaches its server over plain
// HTTP is not a secure context and has no `randomUUID`.

export type {
  SurfacePanelClient,
  SurfacePanelSession,
  SurfacePanelState,
} from '../../../../../../packages/surface-reader/src/session'

export type SurfacePanelSessionOptions = Omit<SharedOptions, 'words' | 'commandId'>

export function createSurfacePanelSession(options: SurfacePanelSessionOptions): SurfacePanelSession {
  return createSharedSession({ ...options, words: copy.extensions.surfacePanel, commandId: () => randomId() })
}
