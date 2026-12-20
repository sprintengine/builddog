import { File, Paths } from "expo-file-system";

import type { CliRuntime } from "../features/conversations/launchLogic";
import {
  emptyNewChatPlaces,
  newChatPlacesFor,
  newChatPlacesJoined,
  newChatPlacesWith,
  newChatWorktreeKey,
  normalizeNewChatPlaces,
  NO_PLACE_FACTS,
  type NewChatPlaceFacts,
  type NewChatPlaces,
} from "../features/conversations/newChatPlaceLogic";

// What New last read on each desktop (`newChatPlaceLogic.ts`), held for the
// life of the app and in one small file, so that the first New after the app
// starts opens whole too. The file is read as the app starts, and New reads
// what is held at once. A read that fails is nothing kept, and a write that
// fails costs only the memory.

const file = () => new File(Paths.document, "new-chat-places.json");
let held: NewChatPlaces = emptyNewChatPlaces();

function load(): void {
  try {
    const stored = file();
    if (!stored.exists) return;
    void stored.text().then(
      (text) => {
        held = newChatPlacesJoined(normalizeNewChatPlaces(JSON.parse(text)), held);
      },
      () => undefined,
    );
  } catch {
    // Nothing kept, as on a new phone.
  }
}
load();

// Writes are chained so that two quick answers land in the order they came.
let writing: Promise<unknown> = Promise.resolve();

function hold(next: NewChatPlaces): void {
  held = next;
  writing = writing.then(() => {
    try {
      file().write(JSON.stringify(held));
    } catch {
      // The memory is a convenience; a full disk must not stop the chat.
    }
  });
}

/** The desktop's CLIs as it last listed them, or none. */
export function savedNewChatRuntimes(deviceId: string): CliRuntime[] {
  return held.runtimes[deviceId] ?? [];
}

export function rememberNewChatRuntimes(deviceId: string, runtimes: CliRuntime[]): void {
  if (runtimes.length > 0) hold(newChatPlacesWith(held, "runtimes", deviceId, runtimes));
}

/** What was last read about a place (`${deviceId}\n${newChatStartKey(start)}`), or nothing yet. */
export function savedNewChatPlace(placeKey: string): NewChatPlaceFacts {
  return held.places[placeKey] ?? NO_PLACE_FACTS;
}

export function rememberNewChatPlace(placeKey: string, facts: Partial<NewChatPlaceFacts>): void {
  hold(newChatPlacesWith(held, "places", placeKey, { ...savedNewChatPlace(placeKey), ...facts }));
}

/** Where the project's Worktree switch was last left on the desktop, or null when it is not known. */
export function savedNewChatWorktree(deviceId: string, folderPath: string | null): boolean | null {
  return folderPath ? (held.worktrees[newChatWorktreeKey(deviceId, folderPath)] ?? null) : null;
}

export function rememberNewChatWorktreeOn(deviceId: string, folderPath: string, on: boolean): void {
  hold(newChatPlacesWith(held, "worktrees", newChatWorktreeKey(deviceId, folderPath), on));
}

/** Drop what is kept for any desktop that is no longer paired. */
export function keepNewChatPlacesFor(deviceIds: readonly string[]): void {
  const kept = newChatPlacesFor(held, deviceIds);
  if (JSON.stringify(kept) !== JSON.stringify(held)) hold(kept);
}
