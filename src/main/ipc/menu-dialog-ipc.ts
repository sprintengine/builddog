import { stat } from 'node:fs/promises'
import { BrowserWindow, Menu, app, dialog, type IpcMain, type OpenDialogOptions } from 'electron'
import { isAppMenuBarId } from '../../shared/app-menu-bar'
import { copy } from '../../shared/copy'

export const TEST_OPEN_DIR_ENV = 'SPRINTENGINE_TEST_OPEN_DIR'

export type TestOpenDirOverrideOptions = {
  isPackaged: boolean
  env?: NodeJS.ProcessEnv
  statPath?: typeof stat
}

export async function resolveTestOpenDirOverride({
  isPackaged,
  env = process.env,
  statPath = stat,
}: TestOpenDirOverrideOptions): Promise<string | null> {
  const overridePath = env[TEST_OPEN_DIR_ENV]
  if (!overridePath || isPackaged) return null

  const target = await statPath(overridePath).catch(() => null)
  if (!target?.isDirectory()) {
    // not-copy: Only an automated test sets this variable, and only in a build that is not packaged.
    throw new Error(`${TEST_OPEN_DIR_ENV} must point to an existing directory: ${overridePath}`)
  }

  return overridePath
}

export function registerMenuDialogIpc(ipcMain: IpcMain): void {
  ipcMain.handle('fs:dialog:opendir', async (event, options?: { defaultPath?: string }) => {
    const testOverride = await resolveTestOpenDirOverride({ isPackaged: app.isPackaged })
    if (testOverride) return testOverride

    const win = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(win!, {
      properties: process.platform === 'darwin' ? ['openDirectory', 'createDirectory'] : ['openDirectory'],
      title: copy.main.ipc.menuDialogIpc.openFolder,
      ...(typeof options?.defaultPath === 'string' && options.defaultPath.trim()
        ? { defaultPath: options.defaultPath }
        : {}),
    })
    return result.filePaths[0] ?? null
  })

  // A project's own icon: one image file, by the kinds the icon slot can show.
  ipcMain.handle('fs:dialog:open-project-icon', async (event, options?: { defaultPath?: string }) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openFile'],
      title: copy.main.ipc.menuDialogIpc.chooseProjectIcon,
      filters: [
        {
          name: copy.main.ipc.menuDialogIpc.images,
          extensions: ['svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'icns'],
        },
      ],
      ...(typeof options?.defaultPath === 'string' && options.defaultPath.trim()
        ? { defaultPath: options.defaultPath }
        : {}),
    })
    return result.filePaths[0] ?? null
  })

  // Any one file, for the editor's Open file…: wherever it is on this
  // computer, in a workspace or not. The editor reads it through the window's
  // Studio, which is this computer's.
  ipcMain.handle('fs:dialog:open-file', async (event, options?: { defaultPath?: string }) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const dialogOptions: OpenDialogOptions = {
      properties: ['openFile'],
      title: copy.main.ipc.menuDialogIpc.openFile,
      ...(typeof options?.defaultPath === 'string' && options.defaultPath.trim()
        ? { defaultPath: options.defaultPath }
        : {}),
    }
    const result = win ? await dialog.showOpenDialog(win, dialogOptions) : await dialog.showOpenDialog(dialogOptions)
    return result.filePaths[0] ?? null
  })

  // A top-level menu is found by its id, never by its words.
  ipcMain.handle('app:show-menubar-menu', async (event, menuId: unknown, position?: { x?: number; y?: number }) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const appMenu = Menu.getApplicationMenu()
    if (!win || !appMenu || !isAppMenuBarId(menuId)) return false

    const topLevelItem = appMenu.items.find((item) => item.id === menuId)
    if (!topLevelItem?.submenu) return false

    topLevelItem.submenu.popup({
      window: win,
      x: typeof position?.x === 'number' ? Math.round(position.x) : undefined,
      y: typeof position?.y === 'number' ? Math.round(position.y) : undefined,
    })

    return true
  })
}
