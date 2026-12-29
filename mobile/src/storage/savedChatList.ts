import { File, Paths } from "expo-file-system";

import type { ChatListRow } from "../features/conversations/conversationListLogic";
import { chatListFromSaved, chatListToSave } from "../features/conversations/savedChatListLogic";
import type { PhoneProject } from "../features/projects/phoneProjects";
import { projectsFromSaved, projectsToSave } from "../features/projects/savedProjectsLogic";

// The chat list as this phone last drew it, in one small file, so that a
// launch shows it before any desktop answers. Not secret in the way a pairing
// is: it holds what the list shows, as the saved conversations do. A read that
// fails is no chats, and a write that fails costs only the next launch's head
// start. The person's projects, which stand above the list, are kept in a file
// of their own beside it.

const SAVE_AFTER_MS = 1_000;

type SavedList<Row> = {
  /** The rows as the last launch left them. */
  load(): Promise<Row[]>;
  /**
   * Keep the list for the next launch, as `rows` gives it a moment later.
   * Reads that land close together are written once.
   */
  save(rows: () => readonly Row[]): void;
};

function savedList<Row>(
  name: string,
  toText: (rows: readonly Row[]) => string,
  fromText: (text: string) => Row[],
): SavedList<Row> {
  const file = () => new File(Paths.document, name);
  const read = async (): Promise<Row[]> => {
    try {
      // Held in a name until its text is here: on Android a file that nothing
      // holds can be let go of while it is still being read.
      const stored = file();
      return stored.exists ? fromText(await stored.text()) : [];
    } catch {
      return [];
    }
  };
  // Read as the app starts, beside the pairings, which the first list waits for.
  const reading = read();
  let waiting: (() => readonly Row[]) | null = null;
  let written: readonly Row[] | null = null;
  const write = () => {
    const rows = waiting?.();
    waiting = null;
    if (!rows || rows === written) return;
    try {
      file().write(toText(rows));
      written = rows;
    } catch {
      // A full disk must not stop the list.
    }
  };
  return {
    load: () => reading,
    save(rows) {
      if (!waiting) setTimeout(write, SAVE_AFTER_MS);
      waiting = rows;
    },
  };
}

export type SavedChatList = SavedList<ChatListRow>;
export const savedChatList: SavedChatList = savedList("chat-list.json", chatListToSave, chatListFromSaved);

export type SavedProjects = SavedList<PhoneProject>;
export const savedProjects: SavedProjects = savedList("projects.json", projectsToSave, projectsFromSaved);
