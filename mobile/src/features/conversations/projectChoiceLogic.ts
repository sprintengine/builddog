// What New lists when it asks where a chat starts, in the project pill's
// pop-out and on the Choose project screen alike. Pure, so that the regression
// suite reads the rows that both of them draw.

import type { DesktopWorkspace } from "../../api/tailnetWorkspaces";
import { projectFolderOf } from "../projects/worktreeProjectLogic";
import { projectFolderKey, type PickableProject } from "./conversationListLogic";
import type { NewChatStart } from "./folderPickLogic";

/** Where a desktop lets this phone start a chat, other than in one of its open projects. */
export type StartsIn = { noProject: boolean; folder: boolean; newProject: boolean; gitClone: boolean };

/**
 * The desktops that New lists: each that it may start a chat on, and each that
 * is not answering. `trouble` is what another state than those two has to say.
 */
export function newChatDesktops<D extends { deviceId: string; canStart: boolean }>(
  desktops: readonly D[],
  statusOf: (deviceId: string) => { kind: string; words: string } | null,
): { desktop: D; offline: boolean; trouble: string | null }[] {
  return desktops
    .map((desktop) => {
      const status = statusOf(desktop.deviceId);
      const offline = status?.kind === "offline";
      return { desktop, offline, trouble: status && !offline && status.kind !== "ready" ? status.words : null };
    })
    .filter(({ desktop, offline }) => desktop.canStart || offline);
}

/** A way to bring in a place that is not listed: a folder there, a repository, or a new project. */
export type ProjectPlace = "folder" | "git" | "new";

/** The buttons over the projects, in their order. Each is there only where the desktop allows it. */
export function projectPlaces(startsIn: StartsIn): ProjectPlace[] {
  return [
    ...(startsIn.folder ? (["folder"] as const) : []),
    ...(startsIn.gitClone ? (["git"] as const) : []),
    ...(startsIn.newProject ? (["new"] as const) : []),
  ];
}

export type ProjectRow =
  | { kind: "project"; key: string; project: PickableProject; selected: boolean }
  | { kind: "none"; key: "none"; selected: boolean };

/**
 * The rows under the buttons: the projects in the order given, and then No
 * project, which a schedule never has. `current` is the project that New is on
 * (`currentProjectKey`), or "none" when it is on no project.
 */
export function projectRows(input: {
  projects: readonly PickableProject[];
  startsIn: StartsIn;
  scheduled: boolean;
  current?: string | null;
}): ProjectRow[] {
  const { projects, startsIn, scheduled, current = null } = input;
  return [
    ...projects.map((project) => ({
      kind: "project" as const,
      key: project.key,
      project,
      selected: project.key === current,
    })),
    ...(startsIn.noProject && !scheduled ? [{ kind: "none" as const, key: "none" as const, selected: current === "none" }] : []),
  ];
}

/**
 * The key of the project that New is on, as the list spells it
 * (`PickableProject.key`), or null while the list that says is not read.
 */
export function currentProjectKey(
  workspaces: readonly Pick<DesktopWorkspace, "workspaceId" | "folderPath" | "projectFolder">[],
  start: NewChatStart,
): string | null {
  if (start.kind === "none") return "none";
  const own = start.kind === "project" ? workspaces.find((entry) => entry.workspaceId === start.workspaceId) : undefined;
  const folder =
    (start.folder ? projectFolderOf(start.folder) : null) ||
    own?.projectFolder?.trim() ||
    own?.folderPath?.trim();
  return folder ? projectFolderKey(folder) : null;
}
