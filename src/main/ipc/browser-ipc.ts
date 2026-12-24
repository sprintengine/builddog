import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { BrowserCaptureInput, BrowserRegisterInput } from '../../shared/browser'
import type { BrowserManager } from '../browser/browser-manager'
import type { BrowserRecorder } from '../browser/browser-recorder'
import { copy } from '../../shared/copy'

// The embedded browser's IPC (browser-pane epic). Every handler resolves the
// tab by id through the manager, which refuses ids it never adopted; the
// registering call binds the guest to the window that sent it.

function tabIdOf(input: unknown): string | null {
  if (!input || typeof input !== 'object') return null
  const tabId = (input as { tabId?: unknown }).tabId
  return typeof tabId === 'string' && tabId.length > 0 ? tabId : null
}

export function registerBrowserIpc(
  ipcMain: IpcMain,
  manager: BrowserManager,
  recorder: Pick<BrowserRecorder, 'stop'>,
): void {
  ipcMain.handle('browser:config', (_event, input: unknown) => {
    const route = (input as { route?: unknown } | null)?.route
    return manager.getConfig(typeof route === 'string' && route ? route : undefined)
  })

  ipcMain.handle('browser:register', (event: IpcMainInvokeEvent, input: BrowserRegisterInput) => {
    if (
      !input ||
      typeof input.tabId !== 'string' ||
      typeof input.workspaceId !== 'string' ||
      typeof input.webContentsId !== 'number'
    ) {
      return { ok: false, reason: 'unknown_webcontents' }
    }
    return manager.register(input, event.sender)
  })

  // Sender-scoped like the note below: only the window hosting the tab's guest
  // lets it go. A browser tab moves between windows — popped out of its pane
  // and docked back — and the window it left unmounts its panel and asks to
  // unregister; arriving after the new window registered, that request would
  // have torn down the guest the tab had just moved into.
  ipcMain.handle('browser:unregister', (event: IpcMainInvokeEvent, input: { tabId: string }) => {
    const tabId = tabIdOf(input)
    if (!tabId) return
    const host = manager.hostOf(tabId)
    if (host && host !== event.sender) return
    manager.unregister(tabId)
  })

  // The renderer's word on which tab the person is looking at: what a
  // `browser.*` tool acts on when the agent names none. Sender-scoped: only a
  // window that hosts the tab may claim it.
  ipcMain.handle(
    'browser:note-active',
    (event: IpcMainInvokeEvent, input: { workspaceId: string; tabId: string | null }) => {
      if (typeof input?.workspaceId !== 'string') return
      const tabId = typeof input.tabId === 'string' ? input.tabId : null
      // What this window shows, said before whether it may name the agents'
      // tab. Kept by window, so it only ever counts for a tab this window hosts.
      manager.noteShown(event.sender, input.workspaceId, tabId)
      // The note usually lands before the tab's guest has registered (the strip
      // selects the tab the moment it is created); an unknown tab is accepted
      // and only takes effect once a guest registers under it. A KNOWN tab must
      // be this window's — `activeTab` also checks the workspace it belongs to.
      const host = tabId ? manager.hostOf(tabId) : null
      if (host && host !== event.sender) return
      // "None" is only this window's to say over a tab it hosts: a page out in
      // a pop-out window stays the one named while the pane shows a terminal.
      if (!tabId) {
        const noted = manager.notedActive(input.workspaceId)
        const notedHost = noted ? manager.hostOf(noted) : null
        if (notedHost && notedHost !== event.sender) return
      }
      manager.noteActive(input.workspaceId, tabId)
    },
  )

  /** A handler for one tab; a call that names none gets `refusal`. */
  const onTab = (
    channel: string,
    refusal: unknown,
    run: (tabId: string, input: Record<string, unknown>) => unknown,
  ): void =>
    ipcMain.handle(channel, (_event, input: unknown) => {
      const tabId = tabIdOf(input)
      return tabId ? run(tabId, input as Record<string, unknown>) : refusal
    })

  onTab('browser:navigate', false, (tabId, { url }) => (typeof url === 'string' ? manager.navigate(tabId, url) : false))
  onTab('browser:back', false, (tabId) => manager.back(tabId))
  onTab('browser:forward', false, (tabId) => manager.forward(tabId))
  onTab('browser:reload', false, (tabId, { ignoreCache }) => manager.reload(tabId, ignoreCache === true))
  onTab('browser:stop', false, (tabId) => manager.stop(tabId))
  onTab('browser:zoom-step', false, (tabId, { direction }) =>
    manager.zoomStep(tabId, direction === 1 || direction === -1 ? direction : 0),
  )
  onTab('browser:set-color-scheme', false, (tabId, { scheme }) =>
    manager.setColorScheme(tabId, scheme === 'light' || scheme === 'dark' ? scheme : 'system'),
  )
  onTab('browser:open-devtools', false, (tabId) => manager.openDevTools(tabId))
  onTab('browser:open-window', false, (tabId) => manager.openWindow(tabId))

  ipcMain.handle('browser:clear-cookies', () => manager.clearCookies())
  ipcMain.handle('browser:clear-cache', () => manager.clearCache())

  /** What a capture asks for, re-typed: the window is not trusted to have sent it whole. */
  const captureOf = (input: BrowserCaptureInput): BrowserCaptureInput | null => {
    if (!tabIdOf(input)) return null
    const rect =
      input.rect &&
      typeof input.rect === 'object' &&
      ['x', 'y', 'width', 'height'].every((key) => Number.isFinite((input.rect as Record<string, unknown>)[key]))
        ? input.rect
        : undefined
    return {
      tabId: input.tabId,
      kind: input.kind === 'element' ? 'element' : 'screenshot',
      ...(rect ? { rect } : {}),
    }
  }
  const incompleteCapture = { ok: false, message: copy.main.ipc.browserIpc.theCaptureRequestWasIncomplete }

  ipcMain.handle('browser:capture', (_event, input: BrowserCaptureInput) => {
    const capture = captureOf(input)
    return capture ? manager.captureScreenshot(capture) : incompleteCapture
  })

  ipcMain.handle('browser:capture-image', (_event, input: BrowserCaptureInput) => {
    const capture = captureOf(input)
    return capture ? manager.captureImage(capture) : incompleteCapture
  })

  const tabGone = { ok: false, message: copy.main.ipc.browserIpc.thisBrowserTabIsGone }
  onTab('browser:copy-screenshot', tabGone, (tabId) => manager.copyScreenshot(tabId))
  onTab('browser:open-external', tabGone, (tabId) => manager.openExternal(tabId))

  // The person's Stop on a recording an agent started. Sender-scoped like the
  // active-tab note: only the window showing the tab may stop it.
  ipcMain.handle('browser:recording-stop-request', async (event: IpcMainInvokeEvent, input: { tabId: string }) => {
    const tabId = tabIdOf(input)
    if (!tabId || manager.hostOf(tabId) !== event.sender) return false
    const stopped = await recorder.stop({ tabId, owner: null, reason: 'stopped_by_person' })
    return stopped.ok
  })

  ipcMain.handle('browser:local-servers', (_event, input: { workspaceId: string }) => {
    const workspaceId = input && typeof input.workspaceId === 'string' ? input.workspaceId : ''
    return workspaceId ? manager.listLocalServers(workspaceId) : []
  })
}
