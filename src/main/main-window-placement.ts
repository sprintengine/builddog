import { app, type BrowserWindow, type Rectangle } from 'electron'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// The main window's size: the size that it first opens at, the smallest that
// it may be made, and the place and size that it reopens at.
//
// The window reopens where the person left it. The workspace's own state keeps
// every window's placement too, but it lives in the server, which is not
// running yet when the main window is created. So main keeps a copy of its
// own in a small file, read synchronously before the window exists, as the
// window material is (window-material-store.ts).

/**
 * The size that the main window first opens at, on a new profile and after
 * first-run setup (owner ruling 2026-12-18). It is about half the area of the
 * size that it used to open at (1400 × 900), which filled most laptop screens.
 */
export const MAIN_WINDOW_DEFAULT_SIZE = { width: 1000, height: 640 } as const

/** The smallest that the main window may be made while the app shows. */
export const MAIN_WINDOW_MIN_SIZE = { width: 800, height: 600 } as const

export type MainWindowPlacement = { bounds: Rectangle; maximized: boolean }

const FILE_NAME = 'main-window-placement.json'

// Long enough that a drag across the screen writes once, at its end.
const WRITE_DELAY_MS = 500

function storePath(): string {
  return join(app.getPath('userData'), FILE_NAME)
}

/** A placement read from the file, or null when the file holds nothing usable. */
export function parseMainWindowPlacement(value: unknown): MainWindowPlacement | null {
  if (!value || typeof value !== 'object') return null
  const { bounds, maximized } = value as { bounds?: unknown; maximized?: unknown }
  if (!bounds || typeof bounds !== 'object') return null
  const { x, y, width, height } = bounds as Record<string, unknown>
  const numbers = [x, y, width, height]
  if (!numbers.every((n): n is number => typeof n === 'number' && Number.isFinite(n))) return null
  if ((width as number) <= 0 || (height as number) <= 0) return null
  return {
    bounds: { x: x as number, y: y as number, width: width as number, height: height as number },
    maximized: maximized === true,
  }
}

/** The placement that the main window was last left in, or null on a new profile. */
export function readMainWindowPlacement(): MainWindowPlacement | null {
  try {
    return parseMainWindowPlacement(JSON.parse(readFileSync(storePath(), 'utf8')))
  } catch {
    return null
  }
}

/**
 * Write down the main window's placement whenever it is moved, resized,
 * maximized or restored. `paused` answers true while the window is at a size
 * that the person did not choose, such as first-run setup's, so that the
 * window never reopens at it.
 */
export function keepMainWindowPlacement(win: BrowserWindow, paused: () => boolean): void {
  let timer: NodeJS.Timeout | null = null
  const write = () => {
    timer = null
    if (win.isDestroyed() || paused()) return
    // A full-screen window reopens in the window that it came out of.
    const placement: MainWindowPlacement = { bounds: win.getNormalBounds(), maximized: win.isMaximized() }
    writeFile(storePath(), JSON.stringify(placement) + '\n', 'utf8').catch(() => {
      // Best-effort: a failed write only costs the next launch its size.
    })
  }
  const schedule = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(write, WRITE_DELAY_MS)
  }
  win.on('resize', schedule)
  win.on('move', schedule)
  win.on('maximize', schedule)
  win.on('unmaximize', schedule)
  win.on('close', () => {
    if (!timer) return
    clearTimeout(timer)
    write()
  })
}
