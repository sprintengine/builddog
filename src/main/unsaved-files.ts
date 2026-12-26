/**
 * The files with edits that no disk holds, by the window they are open in.
 * Each window reports its own as they change (`renderer/src/utils/unsavedFiles.ts`),
 * because the quit is decided here, when a window may be too late to ask.
 *
 * A window that is closed or loaded again while it holds some stops itself in
 * `beforeunload`. In a browser that shows the browser's question; Electron
 * shows nothing and quietly stays, so `guardUnsavedFiles` asks instead and does
 * what was asked for once the person says so.
 */
import { basename } from 'node:path'

import type { BrowserWindow, IpcMain } from 'electron'

export type LosesUnsavedFiles = 'close' | 'reload' | 'update'

const MAX_FILES = 500
const byContents = new Map<number, readonly string[]>()
const guards = new WeakMap<BrowserWindow, () => Promise<boolean>>()

/**
 * Asks about a window's unsaved files before anything of its close has begun,
 * for a window whose page moves its chats away first. True when it may close,
 * which then asks no second time. False too while the question is open.
 */
export function mayCloseWindow(win: BrowserWindow): Promise<boolean> {
  return guards.get(win)?.() ?? Promise.resolve(true)
}

/** The names of every window's unsaved files. */
export function unsavedFiles(): string[] {
  return [...byContents.values()].flat()
}

export function registerUnsavedFilesIpc(ipcMain: Pick<IpcMain, 'on'>): void {
  ipcMain.on('app:unsaved-files', (event, names: unknown) => {
    const files = (Array.isArray(names) ? names : [])
      .filter((name): name is string => typeof name === 'string' && name.length > 0)
      .slice(0, MAX_FILES)
      .map((name) => basename(name).slice(0, 200))
    if (files.length > 0) byContents.set(event.sender.id, files)
    else byContents.delete(event.sender.id)
  })
}

export function guardUnsavedFiles(
  win: BrowserWindow,
  deps: {
    /** The app is quitting, which asked about them already. */
    quitting(): boolean
    /** Whether to go ahead and lose them. */
    ask(win: BrowserWindow, files: readonly string[], loses: LosesUnsavedFiles): Promise<boolean>
  },
): void {
  const contents = win.webContents
  const { id } = contents
  let closing = false
  let goAhead = false
  let asking = false
  const leaves = async (loses: LosesUnsavedFiles): Promise<boolean> => {
    if (asking) return false
    asking = true
    const leave = await deps.ask(win, byContents.get(id) ?? [], loses).catch(() => true)
    asking = false
    if (!leave || win.isDestroyed()) return false
    goAhead = true
    return true
  }
  guards.set(win, async () => (byContents.get(id)?.length ? leaves('close') : true))
  const forget = () => {
    byContents.delete(id)
    closing = false
    goAhead = false
  }
  win.on('closed', forget)
  // The new page has opened nothing yet, and a crashed one has lost what it had.
  contents.on('did-navigate', forget)
  contents.on('render-process-gone', forget)
  // Before the page is told: how a close is told from a reload. After the
  // window's other listeners, one of which may keep it open.
  win.on('close', (event) => {
    queueMicrotask(() => {
      closing = !event.defaultPrevented
    })
  })
  contents.on('will-prevent-unload', (event) => {
    const files = byContents.get(id) ?? []
    // For this event, `preventDefault` is what lets the page go.
    if (goAhead || deps.quitting() || files.length === 0) {
      event.preventDefault()
      return
    }
    const loses = closing ? 'close' : 'reload'
    closing = false
    void leaves(loses).then((leave) => {
      if (!leave) return
      if (loses === 'close') win.close()
      else contents.reload()
    })
  })
}
