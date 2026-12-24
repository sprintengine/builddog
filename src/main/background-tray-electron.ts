/**
 * The Electron half of the tray — everything
 * `background-presence.ts` deliberately does not import, so the last-window-
 * close decision stays testable without a display.
 */
import { app, Menu, nativeImage, Tray, type NativeImage } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'

import { runBackgroundTrayAction, type BackgroundTrayActions, type BackgroundTrayItem } from '../shared/background-mode'
import type { BackgroundTrayHandle } from './background-presence'
import { STUDIO_PRODUCT_NAME } from '../shared/product-identity'

// Notification-area icons render at 16 px; the shipped app icon is a 512 px
// PNG, so it is resized here rather than at paint time.
const TRAY_ICON_SIZE = 16

/**
 * The app icon, from the same file electron-builder uses for the Linux icon.
 * Packaged builds get it via the `resources/icon.png` extraResources entry.
 */
export function resolveTrayIconPath(): string | null {
  return resolveResource('icon.png')
}

function resolveResource(name: string): string | null {
  if (app.isPackaged) {
    const packaged = join(process.resourcesPath, name)
    return existsSync(packaged) ? packaged : null
  }
  const candidates = [
    join(process.cwd(), 'resources', name),
    join(app.getAppPath(), 'resources', name),
    join(__dirname, '..', '..', 'resources', name),
    join(__dirname, '..', '..', '..', 'resources', name),
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

/**
 * The hound alone on macOS, which the system colours to suit the menu bar: the
 * file's name makes it a template image, and its `@2x` is found beside it. The
 * colour app icon elsewhere. Both are drawn by scripts/generate-icons.js.
 */
function trayImage(): NativeImage {
  const mac = process.platform === 'darwin'
  const path = mac ? resolveResource('menuBarTemplate.png') : resolveTrayIconPath()
  if (!path) return nativeImage.createEmpty()
  const image = nativeImage.createFromPath(path)
  return mac ? image : image.resize({ width: TRAY_ICON_SIZE, height: TRAY_ICON_SIZE })
}

/**
 * Build the real tray. Returns null when Electron refuses one (no display, no
 * supported desktop environment) — the caller treats that as "no affordance",
 * never as "do not stay running".
 */
export function createElectronBackgroundTray(): BackgroundTrayHandle | null {
  const image = trayImage()
  let tray: Tray
  try {
    tray = new Tray(image)
  } catch {
    return null
  }
  // An empty image is an invisible menu-bar item — a presence the user cannot
  // find is the same as no presence. macOS renders a text title beside (or in
  // place of) the icon, so fall back to one rather than shipping a ghost.
  const nameless = image.isEmpty() ? STUDIO_PRODUCT_NAME : ''
  return {
    // Digits of one width, so that the icons beside it do not shift as the count moves.
    setTitle: (text) => tray.setTitle([nameless, text].filter(Boolean).join(' '), { fontType: 'monospacedDigit' }),
    setToolTip: (text) => tray.setToolTip(text),
    setContextMenu: (menu) => tray.setContextMenu(menu as Menu),
    on: (event, listener) => {
      // Electron types these two events separately, so the union has to be
      // narrowed rather than forwarded.
      if (event === 'click') tray.on('click', listener)
      else tray.on('right-click', listener)
    },
    destroy: () => tray.destroy(),
  }
}

/**
 * Render the pure item list into an Electron menu, which says when it opens and
 * closes. Not on Linux, where the desktop draws the menu itself, and a close
 * that it never reported would leave the menu as it was for good.
 */
export function buildElectronBackgroundMenu(
  items: readonly BackgroundTrayItem[],
  actions: BackgroundTrayActions,
  onOpenChange: (open: boolean) => void,
): Menu {
  const menu = Menu.buildFromTemplate(
    items.map((item) => {
      if (item.kind === 'separator') return { type: 'separator' as const }
      if (item.kind === 'info') return { label: item.label ?? '', enabled: false }
      return {
        // A single `&` in a menu's label marks a shortcut key and is not drawn.
        label: (item.label ?? '').replaceAll('&', '&&'),
        click: () => runBackgroundTrayAction(item, actions),
      }
    }),
  )
  if (process.platform !== 'linux') {
    menu.on('menu-will-show', () => onOpenChange(true))
    // A turn later: the click on an item comes just after the menu closes, and
    // it needs the menu that it was made in.
    menu.on('menu-will-close', () => setTimeout(() => onOpenChange(false), 0))
  }
  return menu
}
