import { useEffect, useSyncExternalStore } from "react";

import { useChats } from "../conversations/ChatsContext";
import { projectKey, type PhoneProject } from "./phoneProjects";

// A project's picture on this phone. Its server keeps the bytes and names
// them, so each picture is read once and kept for as long as the app is open.

/** What a tile needs to know of a project to draw its look. */
export type PicturedProject = Pick<PhoneProject, "id" | "deviceId" | "glyph" | "hue" | "picture" | "lastKnown">;

const read = new Map<string, string>();
const reading = new Set<string>();
const listeners = new Set<() => void>();
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const nameOf = (project: Pick<PicturedProject, "id" | "deviceId" | "picture">): string | null =>
  project.picture ? `${projectKey(project)} ${project.picture}` : null;

/** Take a picture that this phone has already, so that it is not read back from the server that it was sent to. */
export function keepProjectPicture(project: Pick<PicturedProject, "id" | "deviceId" | "picture">, uri: string): void {
  const name = nameOf(project);
  if (!name) return;
  read.set(name, uri);
  for (const listener of listeners) listener();
}

/** The project's picture, or null while it has none or it can't be read: its glyph is drawn then. */
export function useProjectPicture(project: PicturedProject | undefined): string | null {
  const { projectPicture } = useChats();
  const { id = "", deviceId = "", picture } = project ?? {};
  const name = project ? nameOf(project) : null;
  // A server that can't be reached is asked once it is back.
  const reached = project !== undefined && !project.lastKnown;
  useEffect(() => {
    if (!name || !picture || !reached || read.has(name) || reading.has(name)) return;
    reading.add(name);
    projectPicture({ id, deviceId, picture })
      .then((uri) => keepProjectPicture({ id, deviceId, picture }, uri))
      // The glyph stays, and the next tile that is drawn asks again.
      .catch(() => undefined)
      .finally(() => reading.delete(name));
  }, [name, picture, reached, id, deviceId, projectPicture]);
  return useSyncExternalStore(listen, () => (name ? (read.get(name) ?? null) : null));
}
