import type { WorkspacesApi } from "../../api/tailnetWorkspaces";
import type { ChatListRow } from "./conversationListLogic";

// Each project's own icon, as its desktop finds it in the project's folder
// (`projects.icon`), held while the app runs: one read for each project of
// each desktop, shared by every row that names it. Until it comes, and for a
// project with none, a row draws the project's folder in its hue. A desktop
// that did not answer, or is too old to, is asked again later, not on every
// read of the list.

const ASK_AGAIN_MS = 5 * 60_000;

type Held = { state: "asking" } | { state: "read"; dataUrl: string | null } | { state: "failed"; at: number };

const icons = new Map<string, Held>();
const listeners = new Set<() => void>();

const keyOf = (deviceId: string, folder: string): string => `${deviceId}|${folder}`;

export function subscribeProjectIcons(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The icon's data URL, or null to draw the folder. */
export function projectIconOf(deviceId: string, folder: string | null | undefined): string | null {
  const held = folder ? icons.get(keyOf(deviceId, folder)) : undefined;
  return held?.state === "read" ? held.dataUrl : null;
}

/** Ask for the icon of every project these rows name that is not held yet. */
export function readProjectIcons(
  rows: readonly Pick<ChatListRow, "deviceId" | "projectFolder">[],
  apiFor: (deviceId: string) => Pick<WorkspacesApi, "readProjectIcon"> | null,
  now: number = Date.now(),
): void {
  for (const { deviceId, projectFolder } of rows) {
    if (!projectFolder) continue;
    const key = keyOf(deviceId, projectFolder);
    const held = icons.get(key);
    if (held && (held.state !== "failed" || now - held.at < ASK_AGAIN_MS)) continue;
    const api = apiFor(deviceId);
    if (!api) continue;
    icons.set(key, { state: "asking" });
    void api
      .readProjectIcon(projectFolder)
      .then(
        (answer): Held =>
          answer.ok ? { state: "read", dataUrl: answer.data?.logo?.dataUrl ?? null } : { state: "failed", at: now },
      )
      .catch((): Held => ({ state: "failed", at: now }))
      .then((next) => {
        icons.set(key, next);
        if (next.state === "read" && next.dataUrl) for (const listener of listeners) listener();
      });
  }
}

/** The text of an SVG held as a base64 data URL, which an image view cannot draw; null for any other picture. */
export function svgOfDataUrl(dataUrl: string): string | null {
  const match = /^data:image\/svg\+xml;base64,(.+)$/u.exec(dataUrl);
  if (!match) return null;
  try {
    const bytes = Uint8Array.from(atob(match[1]), (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}
