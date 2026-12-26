import type { ConversationRow } from "../../../../packages/conversation-timeline/src/public";
import { failedMessageAgain, latestFailedRow } from "./failedTurn";

// Which row of a chat shows the agent's own sign-in, and what happens to the
// failed message once the person has signed in. Kept apart from the screen so
// that the suite can read it on bare Node.

/**
 * The id of the chat's latest failed turn when that turn failed because its
 * agent is not signed in, and so shows the sign-in. Null when the latest
 * failure is about something else, when there is none, or when a later
 * message (the person's or BuildDog's) has passed it.
 */
export function signInFailureRowId(rows: readonly ConversationRow[]): string | null {
  const latest = latestFailedRow(rows);
  return latest && latest.failure.kind === "auth_expired" && latest.failure.actions.includes("sign_in") ? latest.id : null;
}

/** What to do with the message that opened a failed turn once its agent is signed in (`failedTurn.ts`). */
export function afterSignIn(rows: readonly ConversationRow[], failedRowId: string, subagent = false) {
  return signInFailureRowId(rows) === failedRowId ? failedMessageAgain(rows, failedRowId, subagent) : null;
}
