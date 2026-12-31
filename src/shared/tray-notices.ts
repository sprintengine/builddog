// Which of the composer tray's warnings and errors is on show: the tray has one
// place for them, on the desktop and on the phone, and a person picks between
// them there.

export type TrayNoticeTone = 'warn' | 'error'

/**
 * Orders active warnings/errors with errors first, preserving registration
 * order within each tone so the most urgent notice surfaces by default.
 */
export function orderTrayNotices<T extends { tone: TrayNoticeTone }>(entries: readonly T[]): T[] {
  return [...entries.filter((entry) => entry.tone === 'error'), ...entries.filter((entry) => entry.tone !== 'error')]
}

/**
 * Picks which warning/error is shown in the single warning area:
 * - On initial mount (nothing seen yet), shows the first ordered notice (errors first).
 * - A newly arrived error always surfaces immediately.
 * - A newly arrived warning surfaces when no error is currently active.
 * - Otherwise the user's current choice stays active while still present.
 * - When the shown notice resolves or is dismissed, falls back to the first
 *   remaining notice.
 */
export function resolveActiveTrayNoticeId<T extends { id: string; tone: TrayNoticeTone }>(
  ordered: readonly T[],
  selectedId: string | null,
  seenIds: ReadonlySet<string>,
): string | null {
  if (ordered.length === 0) return null
  const current = selectedId ? ordered.find((entry) => entry.id === selectedId) : undefined
  if (seenIds.size > 0) {
    const arrivedError = ordered.find((entry) => entry.tone === 'error' && !seenIds.has(entry.id))
    if (arrivedError) return arrivedError.id
    if (current?.tone !== 'error') {
      const arrivedWarning = ordered.find((entry) => entry.tone === 'warn' && !seenIds.has(entry.id))
      if (arrivedWarning) return arrivedWarning.id
    }
  }
  if (current) return current.id
  return ordered[0].id
}
