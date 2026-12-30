/**
 * Runs `work` once the window has painted: two frames, so the first one is on
 * screen, then a task of its own, so the work never runs inside a frame.
 */
export function afterFirstPaint(work: () => void): void {
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(work, 0)))
}
