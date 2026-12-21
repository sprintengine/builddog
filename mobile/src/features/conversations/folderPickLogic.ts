// The pure parts of New's folder picker on the phone: where a folder inside
// another is, what a folder is called, which folders the list shows, and
// where a new chat starts once a project, a folder or no project is chosen.

import type { DesktopFolder } from "../../api/tailnetWorkspaces";

/**
 * Where a new chat starts on a desktop: in one of its projects, in a folder
 * there that no project names yet, or under no project at all, in a folder
 * of its own that the desktop makes for it.
 */
export type NewChatStart =
  /**
   * A project, asked about through one of its workspaces. `folder` is the
   * project's own folder where that workspace is a worktree chat's: a chat
   * or a schedule then starts in the folder, never in that chat's worktree,
   * and a fresh container still clones the project through the workspace.
   */
  | { kind: "project"; workspaceId: string; folder?: string }
  | { kind: "folder"; folder: string; repository: boolean }
  | { kind: "none" };

/** One key for a start on a desktop, so that state kept for one place is not read for another. */
export function newChatStartKey(start: NewChatStart): string {
  if (start.kind === "project") return `project:${start.workspaceId}`;
  if (start.kind === "folder") return `folder:${start.folder}`;
  return "none";
}

/**
 * The path of a folder inside `parent`, as the desktop spells its paths: a
 * Windows path with backslashes goes on with one, and every other with `/`.
 */
export function childFolderPath(parent: string, name: string): string {
  const separator = parent.includes("\\") && !parent.includes("/") ? "\\" : "/";
  const base = /^[\\/]+$/u.test(parent) || /^[A-Za-z]:[\\/]+$/u.test(parent) ? parent : parent.replace(/[\\/]+$/u, "");
  return /[\\/]$/u.test(base) ? `${base}${name}` : `${base}${separator}${name}`;
}

/** The last name in a path: what a person calls the folder. A root is itself. */
export function folderName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, "");
  const last = trimmed.split(/[\\/]/u).pop() ?? "";
  return last || path;
}

/** The folders the list shows: none whose name starts with a dot, in the desktop's order. */
export function shownFolders(folders: readonly DesktopFolder[]): DesktopFolder[] {
  return folders.filter((folder) => !folder.name.startsWith("."));
}
