import type { ScreenPoint, WindowAtPoint, WindowBounds } from '../../shared/ipc/window'

// Which of the app's windows is at a point on the screen (`window:at-point`):
// where a tab that was dragged out of its window was let go.
//
// A window that showed that the tab would land in it (`window:tab-drop-target`)
// saw the drag go over it, so it is the one in front, as long as it contains
// the point. Otherwise the OS does not tell Electron which window is in front,
// so the order is the order in which the windows last took focus. The window
// that took focus most recently is taken to be in front of the others, which
// is what a person who arranged the windows by clicking on them sees. The
// Electron half is in window-ipc.ts; the rule is here, where a test can reach it.

export type WindowAtPointCandidate = {
  bounds: WindowBounds
  /** Visible and not minimized: a hidden window is not under anything. */
  shown: boolean
  /** When the window last took focus, as a number that grows; 0 for never. */
  focusedAt: number
  /** The window last said that the tab would land in it. */
  reportedTarget: boolean
  kind: WindowAtPoint
}

function contains(bounds: WindowBounds, point: ScreenPoint): boolean {
  return (
    point.x >= bounds.x &&
    point.x < bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y < bounds.y + bounds.height
  )
}

/** The point a renderer sent, or null when it is not one. */
export function readScreenPoint(input: unknown): ScreenPoint | null {
  if (!input || typeof input !== 'object') return null
  const { x, y } = input as { x?: unknown; y?: unknown }
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null
  return { x, y }
}

/**
 * The shown window that contains the point and last said that the tab would
 * land in it, else the frontmost shown window that contains the point, or
 * null when none does.
 */
export function windowAtPoint(point: ScreenPoint, candidates: readonly WindowAtPointCandidate[]): WindowAtPoint | null {
  let best: WindowAtPointCandidate | null = null
  for (const candidate of candidates) {
    if (!candidate.shown || !contains(candidate.bounds, point)) continue
    if (candidate.reportedTarget) return candidate.kind
    if (!best || candidate.focusedAt > best.focusedAt) best = candidate
  }
  return best?.kind ?? null
}
