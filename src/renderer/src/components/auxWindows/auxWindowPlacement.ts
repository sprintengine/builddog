import type { AuxWindowKind, WindowBounds } from '../../../../shared/electron-api'

// Auxiliary windows remember their size/position per kind. localStorage is shared
// across every BrowserWindow in the app partition, so the aux window itself
// writes its bounds here and the opener (in another window) reads them back to
// place the next one. Off-screen bounds are re-normalised by the main process.
function placementKey(kind: AuxWindowKind): string {
  return `builddog.auxWindowPlacement.${kind}`
}

export function readAuxWindowBounds(kind: AuxWindowKind): WindowBounds | null {
  try {
    const raw = window.localStorage.getItem(placementKey(kind))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<WindowBounds>
    const { x, y, width, height } = parsed
    if ([x, y, width, height].every((value) => typeof value === 'number' && Number.isFinite(value))) {
      return { x: x as number, y: y as number, width: width as number, height: height as number }
    }
    return null
  } catch {
    return null
  }
}

export function writeAuxWindowBounds(kind: AuxWindowKind, bounds: WindowBounds): void {
  try {
    window.localStorage.setItem(placementKey(kind), JSON.stringify(bounds))
  } catch {
    // Persisting placement is best-effort; a quota/serialization failure just
    // means the next window opens at the default size.
  }
}

// Wide enough for the diff viewer to show two sides beside its files column:
// the viewer shows one column when its body is narrower than 900 pixels, and
// the files column takes 260 of the window at first.
const SIDE_BY_SIDE_WINDOW = { width: 1280, height: 800 }

/**
 * Where to open a diff window that is meant to be read side by side: where the
 * last diff window was, made wide enough, or centred over the window that
 * opens it. The main process keeps it on a screen.
 */
export function sideBySideBounds(): WindowBounds {
  const last = readAuxWindowBounds('diff')
  if (last) return { ...last, width: Math.max(last.width, SIDE_BY_SIDE_WINDOW.width) }
  const { width, height } = SIDE_BY_SIDE_WINDOW
  return {
    x: Math.round(window.screenX + (window.outerWidth - width) / 2),
    y: Math.round(window.screenY + (window.outerHeight - height) / 2),
    width,
    height,
  }
}
