// The photos and files on their way to the desktop for the next message: each
// is in the message box from the moment it is picked, with how far it has got,
// and one that did not go stays there with the reason and a way to try again.
// Pure, so that the regression suite reads the rules that the chat follows.

import type { PickedImage } from "./composerOptions";

export interface AddingUpload {
  key: string;
  /** What was picked, kept for another try. */
  picked: PickedImage;
  /** A file is drawn by its name, a photo by its copy on this phone. */
  file?: true;
  /** 0 to 1, of its bytes on the desktop. */
  done: number;
  /** Why it did not go. Absent while it is on its way. */
  failed?: string;
}

export const startAdding = (
  held: readonly AddingUpload[],
  added: readonly Omit<AddingUpload, "done" | "failed">[],
): AddingUpload[] => [...held, ...added.map((each) => ({ ...each, done: 0 }))];

export const addingAt = (held: readonly AddingUpload[], key: string, done: number): AddingUpload[] =>
  held.map((each) => (each.key === key ? { ...each, done: Math.min(1, Math.max(each.done, done)) } : each));

export const addingFailed = (held: readonly AddingUpload[], key: string, reason: string): AddingUpload[] =>
  held.map((each) => (each.key === key ? { ...each, failed: reason } : each));

/** Another try starts from nothing. */
export const addingAgain = (held: readonly AddingUpload[], key: string): AddingUpload[] =>
  held.map((each) => (each.key === key ? { key: each.key, picked: each.picked, ...(each.file ? { file: true as const } : {}), done: 0 } : each));

export const addingGone = (held: readonly AddingUpload[], key: string): AddingUpload[] =>
  held.filter((each) => each.key !== key);

export const stillAdding = (held: readonly AddingUpload[]): boolean => held.some((each) => each.failed === undefined);

export const notAdded = (held: readonly AddingUpload[]): boolean => held.some((each) => each.failed !== undefined);
