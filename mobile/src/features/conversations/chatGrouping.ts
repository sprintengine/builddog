// How Home lists its chats, chosen in Settings → Chat list: newest first
// with everything at rest for a day under "Earlier" (Recent), under their
// projects (Project), cut into Today, Yesterday and the weeks before by when
// the person last wrote in each (Date), as the desktop sidebar's By date list
// is, or under the desktop or machine that each runs on (Connection). The date
// rule itself is `chatDateSections`, and the connection rule
// `groupChatsByConnection`.
//
// The same screen chooses how each row is drawn: verbose, the row the list
// has always had, or one line, which holds the title and, before it, the
// project's icon, its name and the connection, as chosen. The value names are the desktop
// sidebar's, so that both apps mean the same thing by each.

import { readChatLineParts, type ChatLinePart, type ChatLineParts } from "../../../../src/shared/chat-line-parts";
import { copy } from "../../../../src/shared/copy";

export type ChatGrouping = "recent" | "project" | "date" | "connection";

/** The choices in the order Settings offers them. */
export const CHAT_GROUPINGS: readonly ChatGrouping[] = ["recent", "project", "date", "connection"];

export const CHAT_GROUPING_LABEL: Record<ChatGrouping, string> = {
  recent: copy.phone.conversations.chatGrouping.recent,
  project: copy.phone.conversations.chatGrouping.project,
  date: copy.phone.conversations.chatGrouping.date,
  connection: copy.phone.conversations.chatGrouping.connection,
};

/**
 * The stored choice. Before there were three, the choice was a switch,
 * "Group chats by project", stored on a key of its own: a phone that never
 * stored the new value but had that switch on still reads as Project, and
 * anything else unreadable reads as Recent, the list the phone always had.
 */
export function readChatGrouping(stored: string | null | undefined, legacyByProject: string | null | undefined): ChatGrouping {
  if (stored === "recent" || stored === "project" || stored === "date" || stored === "connection") return stored;
  return legacyByProject === "true" ? "project" : "recent";
}

/** How a row is drawn: in full, as the list always has, or on one line. */
export type ChatRowStyle = "full" | "line";

export const CHAT_ROW_STYLES: readonly ChatRowStyle[] = ["line", "full"];

export const CHAT_ROW_STYLE_LABEL: Record<ChatRowStyle, string> = {
  full: copy.phone.conversations.chatGrouping.verbose,
  line: copy.phone.conversations.chatGrouping.oneLine,
};

/** Only a stored `line` is one line: nothing stored, or anything else, is the row as it always was. */
export function readChatRowStyle(stored: string | null | undefined): ChatRowStyle {
  return stored === "line" ? "line" : "full";
}

/** What a one-line row shows before its title, each part on or off by itself. It means nothing while rows are verbose. */
export const CHAT_LINE_PART_LABEL: Record<ChatLinePart, string> = {
  icon: copy.phone.conversations.chatGrouping.projectIcon,
  name: copy.phone.conversations.chatGrouping.projectName,
  connection: copy.phone.conversations.chatGrouping.connection,
};

/** The stored parts, else what the older stored choice of one in four showed; unreadable is the default. */
export function readStoredChatLineParts(stored: string | null | undefined, olderChoice: string | null | undefined): ChatLineParts {
  let parts: unknown = null;
  try {
    parts = stored ? JSON.parse(stored) : null;
  } catch {
    parts = null;
  }
  return readChatLineParts(parts, olderChoice);
}
