import type { ConversationRow } from "../../../../packages/conversation-timeline/src/public";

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
  for (let at = rows.length - 1; at >= 0; at--) {
    const row = rows[at]!;
    if (row.kind === "studio") return null;
    if (row.kind !== "message") continue;
    if (row.role === "user") return null;
    if (row.failure) return row.failure.kind === "auth_expired" && row.failure.actions.includes("sign_in") ? row.id : null;
  }
  return null;
}

/**
 * What to do with the message that opened a failed turn once its agent is
 * signed in: send its words again where they are all that it carried, or put
 * them back in the composer where it cannot be repeated exactly (it carried
 * pictures or files, or BuildDog started the turn). Null when the failed turn
 * is no longer the chat's latest, or nothing opened it. Null as well for a
 * subagent's task, which the desktop gives it again itself.
 */
export function afterSignIn(
  rows: readonly ConversationRow[],
  failedRowId: string,
  subagent = false,
): { send: string } | { putBack: string } | null {
  if (signInFailureRowId(rows) !== failedRowId) return null;
  for (let at = rows.findIndex((row) => row.id === failedRowId) - 1; at >= 0; at--) {
    const row = rows[at]!;
    if (row.kind === "studio") return row.text.trim() && !subagent ? { putBack: row.text } : null;
    if (row.kind !== "message" || row.role !== "user") continue;
    if (row.images?.length || row.files?.length) return row.text.trim() ? { putBack: row.text } : null;
    return row.text.trim() ? { send: row.text } : null;
  }
  return null;
}
