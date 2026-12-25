import { REMOTE_OPEN_REQUESTED_CHANNEL } from '../../shared/tailnet'
import type { ElectronApi } from '../../shared/electron-api'
import { subscribe } from './subscribe'

// The shell's one remote push: main brought a window forward after a
// notification about a pairing or a paired machine was clicked, and asks it
// to open the Remote popover. Everything the popover shows is the Studio
// protocol's (`tailnet.*`, `mesh.*`; `src/renderer/src/studio/tailnet.ts`).
export const remoteOpenApi = {
  onRemoteOpenRequested: (cb) => subscribe(REMOTE_OPEN_REQUESTED_CHANNEL, () => cb()),
} satisfies Partial<ElectronApi>
