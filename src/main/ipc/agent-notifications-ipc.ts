import type { IpcMain } from 'electron'

import type { AgentNotificationMode } from '../../shared/agent-notifications'
import type { AgentNotificationsStore } from '../agent-notifications-store'
import type { BooleanFileSetting } from '../boolean-file-setting'

/**
 * Settings' read and write of the chat banners. Main owns the value
 * (agent-notifications-store.ts), so each answers with what main now holds.
 */
export function registerAgentNotificationsIpc(
  ipcMain: IpcMain,
  store: AgentNotificationsStore,
  finishedTurns: BooleanFileSetting,
  sendTest: (silent: boolean) => Promise<{ shown: boolean }>,
): void {
  ipcMain.handle('app:get-agent-notifications', (): AgentNotificationMode => store.mode())
  ipcMain.handle('app:set-agent-notifications', (_event, mode: unknown): AgentNotificationMode => {
    store.set(mode)
    return store.mode()
  })
  ipcMain.handle('app:test-agent-notification', () => sendTest(store.mode() !== 'banner-sound'))
  ipcMain.handle('app:get-finished-turn-notifications', (): boolean => finishedTurns.isEnabled())
  ipcMain.handle('app:set-finished-turn-notifications', (_event, enabled: unknown): boolean => {
    finishedTurns.set(enabled === true)
    return finishedTurns.isEnabled()
  })
}
