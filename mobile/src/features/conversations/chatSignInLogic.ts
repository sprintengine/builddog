import type { ConversationRow } from "../../../../packages/conversation-timeline/src/public";

// Which row of a chat shows the agent's own sign-in, and what goes again once
// the person has signed in. Kept apart from the screen so that the suite can
// read it on bare Node.

/**
 * The id of the chat's latest failed turn when that turn failed because its
 * agent is not signed in, and so shows the sign-in. Null when the latest
 * failure is about something else, or when there is none. An earlier failed
 * turn never shows it: signing in sends the latest message again.
 */
export function signInFailureRowId(rows: readonly ConversationRow[]): string | null {
  for (let at = rows.length - 1; at >= 0; at--) {
    const row = rows[at]!;
    if (row.kind !== "message") continue;
    if (row.role === "user") return null;
    if (row.failure) return row.failure.kind === "auth_expired" && row.failure.actions.includes("sign_in") ? row.id : null;
  }
  return null;
}

/** The words of the last message that the person sent, which go again after a sign-in; null for none. */
export function lastSentWords(rows: readonly ConversationRow[]): string | null {
  for (let at = rows.length - 1; at >= 0; at--) {
    const row = rows[at]!;
    if (row.kind === "message" && row.role === "user") return row.text.trim() ? row.text : null;
  }
  return null;
}
