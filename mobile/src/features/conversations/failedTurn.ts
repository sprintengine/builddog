import type { ConversationRow } from "../../../../packages/conversation-timeline/src/public";

// The chat's latest failed turn: which row it is, what sending its message
// again would do, and the sentence that says what went wrong. Kept apart from
// the screen so that the suite can read it on bare Node.

type Failure = NonNullable<Extract<ConversationRow, { kind: "message" }>["failure"]>;

/**
 * The row of the chat's latest failed turn. Null when the latest turn did not
 * fail, or when a later message (the person's or BuildDog's) has passed it.
 */
export function latestFailedRow(rows: readonly ConversationRow[]): { id: string; failure: Failure } | null {
  for (let at = rows.length - 1; at >= 0; at--) {
    const row = rows[at]!;
    if (row.kind === "studio") return null;
    if (row.kind !== "message") continue;
    if (row.role === "user") return null;
    if (row.failure) return { id: row.id, failure: row.failure };
  }
  return null;
}

/**
 * What to do with the message that opened the chat's latest failed turn: send
 * its words again where they are all that it carried, or put them back in the
 * message box where it cannot be repeated exactly (it carried pictures or
 * files, or BuildDog started the turn). Null when the failed turn is no longer
 * the chat's latest, or nothing opened it. Null as well for a subagent's task,
 * which the desktop gives it again itself.
 */
export function failedMessageAgain(
  rows: readonly ConversationRow[],
  failedRowId: string,
  subagent = false,
): { send: string } | { putBack: string } | null {
  if (latestFailedRow(rows)?.id !== failedRowId) return null;
  for (let at = rows.findIndex((row) => row.id === failedRowId) - 1; at >= 0; at--) {
    const row = rows[at]!;
    if (row.kind === "studio") return row.text.trim() && !subagent ? { putBack: row.text } : null;
    if (row.kind !== "message" || row.role !== "user") continue;
    if (row.images?.length || row.files?.length) return row.text.trim() ? { putBack: row.text } : null;
    return row.text.trim() ? { send: row.text } : null;
  }
  return null;
}

/**
 * Whether a message of the person's own is still on its way, or waits on their
 * word: it answers the failed turn, so the card offers nothing more to send. A
 * refused one is not on its way, and has ways on of its own.
 */
export function ownMessageWaits(sends: readonly { failed?: string }[]): boolean {
  return sends.some((send) => send.failed === undefined);
}

/** The longest reason that stands as the card's sentence; a longer one is behind Details. */
const REASON_MAX = 180;

/**
 * What a failed turn's card says. A failure that nothing recognised has only
 * "Something went wrong", so its own reason takes that place when it reads as
 * a sentence: one short line of words, not a stack or a JSON body.
 */
export function failureWords(failure: { kind: string; sentence: string; detail?: string }): {
  sentence: string;
  /** What is left to say behind Details. */
  detail?: string;
} {
  const reason = failure.detail?.trim();
  if (!reason) return { sentence: failure.sentence };
  const reads = reason.length <= REASON_MAX && !/[\n{<]/u.test(reason) && /\p{L}+ \p{L}+/u.test(reason);
  if (failure.kind !== "unknown" || !reads) return { sentence: failure.sentence, detail: reason };
  return { sentence: /[.!?…]$/u.test(reason) ? reason : `${reason}.` };
}
