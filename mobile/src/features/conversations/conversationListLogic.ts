import type { ConversationListedThread as ConversationThread } from "../../../../packages/conversation-protocol/src/public";
import { presentStudioFailure } from "../../../../packages/client-runtime/src/public";
import type { PhoneChatOffers } from "../../api/chatOffers";
import { pairingMay } from "../../api/pairingGrant";
import type { MobileSession } from "../../api/types";
import type { DesktopWorkspace } from "../../api/tailnetWorkspaces";
import type { NewChatStart } from "./folderPickLogic";
import { DEFAULT_MODEL_ID, modelLabel, type ChatLink } from "./conversationLogic";
import { cliForChatProvider } from "./launchLogic";
import type { SubagentChatParent } from "./subagentLogic";
import { CONVERSATION_LOCAL_HOST_ID } from "./chatMarks";
import { copy } from "../../../../src/shared/copy";
import { isDogFolder } from "../../../../src/shared/dog-folder";
import { everyWordIn } from "../../../../src/shared/text-search";
import { formatTimestamp } from "../../components/formatTimestamp";
import { projectFolderOf } from "../projects/worktreeProjectLogic";

// The Chats list, as rules: which mark a row wears, what its trailing seat
// says, which surface it draws, and whether it sits under "Earlier". Kept free
// of React Native so the regression suite runs the same rules the screen does.

/** One listed chat and where it lives. */
export interface ChatListRow {
  deviceId: string;
  desktopName: string;
  /** The desktop's Studio environment id, as its identity last said; absent until it has said one. */
  environmentId?: string;
  /**
   * The project's name, when the desktop's workspace list could be read; the
   * pill is omitted otherwise. A chat in one of the project's worktrees wears
   * the project's name, with `worktree` saying it runs in one.
   */
  projectName: string | null;
  /** The worktree's name when the chat's folder is one of its project's worktrees ("pool-02"). */
  worktree?: string | null;
  /** A chat started without a project: `projectName` is "No folder", and it wears that mark, not a folder. */
  projectless?: boolean;
  /**
   * The workspace's own name: the chat's title summary ("WSL agent access
   * issue"), the line the desktop's sidebar leads with. Null when the
   * workspace list could not be read.
   */
  workspaceTitle?: string | null;
  /** What groups chats into one project (repository, else folder); see `DesktopWorkspace.projectKey`. */
  projectKey?: string | null;
  /** The project's hue from the desktop, or null to draw the folder in the resting ink. */
  projectHue?: number | null;
  /** How many listed chats share this chat's workspace, itself included. */
  workspaceChats?: number;
  /**
   * The person's project that this is the one chat of. The project's row
   * stands for it, so the list of chats leaves it out (`chatsOutsideProjects`),
   * while the bell and chat links find it here as they do any chat.
   */
  projectId?: string;
  /**
   * For a chat that is a thread of a project on another machine: the project's
   * chat, which it opens over. Left out of the list as `projectId` is.
   */
  threadOf?: SubagentChatParent;
  /**
   * Whether this phone may settle the chat: its desktop's Studio keeps its
   * chats' rest and marks (`chat-lifecycle`), and this pairing's grant reaches them.
   */
  settleable?: boolean;
  /**
   * Whether this phone may mark the chat unread, as `settleable`. Where it is
   * offered is `markUnreadOffered`'s to say.
   */
  canMarkUnread?: boolean;
  /**
   * Whether this phone may snooze the chat and wake it, as `settleable`.
   * Where Snooze is offered is `snoozeOffered`'s to say.
   */
  snoozable?: boolean;
  /**
   * Whether this phone may move the chat to another of its desktop's
   * projects (`chat-move`), as `settleable`. A chat in a worktree stays with
   * it, which `worktree` says.
   */
  movable?: boolean;
  /** Its desktop hands chats to other machines (`chat-transfer`). */
  transferable?: boolean;
  thread: ConversationThread;
}

/**
 * What a row is called: the title that the desktop lists this agent by
 * (`agentTitle`), which is the chat's title for a chat's first agent and the
 * agent's own first message for a later one, so two rows never say the same.
 * When it sends none, the row goes by the chat's title (`chatTitle`), else the
 * workspace's name. An agent is never named (owner ruling 2026-12-09): the
 * thread's `title` is the agent's name, which is an address, so it answers
 * only when nothing else does.
 */
export function chatRowTitle(row: ChatListRow): { title: string } {
  const summary = row.thread.agentTitle?.trim() || row.thread.chatTitle?.trim() || row.workspaceTitle?.trim();
  return { title: summary || row.thread.title.trim() || copy.phone.conversations.conversationListLogic.chat };
}

/**
 * Whether a chat whose turn is over still has work going: an agent it
 * launched in the background, or a monitor that will wake its agent, as the
 * desktop lists them (`backgroundWork`). The desktop's sidebar counts such a
 * chat as working, and so does the list here; it is never a turn, so nothing
 * that holds a send while a turn runs reads it. A chat waiting on the person,
 * or one that failed, says that first. A chat with none listed reads as at
 * rest.
 */
export function chatWorksInBackground(thread: Pick<ConversationThread, "phase" | "backgroundWork">): boolean {
  return (thread.phase === "completed" || thread.phase === "idle") && !!thread.backgroundWork;
}

/**
 * The last line's words, the sidebar's: what the chat is doing, beside its
 * CLI's logo and model. Working reads "Thinking" (the desktop names the
 * running tool there, which the chat list does not carry yet); waiting says
 * what for. A resting chat says nothing: the logo and the model pill are the
 * agent information, and "Claude Code" in words beside Claude's logo said it
 * twice.
 */
export type ChatActivity = { tone: "working" | "warn" | "failed" | "quiet"; text: string };

export function chatActivity(thread: ConversationThread): ChatActivity {
  if (chatWorksInBackground(thread)) return { tone: "working", text: copy.phone.conversations.conversationListLogic.workingInBackground };
  switch (thread.phase) {
    case "running":
      return { tone: "working", text: copy.phone.conversations.conversationListLogic.thinking };
    case "starting":
      return { tone: "working", text: copy.phone.conversations.conversationListLogic.starting };
    case "waiting_for_approval":
      return { tone: "warn", text: copy.phone.conversations.conversationListLogic.needsApproval };
    case "waiting_for_input":
      return { tone: "warn", text: copy.phone.conversations.conversationListLogic.askedAQuestion };
    case "failed":
      return { tone: "failed", text: copy.phone.conversations.conversationListLogic.failed };
    default:
      return { tone: "quiet", text: "" };
  }
}

/** The model as its pill names it, beside the CLI's logo: "Opus 5.5", or "Default". */
export function chatModelName(thread: ConversationThread): string {
  if (!thread.modelId || thread.modelId === DEFAULT_MODEL_ID) return copy.phone.conversations.conversationListLogic.default;
  return modelLabel(thread);
}

/** The phases of a chat that works or waits on the person: it is not at rest. */
const LIVE_PHASES: ReadonlySet<ConversationThread["phase"]> = new Set([
  "running",
  "starting",
  "waiting_for_approval",
  "waiting_for_input",
]);

/** Chats under their project, as the desktop sidebar's project view shows them. */
export interface ChatProjectGroup {
  key: string;
  projectName: string;
  projectHue: number | null;
  /** The "No folder" group, which wears that mark rather than a folder. */
  projectless?: boolean;
  /** The desktop it is on. */
  desktopName: string;
  rows: ChatListRow[];
}

/**
 * The project view: one group per project, the one last written in first.
 * A group sits where its most recently messaged chat puts it, and a chat
 * waiting on you does not lift its project: as on the desktop, a state tints
 * a row and never moves it. Inside each, chats keep
 * the recent list's order. A chat with no project (no folder, or a list that
 * could not be read) goes under "Other".
 */
export function groupChatsByProject(rows: readonly ChatListRow[], now: number): ChatProjectGroup[] {
  const groups = new Map<string, ChatProjectGroup>();
  for (const row of rows) {
    const key = `${row.deviceId}|${row.projectKey ?? row.projectName ?? ""}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        projectName: row.projectName ?? copy.phone.conversations.conversationListLogic.other,
        projectHue: row.projectHue ?? null,
        desktopName: row.desktopName,
        ...(row.projectless ? { projectless: true } : {}),
        rows: [],
      };
      groups.set(key, group);
    }
    group.projectHue ??= row.projectHue ?? null;
    group.rows.push(row);
  }
  return groupsInOrder(groups, now);
}

/** Groups with the one last written in first, each one's chats in the recent list's order. */
function groupsInOrder<Group extends { rows: ChatListRow[] }>(groups: ReadonlyMap<string, Group>, now: number): Group[] {
  return [...groups.values()]
    .map((group) => {
      const { recent, earlier } = chatSections(group.rows, now);
      return { group: { ...group, rows: [...recent, ...earlier] }, latest: Math.max(...group.rows.map(chatRecencyAt)) };
    })
    .sort((a, b) => b.latest - a.latest)
    .map(({ group }) => group);
}

/**
 * The desktop or machine a chat runs on, as the Connection view and a
 * one-line row name it. A chat that runs somewhere other than its desktop (a
 * WSL distribution, an SSH machine, a chat container) is that machine, by the
 * name the desktop lists for it. Every other chat, including one from a
 * desktop that does not say where its chats run, is its desktop.
 */
export function chatConnection(row: Pick<ChatListRow, "deviceId" | "desktopName" | "thread">): { key: string; name: string } {
  const host = row.thread.host;
  if (host && host.id !== CONVERSATION_LOCAL_HOST_ID) {
    return { key: `${row.deviceId}|${host.id}`, name: host.label || row.desktopName };
  }
  return { key: row.deviceId, name: row.desktopName };
}

/** Chats under the desktop or machine they run on. */
export interface ChatConnectionGroup {
  key: string;
  name: string;
  /** The desktop that the machine belongs to, where it is not the desktop itself. */
  desktopName: string | null;
  rows: ChatListRow[];
}

/**
 * The Connection view: one group per desktop or machine (`chatConnection`),
 * the one last written in first, and inside each the order of the project
 * view, so a state tints a row and never moves it there either.
 */
export function groupChatsByConnection(rows: readonly ChatListRow[], now: number): ChatConnectionGroup[] {
  const groups = new Map<string, ChatConnectionGroup>();
  for (const row of rows) {
    const { key, name } = chatConnection(row);
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { key, name, desktopName: key === row.deviceId ? null : row.desktopName, rows: [row] });
  }
  return groupsInOrder(groups, now);
}

/**
 * Where a chat sits in every list: when the person last sent it a message,
 * the desktop's ordering key. A chat moves when someone says something in it
 * and never because an agent finished, a session restarted or a clock ticked.
 *
 * A chat with no message yet counts from when it was made, as the desktop
 * counts it.
 */
export function chatRecencyAt(row: Pick<ChatListRow, "thread">): number {
  const { thread } = row;
  return thread.lastUserMessageAt ?? thread.createdAt;
}

/**
 * When the chat last came to rest, for the bare time on a resting row: when
 * its last turn ended. A chat that has not finished a turn has no turn clock,
 * and there it is `updatedAt`.
 */
export function chatRestingAt(thread: Pick<ConversationThread, "lastTurnEndedAt" | "updatedAt">): number {
  return thread.lastTurnEndedAt ?? thread.updatedAt;
}

/**
 * One desktop's chat list as rows: each thread with its workspace's project,
 * name and hue, less every chat that is settled. The desktop already leaves
 * settled chats off its list; a workspace the workspace list marks
 * settled is dropped here as well, so a chat settled between the two reads,
 * or by a desktop mid-update, never reaches the list or a project group.
 */
export function buildChatRows(input: {
  deviceId: string;
  desktopName: string;
  /** The desktop's environment id (`MobileSession.environmentId`), when known. */
  environmentId?: string;
  threads: readonly ConversationThread[];
  workspaces: readonly DesktopWorkspace[] | null;
  /**
   * The desktop's Studio keeps its chats' rest and marks and this pairing may
   * change them (`chat-lifecycle`, read from its welcome and grant).
   */
  manage: boolean;
  /** The desktop moves its chats to another of its projects, and this pairing may ask it to (`chat-move`). */
  move?: boolean;
  /** It hands chats to other machines (`chat-transfer`). */
  transfer?: boolean;
}): ChatListRow[] {
  const byId = new Map((input.workspaces ?? []).map((workspace) => [workspace.workspaceId, workspace]));
  const listed: ChatListRow[] = [];
  for (const thread of input.threads) {
    const workspace = byId.get(thread.workspaceId);
    // A long-lived agent's own chat is not one of the conversations, so it has no row.
    if (workspace?.settledAt != null || workspace?.resident) continue;
    listed.push({
      deviceId: input.deviceId,
      desktopName: input.desktopName,
      ...(input.environmentId ? { environmentId: input.environmentId } : {}),
      projectName: workspace?.projectName ?? null,
      worktree: workspace?.worktree ?? null,
      ...(workspace?.projectless ? { projectless: true } : {}),
      workspaceTitle: workspace?.name ?? null,
      projectKey: workspace?.projectKey ?? null,
      projectHue: workspace?.projectHue ?? null,
      ...(workspace?.projectId ? { projectId: workspace.projectId } : {}),
      // A project's chat goes when its project does: there is no list to take
      // it off, and no other folder or machine for it to go to by itself.
      settleable: input.manage && !workspace?.projectId,
      canMarkUnread: input.manage,
      snoozable: input.manage && !workspace?.projectId,
      ...(input.move && input.manage && !workspace?.projectId ? { movable: true } : {}),
      ...(input.transfer && !workspace?.projectId ? { transferable: true } : {}),
      thread,
    });
  }
  const counts = countWorkspaceChats(listed);
  return listed.map(({ transferable, ...row }) => {
    const workspaceChats = counts.get(chatWorkspaceKey(row)) ?? 1;
    // A chat with several agents stays where it is, as on the desktop.
    return { ...row, ...(transferable && workspaceChats === 1 ? { transferable } : {}), workspaceChats };
  });
}

/** The chats that the list has a row for: every one but a project's chat and its threads, which its project's row leads to. */
export function chatsOutsideProjects(rows: readonly ChatListRow[]): readonly ChatListRow[] {
  const inProject = (row: ChatListRow) => Boolean(row.projectId || row.threadOf);
  return rows.some(inProject) ? rows.filter((row) => !inProject(row)) : rows;
}

/** How many listed chats each workspace holds, keyed as `chatWorkspaceKey` does. */
export function countWorkspaceChats(rows: readonly ChatListRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = chatWorkspaceKey(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export const chatWorkspaceKey = (row: { deviceId: string; thread: Pick<ConversationThread, "workspaceId"> }) =>
  `${row.deviceId}|${row.thread.workspaceId}`;

/** One project New may start a chat in: a folder, asked about through one of its workspaces. */
export interface PickableProject {
  /** Stable across reads: the normalised path of the project's folder. */
  key: string;
  projectName: string;
  /** The project's own folder. */
  folderPath: string;
  /**
   * The workspace the project is asked about with: one in the project's own
   * folder where there is one, else one of its worktrees; the lowest id of
   * those, so a re-read does not move it.
   */
  workspaceId: string;
  /**
   * The worktree that workspace runs in, when the project has no workspace in
   * its own folder. New then asks for the project by its folder
   * (`projectNewChatStart`), never by that workspace.
   */
  worktree: string | null;
  /** The desktop's usage score for the folder, when it sends one (`DesktopWorkspace.projectFrecency`). */
  frecency?: number;
  /** The desktop's latest new chat in the folder, epoch ms, when it sends one. */
  lastUsedAt?: number | null;
}

/**
 * When this phone last chose each project on New, per desktop: by device id,
 * then by the folder key `pickableProjects` gives (`PickableProject.key`),
 * epoch ms. The order New falls back to when the desktop sends no usage.
 */
export type ProjectPicks = Record<string, Record<string, number>>;

/** At most this many projects are remembered per desktop; the oldest picks fall off. */
export const PROJECT_PICKS_LIMIT = 50;

/**
 * Step one of New, folded out of `workspace.list`. That list is the desktop's
 * open WORKSPACES, and a workspace is a chat, so drawn raw it was one row per
 * chat: "wingfoil" seven times over. A project is a folder, as it is in the
 * desktop's own remote project picker (`remoteProjectsOf`), and a chat in one
 * of the project's worktrees ("pool-02") is the project's, as the desktop's
 * sidebar files it, not a project of its own.
 *
 * Folded by the project's folder and not by `projectKey`: another clone of
 * the repository shares its key and is a different checkout on disk, and
 * merging the two would start the chat in whichever folder happened to win.
 * A workspace with no folder is dropped, since there is nowhere for a new
 * chat to run in it, and so is a chat started without a project, whose
 * folder is that chat's own.
 *
 * Listed with the projects used most first, as New chat on
 * the desktop lists them. The desktop is the one that knows: it counts every
 * new chat, its own and this phone's, as a use, and sends each folder's score
 * (`projectFrecency`), a count of uses that halves every week. A desktop
 * that sends no score leaves the order to `picks`, this phone's own choices on
 * New, most recent first. Projects never used, or never picked, keep the
 * alphabetical order below them.
 */
export function pickableProjects(
  workspaces: readonly (Pick<
    DesktopWorkspace,
    "workspaceId" | "projectName" | "folderPath" | "projectFrecency" | "projectLastUsedAt"
  > &
    Partial<Pick<DesktopWorkspace, "projectFolder" | "worktree" | "projectless" | "resident">>)[],
  picks?: Readonly<Record<string, number>> | null,
): PickableProject[] {
  const byFolder = new Map<string, PickableProject>();
  let desktopScores = false;
  for (const workspace of workspaces) {
    const folderPath = workspace.folderPath?.trim();
    // A chat started without a project is one chat's folder, not a project:
    // New starting there would start a chat inside another chat's files.
    // A long-lived agent's own chat has no project either.
    if (!folderPath || workspace.projectless || workspace.resident) continue;
    const projectFolder = workspace.projectFolder?.trim() || folderPath;
    if (isDogFolder(projectFolder)) continue;
    const worktree = workspace.worktree ?? null;
    const key = projectFolderKey(projectFolder);
    const existing = byFolder.get(key);
    const project = existing ?? {
      key,
      projectName: workspace.projectName,
      folderPath: projectFolder,
      workspaceId: workspace.workspaceId,
      worktree,
    };
    if (!existing) byFolder.set(key, project);
    else {
      // The project's own folder over any worktree of it, then the lowest id.
      const own = worktree === null;
      const existingOwn = existing.worktree === null;
      if ((own && !existingOwn) || (own === existingOwn && workspace.workspaceId < existing.workspaceId)) {
        existing.workspaceId = workspace.workspaceId;
        existing.worktree = worktree;
      }
    }
    // Every workspace in a folder carries the folder's score; take the
    // highest, so one row read at a different moment cannot pull it down.
    if (typeof workspace.projectFrecency === "number") {
      desktopScores = true;
      project.frecency = Math.max(project.frecency ?? 0, workspace.projectFrecency);
      project.lastUsedAt = Math.max(project.lastUsedAt ?? 0, workspace.projectLastUsedAt ?? 0) || null;
    }
  }
  const alphabetical = [...byFolder.values()].sort(
    (a, b) => a.projectName.localeCompare(b.projectName) || a.folderPath.localeCompare(b.folderPath),
  );
  // Array.prototype.sort is stable, so a tie keeps the alphabetical order.
  if (desktopScores) {
    return alphabetical.sort(
      (a, b) => (b.frecency ?? 0) - (a.frecency ?? 0) || (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0),
    );
  }
  if (!picks) return alphabetical;
  return alphabetical.sort((a, b) => (picks[b.key] ?? 0) - (picks[a.key] ?? 0));
}

/**
 * Where New starts a chat in a project. A project that is open on the desktop
 * only through worktree chats carries its own folder, and a chat in it starts
 * there, as the desktop's own New asks for one on another machine: its
 * workspace is one of those chats, and a chat started from it ran in that
 * chat's worktree, or failed where the worktree was long gone. A desktop that
 * does not take a folder from this pairing is asked by the workspace alone.
 */
export function projectNewChatStart(
  project: Pick<PickableProject, "workspaceId" | "folderPath" | "worktree">,
  takesFolder: boolean,
): NewChatStart {
  return {
    kind: "project",
    workspaceId: project.workspaceId,
    ...(project.worktree !== null && takesFolder ? { folder: project.folderPath } : {}),
  };
}

/**
 * Where Move to folder may take a chat: its desktop's projects, as New lists
 * them (`pickableProjects`), and which of them the chat is in now, by its
 * workspace's project folder. A chat started without a project is in none of
 * them, and may move into one.
 */
export function moveTargets(
  workspaces: readonly DesktopWorkspace[],
  workspaceId: string,
): { projects: PickableProject[]; current: string | null } {
  const projects = pickableProjects(workspaces);
  const own = workspaces.find((workspace) => workspace.workspaceId === workspaceId);
  const folder = own && !own.projectless ? own.projectFolder?.trim() || own.folderPath?.trim() : null;
  const current = folder ? projectFolderKey(folder) : null;
  return { projects, current: projects.some((project) => project.key === current) ? current : null };
}

/** The folder key New's projects are folded and remembered by: forward slashes, no trailing slash, lower case. */
export function projectFolderKey(folderPath: string): string {
  return folderPath.trim().replace(/\\/g, "/").replace(/\/+$/u, "").toLowerCase();
}

/** `picks` with `projectKey` chosen on `deviceId` at `at`, the oldest dropped past the limit. Pure. */
export function recordProjectPick(picks: ProjectPicks, deviceId: string, projectKey: string, at: number): ProjectPicks {
  if (!deviceId || !projectKey) return picks;
  const entries = Object.entries({ ...picks[deviceId], [projectKey]: at })
    .sort((a, b) => b[1] - a[1])
    .slice(0, PROJECT_PICKS_LIMIT);
  return { ...picks, [deviceId]: Object.fromEntries(entries) };
}

/**
 * The project this phone chose last, on any of `deviceIds`: the one that the
 * chat list's + opens New on. Null when it has chosen none there. Pure.
 */
export function latestProjectPick(
  picks: ProjectPicks,
  deviceIds: readonly string[],
): { deviceId: string; projectKey: string } | null {
  let latest: { deviceId: string; projectKey: string; at: number } | null = null;
  for (const deviceId of deviceIds) {
    for (const [projectKey, at] of Object.entries(picks[deviceId] ?? {})) {
      if (!latest || at > latest.at) latest = { deviceId, projectKey, at };
    }
  }
  return latest && { deviceId: latest.deviceId, projectKey: latest.projectKey };
}

/**
 * The key that a start is remembered under, the one its project has on New's
 * list (`PickableProject.key`), or null where there is nothing to add: no
 * project, or a project picked from the list, which was remembered then.
 * A folder that is a worktree is its project's.
 */
export function startedProjectKey(start: NewChatStart): string | null {
  if (start.kind === "none") return null;
  const folder = projectFolderOf(start.folder ?? null);
  return folder ? projectFolderKey(folder) : null;
}

/** Stored picks, fail-soft: anything that is not a device's map of folder to time is dropped. */
export function normalizeProjectPicks(value: unknown): ProjectPicks {
  const picks: ProjectPicks = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return picks;
  for (const [deviceId, entries] of Object.entries(value)) {
    if (!deviceId || !entries || typeof entries !== "object" || Array.isArray(entries)) continue;
    const kept: Record<string, number> = {};
    for (const [key, at] of Object.entries(entries)) {
      if (key && typeof at === "number" && Number.isFinite(at)) kept[key] = at;
    }
    picks[deviceId] = kept;
  }
  return picks;
}

/**
 * The mark a chat wears: the CLI it rides, as the desktop's
 * `conversationLineMark` draws it. Claude wears its own mark; any other CLI a neutral
 * tile with the prompt, the name reaching the screen reader through `label`.
 * A provider that is not a CLI at all (an API-key provider) has no CLI to show
 * and takes its own initial.
 */
export type ChatCliMark =
  | { kind: "claude"; cli: string; label: string }
  | { kind: "cli"; cli: string; label: string; mark: string }
  | { kind: "chat"; label: string; mark: string };

export function chatCliMark(thread: Pick<ConversationThread, "providerId" | "models">): ChatCliMark {
  const cli = thread.models?.cli?.trim() || cliForChatProvider(thread.providerId);
  if (!cli) {
    const initial = thread.providerId.trim().charAt(0).toUpperCase();
    return { kind: "chat", label: copy.phone.conversations.conversationListLogic.chat, mark: initial || "C" };
  }
  const label = thread.models?.cliLabel?.trim() || titleCase(cli);
  if (isClaudeCli(cli)) return { kind: "claude", cli, label };
  return { kind: "cli", cli, label, mark: ">_" };
}


/** CLIs that ship Anthropic's own mark, so a row can wear it rather than an initial. */
export function isClaudeCli(cli: string | null): boolean {
  return cli === "claude-code" || cli === "claude" || cli === "kimi-claude";
}

function titleCase(id: string): string {
  return id
    .split(/[-_\s]+/u)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * The row's surface.
 *
 * - `needs-input` — the gold wash: an approval or a question is waiting.
 * - `working` — no surface; the seat's working mark and timer carry it.
 * - `finished` — the green wash, for a chat that finished a turn nobody has
 *   seen yet, and only within the last day: a chat that finished on Saturday
 *   is history, not news, whether or not it was ever opened. Unless the
 *   person marked it unread: that is theirs, and it shows at any age. See
 *   `chatHasUnseenTurn`.
 * - `failed` — no surface either; the seat's error shape and word say it.
 * - `idle` — nothing to say beyond when.
 */
export type ChatRowState = "needs-input" | "working" | "finished" | "failed" | "idle";

/** A chat at rest longer ago than this moves under "Earlier". */
export const CHAT_EARLIER_AFTER_MS = 24 * 60 * 60 * 1000;

/** What the attention rule reads off a listed chat. */
export type ChatAttentionThread = Pick<
  ConversationThread,
  "phase" | "updatedAt" | "lastTurnEndedAt" | "lastVisitedAt" | "visitRewoundAt" | "backgroundWork"
>;

export interface ChatAttentionInput {
  now: number;
  /** When this phone last opened the chat, by `chatOpenedKey`. */
  openedAt?: number | null;
}

/**
 * When the chat's last turn ended, as far as the list can tell, or null when
 * no turn has.
 *
 * The desktop lists the turn clock itself (`lastTurnEndedAt`), and a chat it
 * lists without one has never finished a turn.
 */
export function chatTurnEndedAt(thread: ChatAttentionThread): number | null {
  return thread.lastTurnEndedAt ?? null;
}

/**
 * When a person last saw the chat: the later of this phone opening it and
 * anyone having it on screen anywhere, the desktop included (`lastVisitedAt`).
 *
 * Except that a Mark unread made after this phone last opened the chat wins
 * over that opening: the chat carries the mark's time (`visitRewoundAt`, as
 * the desktop lists it or as `withVisitRewind` folds in one this phone knows
 * of), and an opening before it no longer counts. Taking the later of the two
 * regardless would keep the chat read here after it was marked unread.
 */
export function chatSeenAt(
  thread: Pick<ConversationThread, "lastVisitedAt" | "visitRewoundAt">,
  openedAt?: number | null,
): number {
  const rewoundAt = thread.visitRewoundAt;
  const opened = openedAt != null && (rewoundAt === undefined || openedAt > rewoundAt) ? openedAt : 0;
  return Math.max(opened, thread.lastVisitedAt ?? 0);
}

/**
 * Whether the chat stands marked unread: it carries a Mark unread
 * (`visitRewoundAt`, the desktop's, this phone's own, or one inferred from
 * the visit clock going back, as `withVisitRewind` folds them in) and nobody
 * has seen it since, here or anywhere. Opening it reads it, and the mark is
 * gone.
 */
export function chatMarkedUnread(
  thread: Pick<ConversationThread, "lastVisitedAt" | "visitRewoundAt">,
  openedAt?: number | null,
): boolean {
  const rewoundAt = thread.visitRewoundAt;
  return rewoundAt !== undefined && chatSeenAt(thread, openedAt) <= rewoundAt;
}

/**
 * The one "finished, unseen" rule, which the list's green reads, and the
 * bell's finished notice within its day: a completed chat whose last turn
 * ended after anyone last saw it, within the last day. Strictly after: a turn
 * that ended in the same millisecond the chat was seen is one the person
 * watched end.
 *
 * A chat the person marked unread (`chatMarkedUnread`) is unread at any age:
 * the day is there so an old finish nobody looked at is not news, and a mark
 * is the person asking for exactly that chat to read as new. Without it a
 * chat under Earlier took the mark and showed nothing.
 */
export function chatHasUnseenTurn(thread: ChatAttentionThread, input: ChatAttentionInput): boolean {
  // Not finished while it works in the background: its news is when that ends.
  if (thread.phase !== "completed" || chatWorksInBackground(thread)) return false;
  const ended = chatTurnEndedAt(thread);
  if (ended === null || ended <= chatSeenAt(thread, input.openedAt)) return false;
  return input.now - ended < CHAT_EARLIER_AFTER_MS || chatMarkedUnread(thread, input.openedAt);
}

export function chatRowState(thread: ChatAttentionThread, input: ChatAttentionInput): ChatRowState {
  if (chatWorksInBackground(thread)) return "working";
  switch (thread.phase) {
    case "waiting_for_approval":
    case "waiting_for_input":
      return "needs-input";
    case "running":
    case "starting":
      return "working";
    case "failed":
      return "failed";
    case "completed":
      return chatHasUnseenTurn(thread, input) ? "finished" : "idle";
    default:
      return "idle";
  }
}

/** The days of the week, short, from Sunday. */
export const WEEKDAYS = [copy.phone.conversations.conversationListLogic.sun, copy.phone.conversations.conversationListLogic.mon, copy.phone.conversations.conversationListLogic.tue, copy.phone.conversations.conversationListLogic.wed, copy.phone.conversations.conversationListLogic.thu, copy.phone.conversations.conversationListLogic.fri, copy.phone.conversations.conversationListLogic.sat] as const;
const MONTHS = [copy.phone.conversations.conversationListLogic.jan, copy.phone.conversations.conversationListLogic.feb, copy.phone.conversations.conversationListLogic.mar, copy.phone.conversations.conversationListLogic.apr, copy.phone.conversations.conversationListLogic.may, copy.phone.conversations.conversationListLogic.jun, copy.phone.conversations.conversationListLogic.jul, copy.phone.conversations.conversationListLogic.aug, copy.phone.conversations.conversationListLogic.sep, copy.phone.conversations.conversationListLogic.oct, copy.phone.conversations.conversationListLogic.nov, copy.phone.conversations.conversationListLogic.dec] as const;

/**
 * When a settled chat last moved, bare: "now", "2m", "3h", then the weekday
 * for this week ("Sat") and the date beyond it ("12 Sep"). No "ago": the seat
 * is a time, like a mail list's, and the word would push the title.
 */
export function formatChatSettledAt(at: number, now: number): string {
  if (!Number.isFinite(at)) return "";
  const diff = Math.max(0, now - at);
  if (diff < 60_000) return "now";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const date = new Date(at);
  if (diff < 6 * CHAT_EARLIER_AFTER_MS) return WEEKDAYS[date.getDay()];
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/**
 * Recent first, then "Earlier" for chats last written in more than a day ago,
 * each in the order the person last messaged them (`chatRecencyAt`), newest
 * first. A state tints a row and never moves it: a chat that starts waiting on
 * you or finishes a turn stays where it was, as it does in the desktop's
 * sidebar: chats stay put, ordered by when you last sent them a message. Working and waiting chats never
 * go under Earlier, however long ago they were written in: they are not at
 * rest, and a chat asking for something stays in view.
 */
export function chatSections(
  rows: readonly ChatListRow[],
  now: number,
): { recent: ChatListRow[]; earlier: ChatListRow[] } {
  const recent: ChatListRow[] = [];
  const earlier: ChatListRow[] = [];
  for (const row of rows) {
    const live = LIVE_PHASES.has(row.thread.phase) || chatWorksInBackground(row.thread);
    if (!live && now - chatRecencyAt(row) > CHAT_EARLIER_AFTER_MS) earlier.push(row);
    else recent.push(row);
  }
  // Array.prototype.sort is stable: chats on the same instant keep the order
  // the desktop listed them in.
  const newest = (a: ChatListRow, b: ChatListRow) => chatRecencyAt(b) - chatRecencyAt(a);
  recent.sort(newest);
  earlier.sort(newest);
  return { recent, earlier };
}

// The Date grouping, as the desktop sidebar's By date list cuts its stream:
// by when the person last sent each chat a message, so today's work stands
// apart from yesterday's and from what has gone quiet. Days are the person's
// own calendar days, in local time: a chat written to at 23:50 is
// yesterday's at 00:10. The week and month sections are the seven and thirty
// days before today, not calendar weeks and months, so a chat from last Sunday
// reads the same on a Monday as on a Saturday.

export type ChatDateSection = "today" | "yesterday" | "week" | "month" | "older";

/** The headings, newest section first. */
export const CHAT_DATE_SECTION_LABEL: Record<ChatDateSection, string> = {
  today: copy.phone.conversations.conversationListLogic.today,
  yesterday: copy.phone.conversations.conversationListLogic.yesterday,
  week: copy.phone.conversations.conversationListLogic.previous7Days,
  month: copy.phone.conversations.conversationListLogic.previous30Days,
  older: copy.phone.conversations.conversationListLogic.older,
};

/** The start of the local day `daysBack` days before the one `now` falls in. */
function localDayStart(now: number, daysBack: number): number {
  const day = new Date(now);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - daysBack).getTime();
}

/**
 * Which section a chat last written to at `at` sits in. A stamp after `now`
 * (a desktop's clock a little ahead of the phone's) is today's; a chat with no
 * stamp is the oldest there is.
 */
export function chatDateSectionOf(at: number, now: number): ChatDateSection {
  if (!(at > 0)) return "older";
  if (at >= localDayStart(now, 0)) return "today";
  if (at >= localDayStart(now, 1)) return "yesterday";
  if (at >= localDayStart(now, 7)) return "week";
  if (at >= localDayStart(now, 30)) return "month";
  return "older";
}

/** One date section's heading and its chats. */
export interface ChatDateGroup {
  section: ChatDateSection;
  title: string;
  rows: ChatListRow[];
}

/**
 * `rows` in the order given, cut into their date sections by `chatRecencyAt`,
 * newest section first. Nothing is reordered: the caller hands over the list
 * newest message first, and a section is a run of it under a heading. A
 * section with no chat in it is left out. Unlike "Earlier", a working or
 * waiting chat sits where its last message puts it: a state tints a row and
 * never moves it.
 */
export function chatDateSections(rows: readonly ChatListRow[], now: number): ChatDateGroup[] {
  const bySection = new Map<ChatDateSection, ChatListRow[]>();
  for (const row of rows) {
    const section = chatDateSectionOf(chatRecencyAt(row), now);
    const listed = bySection.get(section);
    if (listed) listed.push(row);
    else bySection.set(section, [row]);
  }
  return (Object.keys(CHAT_DATE_SECTION_LABEL) as ChatDateSection[]).flatMap((section) => {
    const listed = bySection.get(section);
    return listed ? [{ section, title: CHAT_DATE_SECTION_LABEL[section], rows: listed }] : [];
  });
}

/** Every word typed, in any order. Search covers what the row shows: the title that it goes by, the chat's title summary, the agent, the project, the machine and the CLI. */
export function matchesChatSearch(row: ChatListRow, query: string): boolean {
  return everyWordIn(
    [row.thread.agentTitle, row.thread.chatTitle, row.workspaceTitle, row.thread.title, row.projectName, row.desktopName, chatCliMark(row.thread).label],
    query,
  );
}

/**
 * Where a chat link (`parseChatLink`) leads among the chats listed from every
 * paired desktop. A link names the environment that holds its chat, so only
 * that desktop's chat is a candidate; while no paired desktop has said that it
 * is that environment, any desktop that has not said which it is may be it. A
 * link that names no environment is looked for on every desktop. One
 * candidate is opened, several are offered, none is said. A desktop reached by
 * two pairings is one environment and one candidate. On a desktop, the link's
 * agent's chat where the workspace has it, else the workspace's chat last
 * written in, as the desktop opens the chat as it was left when the agent is
 * not there.
 */
export type ChatLinkTarget =
  | { kind: "none" }
  | { kind: "one"; row: ChatListRow }
  | { kind: "several"; rows: ChatListRow[] };

export function resolveChatLink(link: ChatLink, rows: readonly ChatListRow[]): ChatLinkTarget {
  const wanted = link.environmentId;
  const known = wanted !== null && rows.some((row) => row.environmentId === wanted);
  const candidate = (row: ChatListRow) =>
    wanted === null || row.environmentId === wanted || (!known && row.environmentId === undefined);
  const byEnvironment = new Map<string, ChatListRow>();
  for (const row of rows) {
    if (row.thread.workspaceId !== link.chatId || !candidate(row)) continue;
    const key = row.environmentId ? `environment:${row.environmentId}` : `device:${row.deviceId}`;
    const held = byEnvironment.get(key);
    const better =
      !held ||
      (link.agentId !== null && row.thread.agentId === link.agentId && held.thread.agentId !== link.agentId) ||
      ((link.agentId === null || held.thread.agentId !== link.agentId) && chatRecencyAt(row) > chatRecencyAt(held));
    if (better) byEnvironment.set(key, row);
  }
  const found = [...byEnvironment.values()];
  if (found.length === 0) return { kind: "none" };
  if (found.length === 1) return { kind: "one", row: found[0] };
  return { kind: "several", rows: found };
}

/**
 * The stack once a chat takes the top screen's place: a chat link's, or the
 * chat on screen when the person goes on to another. Back from it returns to
 * what was under that screen, and to the list when nothing was, as on a link
 * that started the app.
 */
export function routesInPlaceOfTop<R extends { name: string }, C, H>(routes: readonly R[], chat: C, home: H): (R | C | H)[] {
  const below = routes.slice(0, -1);
  return [...(below.length ? below : [home]), chat];
}

/**
 * The key a chat's "opened" moment is kept under in the device notes. The
 * device keeps two desktops' chats apart, since an agent id is only unique
 * within the desktop that made it.
 */
export function chatOpenedKey(deviceId: string, agentId: string): string {
  return `chat:${deviceId}:${agentId}`;
}

/**
 * Whether this pairing may read the desktop's projects (`workspace.list`,
 * `cli.runtime.list`).
 */
export function canReadWorkspaces(session: Pick<MobileSession, "status" | "tailnetScopes">): boolean {
  if (session.status === "revoked") return false;
  return pairingMay(session, "workspace:read");
}

/**
 * Whether New may start a chat on this desktop: its Studio lets this pairing
 * drive chats, and the pairing may read the projects step one lists.
 */
export function canStartChats(session: MobileSession, offers: Pick<PhoneChatOffers, "operate">): boolean {
  return offers.operate && canReadWorkspaces(session);
}

/**
 * Whether New may offer a chat on this desktop, and if not, the one line that
 * says why, from what its Studio said in its welcome and the grant it holds
 * there. Before the desktop has said anything, nothing is refused: the create
 * itself says what went wrong.
 */
export type ChatLaunchAvailability = { available: true } | { available: false; reason: string };

export function chatLaunchAvailability(
  offers: Pick<PhoneChatOffers, "said" | "follow" | "operate"> | null,
  input: { machineName: string },
): ChatLaunchAvailability {
  const machine = input.machineName.trim();
  if (!offers?.said) return { available: true };
  if (!offers.follow)
    return { available: false, reason: copy.phone.conversations.conversationListLogic.thisPhoneMayNotUse(machine) };
  if (!offers.operate)
    return {
      available: false,
      reason: copy.phone.conversations.conversationListLogic.thisPhoneMayReadChats(machine),
    };
  return { available: true };
}

// ── A desktop's chats as a last-known list ──────────────────────────────────
//
// A desktop whose list cannot be read keeps the chats it last listed, and the
// list says so: which desktop, why (it no longer takes this phone, or it is
// not answering), and how old its chats here are. Its rows used to vanish
// behind one "unavailable, check the tailnet" line, which was also the wrong
// advice for a pairing the desktop had dropped.

/**
 * Why a desktop's chats are a last-known list. The `update-` kinds are a
 * desktop that speaks another version of the protocol than this app, by the
 * side that is behind: it answered, so it is never said to be out of reach.
 */
export type ChatListStaleKind = "signed-out" | "not-answering" | "update-desktop" | "update-phone" | "update-either";

/** Whether the desktop refused this phone, for its pairing or its version, rather than did not answer. */
export const chatListRefused = (kind: ChatListStaleKind | null): boolean => kind !== null && kind !== "not-answering";

/** Whether one side has to be updated before the desktop's chats can be read. */
export const chatListNeedsUpdate = (kind: ChatListStaleKind | null): boolean =>
  chatListRefused(kind) && kind !== "signed-out";

/** A desktop whose newest list read failed, and since when its chats here date. */
export interface ChatListStale {
  deviceId: string;
  desktopName: string;
  kind: ChatListStaleKind;
  /** When its chats were last listed here; null when they never have been. */
  since: number | null;
}

/** The codes a desktop refuses a pairing with: it no longer takes this phone. */
const SIGNED_OUT_CODES = new Set(["unauthorized", "revoked", "peer_mismatch"]);

/**
 * Refusals that are the answer about the chats rather than a failure to read
 * them, as the desktop app reads them: a pairing that may not read them, or a
 * desktop that does not serve them, lists none, and that list is current.
 */
const ANSWERED_CODES = new Set([
  "conversations_unsupported",
  "scope_required",
  "owner_required",
  "forbidden",
  "outdated",
  "unknown_method",
]);

/**
 * What a failed list read means: null for a refusal that is itself the answer
 * (the desktop lists none), else whether it refused this phone, and for what,
 * or did not answer.
 */
export function chatListFailureKind(error: unknown): ChatListStaleKind | null {
  const code = error && typeof error === "object" && "code" in error ? (error as { code?: unknown }).code : null;
  if (typeof code === "string" && ANSWERED_CODES.has(code)) return null;
  if (code === "unsupported_protocol_version") {
    const { kind } = presentStudioFailure(error);
    return kind === "server-outdated" ? "update-desktop" : kind === "client-outdated" ? "update-phone" : "update-either";
  }
  return typeof code === "string" && SIGNED_OUT_CODES.has(code) ? "signed-out" : "not-answering";
}

/**
 * A row from a last-known list, drawn as claiming no live work: a turn that
 * was running when the desktop stopped answering would otherwise wear
 * "Working" and its clock for as long as the desktop stays away, and keep the
 * list polling every few seconds a desktop that cannot answer.
 */
export function lastKnownChatRow(row: ChatListRow): ChatListRow {
  const { phase, backgroundWork } = row.thread;
  const live = LIVE_PHASES.has(phase);
  if (!live && !backgroundWork) return row;
  return { ...row, thread: { ...row.thread, phase: live ? "idle" : phase, backgroundWork: undefined } };
}

/**
 * The line the list says for one desktop whose chats are last-known: why, and
 * how old the chats kept for it are. With none kept (`since` null, as on a
 * launch whose first read failed) it says only why.
 */
export function chatListStaleWords(stale: ChatListStale, now: number): string {
  const words = copy.phone.conversations.chatListStale;
  const name = stale.desktopName.trim() || words.thisDesktop;
  const lead = {
    "signed-out": words.signedOut,
    "not-answering": words.notAnswering,
    "update-desktop": words.updateDesktop,
    "update-phone": words.updatePhone,
    "update-either": words.updateEither,
  }[stale.kind](name);
  if (stale.since === null) return lead;
  return `${lead} ${words.chatsFrom(formatTimestamp(new Date(stale.since).toISOString(), now))}`;
}

/**
 * What to update, where that is why this desktop can't be read, else null. The
 * chat list asks every desktop, so it knows, and a screen that got no answer
 * of its own says this rather than that the desktop is out of reach.
 */
export function chatListUpdateLine(stale: readonly ChatListStale[], deviceId: string): string | null {
  const entry = stale.find((each) => each.deviceId === deviceId && chatListNeedsUpdate(each.kind));
  return entry ? chatListStaleWords({ ...entry, since: null }, 0) : null;
}

/** How often the list in front re-reads while nothing works. */
export const CHAT_LIST_SLOW_POLL_MS = 3 * 60_000;
/**
 * How long the list waits after a desktop says that it changed before it
 * reads. The desktop already folds a burst over a quarter of a second, but a
 * turn that ends moves the list several times in a row, and those are one read.
 */
export const CHAT_LIST_CHANGE_SETTLE_MS = 1_000;

/**
 * The list's reads while it is in front: one read for each burst of changes
 * that the desktops say (`changed`), and a safety-net read once `safetyMs()`
 * passes with no read at all, for a desktop that does not say, or a change that
 * this phone did not hear.
 *
 * Changes that come close together are one read, after `settleMs`. A read is
 * never started while another of these is out: a change heard meanwhile is
 * read once more when it lands. Every read restarts the safety net's wait,
 * and `safetyMs` is asked afresh each time, so the list can change how long
 * it waits without starting again.
 */
export function createChatListFollow(input: {
  read: () => Promise<void>;
  safetyMs: () => number;
  settleMs?: number;
}): { changed: () => void; stop: () => void } {
  const settleMs = input.settleMs ?? CHAT_LIST_CHANGE_SETTLE_MS;
  let settle: ReturnType<typeof setTimeout> | null = null;
  let safety: ReturnType<typeof setTimeout> | null = null;
  let reading = false;
  let again = false;
  let stopped = false;
  const clear = () => {
    if (settle) clearTimeout(settle);
    if (safety) clearTimeout(safety);
    settle = null;
    safety = null;
  };
  const armSafety = () => {
    safety = setTimeout(run, input.safetyMs());
  };
  const armSettle = () => {
    settle = setTimeout(run, settleMs);
  };
  function run(): void {
    clear();
    reading = true;
    void input
      .read()
      .catch(() => undefined)
      .finally(() => {
        reading = false;
        if (stopped) return;
        if (again) {
          again = false;
          armSettle();
        } else armSafety();
      });
  }
  armSafety();
  return {
    changed() {
      if (stopped) return;
      if (reading) again = true;
      else if (!settle) armSettle();
    },
    stop() {
      stopped = true;
      clear();
    },
  };
}
/** The longest a desktop that keeps failing waits between polled reads. */
export const CHAT_LIST_SLOW_POLL_MAX_MS = 30 * 60_000;

/** How long after a failed read a poll asks that desktop again: doubled for each failure in a row. */
export function chatListSlowPollMs(failures: number): number {
  if (failures <= 0) return CHAT_LIST_SLOW_POLL_MS;
  return Math.min(CHAT_LIST_SLOW_POLL_MS * 2 ** failures, CHAT_LIST_SLOW_POLL_MAX_MS);
}

/** One desktop's list reads: when it was last asked, how many in a row failed, and when the first of those was asked. */
export type ChatListReadHistory = { askedAt: number; failures: number; failingSince: number | null };

/** The history after a read asked at `askedAt`. */
export function chatListReadHistoryAfter(
  before: ChatListReadHistory | undefined,
  read: { askedAt: number; failed: boolean },
): ChatListReadHistory {
  if (!read.failed) return { askedAt: read.askedAt, failures: 0, failingSince: null };
  return {
    askedAt: read.askedAt,
    failures: (before?.failures ?? 0) + 1,
    failingSince: before?.failingSince ?? read.askedAt,
  };
}

/**
 * How long a desktop that listed its chats may leave reads unanswered before
 * its chats leave the list. One that is busy for a moment, or a connection
 * that blips, is asked again meanwhile, and the person sees nothing of it.
 */
export const CHAT_LIST_QUIET_MS = 2 * 60_000;
/** How soon a desktop is asked again in that time. */
export const CHAT_LIST_RETRY_MS = 10_000;

/** Whether a desktop's unanswered reads are still too recent to act on. */
export function chatListFailingQuietly(history: ChatListReadHistory | undefined, now: number): boolean {
  return history?.failingSince != null && now - history.failingSince < CHAT_LIST_QUIET_MS;
}

/**
 * Whether a poll asks this desktop now. One that answered last time is asked
 * on every poll. One that has just stopped answering is asked again within
 * seconds, and one that keeps failing waits out its own backoff, so a quiet
 * desktop does not slow the others and is not asked every few seconds while
 * another desktop's chat works. A person's own asking (focus, foreground,
 * pull to refresh) asks every desktop.
 */
export function chatListPollDue(history: ChatListReadHistory | undefined, now: number): boolean {
  if (!history || history.failures <= 0) return true;
  // The last quick ask falls just after the quiet time, and settles what the list shows.
  const quickly = history.failingSince !== null && history.askedAt - history.failingSince < CHAT_LIST_QUIET_MS;
  return now - history.askedAt >= (quickly ? CHAT_LIST_RETRY_MS : chatListSlowPollMs(history.failures));
}

/** How long a desktop's chat list may take before the read lands without it, as not answering. */
export const CHAT_LIST_READ_TIMEOUT_MS = 20_000;

/**
 * A list read held to a bound: the read's own answer, or, once the bound
 * passes, a `timeout` failure (`chatListFailureKind`: not answering). The
 * request itself is not cancelled; the list just stops waiting for it.
 */
export function chatListWithin<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(new Error(copy.phone.conversations.chatListStale.didNotAnswer), { code: "timeout" })),
      ms,
    );
  });
  return Promise.race([work, bound]).finally(() => clearTimeout(timer));
}
