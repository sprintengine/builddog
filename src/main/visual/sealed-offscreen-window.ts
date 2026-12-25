import { BrowserWindow, session as electronSession } from 'electron'

import { refusesFrameNavigation } from '../privileged-window-navigation'

/**
 * A hidden window that draws something an agent or an extension wrote, to be
 * captured and destroyed. It adds the seals the app's windows add and a few
 * more, since nothing in it is the person's:
 *
 *   * sandboxed, no Node, no preload: nothing reaches main but the console;
 *   * the in-memory session `partition` names, which refuses every request
 *     whose address does not match `allowed`, and every permission asked;
 *   * no pop-ups, no navigation of the page, and none out of a sealed frame
 *     (`refusesFrameNavigation`, as in an app window);
 *   * offscreen, muted and never shown.
 */
export function openSealedOffscreenWindow(options: {
  partition: string
  allowed: RegExp
  width: number
  height: number
}): BrowserWindow {
  // Electron answers the same session for the same partition, so the seals
  // are only set again, never stacked.
  const session = electronSession.fromPartition(options.partition, { cache: false })
  session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !options.allowed.test(details.url) }))
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.setPermissionCheckHandler(() => false)

  const window = new BrowserWindow({
    show: false,
    width: options.width,
    height: options.height,
    useContentSize: true,
    paintWhenInitiallyHidden: true,
    focusable: false,
    skipTaskbar: true,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      javascript: true,
      session,
      backgroundThrottling: false,
      spellcheck: false,
    },
  })
  const contents = window.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => event.preventDefault())
  contents.on('will-frame-navigate', (details) => {
    if (refusesFrameNavigation(details)) details.preventDefault()
  })
  contents.on('will-attach-webview', (event) => event.preventDefault())
  contents.setAudioMuted(true)
  return window
}
