export type ComposerTrayTone = "warn" | "error" | "neutral";
export type ComposerTrayAlertTone = Exclude<ComposerTrayTone, "neutral">;

/**
 * Whether a tray row belongs to the single warning area rather than staying in
 * the tray's general flow (neutral rows and grouped message rows stay in place).
 */
export function isTrayAlertRow(props: { tone?: ComposerTrayTone; group?: boolean }): boolean {
  return (props.tone === "warn" || props.tone === "error") && !props.group;
}

/**
 * Orders active warnings/errors with errors first, preserving order within
 * each tone so the most urgent notice surfaces by default.
 */
export function orderTrayAlerts<T extends { tone: ComposerTrayAlertTone }>(entries: readonly T[]): T[] {
  const errors: T[] = [];
  const warnings: T[] = [];
  for (const entry of entries) {
    if (entry.tone === "error") errors.push(entry);
    else warnings.push(entry);
  }
  return [...errors, ...warnings];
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
export function resolveActiveTrayAlertId<T extends { id: string; tone: ComposerTrayAlertTone }>(
  ordered: readonly T[],
  selectedId: string | null,
  seenIds: ReadonlySet<string>,
): string | null {
  if (ordered.length === 0) return null;
  const current = selectedId ? ordered.find((entry) => entry.id === selectedId) : undefined;
  if (seenIds.size > 0) {
    const arrivedError = ordered.find((entry) => entry.tone === "error" && !seenIds.has(entry.id));
    if (arrivedError) return arrivedError.id;
    if (current?.tone !== "error") {
      const arrivedWarning = ordered.find((entry) => entry.tone === "warn" && !seenIds.has(entry.id));
      if (arrivedWarning) return arrivedWarning.id;
    }
  }
  if (current) return current.id;
  return ordered[0].id;
}
