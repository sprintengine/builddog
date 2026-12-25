import { File, Paths } from "expo-file-system";

import type { ChatListRow } from "../features/conversations/conversationListLogic";
import { chatListFromSaved, chatListToSave } from "../features/conversations/savedChatListLogic";

// The chat list as this phone last drew it, in one small file, so that a
// launch shows it before any desktop answers. Not secret in the way a pairing
// is: it holds what the list shows, as the saved conversations do. A read that
// fails is no chats, and a write that fails costs only the next launch's head
// start.

const SAVE_AFTER_MS = 1_000;

const file = () => new File(Paths.document, "chat-list.json");

async function read(): Promise<ChatListRow[]> {
  try {
    // Held in a name until its text is here: on Android a file that nothing
    // holds can be let go of while it is still being read.
    const stored = file();
    return stored.exists ? chatListFromSaved(await stored.text()) : [];
  } catch {
    return [];
  }
}

// Read as the app starts, beside the pairings, which the first list waits for.
const reading = read();

let waiting: (() => readonly ChatListRow[]) | null = null;
let written: readonly ChatListRow[] | null = null;

function write(): void {
  const rows = waiting?.();
  waiting = null;
  if (!rows || rows === written) return;
  try {
    file().write(chatListToSave(rows));
    written = rows;
  } catch {
    // A full disk must not stop the list.
  }
}

export type SavedChatList = {
  /** The chats as the last launch left them. */
  load(): Promise<ChatListRow[]>;
  /**
   * Keep the list for the next launch, as `rows` gives it a moment later.
   * Reads that land close together are written once.
   */
  save(rows: () => readonly ChatListRow[]): void;
};

export const savedChatList: SavedChatList = {
  load: () => reading,
  save(rows) {
    if (!waiting) setTimeout(write, SAVE_AFTER_MS);
    waiting = rows;
  },
};
