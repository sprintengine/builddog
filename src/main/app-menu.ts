import { BrowserWindow, Menu, app, type IpcMain } from 'electron'
import type {
  AppMenuAcceleratorUpdate,
  AppMenuAcceleratorUpdateResult,
  AppMenuLayoutState,
} from '../shared/electron-api'
import { readStudioEnv } from '../shared/studio-env'
import { STUDIO_PRODUCT_NAME } from '../shared/product-identity'
import { APPLY_LAYOUT_TEMPLATE_MENU_COMMAND, appMenuBarLabel, type AppMenuBarId } from '../shared/app-menu-bar'
import { copy } from '../shared/copy'

const MENU_ACCELERATOR_COMMAND_IDS = new Set([
  'app.settings.open',
  'pane.toggle',
  'panel.files.toggle',
  'panel.editor.toggle',
  'panel.git.toggle',
])

const menuAcceleratorOverrides = new Map<string, string | null>()

function sendMenuCommand(win: Electron.BaseWindow | null, command: string): void {
  if (!win || win.isDestroyed()) return
  const browserWindow = BrowserWindow.fromId(win.id)
  if (!browserWindow || browserWindow.isDestroyed()) return
  browserWindow.webContents.send('app-menu:command', command)
}

// What a change to a window's zoom has to put back after it: Electron carries
// the window's zoom into the browser pane's pages, which keep their own.
let afterWindowZoom: ((contents: Electron.WebContents) => void) | null = null

/** Set once, by the browser pane: called with a window's contents after the menu zooms it. */
export function setAfterWindowZoom(listener: ((contents: Electron.WebContents) => void) | null): void {
  afterWindowZoom = listener
}

// The zoom a window opens at: one of the menu's steps below 100% (owner ruling
// 2026-12-09), because the interface read slightly too big at 100%. A zoom
// that the person picks in a session is kept over it (window-factory.ts), and
// Actual Size comes back to it.
export const DEFAULT_WINDOW_ZOOM_LEVEL = -0.5

/** The default zoom as the factor that a window's preferences take. */
export const DEFAULT_WINDOW_ZOOM_FACTOR = Math.pow(1.2, DEFAULT_WINDOW_ZOOM_LEVEL)

/**
 * The View menu's zoom, on the window rather than on whatever has focus in it
 * (a browser tab's page has its own zoom, in its own menu), in Electron's
 * roles' half-level steps. The level is kept on the half-step grid, so a zoom
 * that started from the default's factor lands back on whole steps.
 */
export function zoomWindowContents(contents: Electron.WebContents, step: 1 | -1 | 0): void {
  const next = step === 0 ? DEFAULT_WINDOW_ZOOM_LEVEL : contents.getZoomLevel() + step * 0.5
  contents.setZoomLevel(Math.round(next * 2) / 2)
  afterWindowZoom?.(contents)
}

/**
 * Ctrl+wheel over a window's own page reaches it only as a request:
 * Electron leaves applying it to the app. It takes the menu's step, so the
 * browser pane's pages are put back at their own zoom after it. A wheel a
 * page uses for itself (a canvas, a diagram) never asks, and one over a
 * browser tab asks that tab, not the window.
 */
export function zoomWithWheel(contents: Electron.WebContents): void {
  contents.on('zoom-changed', (_event, direction) => {
    if (!contents.isDestroyed()) zoomWindowContents(contents, direction === 'in' ? 1 : -1)
  })
}

// The chat windows open now, set by the lifecycle once windows exist.
let listChatWindows: (() => readonly Electron.BaseWindow[]) | null = null

/**
 * Set once, by the lifecycle: the chat (workspace) windows open now. Ctrl+W
 * reaches the menu only when the app had nothing of its own to close (no
 * closable tab, or no chat open at all), and on Windows and Linux closing the
 * last window quits the app. So the chord closes a pop-out, or one of two chat
 * windows, but leaves the last chat window open.
 */
export function setChatWindowsForCloseChord(list: (() => readonly Electron.BaseWindow[]) | null): void {
  listChatWindows = list
}

function closeChordKeeps(win: Electron.BaseWindow): boolean {
  const chatWindows = listChatWindows?.().filter((candidate) => !candidate.isDestroyed()) ?? []
  return chatWindows.length === 1 && chatWindows[0].id === win.id
}

function closeWindowFromMenu(win: Electron.BaseWindow | null, triggeredByAccelerator: boolean): void {
  if (!win || win.isDestroyed()) return
  if (triggeredByAccelerator && closeChordKeeps(win)) return
  win.close()
}

function zoomFocusedWindow(win: Electron.BaseWindow | null, step: 1 | -1 | 0): void {
  if (!win || win.isDestroyed()) return
  const browserWindow = BrowserWindow.fromId(win.id)
  if (!browserWindow || browserWindow.isDestroyed()) return
  zoomWindowContents(browserWindow.webContents, step)
}

// `fallback` is the command's default keybinding; omit it for commands that
// ship unbound (the menu item then only shows a user-bound shortcut).
function menuAccelerator(commandId: string, fallback?: string): string | undefined {
  if (menuAcceleratorOverrides.has(commandId)) {
    return menuAcceleratorOverrides.get(commandId) ?? undefined
  }
  return fallback
}

function sanitizeAcceleratorUpdate(input: unknown): AppMenuAcceleratorUpdate | null {
  if (!input || typeof input !== 'object') return null
  const record = input as Record<string, unknown>
  if (typeof record.commandId !== 'string') return null
  if (!MENU_ACCELERATOR_COMMAND_IDS.has(record.commandId)) return null
  if (record.accelerator !== null && typeof record.accelerator !== 'string') return null
  if (typeof record.accelerator === 'string' && record.accelerator.length > 80) return null
  return {
    commandId: record.commandId,
    accelerator: record.accelerator,
  }
}

// What each window last said for View ▸ Layout, by its id. The menu shows the
// one of the window in front, and is built again when that window says
// something new or another window comes to the front.
const layoutStates = new Map<number, AppMenuLayoutState>()

const NO_LAYOUT: AppMenuLayoutState = { templates: [], chatInFront: false }

function sanitizeLayoutState(input: unknown): AppMenuLayoutState | null {
  if (!input || typeof input !== 'object') return null
  const record = input as Record<string, unknown>
  if (!Array.isArray(record.templates)) return null
  const templates = record.templates.slice(0, 200).flatMap((entry: unknown) => {
    if (!entry || typeof entry !== 'object') return []
    const { id, name } = entry as Record<string, unknown>
    if (typeof id !== 'string' || typeof name !== 'string' || !id || id.length > 200) return []
    return [{ id, name: name.slice(0, 200) }]
  })
  return { templates, chatInFront: record.chatInFront === true }
}

function focusedLayoutState(): AppMenuLayoutState {
  const focused = BrowserWindow.getFocusedWindow()
  return (focused && layoutStates.get(focused.id)) ?? NO_LAYOUT
}

/** View ▸ Layout: the templates, built in then saved, then saving the layout. None works with no chat in front. */
function layoutMenu(state: AppMenuLayoutState): Electron.MenuItemConstructorOptions {
  return {
    label: copy.main.appMenu.layout,
    submenu: [
      ...state.templates.map((template): Electron.MenuItemConstructorOptions => ({
        label: template.name,
        enabled: state.chatInFront,
        click: (_, win) =>
          sendMenuCommand(
            win ?? BrowserWindow.getFocusedWindow(),
            `${APPLY_LAYOUT_TEMPLATE_MENU_COMMAND}${template.id}`,
          ),
      })),
      { type: 'separator' },
      {
        label: copy.main.appMenu.saveLayoutAsTemplate,
        enabled: state.chatInFront,
        click: (_, win) => sendMenuCommand(win ?? BrowserWindow.getFocusedWindow(), 'layout.template.save'),
      },
    ],
  }
}

export function registerAppMenuIpc(ipcMain: IpcMain): void {
  ipcMain.handle('app-menu:set-layout', (event, input: unknown): void => {
    const state = sanitizeLayoutState(input)
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!state || !win) return
    if (!layoutStates.has(win.id)) {
      const id = win.id
      win.once('closed', () => layoutStates.delete(id))
    }
    layoutStates.set(win.id, state)
    if (BrowserWindow.getFocusedWindow()?.id === win.id) Menu.setApplicationMenu(createAppMenu())
  })
  app.on('browser-window-focus', (_event, win) => {
    if (layoutStates.has(win.id)) Menu.setApplicationMenu(createAppMenu())
  })

  ipcMain.handle('app-menu:update-accelerators', (_event, input: unknown): AppMenuAcceleratorUpdateResult => {
    if (!Array.isArray(input)) return { ok: true }
    for (const item of input) {
      const update = sanitizeAcceleratorUpdate(item)
      if (!update) continue
      menuAcceleratorOverrides.set(update.commandId, update.accelerator)
    }
    Menu.setApplicationMenu(createAppMenu())
    return { ok: true }
  })
}

export function createAppMenu(
  platform: NodeJS.Platform = process.platform,
  layout: AppMenuLayoutState = focusedLayoutState(),
): Menu {
  return Menu.buildFromTemplate([
    {
      id: 'file' satisfies AppMenuBarId,
      label: appMenuBarLabel('file'),
      submenu: [
        {
          label: copy.main.appMenu.settings,
          accelerator: menuAccelerator('app.settings.open', 'CmdOrCtrl+,'),
          click: (_, win) => sendMenuCommand(win ?? BrowserWindow.getFocusedWindow(), 'app.settings.open'),
        },
        { type: 'separator' },
        // On macOS Cmd+W closing the window leaves the app running, as every
        // Mac app does, so the role stays. Elsewhere the item is the role's
        // own label and key, but the key alone leaves the last chat window
        // open; clicking the item still closes it.
        platform === 'darwin'
          ? { role: 'close' }
          : {
              label: copy.main.appMenu.closeWindow,
              accelerator: 'Ctrl+W',
              click: (_, win, event) =>
                closeWindowFromMenu(win ?? BrowserWindow.getFocusedWindow(), event.triggeredByAccelerator === true),
            },
        // On macOS the first menu is the app menu, and Cmd+Q is only a key
        // because an item there carries it; without this item the chord did
        // nothing and quitting took the Dock or the tray. The quit it raises
        // goes through `before-quit`, so it is asked about like any other.
        // The role's own macOS label names the app by Electron's name, which
        // stays the one the install had (app-instance.ts).
        platform === 'darwin' ? { role: 'quit', label: copy.main.appMenu.quit(STUDIO_PRODUCT_NAME) } : { role: 'quit' },
      ],
    },
    {
      id: 'edit' satisfies AppMenuBarId,
      label: appMenuBarLabel('edit'),
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      id: 'view' satisfies AppMenuBarId,
      label: appMenuBarLabel('view'),
      submenu: [
        {
          label: copy.main.appMenu.toggleFileExplorer,
          accelerator: menuAccelerator('panel.files.toggle', 'CmdOrCtrl+Alt+F'),
          click: (_, win) => sendMenuCommand(win ?? BrowserWindow.getFocusedWindow(), 'panel.files.toggle'),
        },
        {
          label: copy.main.appMenu.toggleCodeEditor,
          accelerator: menuAccelerator('panel.editor.toggle', 'CmdOrCtrl+Alt+O'),
          click: (_, win) => sendMenuCommand(win ?? BrowserWindow.getFocusedWindow(), 'panel.editor.toggle'),
        },
        {
          label: copy.main.appMenu.toggleGitPanel,
          accelerator: menuAccelerator('panel.git.toggle', 'CmdOrCtrl+Shift+G'),
          click: (_, win) => sendMenuCommand(win ?? BrowserWindow.getFocusedWindow(), 'panel.git.toggle'),
        },
        {
          label: copy.main.appMenu.toggleWorkspacePane,
          accelerator: menuAccelerator('pane.toggle', 'CmdOrCtrl+Alt+B'),
          click: (_, win) => sendMenuCommand(win ?? BrowserWindow.getFocusedWindow(), 'pane.toggle'),
        },
        layoutMenu(layout),
        { type: 'separator' },
        // Performance diagnostics is an engineering tool; only surface it when
        // diagnostics are on (dev build or BUILDDOG_DIAGNOSTICS=1), matching
        // the diagnostics.open command's availability gate.
        ...(process.env.NODE_ENV === 'development' || readStudioEnv('BUILDDOG_DIAGNOSTICS') === '1'
          ? [
              {
                label: copy.main.appMenu.performanceDiagnostics,
                click: (_: unknown, win: Electron.BaseWindow | undefined) =>
                  sendMenuCommand(win ?? BrowserWindow.getFocusedWindow(), 'diagnostics.open'),
              } as Electron.MenuItemConstructorOptions,
              { type: 'separator' } as Electron.MenuItemConstructorOptions,
            ]
          : []),
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        // Not the roles: each keeps the label and key its role had, and also
        // puts the browser pane's pages back at their own zoom after it.
        {
          label: copy.main.appMenu.actualSize,
          accelerator: 'CmdOrCtrl+0',
          click: (_, win) => zoomFocusedWindow(win ?? BrowserWindow.getFocusedWindow(), 0),
        },
        {
          label: copy.main.appMenu.zoomIn,
          accelerator: 'CmdOrCtrl+=',
          click: (_, win) => zoomFocusedWindow(win ?? BrowserWindow.getFocusedWindow(), 1),
        },
        {
          label: copy.main.appMenu.zoomOut,
          accelerator: 'CmdOrCtrl+-',
          click: (_, win) => zoomFocusedWindow(win ?? BrowserWindow.getFocusedWindow(), -1),
        },
        // The numeric keypad sends key codes of its own, which the number-row
        // keys above never match. Hidden, so the menu lists each command once.
        {
          label: copy.main.appMenu.actualSize,
          accelerator: 'CmdOrCtrl+num0',
          visible: false,
          click: (_, win) => zoomFocusedWindow(win ?? BrowserWindow.getFocusedWindow(), 0),
        },
        {
          label: copy.main.appMenu.zoomIn,
          accelerator: 'CmdOrCtrl+numadd',
          visible: false,
          click: (_, win) => zoomFocusedWindow(win ?? BrowserWindow.getFocusedWindow(), 1),
        },
        {
          label: copy.main.appMenu.zoomOut,
          accelerator: 'CmdOrCtrl+numsub',
          visible: false,
          click: (_, win) => zoomFocusedWindow(win ?? BrowserWindow.getFocusedWindow(), -1),
        },
        // People reach for ⌘+ / Ctrl++, which on most layouts is the = key with
        // Shift held, and `CmdOrCtrl+=` does not match it with Shift down. Plus
        // covers it on Windows and Linux; macOS matches the Shift chord only
        // when it is spelled out.
        {
          label: copy.main.appMenu.zoomIn,
          accelerator: 'CmdOrCtrl+Plus',
          visible: false,
          click: (_, win) => zoomFocusedWindow(win ?? BrowserWindow.getFocusedWindow(), 1),
        },
        ...(platform === 'darwin'
          ? ([
              {
                label: copy.main.appMenu.zoomIn,
                accelerator: 'CmdOrCtrl+Shift+=',
                visible: false,
                click: (_, win) => zoomFocusedWindow(win ?? BrowserWindow.getFocusedWindow(), 1),
              },
            ] satisfies Electron.MenuItemConstructorOptions[])
          : []),
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      id: 'window' satisfies AppMenuBarId,
      label: appMenuBarLabel('window'),
      submenu: [{ role: 'minimize' }, { role: 'zoom' }],
    },
    {
      id: 'help' satisfies AppMenuBarId,
      label: appMenuBarLabel('help'),
      submenu: [
        {
          label: copy.main.appMenu.checkForUpdates,
          click: (_, win) => sendMenuCommand(win ?? BrowserWindow.getFocusedWindow(), 'app.updates.check'),
        },
        {
          label: copy.main.appMenu.about(STUDIO_PRODUCT_NAME),
          click: (_, win) => sendMenuCommand(win ?? BrowserWindow.getFocusedWindow(), 'show-about'),
        },
      ],
    },
  ])
}
