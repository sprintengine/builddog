import { ipc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'
import { STUDIO_SERVER_CHANNELS } from '../../shared/studio-server-status'
import { subscribe } from './subscribe'

// The Studio server as the shell sees it: its phase in words, and the
// actions a person takes on it. Shell-owned channels: they
// answer whether or not the server is running.
export const studioServerApi = {
  studioServerStatus: () => ipc.invoke(STUDIO_SERVER_CHANNELS.status),
  studioServerInfo: () => ipc.invoke(STUDIO_SERVER_CHANNELS.info),
  studioServerRetry: () => ipc.invoke(STUDIO_SERVER_CHANNELS.retry),
  studioServerRestart: () => ipc.invoke(STUDIO_SERVER_CHANNELS.restart),
  studioServerOpenLog: () => ipc.invoke(STUDIO_SERVER_CHANNELS.openLog),
  onStudioServerStatus: (cb) => subscribe(STUDIO_SERVER_CHANNELS.changed, cb),
} satisfies Partial<ElectronApi>
