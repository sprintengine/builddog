import { ipc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'
import { subscribe } from './subscribe'

export const appMenuApi = {
  onAppMenuCommand: (cb) => subscribe('app-menu:command', cb),
  updateAppMenuAccelerators: (updates) => ipc.invoke('app-menu:update-accelerators', updates),
  setAppMenuLayout: (state) => ipc.invoke('app-menu:set-layout', state),
  setWorkingChats: (chats) => ipc.invoke('app:set-working-chats', chats),
} satisfies Partial<ElectronApi>
