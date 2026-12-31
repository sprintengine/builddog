import { replyTextAfter } from '../../packages/conversation-protocol/src/public'

/**
 * The first `max` characters of a reply after one more `content_delta`, for a
 * caller that keeps only those (a chat's line in a list). What the event takes
 * back may have begun in the opening and gone on past it. The opening then ends
 * in the first part of that text rather than in all of it, and is cut there.
 */
export function replyOpeningAfter(opening: string, payload: Record<string, unknown> | undefined, max: number): string {
  const withdrawn = typeof payload?.withdraws === 'string' ? payload.withdraws : ''
  const cutOff = opening.length >= max && withdrawn !== '' && !opening.endsWith(withdrawn)
  if (!cutOff) return replyTextAfter(opening, payload).slice(0, max)
  let from = Math.max(0, opening.length - withdrawn.length)
  while (from < opening.length && !withdrawn.startsWith(opening.slice(from))) from++
  // It took back only text that is further on, so the opening is as it was.
  if (from === opening.length) return opening.slice(0, max)
  return (opening.slice(0, from) + (typeof payload?.text === 'string' ? payload.text : '')).slice(0, max)
}
