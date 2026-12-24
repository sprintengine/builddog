/**
 * The tray, and what happens when the last window closes.
 *
 * On macOS the icon is in the menu bar for as long as the app runs, with the
 * number of agents that are working beside it. Elsewhere it stands in for the
 * last window: it shows once background mode kept the app running without one,
 * and goes when a window opens again.
 *
 * Closing a window becomes a pure presentation event — main services (Studio
 * gateway, the automations engine, the mobile bridge) are never consulted here
 * and never touched, which is what makes "close the window at night, agents
 * keep running" true.
 *
 * Electron is injected rather than imported so the last-window-close decision —
 * the one behavior an unattended machine depends on — is testable with no
 * window and no display. The real Tray/Menu wiring lives in
 * `background-tray-electron.ts`.
 */
import {
  buildBackgroundTrayItems,
  describeBackgroundTooltip,
  describeWorkingCount,
  type BackgroundStatus,
  type BackgroundTrayActions,
  type BackgroundTrayItem,
} from '../shared/background-mode'
import { copy } from '../shared/copy'

/** The slice of Electron's `Tray` this presence uses. */
export type BackgroundTrayHandle = {
  setToolTip(text: string): void
  /** The text beside the icon. Only macOS draws one. */
  setTitle(text: string): void
  setContextMenu(menu: unknown): void
  on(event: 'click' | 'right-click', listener: () => void): void
  destroy(): void
}

export type BackgroundPresenceDeps = {
  platform: string
  /** Read at close time, not captured: the user can flip the setting mid-session. */
  isBackgroundModeEnabled: () => boolean
  readStatus: () => BackgroundStatus
  /** Null when no tray could be created (no display, unsupported desktop). */
  createTray: () => BackgroundTrayHandle | null
  buildMenu: (
    items: readonly BackgroundTrayItem[],
    actions: BackgroundTrayActions,
    /** The menu opened or closed. An open one is not replaced. */
    onOpenChange: (open: boolean) => void,
  ) => unknown
  actions: BackgroundTrayActions
  logDiagnostic?: (input: { level: 'info' | 'warning'; title: string; message: string }) => void
  timers?: {
    setInterval(handler: () => void, ms: number): unknown
    clearInterval(handle: unknown): void
  }
}

/**
 * How often the status lines are read again while the tray is up, except on
 * macOS. Which agents work arrives as events (`refresh`), and a click reads
 * everything again on macOS and Windows, but a Linux AppIndicator opens the menu
 * without telling us, so a slow tick is the only thing that keeps its session
 * and gateway lines from going stale. The app is windowless when this runs, and
 * the read is of in-memory state.
 */
const TRAY_REFRESH_MS = 10_000

export function createBackgroundPresence(deps: BackgroundPresenceDeps) {
  const timers = deps.timers ?? {
    setInterval: (handler: () => void, ms: number) => setInterval(handler, ms),
    clearInterval: (handle: unknown) => clearInterval(handle as ReturnType<typeof setInterval>),
  }
  let tray: BackgroundTrayHandle | null = null
  let refreshHandle: unknown = null
  let quitting = false
  // One warning per failure run, not one every ten seconds.
  let renderFailureReported = false
  // The menu as it was last built, so that an unchanged one is not set again.
  let shownMenu: string | null = null
  // While the person has the menu open it stays as it is, and the newest one is
  // set once it closes. The count beside the icon still moves.
  let menuOpen = false

  function render(): void {
    if (!tray) return
    // This runs on a timer in a windowless process: an exception escaping here
    // would be an unhandled throw in main, killing the very agents the
    // background mode exists to keep alive. The menu is left at its last good
    // content and the failure is reported — never papered over with invented
    // counters.
    try {
      const status = deps.readStatus()
      tray.setToolTip(describeBackgroundTooltip(status))
      if (deps.platform === 'darwin') tray.setTitle(describeWorkingCount(status))
      const items = buildBackgroundTrayItems(status)
      const menu = JSON.stringify(items)
      if (menu !== shownMenu && !menuOpen) {
        tray.setContextMenu(deps.buildMenu(items, deps.actions, onMenuOpenChange))
        shownMenu = menu
      }
      renderFailureReported = false
    } catch (error) {
      if (renderFailureReported) return
      renderFailureReported = true
      deps.logDiagnostic?.({
        level: 'warning',
        title: copy.main.backgroundPresence.backgroundTrayStatusUnavailable,
        message: copy.main.backgroundPresence.theTrayCouldNotRead(
          error instanceof Error ? error.message : String(error),
        ),
      })
    }
  }

  function onMenuOpenChange(open: boolean): void {
    menuOpen = open
    if (!open) render()
  }

  function showTray(): void {
    if (tray) {
      render()
      return
    }
    const created = deps.createTray()
    if (!created) {
      // Staying alive without the affordance is still the lesser evil: the user
      // asked for background mode, and quitting would kill live agents.
      // The diagnostic is the only honest record that the presence is missing.
      deps.logDiagnostic?.({
        level: 'warning',
        title: copy.main.backgroundPresence.backgroundTrayUnavailable,
        message: copy.main.backgroundPresence.buildDogIsRunningInThe,
      })
      return
    }
    tray = created
    // macOS/Windows deliver these before the menu opens, so the counters a user
    // is about to read are rebuilt from live state rather than from the tick.
    created.on('click', render)
    created.on('right-click', render)
    render()
    if (deps.platform !== 'darwin') refreshHandle = timers.setInterval(render, TRAY_REFRESH_MS)
  }

  function hideTray(): void {
    if (refreshHandle !== null) {
      timers.clearInterval(refreshHandle)
      refreshHandle = null
    }
    if (!tray) return
    tray.destroy()
    tray = null
    shownMenu = null
    menuOpen = false
  }

  return {
    /** The app is up. On macOS the icon goes into the menu bar now and stays. */
    onAppReady(): void {
      if (deps.platform === 'darwin' && !quitting) showTray()
    },

    /** What is working changed. */
    refresh: render,

    /**
     * The last-window-close decision. `'stay'` leaves the process (and every
     * main service with it) running; `'quit'` is today's behavior.
     */
    onWindowAllClosed(): 'quit' | 'stay' {
      if (quitting) return 'stay'
      if (!deps.isBackgroundModeEnabled()) {
        // Byte-for-byte the rule before background mode existed: quit everywhere but macOS, where
        // the process has always outlived its windows.
        return deps.platform === 'darwin' ? 'stay' : 'quit'
      }
      showTray()
      deps.logDiagnostic?.({
        level: 'info',
        title: copy.main.backgroundPresence.runningInTheBackground,
        message: copy.main.backgroundPresence.theLastWindowClosedAgents,
      })
      return 'stay'
    },

    /** A window is on screen again: the tray is a stand-in for one, so it goes, except on macOS. */
    onWindowOpened(): void {
      if (deps.platform !== 'darwin') hideTray()
    },

    /** Quit disposes the tray before the graceful shutdown path runs. */
    onBeforeQuit(): void {
      quitting = true
      hideTray()
    },

    isTrayVisible(): boolean {
      return tray !== null
    },
  }
}
