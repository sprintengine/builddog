/**
 * The first line of a GitHub alert: a quote that opens with `[!NOTE]`,
 * `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]` and nothing else on
 * that line. The desktop and the phone both read alerts with it.
 */
export const ALERT_MARKER = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\r?\n|$)/iu

export type MarkdownAlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution'
