import {
  BrowserWindow,
  screen,
  shell,
  type BrowserWindowConstructorOptions,
  type WebContents,
  type WebPreferences,
} from 'electron'
import { policyAllows } from '../shared/policy/policy-limits'
import { machinePolicy } from '../server/policy/machine-policy'
import { join } from 'path'
import { guestPreloadPath } from './browser/browser-manager'
import { applyGuestWebPreferences, isAllowedMachinePartition, type GuestWebPreferences } from './browser/guest-policy'
import type { AuxWindowKind, WindowAtPoint, WindowBounds, WindowMaterial } from '../shared/electron-api'
import { sendWindowHidden, sendWindowPlacement, sendWindowState } from './ipc/window-ipc'
import { getWindowCanvasColor, getWindowMaterial } from './window-material-store'
import { appDocumentUrl, guardPrivilegedWindow } from './privileged-window-navigation'
import { allowAppWindowPermissionCheck, allowAppWindowPermissionRequest } from './app-window-permissions'
import { DEFAULT_WINDOW_ZOOM_FACTOR, zoomWithWheel } from './app-menu'
import { STUDIO_PRODUCT_NAME } from '../shared/product-identity'
import { copy } from '../shared/copy'
import { spellcheckAllowed } from './spellcheck-policy'
import { installAppWindowContextMenu } from './app-window-context-menu'
import { askToLoseUnsavedFiles } from './quit-confirmation-electron'
import { guardUnsavedFiles, mayCloseWindow } from './unsaved-files'
import { isFittedToFirstRunSetup } from './first-run-setup-window'
import { reloadWhenRendererGone } from './renderer-gone'
import {
  keepMainWindowPlacement,
  MAIN_WINDOW_DEFAULT_SIZE,
  MAIN_WINDOW_MIN_SIZE,
  readMainWindowPlacement,
} from './main-window-placement'

const RENDERER_FILE = join(__dirname, '../renderer/index.html')

/** The one document every window made here may show; see privileged-window-navigation.ts. */
function appDocument(): URL {
  return appDocumentUrl(process.env['ELECTRON_RENDERER_URL'], RENDERER_FILE)
}

/** Load the renderer, from the dev server when there is one; `query` says what it mounts. */
function loadRenderer(win: BrowserWindow, query: Record<string, string>): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!devUrl) {
    void win.loadFile(RENDERER_FILE, { query })
    return
  }
  const url = new URL(devUrl)
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value)
  void win.loadURL(url.toString())
}

/** What every window made here gives its page. */
function appWebPreferences(): WebPreferences {
  return {
    preload: join(__dirname, '../preload/index.js'),
    // The preload is one file that requires only electron
    // (scripts/check-sandboxed-preloads.mjs checks it), so it needs nothing
    // that the sandbox takes away.
    sandbox: true,
    // Off when the managed policy turns the spellchecker off (spellcheck-policy.ts).
    spellcheck: spellcheckAllowed(),
  }
}

/** The frame of a window that draws its own title strip (`AppTitleBar`). */
function ownTitleBar(): BrowserWindowConstructorOptions {
  if (process.platform !== 'darwin') return { frame: false, autoHideMenuBar: true }
  return {
    autoHideMenuBar: false,
    // Keep the native traffic lights but hide the OS title bar so the renderer
    // can draw its own draggable title strip (centered brand).
    titleBarStyle: 'hiddenInset',
    // Vertically center the traffic lights in the 36 px title strip so they
    // line up with the centered brand.
    trafficLightPosition: { x: 12, y: 11 },
  }
}

type CreateMainWindowOptions = {
  diagnosticsEnabled: boolean
  windowId?: string
  bounds?: WindowBounds | null
  isMaximized?: boolean
  // Hold this window hidden past `ready-to-show`; the caller reveals it with
  // `revealMainWindow`. Set ONLY for the cold-start primary while the splash
  // covers boot — otherwise the splash and the main window would both be on
  // screen at once. Detached workspace windows and the window macOS `activate`
  // re-creates never pass it, so they show themselves as they always did.
  deferShow?: boolean
}

const forceCloseWindowIds = new WeakSet<BrowserWindow>()
let appQuitInProgress = false
// Persisted detached workspace windows are restored exactly ONCE per process —
// on the genuine cold-start primary. Consumed by the first primary window
// created; every later primary (notably the one macOS `activate` re-creates
// after all windows were closed) is handed restoreDetached=0, so closing your
// windows can never be silently undone by an auto-respawn (which read as an
// un-closable window that respawned on every close).
let detachedRestorePending = true

// Workspace (main-shell) windows only — aux/diagnostics windows never frost.
// The material IPC re-applies the material live to every member on change.
const workspaceWindows = new Set<BrowserWindow>()
const workspaceWindowIds = new WeakMap<BrowserWindow, string>()
// Panes popped out of a workspace window (aux kind `pane`): the other host of
// the embedded browser, kept apart from the workspace windows because they are
// not one — they show no workspace and answer no workspace broadcast.
const panePopOutWindows = new Set<BrowserWindow>()

// The window-level half of a material: vibrancy and a transparent background
// for glass; no vibrancy and the theme's own opaque canvas colour for tinted
// and solid. Tinted's washes are painted by the renderer as static
// CSS over that opaque ground — the window itself is an ordinary opaque one,
// which is what keeps it free on platforms with no vibrancy. The colour
// matters for the frames before the renderer paints (creation, and a resize
// that outruns it): it is the theme's canvas, so a light theme never flashes
// a dark ground.
function materialWindowOptions(
  material: WindowMaterial,
  canvasColor: string,
): { vibrancy?: 'under-window'; backgroundColor: string } {
  return material === 'glass'
    ? { vibrancy: 'under-window', backgroundColor: '#00000000' }
    : { backgroundColor: canvasColor }
}

// macOS vibrancy for the glass window material. The OS composites the blur
// from the desktop BEHIND the window (never from our own content), so this is
// frame-budget-free even with streaming terminals — unlike in-app
// backdrop-filter, which stays banned (see .overlay-scrim in index.css).
// Which regions read as glass is the renderer's call via the
// data-window-material attribute; everything painted opaque stays opaque.
// The opaque materials re-apply on every platform: their background colour
// follows the theme, so a theme change re-pushes it.
export function applyWindowMaterialToWorkspaceWindows(material: WindowMaterial, canvasColor: string): void {
  const options = materialWindowOptions(material, canvasColor)
  for (const win of listWorkspaceWindows()) {
    if (process.platform === 'darwin') win.setVibrancy(options.vibrancy ?? null)
    win.setBackgroundColor(options.backgroundColor)
  }
}

// The workspace-window id a window was opened with (the registry's
// `workspaceWindows[].id`): how a chat link finds the window that holds its
// chat (chat-link-router.ts).
export function workspaceWindowIdOf(win: BrowserWindow): string {
  return workspaceWindowIds.get(win) ?? 'primary'
}

// Whether a WebContents is one of the workspace windows — the windows that
// show a workspace, own its pane, and answer its agents' reveal requests.
export function isWorkspaceWindowWebContents(contents: WebContents): boolean {
  return listWorkspaceWindows().some((win) => win.webContents === contents)
}

// Whether a WebContents may host the embedded browser's guests
// (browser-manager.register): a workspace window, or a pane popped out of one,
// which mounts the same browser tabs. Nothing else is given `webviewTag`.
export function isBrowserHostWebContents(contents: WebContents): boolean {
  return (
    isWorkspaceWindowWebContents(contents) ||
    [...panePopOutWindows].some((win) => !win.isDestroyed() && win.webContents === contents)
  )
}

// Every guest a browser host attaches is the embedded browser and nothing else
// (guest-policy.ts has the rules and their tests). The one policy for both
// kinds of host, so a pane popped out of its window cannot attach a guest the
// window it came from would have refused.
function allowOnlyEmbeddedBrowserGuests(win: BrowserWindow): void {
  win.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    // A managed policy that turns the browser off attaches no guest at all.
    if (!policyAllows(machinePolicy(), 'browser')) {
      event.preventDefault()
      return
    }
    if (
      !applyGuestWebPreferences(
        webPreferences as GuestWebPreferences,
        params,
        guestPreloadPath(),
        isAllowedMachinePartition,
      )
    )
      event.preventDefault()
  })
}

/** What every window made here gets before it loads anything. */
function prepareAppWindow(win: BrowserWindow): void {
  // The app's own pages make no peer connections, and extension frames run in
  // them: no UDP that does not go through a proxy, so a frame that somehow got
  // a peer connection could neither gather candidates over UDP nor reach a STUN
  // or TURN server over it. (TURN over TCP is not stopped here; the frame's
  // bootstrap and policy keep the constructors out of reach.)
  win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  installAppWindowContextMenu(win)
  guardUnsavedFiles(win, { quitting: () => appQuitInProgress, ask: askToLoseUnsavedFiles })
  guardPrivilegedWindow(win.webContents, appDocument(), (url) => shell.openExternal(url))
}

/**
 * Tell a window that draws its own frame and hosts terminals how it stands:
 * the traffic-light inset drops in full screen, the caption buttons swap
 * Maximise for Restore, and a hidden window stops feeding its terminals, which
 * the page cannot tell on its own (`sendWindowHidden`).
 */
function reportWindowState(win: BrowserWindow): void {
  const state = () => sendWindowState(win)
  win.on('maximize', state)
  win.on('unmaximize', state)
  win.on('enter-full-screen', state)
  win.on('leave-full-screen', state)
  const hidden = () => sendWindowHidden(win)
  win.on('minimize', hidden)
  win.on('restore', hidden)
  win.on('hide', hidden)
  win.on('show', hidden)
}

// Every window made here gets its page back when its renderer dies
// (renderer-gone.ts), unless the app is quitting or the window is gone.
function recoverFromRendererLoss(win: BrowserWindow, name: string, load: () => void): void {
  reloadWhenRendererGone(win.webContents, {
    window: name,
    reload: () => {
      if (win.isDestroyed() || appQuitInProgress) return
      load()
    },
  })
}

// Show a window created with `deferShow`. Safe on a window that is already
// visible or already gone: the boot reveal races a renderer signal against a
// timeout, and the loser must be a no-op rather than a throw.
export function revealMainWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  win.show()
  win.focus()
}

export function markAppQuitInProgressForWindowClose(): void {
  appQuitInProgress = true
}

export function confirmWorkspaceWindowClose(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  forceCloseWindowIds.add(win)
  win.close()
}

export function createMainWindow({
  diagnosticsEnabled,
  windowId = 'primary',
  bounds = null,
  isMaximized = false,
  deferShow = false,
}: CreateMainWindowOptions): BrowserWindow {
  // Consume the one-shot: only the first primary window of the process is
  // eligible to restore detached windows. Detached windows (windowId !==
  // 'primary') never restore, so they leave the flag alone.
  const restoreDetached = windowId === 'primary' && detachedRestorePending
  if (windowId === 'primary') detachedRestorePending = false
  // Applied at creation (not post-boot) so a glass-persisted profile paints
  // frosted chrome from the first frame, and an opaque one its theme's canvas;
  // getWindowMaterial() never answers 'glass' off macOS. The renderer boot
  // script stamps the matching data-window-material attribute just as
  // synchronously.
  const materialOptions = materialWindowOptions(getWindowMaterial(), getWindowCanvasColor())
  // The primary window reopens where the person left it. A detached window is
  // handed its placement by the workspace's state, which it is restored from.
  const remembered = windowId === 'primary' && !bounds ? readMainWindowPlacement() : null
  const maximized = remembered?.maximized ?? isMaximized
  const safeBounds = normalizeWindowBounds(bounds ?? remembered?.bounds)
  const win = new BrowserWindow({
    width: safeBounds?.width ?? MAIN_WINDOW_DEFAULT_SIZE.width,
    height: safeBounds?.height ?? MAIN_WINDOW_DEFAULT_SIZE.height,
    ...(safeBounds ? { x: safeBounds.x, y: safeBounds.y } : {}),
    minWidth: MAIN_WINDOW_MIN_SIZE.width,
    minHeight: MAIN_WINDOW_MIN_SIZE.height,
    show: false,
    ...ownTitleBar(),
    ...materialOptions,
    webPreferences: {
      ...appWebPreferences(),
      // Background throttling stays ON (Electron's default), deliberately.
      //
      // It was switched off when sprint auto-run was moved into main, because
      // a locked screen occludes the window and Chromium then throttled what was
      // left in the renderer: the scheduler's leftover reconcile passes, and the
      // terminal views. The first of those is gone. The second is the one that
      // mattered: a terminal view drains incoming pty output on animation
      // frames, an occluded window gets none, so output piled up in the view's
      // queue until the queue's cap started discarding the oldest of it — and
      // the person unlocked their screen to a pane that had skipped part of what
      // the agent did.
      //
      // Switching throttling off fixed that by never letting the window rest,
      // which also switched off the Page Visibility API: `document.hidden` stayed
      // false on a minimized, covered or locked window, so every "pause while
      // hidden" guard in the renderer was dead and the ambient animations kept
      // compositing frames nobody could see.
      //
      // Terminal liveness is now kept a different way. When the window is hidden
      // (the page says so, or main does: `sendWindowHidden`) it reports its
      // terminals hidden to main (WorkspaceManager, via the same
      // `terminal.setVisible` a layer switch uses), and main stops forwarding their
      // output and keeps it in each session's retained stream. Main is not
      // throttled and a hidden pane is never waited on for acknowledgements, so
      // the agent keeps its full speed and nothing is lost; when the window is
      // visible again it reports them visible and main sends each pane only the
      // bytes it missed. The agents themselves never depended on the renderer:
      // their ptys, hooks, attention and scheduling all live in main.
      // The browser pane's <webview> guest is its own page with its own
      // throttling, and is unaffected either way.
      backgroundThrottling: true,
      // The workspace pane's browser tab is a <webview> guest (browser-pane
      // epic, decision 1). Only workspace windows host one; see
      // `will-attach-webview` below for what a guest may be.
      webviewTag: true,
      // A guest's fullscreen is passed on to the window hosting it, which would
      // otherwise go into the OS's full screen for a video in the browser pane.
      // With this off here and on the guest, the page fills this window's
      // content and the window stays as it is.
      disableHtmlFullscreenWindowResize: true,
      // One zoom step below 100% (app-menu.ts). Electron applies it only to a
      // page whose zoom nobody has set yet, so a zoom picked with the View
      // menu holds across this app's windows, which share one origin.
      zoomFactor: DEFAULT_WINDOW_ZOOM_FACTOR,
    },
  })

  prepareAppWindow(win)
  workspaceWindows.add(win)
  workspaceWindowIds.set(win, windowId)
  win.on('closed', () => {
    workspaceWindows.delete(win)
  })
  if (windowId === 'primary') keepMainWindowPlacement(win, () => isFittedToFirstRunSetup(win))

  allowOnlyEmbeddedBrowserGuests(win)

  win.on('ready-to-show', () => {
    // Maximize regardless: it applies to a hidden window, so a deferred reveal
    // still comes up in the placement the profile saved.
    if (maximized) win.maximize()
    // ready-to-show fires before hydration and boot discovery settle — the exact
    // stretch the splash is covering. Showing here would put the app frame and
    // the plate on screen together.
    if (deferShow) return
    win.show()
    win.focus()
  })
  reportWindowState(win)
  win.on('maximize', () => sendWindowPlacement(win))
  win.on('unmaximize', () => sendWindowPlacement(win))
  reportPlacementChanges(win)
  win.on('focus', () => sendWindowPlacement(win))
  zoomWithWheel(win.webContents)
  win.on('close', (event) => {
    if (windowId === 'primary' || appQuitInProgress || forceCloseWindowIds.has(win)) return
    event.preventDefault()
    // Asked first: on this message the page gives its chats to the main window,
    // and a window that then stayed open would have none.
    void mayCloseWindow(win).then((close) => {
      if (close && !win.isDestroyed()) win.webContents.send('window:close-requested')
    })
  })

  if (diagnosticsEnabled) {
    win.webContents.on('console-message', function (_event, detailsOrLevel) {
      const args = Array.from(arguments)
      const details =
        detailsOrLevel && typeof detailsOrLevel === 'object'
          ? (detailsOrLevel as { level?: string; message?: string; sourceId?: string; lineNumber?: number })
          : null
      const level = details?.level ?? String(detailsOrLevel)
      const message = details?.message ?? String(args[2] ?? '')
      console.info(`[Renderer:${level}] ${message}`, {
        sourceId: details?.sourceId ?? args[4],
        line: details?.lineNumber ?? args[3],
      })
    })
    win.webContents.on('render-process-gone', (_event, details) => {
      console.error('[Renderer] render-process-gone', details)
    })
    win.webContents.on('unresponsive', () => {
      console.error('[Renderer] unresponsive')
    })
    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
      console.error('[Renderer] did-fail-load', { errorCode, errorDescription, validatedURL })
    })
  }

  // Let the app's own page use the microphone, for dictation, and read the
  // installed font families; let a tab recording's display capture through to
  // its own handler; refuse the camera and everything else. Without these
  // handlers the session would grant every request. See
  // app-window-permissions.ts.
  const app = appDocument()
  win.webContents.session.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    callback(
      allowAppWindowPermissionRequest(
        permission,
        details as { mediaTypes?: string[]; requestingUrl?: string; isMainFrame?: boolean },
        app,
      ),
    )
  })
  // Checks (`navigator.permissions.query`, device labels) are refused but for
  // the font list and the microphone, asked by the app's own page; a display
  // capture does not depend on one.
  win.webContents.session.setPermissionCheckHandler((_webContents, permission, _origin, details) =>
    allowAppWindowPermissionCheck(permission, details, app),
  )

  const load = (restore: boolean): void => loadRenderer(win, { windowId, restoreDetached: restore ? '1' : '0' })
  // The page loaded again after a crash never restores the detached windows:
  // they are still open, and restoring them would open each one twice.
  recoverFromRendererLoss(win, `workspace ${windowId}`, () => load(false))
  load(restoreDetached)

  return win
}

// Singleton standalone diagnostics window. Loads the same renderer bundle with
// `?view=diagnostics` so the renderer mounts only the performance panel. It is
// deliberately not a workspace window: it does not participate in workspace
// sync, carries no `windowId`, and closes normally (no unsaved-work guard).
let diagnosticsWindow: BrowserWindow | null = null

export function createDiagnosticsWindow(): BrowserWindow {
  if (diagnosticsWindow && !diagnosticsWindow.isDestroyed()) {
    if (diagnosticsWindow.isMinimized()) diagnosticsWindow.restore()
    diagnosticsWindow.focus()
    return diagnosticsWindow
  }

  const win = new BrowserWindow({
    width: 1000,
    height: 760,
    minWidth: 600,
    minHeight: 400,
    show: false,
    title: copy.main.windowFactory.diagnostics(STUDIO_PRODUCT_NAME),
    backgroundColor: getWindowCanvasColor(),
    autoHideMenuBar: true,
    webPreferences: appWebPreferences(),
  })
  diagnosticsWindow = win
  prepareAppWindow(win)
  recoverFromRendererLoss(win, 'diagnostics', () => win.webContents.reload())

  win.on('ready-to-show', () => {
    win.show()
    win.focus()
  })
  win.on('closed', () => {
    if (diagnosticsWindow === win) diagnosticsWindow = null
  })

  loadRenderer(win, { view: 'diagnostics' })

  return win
}

// Lightweight auxiliary windows (diff viewer, external file editor). They share
// the main window's chrome treatment but mount a dedicated renderer root via the
// `aux=<kind>` query param — no workspace shell, no workspace-window sync. Keyed
// by `<kind>:<singletonKey>` so a repeat request reuses (retargets + focuses)
// the existing window rather than spawning a duplicate.
const auxWindows = new Map<string, BrowserWindow>()

// The OS window's name. Set at construction so the window has one from the
// instant it exists — in the taskbar, in the window switcher, in Mission
// Control. The diff renderer narrows it to `Commit: <file>` as soon as it knows
// which file it is showing (the page owns the title once it sets one); a pane
// window names itself after its tab, or its workspace.
const AUX_WINDOW_TITLES: Record<AuxWindowKind, string> = {
  diff: copy.main.windowFactory.diff,
  file: copy.main.windowFactory.editor,
  pane: copy.main.windowFactory.pane,
}

// The renderer shell's own `<title>`. One index.html serves every window, so
// loading it announces this name to the OS and overwrites whatever the window
// was constructed with — which is how a diff window came to read "BuildDog"
// until its React tree got around to naming itself. This is the one title an
// aux window refuses; every other one is the page naming itself. The shell's
// title has been the product's name under both of its names, so either is
// refused.
const RENDERER_SHELL_TITLES: ReadonlySet<string> = new Set(['BuildDog', STUDIO_PRODUCT_NAME])

export function isRendererShellTitle(title: string): boolean {
  return RENDERER_SHELL_TITLES.has(title.trim())
}

type CreateAuxWindowOptions = {
  kind: AuxWindowKind
  singletonKey: string
  params: Record<string, string>
  bounds?: WindowBounds | null
  /**
   * Whether the window may take the keyboard. True (the default) for the
   * person's own clicks: they asked for the window, so it comes forward. False
   * for an agent's reveal, which must never take focus or raise a window: an
   * open window is retargeted where it stands (a minimized one stays
   * minimized), and a new one is shown inactive.
   */
  focus?: boolean
}

/**
 * What kind of window of the app this is: a workspace window by its id in the
 * registry, a pane's pop-out by its id, the file editor, or another window.
 */
export function appWindowKindOf(win: BrowserWindow): WindowAtPoint {
  if (workspaceWindows.has(win)) return { kind: 'workspace', windowId: workspaceWindowIdOf(win) }
  for (const [registryKey, candidate] of auxWindows) {
    if (candidate !== win) continue
    if (registryKey.startsWith('pane:')) return { kind: 'pane', popOutId: registryKey.slice('pane:'.length) }
    if (registryKey.startsWith('file:')) return { kind: 'file' }
  }
  return { kind: 'other' }
}

/** Is this window one this process opened as an aux window? The registry is
 *  already here and the answer is a Map scan of at most a handful of entries,
 *  so the dock-diff hand-off can ask before it broadcasts anything. */
export function isAuxWindow(win: BrowserWindow): boolean {
  return [...auxWindows.values()].includes(win)
}

export function openAuxWindow({ kind, singletonKey, params, bounds = null, focus = true }: CreateAuxWindowOptions): {
  retargeted: boolean
} {
  const registryKey = `${kind}:${singletonKey}`
  const existing = auxWindows.get(registryKey)
  if (existing && !existing.isDestroyed()) {
    if (focus && existing.isMinimized()) existing.restore()
    existing.webContents.send('aux:retarget', { kind, params })
    if (focus) existing.focus()
    return { retargeted: true }
  }

  // A popped-out pane mounts the pane's own tabs, browser and terminal
  // included, so it is a browser host the way a workspace window is: the
  // `<webview>` tag, under the same guest policy. No other aux kind gets it.
  const hostsPane = kind === 'pane'
  const safeBounds = normalizeWindowBounds(bounds)
  const win = new BrowserWindow({
    title: AUX_WINDOW_TITLES[kind],
    // Wide enough for a diff's file list and its two sides beside it.
    width: safeBounds?.width ?? 1280,
    height: safeBounds?.height ?? 720,
    ...(safeBounds ? { x: safeBounds.x, y: safeBounds.y } : {}),
    minWidth: 700,
    minHeight: 480,
    show: false,
    ...ownTitleBar(),
    // The theme's own canvas (the workspace window's last push), so a light
    // theme does not open, or resize, on a dark ground before the page paints.
    // An aux window takes no vibrancy, whatever the material: always opaque.
    backgroundColor: getWindowCanvasColor(),
    webPreferences: {
      ...appWebPreferences(),
      // A diff or editor window hosts no terminal and no background work, so it
      // has no reason to keep painting while hidden. See the workspace window
      // above for why throttling is on there too — and for why a pane window,
      // which can host a terminal, is fine with it: it is told when it is out
      // of sight (below) and stops feeding its terminals the same way.
      backgroundThrottling: true,
      // A popped-out pane hosts browser guests, so it keeps their fullscreen
      // inside the window the way a workspace window does.
      ...(hostsPane ? { webviewTag: true, disableHtmlFullscreenWindowResize: true } : {}),
    },
  })
  auxWindows.set(registryKey, win)
  prepareAppWindow(win)
  recoverFromRendererLoss(win, kind, () => win.webContents.reload())
  if (hostsPane) {
    panePopOutWindows.add(win)
    win.on('closed', () => panePopOutWindows.delete(win))
    allowOnlyEmbeddedBrowserGuests(win)
    reportWindowState(win)
  }

  win.on('ready-to-show', () => {
    if (!focus) {
      win.showInactive()
      return
    }
    win.show()
    win.focus()
  })
  win.on('closed', () => {
    if (auxWindows.get(registryKey) === win) auxWindows.delete(registryKey)
  })

  // Keep the constructed name against the shell's. `preventDefault` stops the
  // shell's title from reaching the window at all; a title the aux page sets
  // for itself (`Commit: <file>`) is not this string and still wins, so the
  // page keeps ownership the moment it takes it.
  win.webContents.on('page-title-updated', (event, title) => {
    if (!isRendererShellTitle(title)) return
    event.preventDefault()
    if (!win.isDestroyed()) win.setTitle(AUX_WINDOW_TITLES[kind])
  })
  // The net under it, for a load that hands the window the shell's name
  // without an event we saw (a restored title, a reload): once the page is up,
  // if the window is still wearing the shell's name, take it back.
  win.webContents.on('did-finish-load', () => {
    if (win.isDestroyed()) return
    if (isRendererShellTitle(win.getTitle())) win.setTitle(AUX_WINDOW_TITLES[kind])
  })

  reportPlacementChanges(win)
  loadRenderer(win, { aux: kind, ...params })

  return { retargeted: false }
}

/**
 * Open the window a pane (or one of its tabs) pops out into, and hand it back:
 * the pop-out broker watches it close. One window per pop-out id — the id is
 * the singleton key, so a repeat ask raises the window instead of opening a
 * second.
 */
export function openPanePopOutWindow(input: {
  popOutId: string
  workspaceId: string
  bounds: WindowBounds | null
  focus?: boolean
}): BrowserWindow {
  openAuxWindow({
    kind: 'pane',
    singletonKey: input.popOutId,
    params: { popOutId: input.popOutId, workspaceId: input.workspaceId },
    bounds: input.bounds,
    ...(input.focus === false ? { focus: false } : {}),
  })
  const win = auxWindows.get(`pane:${input.popOutId}`)
  if (!win) throw new Error('pane_window_not_opened')
  return win
}

/** Moving and resizing fire for every frame of a drag; the window hears where it came to rest. */
function reportPlacementChanges(win: BrowserWindow): void {
  let timer: NodeJS.Timeout | undefined
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(() => sendWindowPlacement(win), 250)
  }
  win.on('move', schedule)
  win.on('resize', schedule)
}

function normalizeWindowBounds(bounds: WindowBounds | null | undefined): WindowBounds | null {
  if (!bounds) return null
  const { x, y, width, height } = bounds
  if (![x, y, width, height].every(Number.isFinite)) return null
  const next = {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(MAIN_WINDOW_MIN_SIZE.width, Math.round(width)),
    height: Math.max(MAIN_WINDOW_MIN_SIZE.height, Math.round(height)),
  }
  const display = screen.getDisplayMatching(next)
  const area = display.workArea
  // A window kept from a larger screen, or from one that is no longer
  // attached, is made small enough to fit the screen that it opens on.
  next.width = Math.max(MAIN_WINDOW_MIN_SIZE.width, Math.min(next.width, area.width))
  next.height = Math.max(MAIN_WINDOW_MIN_SIZE.height, Math.min(next.height, area.height))
  return {
    ...next,
    x: Math.min(Math.max(next.x, area.x), area.x + Math.max(0, area.width - next.width)),
    y: Math.min(Math.max(next.y, area.y), area.y + Math.max(0, area.height - next.height)),
  }
}

/** The live workspace windows — never an aux window or the splash. */
export function listWorkspaceWindows(): BrowserWindow[] {
  return [...workspaceWindows].filter((win) => !win.isDestroyed())
}

// Push a main→renderer event to every workspace window (the embedded browser's
// open/viewport requests, which any window hosting the workspace may answer).
export function broadcastToWorkspaceWindows(channel: string, payload: unknown): void {
  for (const win of listWorkspaceWindows()) win.webContents.send(channel, payload)
}
