import { STUDIO_PROJECT_REPOSITORIES_MAX, type StudioProject, type StudioProjectRoutine } from "../../../../packages/studio-protocol/src/public";
import { projectOfThreadElsewhere, threadsElsewhereOf } from "../../../../src/shared/conversation/projectThreads";
import { projectWorkWords } from "../../../../src/shared/project-state";
import { copy } from "../../../../src/shared/copy";
import type { MachineMarkView } from "../conversations/chatMarks";
import { environmentOfRow } from "../conversations/containerChats";
import type { ChatListRow, PickableProject } from "../conversations/conversationListLogic";
import { folderName } from "../conversations/folderPickLogic";
import { routineLine } from "../residents/routineLines";

// The person's projects as the chat list draws them, joined from every server
// that this phone lists chats from. No React Native here, so the regression
// suite reads the same rules.

/** A project, and the machine that keeps it. */
export type PhoneProject = StudioProject & {
  /** What reaches its server: a paired desktop's id, or the id that a chat on one of its machines goes under. */
  deviceId: string;
  /** The machine's name, for a phone that lists more than one. */
  machineName: string;
  /** The machine's mark, or null for a desktop that says none. */
  machineMark: MachineMarkView | null;
  /** An old reading, from a server that can't be asked now. */
  lastKnown?: true;
};

/** One machine's projects among everything a person has: a server may use any id, so it goes with its machine's. */
export const projectKey = (project: Pick<PhoneProject, "deviceId" | "id">): string =>
  JSON.stringify([project.deviceId, project.id]);

/** Every server's projects in the person's order: newest first until one is moved. */
export function orderedProjects(projects: readonly PhoneProject[]): PhoneProject[] {
  return [...projects].sort(
    (a, b) => a.sortOrder - b.sortOrder || b.createdAt - a.createdAt || projectKey(a).localeCompare(projectKey(b)),
  );
}

export const matchesProjectSearch = (project: Pick<PhoneProject, "name">, query: string): boolean =>
  project.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

/** What a project's row says under its name. */
export const projectLine = (project: Pick<PhoneProject, "work" | "lastKnown">): string =>
  projectWorkWords(project.work, project.lastKnown === true);

/** Whether it waits on the person, which its row says loudest. */
export const projectNeedsYou = (project: Pick<PhoneProject, "work" | "lastKnown">): boolean =>
  !project.lastKnown && (project.work.state === "question" || project.work.state === "approval");

/** The row, spoken: its name, its machine where the row names one, and what it is doing. */
export const projectSpoken = (project: PhoneProject, machine: string | null): string =>
  [copy.phone.projects.spokenName(project.name), machine, projectLine(project)].filter(Boolean).join(", ");

/** The project that a chat is the one chat of. A sub-agent of that chat is not it. */
export function projectOfChat(
  projects: readonly PhoneProject[],
  chat: { deviceId: string; workspaceId: string; agentId: string },
): PhoneProject | null {
  return (
    projects.find(
      (project) =>
        project.deviceId === chat.deviceId && project.chatId === chat.workspaceId && project.agentId === chat.agentId,
    ) ?? null
  );
}

/**
 * The phone's chats, with each that is a project's thread on another machine
 * marked as that (`threadOf`). It is an ordinary chat where it runs, so its
 * own machine lists it; its project lists it too, and leaves nothing to settle
 * or move from here. A project that the phone does not have, or that has no
 * chat to open the thread over, leaves the chat as it is.
 */
export function withProjectThreads(
  rows: readonly ChatListRow[],
  projects: readonly PhoneProject[],
): readonly ChatListRow[] {
  if (threadsElsewhereOf(projects).size === 0) return rows;
  return rows.map((row) => {
    const environmentId = environmentOfRow(row);
    // A chat whose machine is not known could be any project's, so it stays a chat.
    const found = environmentId ? projectOfThreadElsewhere(projects, { environmentId, chatId: row.thread.workspaceId, agentId: row.thread.agentId }) : null;
    if (!found) return row;
    const { project } = found;
    return {
      ...row,
      settleable: false,
      snoozable: false,
      movable: undefined,
      transferable: undefined,
      threadOf: {
        agentId: project.agentId,
        name: project.name,
        main: true,
        at: { deviceId: project.deviceId, workspaceId: project.chatId },
      },
    };
  });
}

/** The folder that a new project starts in until the person picks another: the one that was worked in last. */
export function firstFolder(folders: readonly PickableProject[]): string | null {
  const [first] = [...folders].sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0));
  return first?.folderPath ?? null;
}

/** The folders that a project may be given, with the ones it has first when no chat there names them. */
export function projectFolders(
  known: readonly PickableProject[],
  has: readonly string[],
): { path: string; name: string }[] {
  const listed = known.map((folder) => ({ path: folder.folderPath, name: folder.projectName }));
  const unlisted = has.filter((path) => !listed.some((folder) => folder.path === path));
  return [...unlisted.map((path) => ({ path, name: folderName(path) })), ...listed];
}

/**
 * The folders after a tap on one. A project with one repository moves to the
 * tapped one. With `several` a tap adds it or takes it away, but never the last.
 */
export function foldersAfterTap(has: readonly string[], path: string, several: boolean): string[] {
  if (!several) return [path];
  if (!has.includes(path)) return has.length < STUDIO_PROJECT_REPOSITORIES_MAX ? [...has, path] : [...has];
  return has.length > 1 ? has.filter((each) => each !== path) : [...has];
}

/** The line under a project's routine: a dog bot's, and that it waits for the chat to be free. */
export function projectRoutineLine(routine: StudioProjectRoutine, next: string | null): string {
  const failed = routine.lastRun !== null && !routine.lastRun.ok;
  return routine.waiting && routine.pausedAt === null && !failed
    ? copy.projects.routines.waiting
    : routineLine(routine, next);
}
