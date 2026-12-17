import { BrowserWindow } from 'electron'

// Main → every window, and "is any window focused": the two questions a dozen
// services asked `BrowserWindow.getAllWindows()` themselves. Kept apart from
// window-factory so a small service can push without importing everything a
// window is built from.
//
// For the workspace windows alone (not Diagnostics or an aux view) use
// `broadcastToWorkspaceWindows` in window-factory instead.

function liveWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed() && !window.webContents.isDestroyed())
}

/** Send `payload` on `channel` to every live window. */
export function broadcastToAllWindows(channel: string, payload?: unknown): void {
  for (const window of liveWindows()) window.webContents.send(channel, payload)
}

/** Whether any live window has the focus, i.e. the app is the one in front. */
export function anyWindowFocused(): boolean {
  return liveWindows().some((window) => window.isFocused())
}
