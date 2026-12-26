// What a person has picked and typed on a question card so far. The card goes
// when its chat is left, and the answers would go with it: they are kept here
// for as long as the window is open, by the chat that asks and the request,
// until the question is answered or dismissed.

export type QuestionDraft = {
  stepIndex: number
  selected: Record<string, string[]>
  otherText: Record<string, string>
  otherPicked: Record<string, boolean>
}

const drafts = new Map<string, QuestionDraft>()
// A question that was answered on another device never comes back to drop its
// draft, so the oldest give way.
const MOST_DRAFTS = 50

/** A chat by the route that reaches its machine (null for this computer), and one request in it. */
export function questionDraftKey(route: string | null, chat: string, requestId: string): string {
  return [route ?? '', chat, requestId].join('\0')
}

export function questionDraftOf(key: string | null): QuestionDraft | undefined {
  return key ? drafts.get(key) : undefined
}

/** Keep a draft; one with nothing picked or typed is not worth its place. */
export function keepQuestionDraft(key: string, draft: QuestionDraft): void {
  drafts.delete(key)
  const started =
    Object.values(draft.selected).some((picks) => picks.length > 0) ||
    Object.values(draft.otherPicked).some(Boolean) ||
    Object.values(draft.otherText).some(Boolean)
  if (!started) return
  drafts.set(key, draft)
  if (drafts.size > MOST_DRAFTS) drafts.delete(drafts.keys().next().value!)
}

export function dropQuestionDraft(key: string): void {
  drafts.delete(key)
}
