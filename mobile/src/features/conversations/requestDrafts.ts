// What a person has picked and typed in answer to an agent's question and not
// sent yet, per chat and request. Leaving a chat to look something up is part
// of answering, so the card's answer outlives the screen that drew it. Kept in
// memory only: the agent waits on the question now, not after a restart. No
// react-native import, so `node --test` can pin it.

export type RequestDraft = {
  picks: Record<string, string[]>;
  freeText: Record<string, string>;
  /** The part of a several-part question on show. */
  part: number;
};

const MAX_DRAFTS = 50;
const drafts = new Map<string, Map<string, RequestDraft & { sent?: boolean }>>();

export function requestDraft(chat: string, requestId: string): RequestDraft | undefined {
  return drafts.get(chat)?.get(requestId);
}

export function keepRequestDraft(chat: string, requestId: string, draft: RequestDraft): void {
  const empty =
    !Object.values(draft.picks).some((picked) => picked.length) &&
    !Object.values(draft.freeText).some((typed) => typed.trim());
  const held = drafts.get(chat) ?? new Map<string, RequestDraft & { sent?: boolean }>();
  const before = held.get(requestId);
  // A card drawn again over an answer that has gone says the same words; only
  // new ones make it an unsent answer.
  const sent = before?.sent && JSON.stringify([before.picks, before.freeText]) === JSON.stringify([draft.picks, draft.freeText]);
  if (empty) held.delete(requestId);
  else held.set(requestId, { ...draft, sent });
  drafts.delete(chat);
  if (held.size) drafts.set(chat, held);
  while (drafts.size > MAX_DRAFTS) drafts.delete(drafts.keys().next().value!);
}

/** The answer went to the desktop: once the question closes, there is nothing to give back. */
export function requestDraftSent(chat: string, requestId: string): void {
  const draft = drafts.get(chat)?.get(requestId);
  if (draft) draft.sent = true;
}

/** The desktop refused the answer: its words are the person's again until they go. */
export function requestDraftRefused(chat: string, requestId: string): void {
  const draft = drafts.get(chat)?.get(requestId);
  if (draft) draft.sent = false;
}

/**
 * Lets go of the answers whose question is no longer open, and hands back the
 * words typed in the ones that never went: the question was dismissed, or was
 * answered on another device, and the words are still the person's.
 */
export function closeRequestDrafts(chat: string, open: ReadonlySet<string>): string[] {
  const held = drafts.get(chat);
  if (!held) return [];
  const words: string[] = [];
  for (const [requestId, draft] of held) {
    if (open.has(requestId)) continue;
    held.delete(requestId);
    if (!draft.sent) words.push(...Object.values(draft.freeText).map((typed) => typed.trim()).filter(Boolean));
  }
  if (!held.size) drafts.delete(chat);
  return words;
}
