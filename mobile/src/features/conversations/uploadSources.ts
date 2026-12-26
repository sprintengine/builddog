// Where on this phone each photo and file came from that it uploaded for a
// message, by upload id. A desktop keeps an upload that no message has carried
// for an hour, whether or not this phone stays connected, and loses it when it
// restarts: a message can be written over a longer time than that. With this
// the send uploads it again by itself (`desktopConversations.ts`) rather than
// being refused for a photo the person can still see in the box.
//
// Bounded, and kept across restarts beside the sent photos' own copies
// (storage/sentPhotoCopies.ts), since a send can wait that long too. No
// react-native import, so `node --test` can pin it.

import { isRecord } from "../../../../src/shared/records";
import { rememberSentFile } from "./chatFiles";
import { rememberSentPhoto } from "./sentPhotos";

export type UploadPurpose = "picture" | "attachment";
export type UploadSource = {
  uri: string;
  name: string;
  mediaType: string;
  purpose: UploadPurpose;
  /** When it was uploaded (epoch ms, this phone's clock). */
  at: number;
  /** A message the desktop then refused carried it, so another message cannot name it. */
  spent?: true;
};

/** A little less than the hour a desktop keeps an upload (`FINISHED_TTL_MS`), for the time that the send itself takes. */
export const UPLOAD_KEPT_MS = 55 * 60_000;

const MAX_REMEMBERED = 64;
const sources = new Map<string, UploadSource>();
const listeners = new Set<() => void>();

function keep(uploadId: string, source: UploadSource): void {
  sources.delete(uploadId);
  sources.set(uploadId, source);
  while (sources.size > MAX_REMEMBERED) sources.delete(sources.keys().next().value!);
}

function changed(): void {
  for (const listener of listeners) listener();
}

/** Hear that what is remembered changed; returns what stops the hearing. */
export function subscribeUploadSources(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function rememberUpload(uploadId: string, source: Omit<UploadSource, "spent">): void {
  if (!uploadId || !source.uri) return;
  keep(uploadId, source);
  changed();
}

export function uploadSource(uploadId: string): UploadSource | undefined {
  return sources.get(uploadId);
}

/** The desktop refused the message that carried these: the next message to name one uploads it again. */
export function markUploadsSpent(uploadIds: readonly string[]): void {
  let moved = false;
  for (const id of uploadIds) {
    const source = sources.get(id);
    if (!source || source.spent) continue;
    sources.set(id, { ...source, spent: true });
    moved = true;
  }
  if (moved) changed();
}

/** Whether a message naming these would be refused for one that the desktop has probably let go of by now. */
export function uploadsNeedAnother(uploadIds: readonly string[], now: number): boolean {
  return uploadIds.some((id) => {
    const source = sources.get(id);
    return source !== undefined && (source.spent === true || now - source.at > UPLOAD_KEPT_MS);
  });
}

/** Whether a refused message already carried one of these, so that naming it again cannot work. */
export function uploadsSpent(uploadIds: readonly string[]): boolean {
  return uploadIds.some((id) => sources.get(id)?.spent === true);
}

/** An upload made again under a new id: its message goes on showing the phone's own copy under it. */
export function uploadedAgain(uploadId: string, source: UploadSource): void {
  if (source.purpose === "picture") rememberSentPhoto(uploadId, source.uri);
  else rememberSentFile(uploadId, source.name);
}

/** What the storage writes, oldest first. */
export function uploadSourceEntries(): [string, UploadSource][] {
  return [...sources];
}

/** What a past run kept, put back under what this run already has. Anything malformed is skipped. */
export function restoreUploadSources(entries: unknown): void {
  if (!Array.isArray(entries)) return;
  const current = [...sources];
  sources.clear();
  for (const entry of entries) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string" || !isRecord(entry[1])) continue;
    const { uri, name, mediaType, purpose, at, spent } = entry[1];
    if (typeof uri !== "string" || typeof name !== "string" || typeof mediaType !== "string" || typeof at !== "number") continue;
    if (purpose !== "picture" && purpose !== "attachment") continue;
    keep(entry[0], { uri, name, mediaType, purpose, at, ...(spent === true ? { spent: true as const } : {}) });
    // A file is told from a photo by the name it is known under here.
    if (purpose === "attachment") rememberSentFile(entry[0], name);
  }
  for (const [id, source] of current) keep(id, source);
}
