import type { App, Details } from 'electron'

/**
 * Keeps the app alive when the graphics process will not stay up.
 *
 * When the graphics process keeps crashing (a broken driver, a driver reset),
 * Chromium falls back to drawing in software, and when that process crashes
 * too often as well it ends the whole app: the server and every agent it runs
 * go with it. With the crash limit off it starts the process again instead, so
 * at worst a window draws badly while the agents carry on.
 *
 * Only once the last fallback is reached: the same switch set any earlier
 * keeps Chromium from falling back at all. Being refused graphics information
 * is how that shows; the per-feature statuses read the same one step before.
 */
export function outliveGpuCrashes(
  app: Pick<App, 'on' | 'off' | 'isReady' | 'getGPUInfo'> & { commandLine: Pick<App['commandLine'], 'appendSwitch'> },
): void {
  const onGone = (_event: unknown, details: Pick<Details, 'type'>): void => {
    if (details.type !== 'GPU' || !app.isReady()) return
    app.getGPUInfo('basic').then(
      () => undefined,
      () => {
        app.off('child-process-gone', onGone)
        app.commandLine.appendSwitch('disable-gpu-process-crash-limit')
      },
    )
  }
  app.on('child-process-gone', onGone)
}
