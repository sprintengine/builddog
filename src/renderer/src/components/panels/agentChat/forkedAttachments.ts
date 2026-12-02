import type { ConversationImageAttachment } from '../../../../../shared/conversation-runtime'
import { isForgottenChat } from '../../../studio/forgottenEnvironments'
import { chatMemoryKey } from './chatMemoryKeys'

// The images a fork's composer starts with, until its view mounts and takes
// them. Held here rather than in the draft store, which is written to disk and
// keeps text only. They are base64, up to a turn's worth each, and a fork whose
// view never mounts (closed unopened, or removed) would otherwise hold them
// for as long as the window is open: a hand-off nobody took within the hour,
// or whose chat is gone, is let go, and only the newest few are held at all.
// The words stay in the fork's draft either way.
const FORKED_ATTACHMENTS_TTL_MS = 60 * 60 * 1000
const FORKED_ATTACHMENTS_HELD = 4
// By the fork's address and agent (`chatMemoryKey`), as its composer finds its draft.
const forkedAttachments = new Map<string, { attachments: ConversationImageAttachment[]; at: number }>()

function letGoOfStaleForks(now: number): void {
  for (const [key, held] of forkedAttachments)
    if (now - held.at > FORKED_ATTACHMENTS_TTL_MS) forkedAttachments.delete(key)
  // Oldest first: a Map keeps the order its entries went in.
  for (const key of forkedAttachments.keys()) {
    if (forkedAttachments.size <= FORKED_ATTACHMENTS_HELD) break
    forkedAttachments.delete(key)
  }
}

export function holdForkedAttachments(chat: string, agentId: string, attachments: ConversationImageAttachment[]) {
  if (isForgottenChat(chat)) return
  const key = chatMemoryKey(chat, agentId)
  forkedAttachments.delete(key)
  forkedAttachments.set(key, { attachments, at: Date.now() })
  letGoOfStaleForks(Date.now())
}

/** Let go of every hand-off filed under a key `isGone` names (`chatMemoryKey`). */
export function forgetForkedAttachments(isGone: (key: string) => boolean): void {
  for (const key of [...forkedAttachments.keys()]) if (isGone(key)) forkedAttachments.delete(key)
}

/** The images a fork's composer was handed, once: taking them answers the hand-off. */
export function takeForkedAttachments(chat: string, agentId: string): ConversationImageAttachment[] {
  const key = chatMemoryKey(chat, agentId)
  const held = forkedAttachments.get(key)
  forkedAttachments.delete(key)
  letGoOfStaleForks(Date.now())
  return held && Date.now() - held.at <= FORKED_ATTACHMENTS_TTL_MS ? held.attachments : []
}
