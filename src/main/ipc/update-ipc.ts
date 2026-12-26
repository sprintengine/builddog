import { BrowserWindow, type IpcMain } from 'electron'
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
    const unsaved = unsavedFiles()
    if (
      unsaved.length > 0 &&
      !(await askToLoseUnsavedFiles(BrowserWindow.fromWebContents(event.sender), unsaved, 'update'))
    )
      return { ok: false, state: updateService.getState(), message: copy.main.unsavedFiles.saveThenUpdate }
    return updateService.quitAndInstall()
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
