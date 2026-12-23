/**
 * Keeps Settings ▸ Settled chats the same as the window's Studio holds it
 * (`heldSettingSync.ts`).
 *
 * A chat's rest is decided by the Studio's sweep
 * (`main/automation/workspace-settlement-sweep.ts`), which runs with or
 * without a window open and so cannot ask one for the settings it reads.
 *
 * Mounted once from `WorkspaceManager`.
 */
import { normalizeSettledChatsSettings } from '../../../shared/workspace-settlement'
import { workspaceSyncApi, workspaceSyncReachable } from '../studio/workspaceSync'
import { followHeldSetting } from './heldSettingSync'

export function initSettledChatsSettingsSync(): () => void {
  if (typeof window === 'undefined' || !workspaceSyncReachable('setSettledChatsSettings')) return () => undefined
  return followHeldSetting({
    held: (from) => from.settledChats && normalizeSettledChatsSettings(from.settledChats),
    read: (settings) => normalizeSettledChatsSettings(settings),
    write: (settings, value) => {
      Object.assign(settings, value)
    },
    send: (value) => workspaceSyncApi.setSettledChatsSettings(value),
  })
}
