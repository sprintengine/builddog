import { classifyLinkToken } from "../../../../src/shared/links/classifyLinkToken";
import { conversationImageSource } from "../../../../src/shared/links/imageSource";
import { namesNetworkLocation } from "../../../../src/shared/network-paths";
import { basename, isAbsoluteFilePath, joinFilePath, plainFilePath } from "../../../../src/shared/paths";
import { isConversationImagePath } from "./conversationImageLogic";
import type { FileViewFile } from "./shownSteps";

// What a reply's links and pictures point at, on the machine that the chat
// runs on. The desktop's chat reads them with the same two functions
// (`classifyLinkToken` and `conversationImageSource`).

/** A path as the chat's machine is asked for it: a relative one is in the chat's folder, and names nothing without one. */
function onMachine(path: string, folder: string | null): string | null {
  if (namesNetworkLocation(path)) return null;
  // Only that machine knows its home folder.
  if (/^~[\\/]/u.test(path)) return path;
  if (isAbsoluteFilePath(path)) return plainFilePath(path);
  return folder ? plainFilePath(joinFilePath(folder, path)) : null;
}

/** The file that a link names, with the line that it points at, or null for a link that names none. */
export function replyLinkedFile(href: string, folder: string | null): FileViewFile | null {
  // A file on yet another computer is never asked for (`network-paths.ts`).
  if (namesNetworkLocation(href)) return null;
  let token = href;
  // Markdown escapes a destination's spaces; the file's name has none of that. A `file:` address is read as one.
  if (!/^file:/iu.test(href)) {
    try {
      token = decodeURIComponent(href);
    } catch {
      // The name as it is written.
    }
  }
  const link = classifyLinkToken(token, { source: "href", cwd: folder ?? undefined, platform: "" });
  const path = link?.type === "file" ? onMachine(link.path, folder) : null;
  if (link?.type !== "file" || !path) return null;
  return { path, name: basename(path), highlights: link.line ? [{ from: link.line, to: link.line }] : [] };
}

/**
 * A picture that a reply names: `web` is on a host of the reply's choosing, so
 * it waits for a tap; `data` is written out in the reply; `path` is a file on
 * the chat's machine. Null for one that the phone cannot draw.
 */
export type ReplyPictureSource =
  | { kind: "web"; url: string; host: string }
  | { kind: "data"; url: string }
  | { kind: "path"; path: string };

export function replyPictureSource(src: string, folder: string | null): ReplyPictureSource | null {
  const source = conversationImageSource(src);
  if (source?.kind === "web") {
    const host = /^https?:\/\/(?:[^/?#]*@)?([^/?#]+)/iu.exec(source.url)?.[1];
    return host ? { ...source, host } : null;
  }
  if (source?.kind !== "path") return source;
  const path = isConversationImagePath(source.path) ? onMachine(source.path, folder) : null;
  return path ? { kind: "path", path } : null;
}
