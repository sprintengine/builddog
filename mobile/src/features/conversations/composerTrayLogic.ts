export type ComposerTrayTone = "warn" | "error" | "neutral";

/**
 * Whether a tray row belongs to the single warning area rather than staying in
 * the tray's general flow (neutral rows and grouped message rows stay in place).
 */
export function isTrayAlertRow(props: { tone?: ComposerTrayTone; group?: boolean }): boolean {
  return (props.tone === "warn" || props.tone === "error") && !props.group;
}
