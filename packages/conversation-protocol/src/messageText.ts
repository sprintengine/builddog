/**
 * A message as it is sent: without the blank lines around it, and with the
 * first line's indentation kept where more lines follow. Code pasted into a
 * message is read by its indentation, and a plain `trim()` moved the first line
 * alone out to the margin. One line has nothing to line up with, and a message
 * that opens with a slash command has to start with it, so both lose the space
 * in front. So does a message with one stray space there and no other line set
 * in, which is how a dictated sentence or a slip of the thumb starts.
 *
 * Every place that sends, holds or looks for a message trims it with this one,
 * so that the words a window sent are the words the server says it holds.
 */
export function trimMessageText(text: string): string {
  const flush = text.trim()
  if (!flush.includes('\n') || /^\/[\w-]+(?:\s|$)/u.test(flush)) return flush
  const kept = text.trimEnd()
  const start = kept.length - text.trimStart().trimEnd().length
  const from = kept.lastIndexOf('\n', start - 1) + 1
  const stray = kept.slice(from, start) === ' ' && !/\n[^\S\n]+\S/u.test(flush)
  return stray ? flush : kept.slice(from)
}
