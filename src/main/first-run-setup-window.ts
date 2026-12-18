import { screen, type BrowserWindow, type Rectangle } from 'electron'

import { MAIN_WINDOW_MIN_SIZE } from './main-window-placement'

// First-run setup is drawn inside the main window rather than in a window of
// its own, so there is no second window to open, close, focus or keep in step
// with the first. While setup shows, the window is set to the smaller size
// that setup is laid out for, centred on its screen; when setup ends, the
// window goes back to the size and place that it had before. On a first
// launch that is the main window's default size, which the window was created
// at. macOS animates the change, and Windows and Linux make it at once.

/**
 * The size that setup is laid out for: about half the area of the size that it
 * had before (980 × 660), as a small window that sits in the middle of the
 * screen (owner ruling 2026-12-18). It is smaller than the main window's
 * minimum, so the minimum is lowered while setup shows.
 */
export const FIRST_RUN_SETUP_WINDOW_SIZE = { width: 700, height: 470 } as const

type Placement = { bounds: Rectangle; maximized: boolean }

const placementBeforeSetup = new WeakMap<BrowserWindow, Placement>()

/** The setup size, no larger than the screen's work area, centred on it. */
export function firstRunSetupBounds(area: Rectangle): Rectangle {
  const width = Math.min(FIRST_RUN_SETUP_WINDOW_SIZE.width, area.width)
  const height = Math.min(FIRST_RUN_SETUP_WINDOW_SIZE.height, area.height)
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  }
}

/** Whether the window is at setup's size now, rather than at one that the person chose. */
export function isFittedToFirstRunSetup(win: BrowserWindow): boolean {
  return placementBeforeSetup.has(win)
}

export function fitWindowToFirstRunSetup(win: BrowserWindow, setup: boolean): void {
  if (win.isDestroyed()) return
  // A full-screen window keeps its screen: leaving full screen is animated and
  // asynchronous on macOS, and setup reads well at any size.
  if (win.isFullScreen()) return
  if (setup) {
    if (!placementBeforeSetup.has(win)) {
      placementBeforeSetup.set(win, { bounds: win.getNormalBounds(), maximized: win.isMaximized() })
    }
    if (win.isMaximized()) win.unmaximize()
    const area = screen.getDisplayMatching(win.getBounds()).workArea
    const bounds = firstRunSetupBounds(area)
    win.setMinimumSize(bounds.width, bounds.height)
    win.setBounds(bounds, true)
    return
  }
  const before = placementBeforeSetup.get(win)
  if (!before) return
  placementBeforeSetup.delete(win)
  win.setBounds(before.bounds, true)
  win.setMinimumSize(MAIN_WINDOW_MIN_SIZE.width, MAIN_WINDOW_MIN_SIZE.height)
  if (before.maximized) win.maximize()
}
