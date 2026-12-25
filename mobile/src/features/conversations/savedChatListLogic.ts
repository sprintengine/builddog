import type { ConversationThread } from "../../api/desktopConversations";
import { lastKnownChatRow, type ChatListRow } from "./conversationListLogic";

// The chat list as this phone last drew it, saved so that the next launch
// shows it at once, while the desktops are asked (owner ruling 2026-12-25).
// What goes into the file and what comes back out; the file itself is
// `storage/savedChatList.ts`. Pure, so the regression suite reads the same rules.

/** Raised when a saved row's shape changes: a file from another version is not read. */
const VERSION = 1;
/** The most chats saved, newest first. The rest come with the desktops' answers. */
export const SAVED_CHATS_MAX = 300;

/**
 * The list as its file holds it. A chat's model catalogue is by far its
 * largest part, and is the same on every chat of a CLI, so each different one
 * is written once and a chat names its place among them (`catalog`).
 */
export function chatListToSave(rows: readonly ChatListRow[]): string {
  const newest =
    rows.length <= SAVED_CHATS_MAX
      ? rows
      : [...rows].sort((a, b) => b.thread.updatedAt - a.thread.updatedAt).slice(0, SAVED_CHATS_MAX);
  const catalogs = new Map<string, number>();
  const saved = newest.map((row) => {
    const { models, ...thread } = row.thread;
    if (!models) return { ...row, thread };
    const text = JSON.stringify(models);
    const catalog = catalogs.get(text) ?? catalogs.size;
    catalogs.set(text, catalog);
    return { ...row, thread, catalog };
  });
  return JSON.stringify({ version: VERSION, catalogs: [...catalogs.keys()], rows: saved });
}

type SavedRow = ChatListRow & { catalog?: number };

function isSavedRow(value: unknown): value is SavedRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<SavedRow>;
  const thread = row.thread as Partial<ConversationThread> | undefined;
  return (
    typeof row.deviceId === "string" &&
    typeof row.desktopName === "string" &&
    !!thread &&
    typeof thread === "object" &&
    typeof thread.workspaceId === "string" &&
    typeof thread.agentId === "string" &&
    typeof thread.title === "string" &&
    typeof thread.providerId === "string" &&
    typeof thread.phase === "string" &&
    typeof thread.updatedAt === "number"
  );
}

/**
 * The chats in a saved list, each claiming no live work (`lastKnownChatRow`),
 * since what ran when it was saved may be long over. A file that does not
 * read as a list holds none.
 */
export function chatListFromSaved(text: string): ChatListRow[] {
  try {
    const saved = JSON.parse(text) as { version?: unknown; catalogs?: unknown; rows?: unknown } | null;
    if (saved?.version !== VERSION || !Array.isArray(saved.rows) || !Array.isArray(saved.catalogs)) return [];
    const catalogs = saved.catalogs.map((catalog) => JSON.parse(String(catalog)) as ConversationThread["models"]);
    return saved.rows.filter(isSavedRow).map(({ catalog, ...row }) => {
      const models = catalog === undefined ? undefined : catalogs[catalog];
      return lastKnownChatRow(models ? { ...row, thread: { ...row.thread, models } } : row);
    });
  } catch {
    return [];
  }
}
