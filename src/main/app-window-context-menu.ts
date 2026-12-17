import { BrowserWindow, clipboard, Menu, type ContextMenuParams, type MenuItemConstructorOptions } from 'electron'
import {
  joinSections,
  spellingAndLinkSections,
  type GuestMenuParams,
  type GuestMenuTarget,
} from './browser/guest-context-menu'

// Right-click in the app's own windows, wherever the page has no menu of its
// own. Electron shows no menu unless main answers `context-menu`, so a
// right-click on a selection in Settings, on a link in a markdown preview, or
// in a search field did nothing at all: there was no Copy, no Paste and no
// Copy Link. A menu that the page draws itself (a message's, a file's, a
// chat row's) cancels the DOM event, and Electron then never asks main, so this
// one shows only where nothing else answered.
//
// It offers what a browser offers in the same place, and nothing where nothing
// applies: a right-click on empty space or on plain text with nothing selected
// shows no menu, rather than a menu of greyed-out items.

type AppMenuParams = GuestMenuParams & Pick<ContextMenuParams, 'isEditable' | 'selectionText'>

export function appWindowContextMenuTemplate(
  params: AppMenuParams,
  target: GuestMenuTarget,
  copyText: (text: string) => void,
): MenuItemConstructorOptions[] {
  const flags = params.editFlags
  const edit: MenuItemConstructorOptions[] = params.isEditable
    ? [
        { role: 'cut', enabled: flags.canCut },
        { role: 'copy', enabled: flags.canCopy },
        { role: 'paste', enabled: flags.canPaste },
        { role: 'selectAll', enabled: flags.canSelectAll },
      ]
    : // Outside a field, Select All would select the whole window's interface,
      // which nobody wants on their clipboard: Copy is the one edit that applies.
      params.selectionText.trim()
      ? [{ role: 'copy' }]
      : []
  return joinSections([...spellingAndLinkSections(params, target, copyText), edit])
}

/** Answers a right-click in one of the app's own windows that its page left alone. */
export function installAppWindowContextMenu(win: BrowserWindow): void {
  const contents = win.webContents
  contents.on('context-menu', (_event, params) => {
    if (contents.isDestroyed()) return
    const template = appWindowContextMenuTemplate(params, contents, (text) => clipboard.writeText(text))
    if (template.length === 0) return
    Menu.buildFromTemplate(template).popup({
      window: win,
      ...(params.frame ? { frame: params.frame } : {}),
    })
  })
}
