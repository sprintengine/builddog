// When a message that a person sent folds, on the desktop and on the phone. A
// pasted log or file reads as a wall in the transcript, so one taller than a
// screenful's worth of lines folds to its first lines until asked for. What
// counts is the height it renders at, in its own lines: a sentence that wraps
// eleven times in a narrow pane is as much of a wall as eleven typed lines,
// and a two-line message holding a long URL is not one.

/** Lines a folded message keeps in view. */
export const USER_MESSAGE_FOLD_LINES = 11

/**
 * The least a fold may hide, in lines. Folding away one or two lines costs the
 * reader a press to recover less than the control and fade take up themselves,
 * so a message that only just overruns shows whole.
 */
export const USER_MESSAGE_FOLD_MIN_HIDDEN_LINES = 3

/** The height a message folds to, or null when it shows whole. */
export function userMessageFoldHeight(contentHeight: number, lineHeight: number): number | null {
  if (!(lineHeight > 0) || !(contentHeight > 0)) return null
  const folded = USER_MESSAGE_FOLD_LINES * lineHeight
  // Half a pixel of slack: rendered heights are fractional, line counts are not.
  return contentHeight - folded >= USER_MESSAGE_FOLD_MIN_HIDDEN_LINES * lineHeight - 0.5 ? folded : null
}
