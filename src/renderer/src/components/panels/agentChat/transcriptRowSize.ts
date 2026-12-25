import type { ConversationTimelineRow } from './conversationTimeline'

/**
 * Which rows of the transcript are about as tall as each other. The list
 * guesses the height of a row it has not drawn from the average of its class.
 * With every reply in one class, a chat that ends in a few very long replies
 * gave each one-line reply above them a guess of thousands of pixels: rows
 * then came in one or two to a commit until the window was full, which threw
 * away hundreds of drawn rows on a quick scroll up, and in a tall window
 * passed the number of nested updates React allows and took the chat down.
 *
 * So a message is classed by its length too, one class per doubling. A guess
 * can still be wrong (a picture, a drawn table), but no longer by the
 * difference between one line and a report.
 */
export function transcriptRowSizeClass(row: ConversationTimelineRow): string {
  if (row.kind !== 'user' && row.kind !== 'assistant') return row.kind
  // Under this, what a row holds besides its text decides its height.
  const length = Math.max(row.entry.text.length, 128)
  return `${row.kind}:${Math.floor(Math.log2(length))}`
}
