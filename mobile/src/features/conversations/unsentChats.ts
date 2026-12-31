// What New chat was sending when it failed with its screen closed.
//
// A fresh container can take minutes, and a schedule or a picture a while, so
// the person may have gone back before the desktop answers. New's words live in
// its screen, so a failure then leaves them here, and the next New opens with
// them. A start that went through never comes here. This is not a list of
// drafts: it is held in memory, and New takes it over when it opens.

import type { PickedSchedule } from "../scheduled/schedulePick";
import type { PickedImage } from "./composerOptions";
import type { PhotoLaunchProgress } from "./photoLaunch";

export interface UnsentChat {
  text: string;
  images: (PickedImage & { file?: true })[];
  /** The schedule that was not made; null for a chat. */
  scheduled: PickedSchedule | null;
  /** It was to run in a fresh container, so the next try does not run on the desktop unless the person says so. */
  inContainer: boolean;
  /** The chat that a try with pictures did start, for the next try to go on in. */
  progress: PhotoLaunchProgress | null;
}

// By the project whose first message it was, and "" for New itself. Two may fail before New is opened again.
const unsent = new Map<string, UnsentChat[]>();

export function keepUnsentChat(project: string, chat: UnsentChat) {
  unsent.set(project, [...(unsent.get(project) ?? []), chat]);
}

/** The one that New opens with, the oldest first. It stays until `dropUnsentChat`. */
export const nextUnsentChat = (project: string): UnsentChat | null => unsent.get(project)?.[0] ?? null;

export function dropUnsentChat(project: string, chat: UnsentChat) {
  unsent.set(project, (unsent.get(project) ?? []).filter((held) => held !== chat));
}
