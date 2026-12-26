import { BrowserWindow, type IpcMain, type WebContents } from 'electron'
import { copy } from '../../shared/copy'
import { askToLoseUnsavedFiles } from '../quit-confirmation-electron'
import { unsavedFiles } from '../unsaved-files'
import type { AppUpdateChannelSetting, AppUpdateCheckResult, AppUpdateState } from '../../shared/electron-api'
import { isUpdateTrack } from '../update-channel-store'
import type { BuildDogUpdateService } from '../update-service'

type UpdateIpcDependencies = {
  updateService: BuildDogUpdateService
}

export function registerUpdateIpc(ipcMain: IpcMain, { updateService }: UpdateIpcDependencies): void {
  // The files that the person has agreed to lose to the update under way.
  let given = new Set<string>()
  const mayLeave = (sender: WebContents): boolean | Promise<boolean> => {
    const files = unsavedFiles()
    if (files.every((file) => given.has(file))) return true
    const win = sender.isDestroyed() ? null : BrowserWindow.fromWebContents(sender)
    return askToLoseUnsavedFiles(win, files, 'update').then((leave) => {
      if (leave) given = new Set([...given, ...files])
      return leave
    })
  }

  ipcMain.handle('update:get-state', (): AppUpdateState => {
    return updateService.getState()
  })

  ipcMain.handle('update:check', async (): Promise<AppUpdateCheckResult> => {
    return updateService.checkForUpdates(true)
  })

  ipcMain.handle('update:download', async (): Promise<AppUpdateCheckResult> => {
    return updateService.downloadUpdate()
  })

  ipcMain.handle('update:quit-and-install', async (event): Promise<AppUpdateCheckResult> => {
    if (!(await mayLeave(event.sender)))
      return { ok: false, state: updateService.getState(), message: copy.main.unsavedFiles.saveThenUpdate }
    // Asked again after the wait for agents, for what was edited meanwhile.
    try {
      return await updateService.quitAndInstall(() => mayLeave(event.sender))
    } finally {
      given = new Set()
    }
  })

  ipcMain.handle('update:get-channel', (): AppUpdateChannelSetting => {
    return updateService.getChannel()
  })

  ipcMain.handle('update:set-channel', async (_event, channel: unknown): Promise<AppUpdateCheckResult> => {
    // not-copy: The settings window sends only a channel from the typed list, so only a broken caller reaches this, and nothing shows the rejection.
    if (!isUpdateTrack(channel)) throw new Error(`Unknown update channel: ${String(channel)}`)
    return updateService.setChannel(channel)
  })

  ipcMain.handle('update:set-auto-download', (_event, enabled: unknown): AppUpdateState => {
    // not-copy: The settings window sends only a boolean, so only a broken caller reaches this, and nothing shows the rejection.
    if (typeof enabled !== 'boolean') throw new Error('Automatic download is on or off.')
    return updateService.setAutoDownload(enabled)
  })

  ipcMain.handle('update:dismiss-install-outcome', (): AppUpdateState => {
    return updateService.dismissInstallOutcome()
  })

  ipcMain.handle('update:open-release-notes', async (): Promise<{ opened: true; url: string }> => {
    return updateService.openReleaseNotes()
  })
}
