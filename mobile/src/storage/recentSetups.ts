import { File, Paths } from "expo-file-system";

import {
  normalizeRecentSetups,
  recordRecentSetup,
  type ChatSetup,
} from "../features/conversations/recentSetupLogic";

// The setups that this phone last started chats with, on any desktop, newest
// first: what New's model picker leads with. One small file, not secret. A read
// that fails is no setups, and a write that fails costs only the memory.

const file = () => new File(Paths.document, "recent-setups.json");

let known: ChatSetup[] = [];

async function read(): Promise<void> {
  try {
    const stored = file();
    if (stored.exists) known = normalizeRecentSetups(JSON.parse(await stored.text()));
  } catch {
    // Nothing is remembered.
  }
}

// Read as the app starts. A chat started before that is done is added after it.
const reading = read();

/** The setups as this phone holds them now: none until the file has been read. */
export function knownRecentSetups(): readonly ChatSetup[] {
  return known;
}

/** Remember that a chat was started with this setup. */
export async function rememberRecentSetup(setup: ChatSetup): Promise<void> {
  await reading;
  known = recordRecentSetup(known, setup);
  try {
    file().write(JSON.stringify(known));
  } catch {
    // The memory is a convenience; a full disk must not stop the chat.
  }
}
