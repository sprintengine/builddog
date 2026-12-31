import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Linking } from "react-native";

import type { SaidPlace } from "./chatSaidSearch";
import { createChatLifecycleApi, type ChatChange, type ChatLifecycleApi } from "../../api/chatLifecycle";
import { chatOffersNow, useChatOffersOf, type PhoneChatOffers } from "../../api/chatOffers";
import { createDesktopConversationsApi, watchDesktopChatList, type ConversationApi } from "../../api/desktopConversations";
import { createTailnetWorkspacesApi, type DesktopWorkspace, type WorkspacesApi } from "../../api/tailnetWorkspaces";
import { createProjectsApi, type NewProject, type ProjectChanges, type ProjectsApi } from "../../api/projects";
import type { ApiResult, MobileSession } from "../../api/types";
import { useToast } from "../../components/Toast";
import type { SavedChatList, SavedProjects } from "../../storage/savedChatList";
import type { DeviceNotesStore } from "../../storage/sessionStore";
import {
  beginSettle,
  confirmSettle,
  failSettle,
  listedVisitRewind,
  settlesAfterRead,
  visitRewindApplies,
  visitStampDue,
  withoutSettling,
  withVisitRewind,
  type PendingSettles,
  type VisitRewind,
  type VisitTrigger,
} from "./chatLifecycleLogic";
import {
  buildChatRows,
  canReadWorkspaces,
  canStartChats,
  chatOpenedKey,
  chatRowTitle,
  CHAT_LIST_READ_TIMEOUT_MS,
  chatListFailureKind,
  chatListNeedsUpdate,
  chatListRefused,
  CHAT_LIST_RETRY_MS,
  chatListFailingQuietly,
  chatListPollDue,
  chatListReadHistoryAfter,
  type ChatListReadHistory,
  chatListWithin,
  chatWorkspaceKey,
  lastKnownChatRow,
  type ChatListRow,
  type ChatListStale,
} from "./conversationListLogic";
import type { ChatGrouping, ChatLineDetail, ChatRowStyle } from "./chatGrouping";
import { keepUnchanged } from "./keepUnchanged";
import type { FollowUpBehavior } from "./followUp";
import { createRecentRead } from "./recentRead";
import {
  beginSnooze,
  chatRowSeen,
  confirmSnooze,
  failSnooze,
  isChatSnoozed,
  snoozesAfterRead,
  snoozeWakeWords,
  withPendingSnoozes,
  type PendingSnoozes,
} from "./snoozeLogic";
import { heldForEachCall, studioTargetOf } from "../../api/desktopStudio";
import { SessionDataContext } from "../../navigation/SessionDataProvider";
import { chatMachinesOf, type ChatMachine } from "../doors/machineDoors";
import { chatListIdOf, containerChatRows, desktopIdOf } from "./containerChats";
import { chatHostMark, desktopMachineMark } from "./chatMarks";
import { machineChatSessionsOf, machineChatThreads, machineHost } from "./machineChats";
import { orderedProjects, projectKey, withProjectThreads, type PhoneProject } from "../projects/phoneProjects";
import {
  keepChatHere,
  moveChatToMachine,
  transferNotice,
  transferProject,
  type TransferChat,
  type TransferMachine,
  type TransferPlace,
} from "./chatTransfer";
import type { ChatTransferResult } from "../../../../packages/client-runtime/src/public";
import type { ConversationTransfer } from "../../../../packages/conversation-protocol/src/public";
import { chatLinkFor, type StudioProject, type StudioProjectChoices, type StudioProjectRoutine } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";

/** One paired desktop whose projects this phone may read. */
interface ChatDesktop {
  deviceId: string;
  name: string;
  /** Whether New may start a chat here: it streams chats and this phone may operate them. */
  canStart: boolean;
  /** Where else New may start a chat here than in one of its projects; see `PhoneChatOffers`. */
  startsIn: { noProject: boolean; folder: boolean; newProject: boolean; gitClone: boolean };
  /** What Import from Git may do here beside cloning a pasted URL; see `PhoneChatOffers`. */
  gitImport: { listRepositories: boolean; signIn: boolean };
  /** How the desktop draws itself as a machine, when its identity says; see `desktopMachineMark`. */
  machineMark: { kind: string; color: string } | null;
}

/**
 * What the chat surfaces share: the chats across every paired desktop, when
 * this phone last opened each, and the per-desktop reads New and the chat's
 * project pill need.
 *
 * The list lives here rather than on the list screen because the bell reads it
 * too: its dot and its screen are built from the same rows the list draws, so
 * the two can never disagree about what is waiting.
 *
 * It holds every paired desktop rather than only the active one: the list is
 * one flat list across machines, with the machine as a pill on the row. The
 * active desktop still decides whose SNAPSHOT the app reads; that is the data
 * provider's business, not this one's.
 */
export interface ChatsValue {
  /** Paired desktops whose projects this phone may read, the active one first. */
  desktops: ChatDesktop[];
  /** Whether New has anywhere to start a chat. */
  canStart: boolean;
  /** How many paired desktops stream chats at all; none means the list explains why rather than listing. */
  streamingDesktops: number;
  /** The workspace and CLI reads for one desktop, or null when this phone may not make them there. */
  apiFor: (deviceId: string) => WorkspacesApi | null;
  /**
   * The conversation API the provider was handed in place of each desktop's
   * own, or null (always, in the app). The screenshot harness's fake desktop
   * is one: a chat opened from its list has to read that desktop's chat, not
   * try to reach a real one.
   */
  conversationsApiOverride: ConversationApi | null;
  /** What the harness's fake desktop offers in its chats, in place of a welcome; null in the app. */
  offersOverride: PhoneChatOffers | null;
  /**
   * One desktop's workspace list as the chat list last read it, when that
   * was in the last minute, else read now; null where it may not be read.
   */
  recentWorkspaces: (deviceId: string) => Promise<ApiResult<DesktopWorkspace[]>> | null;
  /**
   * Every desktop's chats, as listed, less any this phone is settling; the
   * list screen orders and groups them.
   */
  chats: ChatListRow[];
  /** The person's projects on every server whose chats are listed, in the person's order. */
  projects: PhoneProject[];
  /** The servers on which this phone may make a project: the desktops first, then their machines. */
  projectPlaces: ProjectPlace[];
  /** Makes a project on one of them. */
  createProject: (deviceId: string, choices: NewProject) => Promise<ApiResult<PhoneProject>>;
  updateProject: (project: PhoneProject, choices: ProjectChanges) => Promise<ApiResult<PhoneProject>>;
  /** Reads a project's picture from its server. Rejects when it can't be read. */
  projectPicture: (project: { deviceId: string; id: string; picture: string }) => Promise<string>;
  /** Deletes a project with its chat and that chat's agents. Its repositories stay. */
  deleteProject: (project: PhoneProject) => Promise<ApiResult<unknown>>;
  pauseProjectRoutine: (project: PhoneProject, routineId: string, paused: boolean) => Promise<ApiResult<unknown>>;
  deleteProjectRoutine: (project: PhoneProject, routineId: string) => Promise<ApiResult<unknown>>;
  /** The desktops whose list did not answer on the last read, or that refused this phone's pairing. */
  failures: string[];
  /**
   * The desktops that no longer accept this phone or speak another version
   * than it, each since when: their chats stay in `chats` as they were last
   * listed, beside the way to pair again or the side to update. A desktop that only did not answer is not here, and its chats are
   * not in `chats` until it answers again.
   */
  stale: ChatListStale[];
  /**
   * Read the chats of the desktops due a read: every one that answered last
   * time, and one that keeps failing once its own backoff has passed
   * (`chatListPollDue`). What the list's polls call.
   */
  poll: () => Promise<void>;
  /**
   * A poll for a change that a desktop has just said. It never joins a read
   * that is already out, which may have set out before the change: it waits
   * for that read to land and then polls.
   */
  pollAfterChange: () => Promise<void>;
  /**
   * Hear each paired desktop say that its chat list changed, or its
   * connection come back, while the returned stop is not called
   * (`watchDesktopChatList`). The list reads again when it hears; this only
   * listens.
   */
  followChanges: (onChanged: () => void) => () => void;
  /** False until the first read has answered. */
  loaded: boolean;
  /** Read every desktop's chats and workspaces afresh: start, pairings, pull to refresh. */
  refresh: () => Promise<void>;
  /**
   * Read every desktop's chats afresh, and its workspaces only when the
   * chats name one the last minute's read did not: the list coming back into
   * view.
   */
  revalidate: () => Promise<void>;
  /** When this phone last opened each chat, by `chatOpenedKey`; the other half of "finished while you were away". */
  openedAt: Record<string, number>;
  markChatOpened: (key: string) => void;
  /**
   * Settles the chat's workspace on its desktop. The row leaves the list at
   * once; a refusal brings it back and says why in a toast. Answers whether
   * the desktop settled it. Only for a row that is `settleable`. A settle
   * the desktop took says so in a short toast that offers Undo, which brings
   * the chat back on every device.
   */
  settleChat: (row: ChatListRow) => Promise<boolean>;
  /**
   * Snoozes the chat on its desktop until `until`, or wakes it now with
   * null (`conversation.snooze`). The row moves to or from the Snoozed shelf
   * at once; a refusal moves it back and says why in a toast. A snooze the
   * desktop took says so in a short toast that offers Undo, which puts the
   * chat back as it was. Only for a row that is `snoozable`.
   */
  snoozeChat: (row: ChatListRow, until: number | null) => Promise<boolean>;
  /**
   * Marks the chat unread on its desktop (`conversation.mark_unread`): its
   * visit clock goes back to just before its latest finish, on every device.
   * The row shows it the moment the desktop answers; a refusal says why in a
   * toast. Answers whether the desktop marked it. Only for a row that
   * `markUnreadOffered`. Looking at the chat is what reads it, so a chat
   * marked from its own screen is marked as the person leaves it: nothing
   * stamps it seen until it is next opened.
   */
  markUnreadChat: (row: ChatListRow) => Promise<boolean>;
  /**
   * Moves the chat to another of its desktop's projects (`conversation.move`),
   * by that project's folder there: its agent works there from the next turn,
   * and the list files it under that project once read again. A refusal (an
   * agent at work, a chat in a worktree) says why in a toast. Only for a row
   * that is `movable`.
   */
  moveChat: (row: ChatListRow, project: { folderPath: string; projectName: string }) => Promise<boolean>;
  /**
   * The machines that a chat can continue on: the servers this phone lists
   * chats from that have the chat's repository, read now.
   */
  transferMachines: (chat: { deviceId: string; workspaceId: string }) => Promise<TransferMachine[]>;
  /** Moves the chat with its work to another machine. A toast says how it ended and opens it there. */
  transferChat: (chat: TransferChat, machine: TransferMachine) => Promise<void>;
  /** Goes on with a move that did not finish. */
  resumeTransfer: (chat: TransferChat, transfer: ConversationTransfer) => Promise<void>;
  /** Gives the chat back to its machine after a move that did not finish, unless the other machine has it. */
  keepTransferredChat: (chat: TransferChat, transfer: ConversationTransfer) => Promise<void>;
  /** What this phone calls the machine of an environment; null for one whose chats it does not list. */
  transferPlaceName: (to: { environmentId: string }) => string | null;
  /** Why nothing runs at a set time on a chat's server (its policy), in words, or null when it may. */
  schedulesOff: (deviceId: string) => string | null;
  /**
   * Stars the chat, picks its highlight colour, switches its Auto-settle or
   * Auto compact, or renames it on its desktop, as the desktop's row menu
   * does. Every device lists the change once read again. A refusal says why
   * in a toast. Only for a row that is `settleable`.
   */
  changeChat: (row: ChatListRow, change: ChatChange) => Promise<boolean>;
  /** The machines whose chats can be searched for what was said in them: each that has said it can, since the app started. */
  saidPlaces: readonly SaidPlace[];
  /**
   * Tells the chat's desktop the chat is on screen, when a stamp is due
   * (`visitStampDue`): `turnEndedAt` is when this phone last saw a turn end
   * in it, if it has. Silent: a stamp that fails is logged and nothing else.
   * Nothing is sent to a desktop that does not advertise `conversation-lifecycle`.
   */
  visitChat: (chat: { deviceId: string; workspaceId: string }, trigger: VisitTrigger, turnEndedAt?: number | null) => void;
  /**
   * How Home groups its chats: newest first (Recent), under their projects,
   * by the day they were last written in, or under the desktop or machine
   * each runs on, as the desktop sidebar's views do. A setting, not a control
   * on the list: Recent unless chosen in Settings.
   */
  chatGrouping: ChatGrouping;
  setChatGrouping: (grouping: ChatGrouping) => void;
  /** Whether each chat on Home takes two lines (the default) or one. */
  chatRowStyle: ChatRowStyle;
  setChatRowStyle: (style: ChatRowStyle) => void;
  /** What a one-line row shows before its title: nothing, its project (the default), its connection, or both. */
  chatLineDetail: ChatLineDetail;
  setChatLineDetail: (detail: ChatLineDetail) => void;
  /**
   * What a message sent while an agent works does by default: wait for the
   * turn to end, or go into it now. A long press on the send does the other.
   */
  followUpBehavior: FollowUpBehavior;
  setFollowUpBehavior: (behavior: FollowUpBehavior) => void;
}

/** A server that can keep a project. */
export type ProjectPlace = Pick<PhoneProject, "deviceId" | "machineName" | "machineMark"> & {
  /** Its folders may be walked here for one that no chat names. */
  folders: boolean;
};

// Exported for the screenshot harness (src/__verify__), which lays a fixture
// row over the list for one screen. Nothing in the app reads it directly.
export const ChatsContext = createContext<ChatsValue | null>(null);

/** How long a settle's or a snooze's Undo stays on offer: long enough to reach, short enough not to linger. */
const UNDO_TOAST_MS = 5_000;

/** A choice made in Settings and kept on this phone: `start` until the store has been read. */
function useKeptChoice<T>(
  start: T,
  store: DeviceNotesStore | null | undefined,
  read: (store: DeviceNotesStore) => Promise<T>,
  save: (store: DeviceNotesStore, choice: T) => Promise<unknown>,
): [T, (choice: T) => void] {
  const [choice, setChoice] = useState(start);
  // The two are the same at every render, so the first are held.
  const [kept] = useState({ read, save });
  useEffect(() => {
    if (!store) return;
    let live = true;
    void kept.read(store).then((stored) => {
      if (live) setChoice(() => stored);
    });
    return () => {
      live = false;
    };
  }, [store, kept]);
  const choose = useCallback(
    (next: T) => {
      setChoice(() => next);
      if (store) void kept.save(store, next);
    },
    [store, kept],
  );
  return [choice, choose];
}

/** A server as a project's row and the project maker name it. */
const projectPlaceOf = (session: MobileSession, machine: ChatMachine | null): Omit<ProjectPlace, "folders"> => ({
  deviceId: session.deviceId,
  machineName: machine?.name ?? session.desktopName,
  machineMark: machine
    ? chatHostMark(machineHost(machine))
    : desktopMachineMark({ deviceId: session.deviceId, name: session.desktopName, machineMark: session.machineMark }),
});

const chatKey = (row: ChatListRow) => JSON.stringify([row.deviceId, row.thread.workspaceId, row.thread.agentId]);

export function ChatsProvider({
  sessions,
  activeDeviceId,
  notesStore,
  savedChats,
  savedProjects,
  children,
  workspacesApiOverride,
  conversationsApiOverride,
  lifecycleApiOverride,
  offersOverride,
  projectsApiOverride,
}: {
  sessions: MobileSession[];
  /** Which desktop the rest of the app is pointed at; it leads the desktop list. */
  activeDeviceId?: string | null;
  notesStore?: DeviceNotesStore | null;
  /** Where the list is kept between launches; none for the screenshot harness. */
  savedChats?: SavedChatList | null;
  /** The same for the projects above the list. */
  savedProjects?: SavedProjects | null;
  children: ReactNode;
  /** The screenshot harness supplies fake gateways; the app never passes these. */
  workspacesApiOverride?: WorkspacesApi | null;
  conversationsApiOverride?: ConversationApi | null;
  lifecycleApiOverride?: ChatLifecycleApi | null;
  offersOverride?: PhoneChatOffers | null;
  projectsApiOverride?: ((deviceId: string) => ProjectsApi) | null;
}) {
  const toast = useToast();
  // What each desktop's chats offer here, from its Studio's latest welcome.
  const offersOf = useChatOffersOf(sessions, offersOverride);
  // Read through a ref: outside a provider the hook hands back a new object
  // every render, and the callbacks below should not churn with it.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const sayRefused = useCallback((title: string, answer: { message?: string } | null) => {
    toastRef.current.show({
      title,
      message: answer?.message ?? copy.phone.conversations.chatsContext.theDesktopDidNotAnswer,
      tone: "error",
    });
  }, []);
  // Workspace reads need `workspace:read` and nothing else. A pairing without
  // the chat lane still gets them, so the list can name its projects the day
  // its Studio updates.
  const workspaceClients = useMemo(() => {
    const ordered = sessions
      .filter(canReadWorkspaces)
      // The active desktop leads, so a one-desktop phone and a four-desktop
      // phone agree about which desktop an empty state names.
      .sort((a, b) => Number(b.deviceId === activeDeviceId) - Number(a.deviceId === activeDeviceId));
    return ordered.map((session) => ({
      desktop: {
        deviceId: session.deviceId,
        name: session.desktopName,
        canStart: canStartChats(session, offersOf(session)),
        startsIn: {
          noProject: offersOf(session).noProjectChats,
          folder: offersOf(session).folderChats,
          newProject: offersOf(session).newProjects,
          gitClone: offersOf(session).gitClones,
        },
        gitImport: {
          listRepositories: offersOf(session).repositoryLists,
          signIn: offersOf(session).githubSignIn,
        },
        machineMark: session.machineMark ?? null,
      },
      api: workspacesApiOverride ?? createTailnetWorkspacesApi(studioTargetOf(session)),
    }));
  }, [activeDeviceId, sessions, workspacesApiOverride, offersOf]);

  // The WSL distributions, SSH machines and containers made by hand of each
  // of the owner's paired desktops, from the shared list of places
  // (`chatMachinesOf`). Kept as a key, so that a pass over the places that
  // found the same machines does not read every chat again.
  const sessionData = useContext(SessionDataContext);
  const sharedPlaces = sessionData?.sharedPlaces ?? null;
  const desktopAnswered = useRef(sessionData?.desktopAnswered);
  desktopAnswered.current = sessionData?.desktopAnswered;
  const placesKnown = useRef(false);
  placesKnown.current = sharedPlaces !== null;
  const machinesKey = useMemo(
    () =>
      JSON.stringify(
        conversationsApiOverride
          ? []
          : sessions
              .filter((session) => session.status !== "revoked")
              .map((session) => [session.deviceId, chatMachinesOf(sharedPlaces, session)] as const),
      ),
    [conversationsApiOverride, sessions, sharedPlaces],
  );

  // Every paired desktop's chats are asked for, and every one of its
  // machines' chats, each from the machine's own server (machineChats.ts);
  // what each offers is what its Studio said in its latest welcome and the
  // grant this pairing holds there, read when its list comes back.
  const chatClients = useMemo(() => {
    const desktops = sessions.filter((session) => session.status !== "revoked");
    const machines = new Map(JSON.parse(machinesKey) as [string, ChatMachine[]][]);
    return [
      ...desktops.map((session) => ({
        session,
        machine: null,
        api: conversationsApiOverride ?? createDesktopConversationsApi(studioTargetOf(session)),
        // Settle, visit, Mark unread, Snooze and Wake now, on the desktop's
        // Studio, where the desktop keeps its chats' rest.
        lifecycle: lifecycleApiOverride ?? createChatLifecycleApi(studioTargetOf(session)),
        projects: projectsApiOverride?.(session.deviceId) ?? createProjectsApi(studioTargetOf(session)),
        workspaces: null,
      })),
      // The desktop carries a machine's connection only while something
      // holds it, so every call to a machine holds it for as long as it takes.
      ...desktops.flatMap((desktop) =>
        machineChatSessionsOf(desktop, machines.get(desktop.deviceId) ?? []).map(({ session, machine }) => {
          const target = studioTargetOf(session);
          return {
            session,
            machine,
            api: heldForEachCall(target, createDesktopConversationsApi(target)),
            // A machine's server keeps its own chats' rest.
            lifecycle: heldForEachCall(target, createChatLifecycleApi(target)),
            // And its own projects.
            projects: heldForEachCall(target, createProjectsApi(target)),
            workspaces: canReadWorkspaces(session) ? heldForEachCall(target, createTailnetWorkspacesApi(target)) : null,
          };
        }),
      ),
    ];
  }, [conversationsApiOverride, lifecycleApiOverride, machinesKey, projectsApiOverride, sessions]);
  // The clients of the paired desktops themselves, not of their machines: what
  // the empty list, its failures and its pushed changes are about.
  const desktopChatClients = useMemo(() => chatClients.filter((client) => !client.machine), [chatClients]);
  const lifecycleFor = useCallback(
    (deviceId: string): ChatLifecycleApi | null => {
      const client = chatClients.find((entry) => entry.session.deviceId === deviceId);
      return client && offersOf(client.session).manage ? client.lifecycle : null;
    },
    [chatClients, offersOf],
  );

  const projectPlaces = useMemo<ProjectPlace[]>(
    () =>
      chatClients
        .filter((client) => offersOf(client.session).makeProjects)
        .map(({ session, machine }) => ({
          ...projectPlaceOf(session, machine),
          folders: offersOf(session).folderChats,
        })),
    [chatClients, offersOf],
  );
  const saidPlaces = useMemo<SaidPlace[]>(
    () =>
      chatClients
        .filter((client) => offersOf(client.session).searchChats)
        .map(({ session, lifecycle }) => ({ deviceId: session.deviceId, search: (query) => lifecycle.searchChats(query) })),
    [chatClients, offersOf],
  );

  const desktops = useMemo(() => workspaceClients.map((client) => client.desktop), [workspaceClients]);
  // A chat on one of a desktop's machines reads its project, and its knowledge
  // base, from the machine, under the chat's id.
  const apiFor = useCallback(
    (deviceId: string) =>
      workspaceClients.find((client) => client.desktop.deviceId === deviceId)?.api ??
      chatClients.find((client) => client.machine && client.session.deviceId === deviceId)?.workspaces ??
      null,
    [chatClients, workspaceClients],
  );
  // Each desktop's workspace list, shared: a chat opened from the list names
  // its project from the read the list made on its way into view.
  // A machine's projects are its own, read under its chat id.
  const workspaceReads = useMemo(
    () =>
      new Map([
        ...workspaceClients.map(
          (client) => [client.desktop.deviceId, createRecentRead(() => client.api.listWorkspaces())] as const,
        ),
        ...chatClients.flatMap(({ session, workspaces }) =>
          workspaces ? [[session.deviceId, createRecentRead(() => workspaces.listWorkspaces())] as const] : [],
        ),
      ]),
    [chatClients, workspaceClients],
  );
  const recentWorkspaces = useCallback(
    (deviceId: string) => workspaceReads.get(deviceId)?.recent() ?? null,
    [workspaceReads],
  );

  const [chats, setChats] = useState<ChatListRow[]>([]);
  const [projects, setProjects] = useState<PhoneProject[]>([]);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const [failures, setFailures] = useState<string[]>([]);
  const [stale, setStale] = useState<ChatListStale[]>([]);
  // When each desktop's chats were last listed here, for how old a kept list is.
  const listedAt = useRef(new Map<string, number>());
  // When each desktop was last asked, and how many reads of it in a row failed: a poll's backoff.
  const readHistory = useRef(new Map<string, ChatListReadHistory>());
  // Counts the reads that left a desktop's chats standing though it did not answer: each asks it again soon.
  const [quietReads, setQuietReads] = useState(0);
  // The rows as last drawn, for how many a failed desktop keeps.
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  const [loaded, setLoaded] = useState(false);
  const generation = useRef(0);
  // The lists (`chatListIdOf`) that the last launch's chats were drawn for,
  // and the desktops of those on a machine, which stand or fall with it.
  // Null until they have been: they wait for the pairings and for their file.
  const savedLists = useRef<ReadonlySet<string> | null>(null);
  // Settles this phone has asked for and the list has not yet caught up with;
  // their rows stay hidden meanwhile (see `PendingSettles`).
  const [settles, setSettles] = useState<PendingSettles>({});
  // Snoozes and wakes this phone has asked for, drawn until the list says
  // the same (see `PendingSnoozes`).
  const [snoozes, setSnoozes] = useState<PendingSnoozes>({});
  // Marks unread this phone knows of, by `chatWorkspaceKey`: its own, and
  // those its list reads show (`listedVisitRewind`). Each wins over this
  // phone's readings of the chat from before it (`withVisitRewind`, and the
  // reset below). The latest per chat is kept for as long as the app runs.
  const [rewinds, setRewinds] = useState<Readonly<Record<string, VisitRewind>>>({});
  // Each chat's visit clock as this phone last heard it from the desktop: the
  // last list read's, and the latest visit answer's with when it came. A list
  // read that set out after either and lists an earlier clock shows a mark
  // unread made elsewhere, since nothing else moves the clock back.
  const heardVisits = useRef(new Map<string, { listed?: number; visit?: { at: number; heardAt: number } }>());
  // When this phone last stamped a visit to each chat, the throttle's clock
  // (`visitChat`). A mark unread clears it, so the next opening stamps at once.
  const visitSent = useRef(new Map<string, number>());
  const noteRewind = useCallback((key: string, rewind: VisitRewind) => {
    visitSent.current.delete(key);
    const heard = heardVisits.current.get(key);
    if (heard) heard.visit = undefined;
    setRewinds((current) =>
      current[key] && current[key].rewoundAt >= rewind.rewoundAt ? current : { ...current, [key]: rewind },
    );
  }, []);

  const readChats = useCallback(async (workspacesFrom: "fresh" | "recent", onlyDue = false) => {
    const startedAt = Date.now();
    // A poll asks only the desktops due a read; the rest keep what they have.
    const asked = onlyDue
      ? chatClients.filter(({ session }) => chatListPollDue(readHistory.current.get(session.deviceId), startedAt))
      : chatClients;
    if (asked.length === 0 && chatClients.length > 0) return;
    const request = ++generation.current;
    const askedIds = new Set(asked.map(({ session }) => session.deviceId));
    // Until some desktop has been listed, each one's chats are drawn as it
    // answers, so a desktop that is asleep does not hold up the others' for
    // as long as its read may take. Later reads land whole, as the list has
    // chats to show meanwhile.
    const first = listedAt.current.size === 0;
    // The chats wait for no server's projects. One listed for the first time
    // while another server is still being asked for its projects may turn out
    // to be a thread of one of them, which the list leaves out
    // (`withProjectThreads`). It waits for them, so that it is not drawn only
    // to be taken away.
    const askingProjects = new Set<string>();
    const projectReads: Promise<void>[] = [];
    const drawableNow = () => {
      const asking = [...askingProjects];
      return (previous: readonly ChatListRow[], rows: readonly ChatListRow[]) => {
        if (asking.length === 0) return rows;
        const drawn = new Set(previous.map(chatKey));
        return rows.filter((row) => drawn.has(chatKey(row)) || asking.every((id) => id === row.deviceId));
      };
    };
    const answered: { session: MobileSession; rows: ChatListRow[]; projects: PhoneProject[] | null; failed: boolean }[] = [];
    const drawAnswered = () => {
      if (!first || request !== generation.current) return;
      const drawable = drawableNow();
      const listed = answered.filter((answer) => !answer.failed);
      const chatsOf = new Set(listed.map(({ session }) => session.deviceId));
      const projectsOf = new Set(listed.filter(({ projects }) => projects).map(({ session }) => session.deviceId));
      setProjects((previous) =>
        keepUnchanged(
          previous,
          orderedProjects([
            ...previous.filter(({ deviceId }) => !projectsOf.has(deviceId)),
            ...listed.flatMap(({ projects }) => projects ?? []),
          ]),
          projectKey,
        ),
      );
      setChats((previous) =>
        keepUnchanged(
          previous,
          [
            ...previous.filter((row) => !chatsOf.has(chatListIdOf(row.deviceId))),
            ...listed.flatMap(({ rows }) => drawable(previous, rows)),
          ],
          chatKey,
        ),
      );
    };
    const answers = await Promise.all(
      asked.map(async ({ session, api, machine, projects }) => {
        // The project pill comes from the desktop's workspace list. A pairing
        // that may not read it omits the pill rather than showing a workspace
        // id nobody chose.
        const reads = workspaceReads.get(session.deviceId);
        let listError: unknown = null;
        let [threads, workspaces, containers] = await Promise.all([
          // A refusal that is the answer (a pairing that may not read them, a
          // desktop that does not serve them) lists none, and is current.
          // Within a bound: a desktop that takes the socket and never answers
          // the list is not answering, and the read lands without it.
          chatListWithin(api.list(), CHAT_LIST_READ_TIMEOUT_MS).catch((error: unknown) => {
            listError = error;
            return chatListFailureKind(error) === null ? [] : null;
          }),
          reads?.[workspacesFrom]().catch(() => null) ?? Promise.resolve(null),
          // The chats in the desktop's own chat containers, from its list:
          // none is started to list them. A read that fails keeps the rows
          // last listed.
          api.containerChats && !machine
            ? chatListWithin(api.containerChats(), CHAT_LIST_READ_TIMEOUT_MS).catch(() => null)
            : Promise.resolve([]),
        ]);
        // A workspace list kept from the last minute names every chat it knew
        // of; one opened since needs the desktop's list as it is now.
        if (
          workspacesFrom === "recent" &&
          reads &&
          workspaces?.ok &&
          threads?.some((thread) => !workspaces?.data?.some((entry) => entry.workspaceId === thread.workspaceId))
        )
          workspaces = await reads.fresh().catch(() => null);
        // What the desktop offers, from the welcome the list was read on.
        const offers = offersOverride ?? chatOffersNow(session);
        if (threads && !offers.follow) threads = [];
        // Asked once the welcome has said that it keeps projects. A read that
        // fails keeps those last listed, while its chats are.
        const place = projectPlaceOf(session, machine);
        const keepsProjects = threads !== null && offers.projects;
        const answer = {
          session,
          rows: [
            ...buildChatRows({
              deviceId: session.deviceId,
              desktopName: session.desktopName,
              // A machine's chat is linked to by the machine's environment id, as the desktop names it.
              ...(machine
                ? { environmentId: machine.environmentId }
                : session.environmentId
                  ? { environmentId: session.environmentId }
                  : {}),
              threads: machine ? machineChatThreads(machine, threads ?? []) : (threads ?? []),
              workspaces: workspaces?.ok ? (workspaces.data ?? []) : null,
              manage: offers.manage,
              move: offers.move,
              transfer: offers.transfer,
            }),
            ...(offers.follow && containers
              ? containerChatRows({ deviceId: session.deviceId, desktopName: session.desktopName, chats: containers })
              : []),
          ],
          machine,
          // Null until they are read, and where their read fails.
          projects: keepsProjects ? null : ([] as PhoneProject[] | null),
          containersFailed: offers.follow && containers === null,
          markUnread: offers.manage,
          failed: threads === null,
          failure: threads === null ? chatListFailureKind(listError) : null,
        };
        if (keepsProjects) {
          askingProjects.add(session.deviceId);
          projectReads.push(
            chatListWithin(projects.list(), CHAT_LIST_READ_TIMEOUT_MS)
              .then((listed) => {
                answer.projects = listed.map((project) => ({ ...project, ...place }));
              })
              .catch(() => undefined)
              .then(() => {
                askingProjects.delete(session.deviceId);
                drawAnswered();
              }),
          );
        }
        answered.push(answer);
        drawAnswered();
        return answer;
      }),
    );
    if (request !== generation.current) return;
    // A visit clock that went back since the last read, or a mark the desktop
    // lists, is a mark unread made elsewhere (`listedVisitRewind`).
    for (const answer of answers) {
      if (answer.failed) continue;
      const clocks = new Map<string, { lastVisitedAt?: number; visitRewoundAt?: number }>();
      for (const row of answer.rows) {
        const key = chatWorkspaceKey(row);
        const entry = clocks.get(key) ?? {};
        const { lastVisitedAt, visitRewoundAt } = row.thread;
        if (lastVisitedAt !== undefined) entry.lastVisitedAt = Math.max(entry.lastVisitedAt ?? lastVisitedAt, lastVisitedAt);
        if (visitRewoundAt !== undefined) entry.visitRewoundAt = Math.max(entry.visitRewoundAt ?? visitRewoundAt, visitRewoundAt);
        clocks.set(key, entry);
      }
      for (const [key, thread] of clocks) {
        const heard = heardVisits.current.get(key) ?? {};
        // A visit answered after this read set out may be later than what it lists.
        const visit = heard.visit && heard.visit.heardAt <= startedAt ? heard.visit.at : undefined;
        const previous = Math.max(heard.listed ?? -1, visit ?? -1);
        const rewind = listedVisitRewind({
          thread,
          previousVisitedAt: previous >= 0 ? previous : null,
          readStartedAt: startedAt,
          markUnread: answer.markUnread,
        });
        if (thread.lastVisitedAt !== undefined) heardVisits.current.set(key, { ...heard, listed: thread.lastVisitedAt });
        if (rewind) noteRewind(key, rewind);
      }
    }
    // A desktop that did not answer keeps its chats as they are while it is
    // asked again (`chatListFailingQuietly`): it is usually only busy. One
    // that still does not answer then lists nothing until it does: the
    // list is the chats of the machines that are up, with no line about the
    // others (owner ruling 2026-12-21). One that refused this phone keeps the
    // chats it last listed, drawn as claiming no live work
    // (`lastKnownChatRow`), beside the way to pair again. So does one that
    // speaks another version, beside the side to update.
    const readAt = Date.now();
    for (const answer of answers) {
      if (!answer.failed) listedAt.current.set(answer.session.deviceId, readAt);
      if (!answer.failed && !answer.machine) desktopAnswered.current?.(answer.session.deviceId);
      const before = readHistory.current.get(answer.session.deviceId);
      readHistory.current.set(
        answer.session.deviceId,
        chatListReadHistoryAfter(before, { askedAt: startedAt, failed: answer.failed }),
      );
    }
    const quietly = new Set(
      answers
        .filter(
          ({ session, failure }) =>
            failure === "not-answering" &&
            // The last launch's chats count as listed: they stay while it is asked again.
            (listedAt.current.has(session.deviceId) || savedLists.current?.has(session.deviceId)) &&
            chatListFailingQuietly(readHistory.current.get(session.deviceId), startedAt),
        )
        .map(({ session }) => session.deviceId),
    );
    // The chats this read leaves as they were: a settle or a snooze of one is still waiting for its list.
    const unread = new Set(
      chatsRef.current
        .filter((row) => !askedIds.has(chatListIdOf(row.deviceId)) || quietly.has(chatListIdOf(row.deviceId)))
        .map(chatWorkspaceKey),
    );
    if (quietly.size > 0) setQuietReads((count) => count + 1);
    // A desktop this phone knows has revoked it is not asked at all; its
    // chats are kept as last listed, and the list says it refused this phone.
    const revoked = sessions.filter((session) => session.status === "revoked");
    // A chat on one of a desktop's machines is its machine's to keep or drop
    // (`chatListIdOf`), except where the desktop itself refused this phone.
    const kept = (deviceId: string) => chatsRef.current.some((row) => desktopIdOf(row.deviceId) === deviceId);
    // Rows that read as they did stay the objects the list holds, so a read
    // that found one new chat draws one row, not every row again.
    const keptRows = (previous: ChatListRow[], deviceId: string, listOf = chatListIdOf) =>
      previous.filter((row) => listOf(row.deviceId) === deviceId).map(lastKnownChatRow);
    // The last launch's chats on a desktop's machines, which the phone cannot
    // ask until some desktop has said which machines there are. They stay for
    // as long as their desktop's own chats may.
    const machinesUnknown = (previous: ChatListRow[], { session, machine }: (typeof chatClients)[number]) => {
      if (placesKnown.current || machine) return [];
      const answer = answers.find((candidate) => candidate.session.deviceId === session.deviceId);
      const stay = !answer?.failed || quietly.has(session.deviceId) || chatListNeedsUpdate(answer.failure);
      if (!stay) return [];
      return previous.filter(
        (row) => chatListIdOf(row.deviceId) !== session.deviceId && desktopIdOf(row.deviceId) === session.deviceId,
      );
    };
    // Whether a server that failed keeps what it last listed. A machine that
    // refused the pairing lists nothing: the desktop's own answer says whether
    // this phone is still paired.
    const keepsLast = ({ failure, machine }: (typeof answers)[number]) =>
      machine ? chatListNeedsUpdate(failure) : chatListRefused(failure);
    const landChats = () => {
      const drawable = drawableNow();
      setChats((previous) =>
        keepUnchanged(
          previous,
          [
            ...chatClients.flatMap(({ session }) => {
              if (!askedIds.has(session.deviceId) || quietly.has(session.deviceId))
                return previous.filter((row) => chatListIdOf(row.deviceId) === session.deviceId);
              const answer = answers.find((candidate) => candidate.session.deviceId === session.deviceId)!;
              if (answer.failed) return keepsLast(answer) ? keptRows(previous, session.deviceId) : [];
              // The container chats last listed, where only their read failed.
              return answer.containersFailed
                ? [
                    ...drawable(previous, answer.rows),
                    ...previous.filter(
                      (row) => row.deviceId !== session.deviceId && chatListIdOf(row.deviceId) === session.deviceId,
                    ),
                  ]
                : drawable(previous, answer.rows);
            }),
            ...chatClients.flatMap((client) => machinesUnknown(previous, client)),
            ...revoked.flatMap((session) => keptRows(previous, session.deviceId, desktopIdOf)),
          ],
          chatKey,
        ),
      );
    };
    // A server's projects stand and fall with its chats, by the same rules.
    const landProjects = () =>
      setProjects((previous) => {
        const ofServer = (id: string) => previous.filter((project) => project.deviceId === id);
        const old = (listed: PhoneProject[]) => listed.map((project) => ({ ...project, lastKnown: true as const }));
        return keepUnchanged(
          previous,
          orderedProjects([
            ...chatClients.flatMap(({ session }) => {
              if (!askedIds.has(session.deviceId) || quietly.has(session.deviceId)) return ofServer(session.deviceId);
              const answer = answers.find((candidate) => candidate.session.deviceId === session.deviceId)!;
              if (answer.failed) return keepsLast(answer) ? old(ofServer(session.deviceId)) : [];
              return answer.projects ?? ofServer(session.deviceId);
            }),
            ...(placesKnown.current
              ? []
              : previous.filter(
                  ({ deviceId }) =>
                    !chatClients.some(({ session }) => session.deviceId === deviceId) &&
                    chatClients.some(({ session }) => session.deviceId === desktopIdOf(deviceId)),
                )),
            ...revoked.flatMap((session) =>
              old(previous.filter((project) => desktopIdOf(project.deviceId) === session.deviceId)),
            ),
          ]),
          projectKey,
        );
      });
    landChats();
    landProjects();
    setSettles((current) => settlesAfterRead(current, startedAt, unread));
    setSnoozes((current) => snoozesAfterRead(current, startedAt, unread));
    // How old a kept list is; null when nothing was kept, so the line says only why.
    const sinceOf = (deviceId: string) => (kept(deviceId) ? (listedAt.current.get(deviceId) ?? null) : null);
    setStale((previous) => [
      ...chatClients.flatMap(({ session, machine }): ChatListStale[] => {
        if (!askedIds.has(session.deviceId)) return previous.filter((entry) => entry.deviceId === session.deviceId);
        const answer = answers.find((candidate) => candidate.session.deviceId === session.deviceId)!;
        const { failure } = answer;
        if (!failure || !keepsLast(answer)) return [];
        // Its desktop's own line says what to update for both.
        const desktopId = desktopIdOf(session.deviceId);
        if (machine && answers.some((each) => each.session.deviceId === desktopId && chatListNeedsUpdate(each.failure))) return [];
        const desktopName = machine?.name ?? session.desktopName;
        return [{ deviceId: session.deviceId, desktopName, kind: failure, since: sinceOf(session.deviceId) }];
      }),
      ...revoked.map(
        (session): ChatListStale => ({
          deviceId: session.deviceId,
          desktopName: session.desktopName,
          kind: "signed-out",
          since: sinceOf(session.deviceId),
        }),
      ),
    ]);
    setFailures((previous) =>
      desktopChatClients
        .filter(({ session }) =>
          askedIds.has(session.deviceId)
            ? answers.some(
                (answer) => answer.session.deviceId === session.deviceId && answer.failed && !chatListNeedsUpdate(answer.failure),
              )
            : previous.includes(session.desktopName),
        )
        .map(({ session }) => session.desktopName),
    );
    // An answer for no desktops is not an answer for the ones paired next:
    // the provider reads once before the stored pairings arrive, and that
    // empty answer drew "No chats yet" over a cold start's first real read.
    // Nor is a list that still holds chats back for the projects.
    if (askingProjects.size === 0) setLoaded(chatClients.length > 0);
    else {
      await Promise.all(projectReads);
      if (request !== generation.current) return;
      landChats();
      landProjects();
      setLoaded(chatClients.length > 0);
    }
    // Only a list that some desktop answered for is worth keeping: a phone
    // with no connection would otherwise save an empty one over the chats that
    // the next launch could show.
    if (answers.some((answer) => !answer.failed)) {
      savedChats?.save(() => chatsRef.current);
      savedProjects?.save(() => projectsRef.current);
    }
  }, [workspaceReads, chatClients, desktopChatClients, noteRewind, offersOverride, savedChats, savedProjects, sessions]);

  // A launch draws the list as the last one left it, until each desktop
  // answers with its own (owner ruling 2026-12-25). Only for desktops still
  // paired, and never over chats that a desktop has already listed.
  const paired = sessions.length > 0;
  useEffect(() => {
    if (!savedChats || !paired || savedLists.current) return;
    let live = true;
    void savedChats.load().then((saved) => {
      if (!live || savedLists.current) return;
      const desktops = new Set(sessions.map((session) => session.deviceId));
      const rows = saved.filter((row) => desktops.has(desktopIdOf(row.deviceId)));
      savedLists.current = new Set(rows.flatMap((row) => [chatListIdOf(row.deviceId), desktopIdOf(row.deviceId)]));
      setChats((previous) => {
        const drawn = new Set([...listedAt.current.keys(), ...previous.map((row) => chatListIdOf(row.deviceId))]);
        return [...previous, ...rows.filter((row) => !drawn.has(chatListIdOf(row.deviceId)))];
      });
    });
    return () => {
      live = false;
    };
  }, [paired, savedChats, sessions]);
  // The projects above the list are drawn the same way, so that it does not
  // move down under a finger when the first desktop answers.
  const projectsDrawn = useRef(false);
  useEffect(() => {
    if (!savedProjects || !paired || projectsDrawn.current) return;
    let live = true;
    void savedProjects.load().then((saved) => {
      if (!live || projectsDrawn.current) return;
      projectsDrawn.current = true;
      const desktops = new Set(sessions.map((session) => session.deviceId));
      setProjects((previous) =>
        orderedProjects([
          ...previous,
          ...saved.filter(
            ({ deviceId }) =>
              desktops.has(desktopIdOf(deviceId)) &&
              !listedAt.current.has(deviceId) &&
              !previous.some((project) => project.deviceId === deviceId),
          ),
        ]),
      );
    });
    return () => {
      live = false;
    };
  }, [paired, savedProjects, sessions]);
  // A desktop was unpaired: its chats and projects leave the saved lists now,
  // not with the next answer of a desktop that is left, which may not come.
  const savedFor = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const before = savedFor.current;
    const now = new Set(sessions.map((session) => session.deviceId));
    savedFor.current = now;
    if ([...before].every((deviceId) => now.has(deviceId))) return;
    const stays = ({ deviceId }: { deviceId: string }) => now.has(desktopIdOf(deviceId));
    if (savedLists.current) savedChats?.save(() => chatsRef.current.filter(stays));
    if (projectsDrawn.current) savedProjects?.save(() => projectsRef.current.filter(stays));
  }, [sessions, savedChats, savedProjects]);

  // The read under way, and the pairings it is for. A refresh asked for while
  // one for the same pairings is in flight joins it: a cold start asked twice
  // in one moment (the provider for the pairings, the list screen for its
  // focus) and opened two sockets to every desktop for the same answer.
  //
  // A poll's read is registered too, so the next poll joins it rather than
  // starting a read that discards it (`generation`): with a desktop slow to
  // answer, polls close together would otherwise each throw the last away,
  // and nothing would ever land. A person's own asking does not join a poll,
  // which only asked the desktops due a read; it supersedes it.
  const inFlight = useRef<{ clients: typeof chatClients; reading: Promise<void>; onlyDue: boolean } | null>(null);
  const start = useCallback(
    (workspacesFrom: "fresh" | "recent", onlyDue: boolean) => {
      const reading = readChats(workspacesFrom, onlyDue);
      inFlight.current = { clients: chatClients, reading, onlyDue };
      void reading
        .finally(() => {
          if (inFlight.current?.reading === reading) inFlight.current = null;
        })
        .catch(() => undefined);
      return reading;
    },
    [chatClients, readChats],
  );
  const read = useCallback(
    (workspacesFrom: "fresh" | "recent") => {
      const joined = inFlight.current;
      if (joined && joined.clients === chatClients && !joined.onlyDue) return joined.reading;
      return start(workspacesFrom, false);
    },
    [chatClients, start],
  );
  const refresh = useCallback(() => read("fresh"), [read]);
  const revalidate = useCallback(() => read("recent"), [read]);
  // A poll joins any read already out, and otherwise asks only the desktops due one.
  const poll = useCallback(() => {
    const joined = inFlight.current;
    if (joined && joined.clients === chatClients) return joined.reading;
    return start("recent", true);
  }, [chatClients, start]);
  // A desktop whose chats were left standing though it did not answer is asked again soon.
  useEffect(() => {
    if (quietReads === 0) return;
    const timer = setTimeout(() => void poll(), CHAT_LIST_RETRY_MS);
    return () => clearTimeout(timer);
  }, [quietReads, poll]);
  // A read that is out may have set out before the change was said, so it is
  // waited for, and the desktops due a read are asked once more after it.
  const pollAfterChange = useCallback(async () => {
    const out = inFlight.current;
    if (out) await out.reading.catch(() => undefined);
    return poll();
  }, [poll]);
  /**
   * Asks a project's server for a change, and shows what came of it at once. A
   * read that set out before the change would undo it on the list, so it is
   * dropped and the lists are read again.
   */
  const changeProjects = useCallback(
    async <T,>(
      deviceId: string,
      ask: (api: ProjectsApi) => Promise<ApiResult<T>>,
      after: (projects: PhoneProject[], answer: T | undefined) => PhoneProject[],
    ): Promise<ApiResult<T>> => {
      const api = chatClients.find((client) => client.session.deviceId === deviceId)?.projects;
      if (!api) return { ok: false, message: copy.phone.conversations.chatsContext.theDesktopDidNotAnswer };
      const answer = await ask(api);
      if (!answer.ok) return answer;
      generation.current += 1;
      setProjects((current) => orderedProjects(after(current, answer.data)));
      void start("recent", false);
      return answer;
    },
    [chatClients, start],
  );
  const putProject = useCallback(
    async (place: Omit<ProjectPlace, "folders">, ask: (api: ProjectsApi) => Promise<ApiResult<StudioProject>>) => {
      const { deviceId, machineName, machineMark } = place;
      const placed = (project: StudioProject): PhoneProject => ({ ...project, deviceId, machineName, machineMark });
      const answer = await changeProjects(deviceId, ask, (current, project) =>
        project
          ? [...current.filter((other) => projectKey(other) !== projectKey({ deviceId, id: project.id })), placed(project)]
          : current,
      );
      return answer.ok && answer.data ? { ...answer, data: placed(answer.data) } : { ...answer, data: undefined };
    },
    [changeProjects],
  );
  const createProject = useCallback(
    (deviceId: string, choices: NewProject) =>
      putProject(
        projectPlaces.find((place) => place.deviceId === deviceId) ?? { deviceId, machineName: "", machineMark: null },
        (api) => api.create(choices),
      ),
    [projectPlaces, putProject],
  );
  const updateProject = useCallback(
    (project: PhoneProject, choices: ProjectChanges) =>
      putProject(project, (api) => api.update(project.id, choices)),
    [putProject],
  );
  const projectPicture = useCallback(
    async ({ deviceId, id, picture }: { deviceId: string; id: string; picture: string }) => {
      const api = chatClients.find((client) => client.session.deviceId === deviceId)?.projects;
      // not-copy: the glyph is drawn instead, and nobody is told this.
      if (!api) throw new Error("No such server");
      return api.picture(id, picture);
    },
    [chatClients],
  );
  const deleteProject = useCallback(
    (project: PhoneProject) =>
      changeProjects(
        project.deviceId,
        (api) => api.delete(project.id),
        (current) => current.filter((other) => projectKey(other) !== projectKey(project)),
      ),
    [changeProjects],
  );
  const changeRoutines = useCallback(
    (
      project: PhoneProject,
      ask: (api: ProjectsApi) => Promise<ApiResult<unknown>>,
      after: (routines: StudioProjectRoutine[]) => StudioProjectRoutine[],
    ) =>
      changeProjects(project.deviceId, ask, (current) =>
        current.map((other) =>
          projectKey(other) === projectKey(project) && other.routines
            ? { ...other, routines: after(other.routines) }
            : other,
        ),
      ),
    [changeProjects],
  );
  const pauseProjectRoutine = useCallback(
    (project: PhoneProject, routineId: string, paused: boolean) =>
      changeRoutines(
        project,
        (api) => api.pauseRoutine(project.id, routineId, paused),
        (routines) =>
          routines.map((routine) =>
            routine.id === routineId ? { ...routine, pausedAt: paused ? Date.now() : null } : routine,
          ),
      ),
    [changeRoutines],
  );
  const deleteProjectRoutine = useCallback(
    (project: PhoneProject, routineId: string) =>
      changeRoutines(
        project,
        (api) => api.deleteRoutine(project.id, routineId),
        (routines) => routines.filter((routine) => routine.id !== routineId),
      ),
    [changeRoutines],
  );
  // The screenshot harness's fake desktop says nothing, so it is not listened
  // to. Nor is a desktop's machine: its connection is held only for a read, so
  // its chats are read again on the polls, and whenever its desktop says that
  // its list changed, which the desktop also says when a chat on one of its
  // machines starts, waits, stops or ends a turn (machine-chat-attention.ts).
  const followChanges = useCallback(
    (onChanged: () => void) => {
      if (conversationsApiOverride) return () => undefined;
      const stops = desktopChatClients.map(({ session }) => watchDesktopChatList(studioTargetOf(session), onChanged));
      return () => {
        for (const stop of stops) stop();
      };
    },
    [desktopChatClients, conversationsApiOverride],
  );

  // Read on start and whenever the pairings change — a new desktop, a Studio
  // that updated and now streams chats — as well as whenever the list screen
  // comes back into view. A read already in flight for the old pairings is
  // superseded by the generation check rather than landing on the new list.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // When each chat was last opened here, read back from the device notes once
  // at start. Until it has landed nothing is taken as a first sighting below:
  // doing so would stamp every chat "seen now" over what was stored, and a
  // chat that finished while the app was closed would never light up.
  const [openedAt, setOpenedAt] = useState<Record<string, number>>({});
  // Chats marked unread from here and not opened since, by `chatWorkspaceKey`,
  // with their `chatOpenedKey`s: until the next opening nothing here reads
  // them, so a mark made on the chat's own screen is not read again by the
  // person leaving it (`visitChat`, `markChatOpened`).
  const heldUnread = useRef(new Map<string, Set<string>>());
  const [openedLoaded, setOpenedLoaded] = useState(!notesStore);
  useEffect(() => {
    if (!notesStore) return;
    let live = true;
    void notesStore
      .getChatsOpened()
      .then((stored) => {
        if (!live) return;
        setOpenedAt((current) => {
          const merged = { ...stored };
          for (const [key, at] of Object.entries(current)) merged[key] = Math.max(merged[key] ?? 0, at);
          return merged;
        });
      })
      .finally(() => {
        if (live) setOpenedLoaded(true);
      });
    return () => {
      live = false;
    };
  }, [notesStore]);

  const [chatGrouping, setChatGrouping] = useKeptChoice<ChatGrouping>(
    "recent",
    notesStore,
    (store) => store.getChatGrouping(),
    (store, grouping) => store.saveChatGrouping(grouping),
  );
  const [chatRowStyle, setChatRowStyle] = useKeptChoice<ChatRowStyle>(
    "full",
    notesStore,
    (store) => store.getChatRowStyle(),
    (store, style) => store.saveChatRowStyle(style),
  );
  const [chatLineDetail, setChatLineDetail] = useKeptChoice<ChatLineDetail>(
    "project",
    notesStore,
    (store) => store.getChatLineDetail(),
    (store, detail) => store.saveChatLineDetail(detail),
  );
  const [followUpBehavior, setFollowUpBehavior] = useKeptChoice<FollowUpBehavior>(
    "steer",
    notesStore,
    (store) => store.getFollowUpBehavior(),
    (store, behavior) => store.saveFollowUpBehavior(behavior),
  );

  const markChatOpened = useCallback(
    (key: string) => {
      for (const held of heldUnread.current.values()) if (held.has(key)) return;
      const at = Date.now();
      // State first, storage second: opening a row must clear its green
      // immediately even on a device where secure storage is unavailable.
      setOpenedAt((current) => ({ ...current, [key]: Math.max(current[key] ?? 0, at) }));
      void notesStore?.markChatOpened(key, at);
    },
    [notesStore],
  );

  const settleChat = useCallback(
    async (row: ChatListRow) => {
      const api = lifecycleFor(row.deviceId);
      if (!api || !row.settleable) return false;
      const key = chatWorkspaceKey(row);
      setSettles((current) => beginSettle(current, key));
      const seen = chatRowSeen(row.thread, Date.now());
      const result = await api.settle(row.thread.workspaceId, true, seen).catch(() => null);
      if (result?.ok) {
        setSettles((current) => confirmSettle(current, key, Date.now()));
        void refresh();
        const title = chatRowTitle(row).title;
        toastRef.current.show({
          title: copy.phone.conversations.chatsContext.settled(title),
          autoDismissMs: UNDO_TOAST_MS,
          action: {
            label: copy.phone.conversations.chatsContext.undo,
            onPress: () => {
              void (async () => {
                const undone = await api.settle(row.thread.workspaceId, false).catch(() => null);
                if (undone?.ok) {
                  setSettles((current) => failSettle(current, key));
                  void refresh();
                  return;
                }
                sayRefused(copy.phone.conversations.chatsContext.couldnTBringBack(title), undone);
              })();
            },
          },
        });
        return true;
      }
      setSettles((current) => failSettle(current, key));
      sayRefused(copy.phone.conversations.chatsContext.couldnTSettle(chatRowTitle(row).title), result);
      return false;
    },
    [lifecycleFor, refresh, sayRefused],
  );

  const snoozeChat = useCallback(
    async (row: ChatListRow, until: number | null, undoing = false): Promise<boolean> => {
      const api = lifecycleFor(row.deviceId);
      if (!api || !row.snoozable) return false;
      const key = chatWorkspaceKey(row);
      const now = Date.now();
      // What Undo puts back: the snooze the row was drawn with, while it is still ahead.
      const before = isChatSnoozed(row.thread, now) ? (row.thread.snoozedUntil ?? null) : null;
      setSnoozes((current) => beginSnooze(current, key, until));
      // An Undo puts back the phone's own snooze, asked on no row: it goes without `seen`.
      const seen = undoing ? null : chatRowSeen(row.thread, now);
      const result = await api.snooze(row.thread.workspaceId, until, seen).catch(() => null);
      if (result?.ok && result.data) {
        const answered = result.data.snoozedUntil;
        setSnoozes((current) => confirmSnooze(current, key, answered, Date.now()));
        void refresh();
        if (answered !== null && !undoing) {
          const title = chatRowTitle(row).title;
          toastRef.current.show({
            title: copy.phone.conversations.chatsContext.snoozed(title),
            message: copy.phone.conversations.chatsContext.itWakes(snoozeWakeWords(answered, Date.now())),
            autoDismissMs: UNDO_TOAST_MS,
            action: {
              label: copy.phone.conversations.chatsContext.undo,
              onPress: () => void snoozeRef.current(row, before !== null && before > Date.now() ? before : null, true),
            },
          });
        }
        return true;
      }
      setSnoozes((current) => failSnooze(current, key));
      const refused = copy.phone.conversations.chatsContext[until === null ? "couldnTWake" : "couldnTSnooze"];
      sayRefused(refused(chatRowTitle(row).title), result);
      return false;
    },
    [lifecycleFor, refresh, sayRefused],
  );
  // Undo calls back into the snooze it is the toast of, as it is when pressed.
  const snoozeRef = useRef(snoozeChat);
  snoozeRef.current = snoozeChat;

  // The desktop's visit clock each visit this phone stamped answered with, by
  // `chatWorkspaceKey`, which the list reads until its next read carries the
  // same (when each was sent is `visitSent`, above).
  const [visited, setVisited] = useState<Record<string, number>>({});
  const visitedRef = useRef(visited);
  visitedRef.current = visited;

  const markUnreadChat = useCallback(
    async (row: ChatListRow) => {
      const api = lifecycleFor(row.deviceId);
      if (!api || !row.canMarkUnread) return false;
      const key = chatWorkspaceKey(row);
      // Held from the moment it is asked for: the person leaving the chat's
      // screen, which comes before the answer, must not read it again.
      const openedKeys = new Set([chatOpenedKey(row.deviceId, row.thread.agentId)]);
      for (const listed of chatsRef.current)
        if (chatWorkspaceKey(listed) === key) openedKeys.add(chatOpenedKey(listed.deviceId, listed.thread.agentId));
      heldUnread.current.set(key, openedKeys);
      const result = await api.markUnread(row.thread.workspaceId).catch(() => null);
      if (result?.ok && result.data) {
        const visitedAt = result.data.lastVisitedAt;
        noteRewind(key, { visitedAt, rewoundAt: Date.now() });
        // The next read lists this clock; it is this phone's own mark, not news.
        heardVisits.current.set(key, { listed: visitedAt });
        void refresh();
        return true;
      }
      if (heldUnread.current.get(key) === openedKeys) heldUnread.current.delete(key);
      sayRefused(copy.phone.conversations.chatsContext.couldnTMarkUnread(chatRowTitle(row).title), result);
      return false;
    },
    [lifecycleFor, noteRewind, refresh, sayRefused],
  );
  const moveChat = useCallback(
    async (row: ChatListRow, project: { folderPath: string; projectName: string }) => {
      const api = lifecycleFor(row.deviceId);
      if (!api || !row.movable) return false;
      const title = chatRowTitle(row).title;
      const result = await api.move(row.thread.workspaceId, project.folderPath).catch(() => null);
      if (result?.ok) {
        void refresh();
        toastRef.current.show({ title: copy.phone.conversations.chatsContext.movedTo(title, project.projectName) });
        return true;
      }
      sayRefused(copy.phone.conversations.chatsContext.couldnTMove(title), result);
      return false;
    },
    [lifecycleFor, refresh, sayRefused],
  );
  // The servers a chat can move between: every one whose chats are listed here
  // and that has said its environment id and that it serves moves. A machine
  // says so in a welcome of its own, after its desktop's.
  const placeOffersOf = useChatOffersOf(chatClients.map((client) => client.session), offersOverride);
  const transferPlaces = useMemo(
    (): TransferPlace[] =>
      chatClients.flatMap(({ session, machine }) => {
        const environmentId = machine?.environmentId ?? session.environmentId;
        return environmentId && placeOffersOf(session).transfer
          ? [{ deviceId: session.deviceId, name: machine?.name ?? session.desktopName, environmentId, target: studioTargetOf(session) }]
          : [];
      }),
    [chatClients, placeOffersOf],
  );
  const schedulesOff = useCallback(
    (deviceId: string) => {
      const client = chatClients.find(({ session }) => session.deviceId === deviceId);
      return client ? placeOffersOf(client.session).schedulesOff : null;
    },
    [chatClients, placeOffersOf],
  );
  const transferPlaceName = useCallback(
    (to: { environmentId: string }) =>
      transferPlaces.find((place) => place.environmentId === to.environmentId)?.name ?? null,
    [transferPlaces],
  );
  const transferMachines = useCallback(
    async (chat: { deviceId: string; workspaceId: string }): Promise<TransferMachine[]> => {
      const source = transferPlaces.find((place) => place.deviceId === chat.deviceId);
      const here = await recentWorkspaces(chat.deviceId);
      if (!source || !here?.ok) return [];
      const others = transferPlaces.filter((place) => place.environmentId !== source.environmentId);
      const found = await Promise.all(
        others.map(async (place) => {
          const there = await recentWorkspaces(place.deviceId)?.catch(() => null);
          const project = there?.ok ? transferProject(here.data ?? [], chat.workspaceId, there.data ?? []) : null;
          return project ? [{ place, project }] : [];
        }),
      );
      return found.flat();
    },
    [recentWorkspaces, transferPlaces],
  );
  const sayTransferred = useCallback(
    (chat: TransferChat, to: { environmentId: string; name: string }, result: ChatTransferResult | null) => {
      void refresh();
      const notice = result && transferNotice(chat.title, to.name, result);
      if (!notice) return;
      const link = result.ok ? chatLinkFor({ environmentId: to.environmentId, chatId: result.arrival.workspaceId }) : null;
      const words = copy.panels.agentChat.chatTransfer;
      toastRef.current.show({
        ...notice,
        ...(link ? { action: { label: words.open, onPress: () => void Linking.openURL(link).catch(() => undefined) } } : {}),
      });
    },
    [refresh],
  );
  const transferChat = useCallback(
    async (chat: TransferChat, machine: TransferMachine) => {
      const source = transferPlaces.find((place) => place.deviceId === chat.deviceId);
      if (source) sayTransferred(chat, machine.place, await moveChatToMachine(chat, source, machine));
    },
    [sayTransferred, transferPlaces],
  );
  const resumeTransfer = useCallback(
    async (chat: TransferChat, transfer: ConversationTransfer) => {
      const machine = (await transferMachines(chat)).find(
        (candidate) => candidate.place.environmentId === transfer.to.environmentId,
      );
      if (machine) return transferChat(chat, machine);
      const words = copy.panels.agentChat.chatTransfer;
      const name = transferPlaceName(transfer.to) ?? transfer.to.name;
      toastRef.current.show({
        title: words.couldNotMove(chat.title, name),
        message: words.machineNotConnected(name),
        tone: "error",
      });
    },
    [transferChat, transferMachines, transferPlaceName],
  );
  const keepTransferredChat = useCallback(
    async (chat: TransferChat, transfer: ConversationTransfer) => {
      const source = transferPlaces.find((place) => place.deviceId === chat.deviceId);
      const destination = transferPlaces.find((place) => place.environmentId === transfer.to.environmentId) ?? null;
      if (source)
        sayTransferred(chat, destination ?? transfer.to, await keepChatHere(chat, source, transfer, destination));
    },
    [sayTransferred, transferPlaces],
  );
  const changeChat = useCallback(
    async (row: ChatListRow, change: ChatChange) => {
      const api = lifecycleFor(row.deviceId);
      if (!api || !row.settleable) return false;
      const result = await api.change(row.thread.workspaceId, change).catch(() => null);
      if (result?.ok) {
        void refresh();
        return true;
      }
      sayRefused(copy.phone.conversations.chatsContext.couldnTChange(chatRowTitle(row).title), result);
      return false;
    },
    [lifecycleFor, refresh, sayRefused],
  );
  const visitChat = useCallback(
    (chat: { deviceId: string; workspaceId: string }, trigger: VisitTrigger, turnEndedAt: number | null = null) => {
      const key = chatWorkspaceKey({ deviceId: chat.deviceId, thread: { workspaceId: chat.workspaceId } });
      // A chat marked unread is read again only by opening it.
      if (heldUnread.current.has(key)) {
        if (trigger !== "open") return;
        heldUnread.current.delete(key);
      }
      const api = lifecycleFor(chat.deviceId);
      if (!api) return;
      const now = Date.now();
      // A visit is to the workspace, so every chat listed in it speaks for it.
      // The desktop's answers count too: they are on its clock, as its turn
      // ends are, which this phone's own stamps are not.
      let visitedAt: number | null = visitedRef.current[key] ?? null;
      let ended = turnEndedAt;
      for (const row of chatsRef.current) {
        if (chatWorkspaceKey(row) !== key) continue;
        const { lastVisitedAt, lastTurnEndedAt } = row.thread;
        if (lastVisitedAt !== undefined) visitedAt = Math.max(visitedAt ?? 0, lastVisitedAt);
        if (lastTurnEndedAt !== undefined) ended = Math.max(ended ?? 0, lastTurnEndedAt);
      }
      const due = visitStampDue({
        trigger,
        now,
        lastSentAt: visitSent.current.get(key) ?? null,
        visitedAt,
        turnEndedAt: ended,
      });
      if (!due) return;
      visitSent.current.set(key, now);
      void api
        .visit(chat.workspaceId)
        .then((result) => {
          if (result.ok && result.data) {
            const at = result.data.lastVisitedAt;
            const heard = heardVisits.current.get(key) ?? {};
            if (!heard.visit || heard.visit.at < at) heardVisits.current.set(key, { ...heard, visit: { at, heardAt: Date.now() } });
            setVisited((current) => (current[key] !== undefined && current[key] >= at ? current : { ...current, [key]: at }));
          } else {
            console.warn(`conversation.visit failed: ${result.message ?? result.errorCode ?? "unknown"}`);
          }
        })
        .catch((error: unknown) => {
          console.warn("conversation.visit failed", error);
        });
    },
    [lifecycleFor],
  );

  // The list as drawn: a mark unread wins over every reading from before it,
  // a visit the desktop just confirmed counts at once, and a chat being
  // settled is already gone. A project's thread on another machine says so.
  const listedChats = useMemo(() => {
    const drawn =
      Object.keys(visited).length || Object.keys(rewinds).length
        ? chats.map((row) => {
            const key = chatWorkspaceKey(row);
            const rewind = rewinds[key];
            let thread = withVisitRewind(row.thread, rewind);
            const at = visited[key];
            if (at !== undefined && at > (thread.lastVisitedAt ?? 0) && !(rewind && visitRewindApplies(rewind, at)))
              thread = { ...thread, lastVisitedAt: at };
            return thread === row.thread ? row : { ...row, thread };
          })
        : chats;
    return withPendingSnoozes(withoutSettling([...withProjectThreads(drawn, projects)], settles), snoozes);
  }, [chats, projects, rewinds, settles, snoozes, visited]);

  // A mark unread resets this phone's own readings of the chat from before
  // it to the desktop's rewound clock: a visit answer it holds, and when it
  // last opened the chat, in the device notes too, so the mark is still up
  // after a restart. A reading taken since the mark stands. Not before the
  // notes have loaded, whose later stamps would otherwise be merged back over.
  useEffect(() => {
    if (!openedLoaded || !Object.keys(rewinds).length) return;
    const lowered: Record<string, number> = {};
    const dropped: string[] = [];
    for (const [key, rewind] of Object.entries(rewinds)) {
      if (visitRewindApplies(rewind, visited[key])) dropped.push(key);
      for (const row of chats) {
        if (chatWorkspaceKey(row) !== key) continue;
        const opened = chatOpenedKey(row.deviceId, row.thread.agentId);
        if (visitRewindApplies(rewind, openedAt[opened])) lowered[opened] = rewind.visitedAt;
      }
    }
    if (dropped.length)
      setVisited((current) => {
        const next = { ...current };
        for (const key of dropped) delete next[key];
        return next;
      });
    if (Object.keys(lowered).length) {
      setOpenedAt((current) => ({ ...current, ...lowered }));
      for (const [opened, at] of Object.entries(lowered)) void notesStore?.rewindChatOpened(opened, at);
    }
  }, [chats, notesStore, openedAt, openedLoaded, rewinds, visited]);

  // A chat this phone has never seen starts from here: its first sighting is
  // its baseline, so only a turn that ends while the phone is paired lights
  // green. Without it a fresh pairing washed every chat from the last day.
  useEffect(() => {
    if (!openedLoaded) return;
    for (const row of chats) {
      const key = chatOpenedKey(row.deviceId, row.thread.agentId);
      if (openedAt[key] === undefined) markChatOpened(key);
    }
  }, [chats, markChatOpened, openedAt, openedLoaded]);

  const value = useMemo<ChatsValue>(
    () => ({
      desktops,
      canStart: desktops.some((desktop) => desktop.canStart),
      streamingDesktops: desktopChatClients.length,
      apiFor,
      conversationsApiOverride: conversationsApiOverride ?? null,
      offersOverride: offersOverride ?? null,
      recentWorkspaces,
      chats: listedChats,
      projects,
      projectPlaces,
      createProject,
      updateProject,
      projectPicture,
      deleteProject,
      pauseProjectRoutine,
      deleteProjectRoutine,
      failures,
      stale,
      poll,
      pollAfterChange,
      followChanges,
      loaded,
      refresh,
      revalidate,
      openedAt,
      markChatOpened,
      settleChat,
      snoozeChat,
      markUnreadChat,
      moveChat,
      transferMachines,
      transferChat,
      resumeTransfer,
      keepTransferredChat,
      transferPlaceName,
      schedulesOff,
      changeChat,
      saidPlaces,
      visitChat,
      chatGrouping,
      setChatGrouping,
      chatRowStyle,
      setChatRowStyle,
      chatLineDetail,
      setChatLineDetail,
      followUpBehavior,
      setFollowUpBehavior,
    }),
    [
      apiFor,
      conversationsApiOverride,
      offersOverride,
      desktopChatClients.length,
      desktops,
      failures,
      stale,
      poll,
      pollAfterChange,
      followChanges,
      listedChats,
      projects,
      projectPlaces,
      createProject,
      updateProject,
      projectPicture,
      deleteProject,
      pauseProjectRoutine,
      deleteProjectRoutine,
      loaded,
      markChatOpened,
      openedAt,
      recentWorkspaces,
      refresh,
      revalidate,
      settleChat,
      snoozeChat,
      markUnreadChat,
      transferMachines,
      transferChat,
      resumeTransfer,
      keepTransferredChat,
      transferPlaceName,
      schedulesOff,
      moveChat,
      changeChat,
      saidPlaces,
      visitChat,
      chatGrouping,
      setChatGrouping,
      chatRowStyle,
      setChatRowStyle,
      chatLineDetail,
      setChatLineDetail,
      followUpBehavior,
      setFollowUpBehavior,
    ],
  );

  return <ChatsContext.Provider value={value}>{children}</ChatsContext.Provider>;
}

export function useChats(): ChatsValue {
  const value = useContext(ChatsContext);
  if (!value) {
    // not-copy: only a programming mistake raises this, a screen that is mounted outside the provider.
    throw new Error("useChats must be called inside a ChatsProvider.");
  }
  return value;
}
