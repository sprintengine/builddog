import { ipc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'
import { subscribe } from './subscribe'

export const updateApi = {
  updateGetState: () => ipc.invoke('update:get-state'),
  updateCheck: () => ipc.invoke('update:check'),
  updateDownload: () => ipc.invoke('update:download'),
  updateQuitAndInstall: () => ipc.invoke('update:quit-and-install'),
  restartApp: () => ipc.invoke('app:restart'),
  updateOpenReleaseNotes: () => ipc.invoke('update:open-release-notes'),
  updateGetChannel: () => ipc.invoke('update:get-channel'),
  updateSetChannel: (channel) => ipc.invoke('update:set-channel', channel),
  updateSetAutoDownload: (enabled) => ipc.invoke('update:set-auto-download', enabled),
  updateDismissInstallOutcome: () => ipc.invoke('update:dismiss-install-outcome'),
  onUpdateStateChanged: (cb) => subscribe('update:state-changed', cb),
} satisfies Partial<ElectronApi>
