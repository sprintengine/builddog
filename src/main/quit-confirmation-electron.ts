/**
 * The Electron half of the quit question — what `quit-confirmation.ts`
 * deliberately does not import, so its rules stay testable without a display.
 *
 * A native message box rather than the renderer's ConfirmDialog: the quit is
 * decided in main, and the moment it is asked the renderer may be busy, mid
 * reload, or gone (a tray Quit with every window closed). The native box needs
 * none of it, sits on the focused window as a sheet on macOS, and stands alone
 * when there is no window.
 */
import { BrowserWindow, dialog, type MessageBoxOptions } from 'electron'

import { STUDIO_PRODUCT_NAME } from '../shared/product-identity'
import { isHiddenPageWindow } from './hidden-pages/hidden-page-window'
import {
  quitConfirmationDetail,
  stopsWork,
  unsavedFilesDetail,
  type QuitConfirmationAnswer,
  type QuitStopping,
} from './quit-confirmation'
import type { LosesUnsavedFiles } from './unsaved-files'
import { copy } from '../shared/copy'

const QUIT_BUTTON = 0
const CANCEL_BUTTON = 1

export async function askToQuitWhileWorking(input: {
  stopping: QuitStopping
  signal: AbortSignal
}): Promise<QuitConfirmationAnswer> {
  const options: MessageBoxOptions = {
    type: 'warning',
    message: copy.main.quitConfirmationElectron.quit(STUDIO_PRODUCT_NAME),
    detail: quitConfirmationDetail(input.stopping),
    buttons: [copy.main.quitConfirmationElectron.quit2, copy.main.quitConfirmationElectron.cancel],
    // Return and Escape both cancel: a key pressed out of habit, or a second
    // Cmd+Q's Return, must not stop agents mid-turn. Quitting takes a click.
    defaultId: CANCEL_BUTTON,
    cancelId: CANCEL_BUTTON,
    // The setting is about work a quit stops, and unsaved files are asked about
    // whatever it says, so a question about them alone does not offer it.
    ...(stopsWork(input.stopping)
      ? { checkboxLabel: copy.main.quitConfirmationElectron.dontAskAgain, checkboxChecked: false }
      : {}),
    noLink: true,
    signal: input.signal,
  }
  const focused = BrowserWindow.getFocusedWindow()
  const parent = focused && !focused.isDestroyed() && !isHiddenPageWindow(focused) ? focused : null
  const result = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
  return { quit: result.response === QUIT_BUTTON, dontAskAgain: result.checkboxChecked }
}

/** Whether to close, reload or update although these files' unsaved edits go with it. */
export async function askToLoseUnsavedFiles(
  win: BrowserWindow | null,
  files: readonly string[],
  loses: LosesUnsavedFiles,
): Promise<boolean> {
  const words = copy.main.unsavedFiles[loses]
  const options: MessageBoxOptions = {
    type: 'warning',
    message: words.question,
    detail: unsavedFilesDetail(files),
    buttons: [words.goAhead, copy.main.quitConfirmationElectron.cancel],
    defaultId: CANCEL_BUTTON,
    cancelId: CANCEL_BUTTON,
    noLink: true,
  }
  const result =
    win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
  return result.response === QUIT_BUTTON
}
