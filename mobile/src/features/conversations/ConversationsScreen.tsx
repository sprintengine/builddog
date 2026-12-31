import { useFocusEffect } from "@react-navigation/native";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Animated,
  AppState,
  BackHandler,
  Easing,
  Keyboard,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

import { BottomSheet } from "../../components/BottomSheet";
import { CircleButton } from "../../components/CircleButton";
import { ExpandingSearch } from "../../components/ExpandingSearch";
import {
  BellIcon,
  CheckIcon,
  ChevronIcon,
  CliLogo,
  FolderGlyph,
  CollapseIcon,
  GearIcon,
  iconSize,
  LifecycleGlyph,
  MachineGlyph,
  NoProjectGlyph,
  PencilIcon,
  PlusIcon,
  RemoteMachineGlyph,
  ScheduleIcon,
  SearchIcon,
  StarIcon,
  WorktreeGlyph,
} from "../../components/glyphs";
import { motionDurations, useReducedMotion } from "../../components/motion";
import { ScreenFrame, useListContentStyle, useRefreshControl, useScreenBottomInset } from "../../components/Screen";
import { SheetOption } from "../../components/SheetOption";
import { SkeletonBlock, SkeletonRows } from "../../components/Skeleton";
import { CantReach, StateBlock } from "../../components/StateBlock";
import { SwipeRow, type SwipeAction } from "../../components/SwipeRow";
import { useNow } from "../../components/useNow";
import { REAL_BACKGROUND_MS, watchForeground } from "../../components/appForeground";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { WorkingMark } from "../../components/WorkingMark";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, hitTargetMin, radius, raisedControl, space, typography, type Theme, withAlpha } from "../../theme/tokens";
import { projectHueColor } from "../../theme/projectHue";
import { AppUpdateButton } from "../updates/AppUpdateButton";
import { matchesProjectSearch, type PhoneProject } from "../projects/phoneProjects";
import { ProjectsSection } from "../projects/ProjectsSection";
import { AgentsButton } from "../residents/AgentsButton";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { useChats } from "./ChatsContext";
import type { TransferMachine } from "./chatTransfer";
import { markUnreadOffered } from "./chatLifecycleLogic";
import { chatHostMark, pullRequestMark, type MachineMarkView } from "./chatMarks";
import type { ChatLineDetail } from "./chatGrouping";
import { MachineMarkLabel, openPullRequest, PullRequestMarkButton } from "./ChatMarkViews";
import {
  chatCliMark,
  chatOpenedKey,
  chatRowState,
  chatActivity,
  chatWorksInBackground,
  chatModelName,
  chatConnection,
  chatDateSections,
  chatRecencyAt,
  chatRestingAt,
  chatRowTitle,
  formatChatSettledAt,
  groupChatsByConnection,
  groupChatsByProject,
  chatSections,
  chatsOutsideProjects,
  matchesChatSearch,
  moveTargets,
  CHAT_LIST_SLOW_POLL_MS,
  createChatListFollow,
  chatListStaleWords,
  type ChatListRow,
  type ChatRowState,
  type PickableProject,
} from "./conversationListLogic";
import { saidLineOf, useSaidSearch, type SaidLine } from "./chatSaidSearch";
import { matchSegments } from "../../../../src/shared/conversation-snippet";
import { PrimaryButton } from "../../components/PrimaryButton";
import type { ConversationTarget } from "./conversationLogic";
import { SnoozeTimePicker } from "../scheduled/ScheduleSheet";
import { isChatSnoozed, resolveSnoozePresets, snoozeOffered, snoozeWakeLabel, splitSnoozed } from "./snoozeLogic";
import { copy as appCopy } from "../../../../src/shared/copy";
import { CONVERSATION_HIGHLIGHT_COLORS, type ConversationHighlightColor } from "../../../../packages/conversation-protocol/src/public";
import type { ChatChange } from "../../api/chatLifecycle";
import { conversationHighlightHexByTheme } from "./highlightColors";
import { chatThreadCli } from "./launchLogic";

const NO_TWINS: ReadonlySet<string> = new Set();

const WORDS = appCopy.phone.conversations.conversationsScreen;

type Section = {
  key: string;
  title: string | null;
  hue?: number | null;
  /** The "No folder" group, which wears that mark. */
  projectless?: boolean;
  /** The desktop that the group is on, said where chats come from more than one. */
  on?: string | null;
  /** A group in the Connection view: the machine's mark, or null for a desktop, which wears the remote mark. */
  connection?: { mark: MachineMarkView | null };
  data: ChatListRow[];
  /** The Snoozed shelf: how many chats sleep on it, whether or not it is open. */
  shelf?: { count: number; open: boolean };
};
/** A row's own name in the list: one agent of one chat on one machine. */
const rowKey = (row: ChatListRow) => JSON.stringify([row.deviceId, row.thread.workspaceId, row.thread.agentId]);

// How long the list in front goes without reading its chats while an agent
// works. It is a safety net: each desktop says when its list changes, and
// the list reads then.
const LIST_POLL_MS = 120_000;

/**
 * Home: chats across every paired desktop, in the desktop sidebar's shape
 * (design 2026-09-29-desktop-chat-parity, part five). The dog mark leads
 * the top bar, with the way to the person's agents (while they are on), search, the bell and Settings
 * beside it; New floats over the list. Search grows out of its button across the bar (`ExpandingSearch`),
 * so the list starts right under the bar. Grouping by project, by date or by
 * connection, and whether each row takes two lines or one, are settings, not
 * controls here.
 *
 * One flat list rather than a section per desktop: the machine is a pill on
 * the row. Live and recent chats come first and everything that settled more
 * than a day ago sits under "Earlier", which is the one split worth making —
 * the rest is order, not grouping.
 *
 * Each row carries the CLI's mark, the title, and a trailing seat that is a
 * working mark with its timer, a warn shape with "Needs you", an error shape
 * with "Failed", or a bare time. The surface does the rest: gold for a chat
 * waiting on you, green for one that finished since anyone last looked.
 *
 * Rows are in the order the person last wrote in each, as on the desktop: a
 * state tints a row and never moves it. Where the desktop takes them, a long
 * press offers what the desktop's own row menu offers for a paired machine's
 * chat: Mark unread, Rename, Move to folder, Star, Settle, Snooze,
 * Auto-settle, Auto compact and a highlight colour. What is about the
 * desktop's own windows and disk (Reveal folder, Move to new window) stays
 * there.
 */
export function ConversationsScreen({
  onOpen,
  onNew,
  onOpenAgents,
  onOpenNotices,
  onOpenScheduled,
  onOpenSettings,
  noticeCount,
  onOpenPullRequest,
  onPairAgain,
  onOpenProject,
  onEditProject,
  onNewProject,
}: {
  onOpen: (target: ConversationTarget) => void;
  /** Step one of New; the button is drawn only where some desktop may start a chat. */
  onNew: () => void;
  /** The list of the person's long-lived agents. */
  onOpenAgents: () => void;
  onOpenNotices: () => void;
  /** The scheduled agents on every paired desktop; absent, no button. */
  onOpenScheduled?: () => void;
  onOpenSettings: () => void;
  /** Drives the bell's dot; the count itself lives on the notices screen. */
  noticeCount: number;
  /**
   * Opens a chat's pull request in the phone's viewer, where the chat's
   * desktop reads pull requests for this phone (else null: it opens in the
   * browser, as before). Asked per desktop.
   */
  onOpenPullRequest?: (deviceId: string) => ((url: string) => void) | null;
  /** A project's one chat, or the page that starts it. */
  onOpenProject: (project: PhoneProject) => void;
  /** Change its name, look or repository. */
  onEditProject: (project: PhoneProject) => void;
  onNewProject: () => void;
  /** Pairing again, offered where a desktop no longer accepts this phone; absent, the words alone. */
  onPairAgain?: () => void;
}) {
  const {
    chats,
    projects,
    projectPlaces,
    failures,
    stale,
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
    transferChat,
    transferMachines,
    changeChat,
    saidPlaces,
    recentWorkspaces,
    streamingDesktops,
    canStart,
    chatGrouping: view,
    chatRowStyle,
    chatLineDetail,
  } = useChats();
  // A project's chat is behind its project's row above the list.
  const rows = useMemo(() => chatsOutsideProjects(chats), [chats]);
  const { sessions } = useSessionData();
  const styles = useThemedStyles(createStyles);
  const theme = useTheme();
  const content = useListContentStyle(space["2xs"]);
  const footInset = useScreenBottomInset();
  const [query, setQuery] = useState("");
  // The list filters on a deferred copy, so a keystroke paints in the field
  // before the list redraws for it.
  const deferredQuery = useDeferredValue(query);
  // What was said in the chats, searched beside their names once the typing pauses.
  const said = useSaidSearch(saidPlaces, deferredQuery);
  const search = useExpandingSearch(() => setQuery(""));
  // The chat a long press asked about: its sheet offers what the desktop's
  // row menu does for a paired machine's chat, as far as the desktop takes it.
  const [menuRow, setMenuRow] = useState<ChatListRow | null>(null);
  // Snooze and Move to folder open a sheet of their own from that one: on
  // iOS it opens once the first has gone, or it never appears.
  const sheetHandoff = useSheetHandoff();
  // The chat whose Snooze is choosing a wake time, from its swipe, its sheet or its screen-reader action.
  const [snoozeRow, setSnoozeRow] = useState<ChatListRow | null>(null);
  const [snoozeCustom, setSnoozeCustom] = useState(false);
  // The chat whose Move to folder is choosing a project, and that desktop's
  // projects once read: null while they are read, an error's words if they
  // could not be.
  const [moveRow, setMoveRow] = useState<ChatListRow | null>(null);
  const [moveTo, setMoveTo] = useState<
    { projects: PickableProject[]; current: string | null } | { failed: string } | null
  >(null);
  // The chat whose "Continue on another machine" is choosing one, and the
  // machines that have its repository: null while they are looked for.
  const [transferRow, setTransferRow] = useState<ChatListRow | null>(null);
  const [transferTo, setTransferTo] = useState<TransferMachine[] | null>(null);
  // The chat being renamed, and the name as typed so far.
  const [renameRow, setRenameRow] = useState<ChatListRow | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  // The sheet puts the keyboard away as it opens, so the field is focused
  // once it has slid up rather than as it mounts.
  const renameInput = useRef<TextInput>(null);
  useEffect(() => {
    if (!renameRow) return;
    const timer = setTimeout(() => renameInput.current?.focus(), 350);
    return () => clearTimeout(timer);
  }, [renameRow]);
  // The Snoozed shelf, closed until opened, as each project's is on the desktop.
  const [shelfOpen, setShelfOpen] = useState(false);
  // One row is swiped open at a time; the list's scroll waits while one is dragged.
  const openSwipe = useRef<(() => void) | null>(null);
  const [swiping, setSwiping] = useState(false);
  const swipeOpened = useCallback((shut: () => void) => {
    if (openSwipe.current && openSwipe.current !== shut) openSwipe.current();
    openSwipe.current = shut;
  }, []);
  const shutSwipe = useCallback(() => {
    openSwipe.current?.();
    openSwipe.current = null;
  }, []);
  // The chat the person went into, so coming back marks it seen at the moment
  // they left it: a turn that ended while it was open was watched, not missed.
  const openedChat = useRef<string | null>(null);

  // On every return to the list, not only the first: a chat opened from here
  // has moved on by the time the person comes back. The chats are read
  // afresh; the workspaces that name them only when one is new.
  useFocusEffect(
    useCallback(() => {
      if (openedChat.current) {
        markChatOpened(openedChat.current);
        openedChat.current = null;
      }
      void revalidate();
    }, [markChatOpened, revalidate]),
  );
  // The pull's own spinner, only for a pull: a read the list makes by itself
  // shows nothing over the chats, and the first one has the skeleton.
  const [pulled, setPulled] = useState(false);
  const pull = () => {
    setPulled(true);
    void refresh().finally(() => setPulled(false));
  };
  const refreshControl = useRefreshControl(pull, pulled);

  // A desktop whose chats are last-known is not polled every few seconds for
  // them: its rows claim no live work, and its reads back off on the slow poll.
  const anyWorking = rows.some(
    (row) => row.thread.phase === "running" || row.thread.phase === "starting" || chatWorksInBackground(row.thread),
  );

  const now = useNow(anyWorking);
  // How long the safety net waits, read by the follower below each time it
  // waits, so that an agent starting or stopping does not start it again.
  const safetyMs = useRef(CHAT_LIST_SLOW_POLL_MS);
  safetyMs.current = anyWorking ? LIST_POLL_MS : CHAT_LIST_SLOW_POLL_MS;
  // Kept current while in front, not only when navigated back to: coming
  // back to the app, which focus does not announce, reads the chats, and so
  // does each desktop saying that its list changed, so a row's "Working" and
  // the bell's notices built from the list do not stay as they were left. A
  // list read only on navigation is a list of how things were when the person
  // last looked, which on a phone can be hours.
  //
  // A glance at the notification shade is not such a return, and reads
  // nothing, unless the follower below let a read go by while the app was out
  // of front: a change that a desktop said then is read on the way back,
  // however short the spell was.
  const readMissed = useRef(false);
  useFocusEffect(
    useCallback(
      () =>
        watchForeground(AppState, (awayMs) => {
          if (awayMs < REAL_BACKGROUND_MS && !readMissed.current) return;
          readMissed.current = false;
          void revalidate();
        }),
      [revalidate],
    ),
  );
  // A burst of changes is one read, and none starts while another is out
  // (`createChatListFollow`). A slow safety net still catches a desktop from
  // before the push, a change this phone did not hear, or a desktop that
  // stopped answering or dropped this pairing. Every read asks only the
  // desktops due one: a desktop that keeps failing waits out its own backoff
  // (`chatListPollDue`).
  useFocusEffect(
    useCallback(() => {
      const follow = createChatListFollow({
        // Never a read already out, which may predate the change (`pollAfterChange`).
        read: () => {
          if (AppState.currentState === "active") return pollAfterChange();
          readMissed.current = true;
          return Promise.resolve();
        },
        safetyMs: () => safetyMs.current,
      });
      const stopHearing = followChanges(follow.changed);
      return () => {
        stopHearing();
        follow.stop();
      };
    }, [followChanges, pollAfterChange]),
  );
  // The Connection view's headers name the desktop or machine, so its rows do not.
  const severalDesktops = streamingDesktops > 1 && view !== "connection";
  const lineDetail = chatRowStyle === "line" ? chatLineDetail : null;
  // The line each chat found only by what was said in it shows, by row.
  const saidLines = useMemo(
    () =>
      new Map(
        rows.flatMap((row) => {
          const line = saidLineOf(row, said, deferredQuery);
          return line ? [[rowKey(row), line] as const] : [];
        }),
      ),
    [deferredQuery, rows, said],
  );
  // One line has no room for its machine, so it is named only where two machines
  // list a chat under one title, which would else be two rows alike.
  const twins = useMemo(() => {
    if (!lineDetail || !severalDesktops || lineDetail === "connection" || lineDetail === "both") return NO_TWINS;
    const homes = new Map<string, Set<string>>();
    for (const row of rows) {
      const { title } = chatRowTitle(row);
      homes.set(title, (homes.get(title) ?? new Set()).add(row.deviceId));
    }
    return new Set([...homes].flatMap(([title, on]) => (on.size > 1 ? [title] : [])));
  }, [lineDetail, rows, severalDesktops]);
  const sections = useMemo<Section[]>(() => {
    const matching = rows.filter((row) => matchesChatSearch(row, deferredQuery) || saidLines.has(rowKey(row)));
    // Sleeping chats leave the list for a Snoozed shelf at its foot, soonest
    // to wake first, as they leave the desktop sidebar's for each project's.
    // A search opens it: a chat looked for by name is shown where it sleeps.
    const { awake, asleep } = splitSnoozed(matching, now);
    const open = shelfOpen || deferredQuery.trim().length > 0;
    const shelf: Section[] = asleep.length
      ? [{ key: "snoozed", title: appCopy.phone.conversations.conversationsScreen.snoozed, data: open ? asleep : [], shelf: { count: asleep.length, open } }]
      : [];
    if (view === "project") {
      return [
        ...groupChatsByProject(awake, now).map((group) => ({
          key: group.key,
          title: group.projectName,
          hue: group.projectHue,
          projectless: group.projectless,
          on: streamingDesktops > 1 ? group.desktopName : null,
          data: group.rows,
        })),
        ...shelf,
      ];
    }
    if (view === "connection") {
      return [
        ...groupChatsByConnection(awake, now).map((group) => ({
          key: `connection-${group.key}`,
          title: group.name,
          connection: { mark: chatHostMark(group.rows[0]?.thread.host) },
          on: streamingDesktops > 1 ? group.desktopName : null,
          data: group.rows,
        })),
        ...shelf,
      ];
    }
    if (view === "date") {
      // Newest message first, then cut into Today, Yesterday and the weeks
      // before; the cut keeps that order. Stable, so chats on one instant keep
      // the order the desktops listed them in.
      const newest = [...awake].sort((a, b) => chatRecencyAt(b) - chatRecencyAt(a));
      return [
        ...chatDateSections(newest, now).map((group) => ({ key: `date-${group.section}`, title: group.title, data: group.rows })),
        ...shelf,
      ];
    }
    const { recent, earlier } = chatSections(awake, now);
    return [
      ...(recent.length ? [{ key: "recent", title: null, data: recent }] : []),
      ...(earlier.length ? [{ key: "earlier", title: appCopy.phone.conversations.conversationsScreen.earlier, data: earlier }] : []),
      ...shelf,
    ];
  }, [now, deferredQuery, rows, saidLines, shelfOpen, streamingDesktops, view]);

  const open = useCallback(
    (row: ChatListRow) => {
      const key = chatOpenedKey(row.deviceId, row.thread.agentId);
      markChatOpened(key);
      openedChat.current = key;
      onOpen({ deviceId: row.deviceId, thread: row.thread });
    },
    [markChatOpened, onOpen],
  );

  // The row goes at once; a refusal brings it back with a toast saying why,
  // and a settle the desktop took offers Undo in one.
  const settle = useCallback(
    (row: ChatListRow) => {
      setMenuRow(null);
      void settleChat(row);
    },
    [settleChat],
  );
  // Snooze asks when: the wake times sheet. Choosing one moves the row to the
  // shelf at once, and the toast that says so offers Undo.
  // From the chat's sheet, the wake times open once it has gone; a swipe or a
  // screen-reader action, with no sheet open, opens them at once.
  const askSnooze = useCallback(
    (row: ChatListRow, fromSheet = false) => {
      setMenuRow(null);
      setSnoozeCustom(false);
      if (fromSheet) sheetHandoff.after(() => setSnoozeRow(row));
      else setSnoozeRow(row);
    },
    [sheetHandoff],
  );
  const snoozeUntil = useCallback(
    (row: ChatListRow, until: number) => {
      setSnoozeRow(null);
      void snoozeChat(row, until);
    },
    [snoozeChat],
  );
  const wake = useCallback(
    (row: ChatListRow) => {
      setMenuRow(null);
      void snoozeChat(row, null);
    },
    [snoozeChat],
  );
  // Move to folder asks where: the desktop's projects, read as New reads
  // them. Choosing another moves the chat there; its own closes the sheet.
  const readMoveTo = useCallback(
    (row: ChatListRow) => {
      setMoveTo(null);
      const read = recentWorkspaces(row.deviceId);
      if (!read) {
        setMoveTo({ failed: appCopy.phone.conversations.chatsContext.theDesktopDidNotAnswer });
        return;
      }
      void read
        .then((listed) =>
          setMoveTo(
            listed.ok
              ? moveTargets(listed.data ?? [], row.thread.workspaceId)
              : { failed: listed.message ?? appCopy.phone.conversations.chatsContext.theDesktopDidNotAnswer },
          ),
        )
        .catch(() => setMoveTo({ failed: appCopy.phone.conversations.chatsContext.theDesktopDidNotAnswer }));
    },
    [recentWorkspaces],
  );
  const askMove = useCallback(
    (row: ChatListRow) => {
      setMenuRow(null);
      sheetHandoff.after(() => setMoveRow(row));
      readMoveTo(row);
    },
    [readMoveTo, sheetHandoff],
  );
  const transferAsk = useRef(0);
  const askTransfer = useCallback(
    (row: ChatListRow) => {
      const ask = ++transferAsk.current;
      setMenuRow(null);
      setTransferTo(null);
      sheetHandoff.after(() => setTransferRow(row));
      void transferMachines({ deviceId: row.deviceId, workspaceId: row.thread.workspaceId })
        .catch(() => [])
        // A late answer for a chat asked about before is not this chat's.
        .then((found) => {
          if (ask === transferAsk.current) setTransferTo(found);
        });
    },
    [sheetHandoff, transferMachines],
  );
  const moveInto = useCallback(
    (row: ChatListRow, project: PickableProject, current: boolean) => {
      setMoveRow(null);
      if (!current) void moveChat(row, project);
    },
    [moveChat],
  );
  // The row goes green the moment the desktop answers; a refusal says why.
  const markUnread = useCallback(
    (row: ChatListRow) => {
      setMenuRow(null);
      void markUnreadChat(row);
    },
    [markUnreadChat],
  );
  // Star, colour and the two switches change in place, as on the desktop,
  // where they are rows that stay open to show the change: the sheet shows
  // the new state at once and puts the old one back if the desktop refuses.
  const changeInSheet = useCallback(
    (row: ChatListRow, change: ChatChange, shown: Partial<ChatListRow["thread"]>) => {
      const same = (current: ChatListRow | null) =>
        current !== null && current.deviceId === row.deviceId && current.thread.agentId === row.thread.agentId;
      const before = row.thread;
      setMenuRow((current) => (same(current) ? { ...current!, thread: { ...current!.thread, ...shown } } : current));
      void changeChat(row, change).then((done) => {
        if (!done) setMenuRow((current) => (same(current) ? { ...current!, thread: before } : current));
      });
    },
    [changeChat],
  );
  const askRename = useCallback(
    (row: ChatListRow) => {
      setMenuRow(null);
      setRenameDraft(chatRowTitle(row).title);
      sheetHandoff.after(() => setRenameRow(row));
    },
    [sheetHandoff],
  );
  const saveRename = useCallback(() => {
    const row = renameRow;
    const name = renameDraft.trim();
    setRenameRow(null);
    if (row && name && name !== chatRowTitle(row).title) void changeChat(row, { kind: "rename", name });
  }, [changeChat, renameDraft, renameRow]);
  const offersMarkUnread = (row: ChatListRow) =>
    markUnreadOffered(row, { now, openedAt: openedAt[chatOpenedKey(row.deviceId, row.thread.agentId)] ?? null });

  const trimmed = deferredQuery.trim();
  const shownProjects = trimmed ? projects.filter((project) => matchesProjectSearch(project, trimmed)) : projects;
  const projectsShown = shownProjects.length > 0 || (!trimmed && projectPlaces.length > 0);
  const newButton = useStepsAside();
  return (
    <ScreenFrame
      ground="quiet"
      overlay={
        <ExpandingSearch
          accessibilityLabel={appCopy.phone.conversations.conversationsScreen.searchChatsByTitleProject}
          onChangeText={setQuery}
          onClose={search.close}
          open={search.open}
          origin={search.origin}
          placeholder={appCopy.phone.conversations.conversationsScreen.searchChats}
          progress={search.progress}
          ref={search.inputRef}
          value={query}
        />
      }
      trailing={
        <Animated.View
          importantForAccessibility={search.open ? "no-hide-descendants" : "auto"}
          onLayout={search.onTrailingLayout}
          pointerEvents={search.open ? "none" : "auto"}
          style={[styles.trailing, { opacity: search.buttonsOpacity }]}
        >
          {/* The person's agents, once they are on. */}
          <AgentsButton onOpenAgents={onOpenAgents} sessions={sessions} />
          <CircleButton
            active={search.open}
            icon={<SearchIcon size={iconSize.md} tone="textPrimary" />}
            label={appCopy.phone.conversations.conversationsScreen.searchChats}
            onPress={search.show}
          />
          {onOpenScheduled ? (
            <CircleButton
              icon={<ScheduleIcon size={iconSize.md} tone="textPrimary" />}
              label={appCopy.phone.conversations.conversationsScreen.scheduledAgents}
              onPress={onOpenScheduled}
            />
          ) : null}
          <CircleButton
            badge={noticeCount > 0}
            icon={<BellIcon size={iconSize.md} tone="textPrimary" />}
            label={noticeCount > 0 ? appCopy.phone.conversations.conversationsScreen.noticesOpen(noticeCount) : appCopy.phone.conversations.conversationsScreen.notices}
            onPress={onOpenNotices}
          />
          {/* Only while a newer build is waiting (Android). */}
          <AppUpdateButton />
          <CircleButton icon={<GearIcon size={iconSize.md} tone="textPrimary" />} label={appCopy.phone.conversations.conversationsScreen.settings} onPress={onOpenSettings} />
        </Animated.View>
      }
      monogram={!search.open}
    >
      <SectionList<ChatListRow, Section>
        // The last rows scroll clear of the New button.
        contentContainerStyle={canStart ? [content, { paddingBottom: footInset + space["2xl"] + NEW_BUTTON + space.lg }] : content}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        onScroll={newButton.onScroll}
        onScrollBeginDrag={shutSwipe}
        scrollEventThrottle={32}
        scrollEnabled={!swiping}
        keyExtractor={rowKey}
        ListEmptyComponent={
          streamingDesktops && !loaded ? (
            <ChatListSkeleton line={chatRowStyle === "line"} />
          ) : (said.searching && streamingDesktops) || (trimmed && shownProjects.length) ? null : streamingDesktops && !trimmed && !stale.length && failures.length >= streamingDesktops ? (
            // Nothing to list because no desktop answered: said here, in the
            // empty list, never above chats.
            <CantReach names={failures} onRetry={pull} retrying={pulled} />
          ) : !streamingDesktops ? (
            <StateBlock body={WORDS.updateBuildDogOnTheDesktop} icon={<RemoteMachineGlyph size={iconSize.md} />} title={WORDS.chatsNotShared} />
          ) : trimmed ? (
            <StateBlock
              body={said.failed ? WORDS.messagesNotSearched : WORDS.tryOtherWords}
              icon={<SearchIcon size={iconSize.md} tone="textMuted" />}
              second={{ label: WORDS.clearSearch, onPress: () => setQuery("") }}
              title={said.failed ? WORDS.noChatNamesMatch(trimmed) : WORDS.noChatsMatch(trimmed)}
            />
          ) : stale.length ? null : (
            <StateBlock
              action={canStart ? { label: WORDS.newChat, onPress: onNew } : null}
              body={canStart ? WORDS.noChatsYetStartOne : WORDS.noChatsYetStartOne2}
              icon={<PlusIcon size={iconSize.md} tone="textMuted" />}
              title={WORDS.noChatsYet}
            />
          )
        }
        ListHeaderComponent={
          // Only a desktop that refused this phone is named, beside the way
          // back in or the side to update: its chats stay below as they were
          // last listed.
          // One that is only offline is left out of the list without a word.
          <>
            {stale.length ? (
              <View style={styles.staleBlock}>
                {stale.map((entry) => (
                  <Text accessibilityRole="alert" key={entry.deviceId} style={styles.stale}>
                    {chatListStaleWords(entry, now)}
                  </Text>
                ))}
                {onPairAgain && stale.some((entry) => entry.kind === "signed-out") ? (
                  <PrimaryButton
                    label={appCopy.phone.conversations.chatListStale.pairAgain}
                    onPress={onPairAgain}
                    variant="secondary"
                  />
                ) : null}
              </View>
            ) : null}
            {projectsShown ? (
              <ProjectsSection
                nameMachines={streamingDesktops > 1 || projectPlaces.length > 1}
                onEdit={onEditProject}
                onNew={!trimmed && projectPlaces.length ? onNewProject : undefined}
                onOpen={onOpenProject}
                projects={shownProjects}
              />
            ) : null}
            {/* Names the list where nothing else would tell it from the projects. */}
            {projectsShown && sections[0] && sections[0].title === null ? (
              <Text accessibilityRole="header" style={styles.sectionTitle}>
                {appCopy.projects.chats}
              </Text>
            ) : null}
          </>
        }
        // Below what is found already, so nothing moves while the rest is looked for.
        ListFooterComponent={
          said.searching && loaded ? (
            <View accessibilityLiveRegion="polite" style={styles.searching}>
              <Text style={styles.searchingText}>{appCopy.phone.conversations.conversationsScreen.searchingMessages}</Text>
              <WorkingMark size={12} />
            </View>
          ) : null
        }
        refreshControl={refreshControl}
        // The clock reaches a row only as the words it draws from it, so a
        // tick that moves no row's time or surface leaves every row as drawn.
        renderItem={({ item, section }) => {
          const unreadable = offersMarkUnread(item);
          const asleep = section.key === "snoozed";
          const snoozable = !asleep && snoozeOffered(item);
          // A project's header names its machine; the Snoozed shelf has no such header.
          const machineUnsaid = view !== "project" || asleep;
          return (
            <ChatRow
              asleep={asleep}
              onMarkUnread={unreadable ? markUnread : undefined}
              onOpenPullRequest={onOpenPullRequest?.(item.deviceId) ?? undefined}
              onMenu={item.settleable || unreadable || snoozable || (asleep && item.snoozable) ? setMenuRow : undefined}
              onOpen={open}
              onSettle={item.settleable ? settle : undefined}
              onSnooze={snoozable ? askSnooze : undefined}
              onSwipeOpen={swipeOpened}
              onSwiping={setSwiping}
              onWake={asleep && item.snoozable ? wake : undefined}
              lineDetail={lineDetail}
              nameMachine={machineUnsaid && twins.has(chatRowTitle(item).title)}
              query={saidLines.has(rowKey(item)) ? trimmed : undefined}
              row={item}
              said={saidLines.get(rowKey(item))}
              settled={section.key === "earlier"}
              showConnection={view !== "connection" || asleep}
              showDesktop={severalDesktops && machineUnsaid}
              showProject={view !== "project" || asleep}
              state={chatRowState(item.thread, {
                now,
                openedAt: openedAt[chatOpenedKey(item.deviceId, item.thread.agentId)] ?? null,
              })}
              time={
                asleep && item.thread.snoozedUntil !== undefined
                  ? `in ${snoozeWakeLabel(item.thread.snoozedUntil, now)}`
                  : formatChatSettledAt(chatRestingAt(item.thread), now)
              }
            />
          );
        }}
        renderSectionHeader={({ section }) =>
          section.shelf ? (
            <ShelfHeader
              count={section.shelf.count}
              onToggle={() => setShelfOpen((current) => !current)}
              open={section.shelf.open}
            />
          ) : section.connection ? (
            <ConnectionHeader count={section.data.length} mark={section.connection.mark} name={section.title ?? ""} on={section.on} />
          ) : view === "project" ? (
            <ProjectHeader
              count={section.data.length}
              hue={section.hue ?? null}
              name={section.title ?? "Other"}
              on={section.on}
              projectless={section.projectless === true}
            />
          ) : section.title ? (
            <Text accessibilityRole="header" style={styles.sectionTitle}>
              {section.title}
            </Text>
          ) : null
        }
        sections={sections}
        stickySectionHeadersEnabled={false}
        style={styles.list}
      />
      {canStart ? (
        <Animated.View
          pointerEvents={newButton.away ? "none" : "box-none"}
          style={[styles.fab, { bottom: footInset + space["2xl"] }, newButton.style]}
        >
          <CircleButton
            icon={<PlusIcon size={iconSize.lg} tone="buttonInk" />}
            label={appCopy.phone.conversations.conversationsScreen.new}
            onPress={onNew}
            size={NEW_BUTTON}
            variant="primary"
          />
        </Animated.View>
      ) : null}
      <BottomSheet
        onClose={() => setMenuRow(null)}
        onDismiss={sheetHandoff.onDismiss}
        title={menuRow ? chatRowTitle(menuRow).title : appCopy.phone.conversations.conversationsScreen.chat}
        visible={menuRow !== null}
      >
        {menuRow && offersMarkUnread(menuRow) ? (
          <SheetOption
            icon={<BellIcon size={iconSize.sm} />}
            label={appCopy.phone.conversations.conversationsScreen.markUnread}
            onPress={() => markUnread(menuRow)}
          />
        ) : null}
        {menuRow?.settleable ? (
          <SheetOption icon={<PencilIcon size={iconSize.sm} />} label={appCopy.phone.conversations.conversationsScreen.rename} onPress={() => askRename(menuRow)} />
        ) : null}
        {/* A chat in a worktree stays with it, as on the desktop: the option
            says so rather than going missing. */}
        {menuRow?.movable ? (
          <SheetOption
            disabled={Boolean(menuRow.worktree)}
            icon={<FolderGlyph size={iconSize.sm} />}
            label={appCopy.phone.conversations.conversationsScreen.moveToProject}
            onPress={() => askMove(menuRow)}
            sub={menuRow.worktree ? appCopy.phone.conversations.conversationsScreen.inAWorktree : undefined}
          />
        ) : null}
        {menuRow?.transferable ? (
          <SheetOption
            icon={<RemoteMachineGlyph size={iconSize.sm} />}
            label={appCopy.workspace.sidebar.contextMenus.continueOnAnotherMachine}
            onPress={() => askTransfer(menuRow)}
          />
        ) : null}
        {menuRow?.settleable ? (
          <SheetOption
            icon={<StarIcon size={iconSize.sm} />}
            label={
              menuRow.thread.highlight?.starred
                ? appCopy.phone.conversations.conversationsScreen.unstar
                : appCopy.phone.conversations.conversationsScreen.star
            }
            onPress={() => {
              const starred = !menuRow.thread.highlight?.starred;
              changeInSheet(menuRow, { kind: "star", starred }, { highlight: highlightWith(starred, menuRow.thread.highlight?.color) });
            }}
          />
        ) : null}
        {menuRow?.settleable ? (
          <SheetOption
            icon={<CheckIcon size={iconSize.sm} />}
            label={appCopy.phone.conversations.conversationsScreen.settle}
            onPress={() => settle(menuRow)}
            sub={appCopy.phone.conversations.conversationScreen.settleSub(menuRow.desktopName)}
          />
        ) : null}
        {menuRow && !isChatSnoozed(menuRow.thread, now) && snoozeOffered(menuRow) ? (
          <SheetOption
            icon={<ScheduleIcon size={iconSize.sm} />}
            label={appCopy.phone.conversations.conversationsScreen.snooze}
            onPress={() => askSnooze(menuRow, true)}
          />
        ) : null}
        {menuRow?.snoozable && isChatSnoozed(menuRow.thread, now) ? (
          <SheetOption icon={<ScheduleIcon size={iconSize.sm} />} label={appCopy.phone.conversations.conversationsScreen.wakeNow} onPress={() => wake(menuRow)} />
        ) : null}
        {menuRow?.settleable ? (
          <SheetOption
            icon={<CheckIcon size={iconSize.sm} />}
            label={appCopy.phone.conversations.conversationsScreen.autoSettle}
            onPress={() => {
              const enabled = menuRow.thread.autoSettle !== true;
              changeInSheet(menuRow, { kind: "auto-settle", enabled }, { autoSettle: enabled ? true : undefined });
            }}
            sub={WORDS.autoSettleSub}
            switchedOn={menuRow.thread.autoSettle === true}
          />
        ) : null}
        {/* Only a Claude chat compacts by itself yet: another says so, as on
            the desktop. A desktop that does not list the switch has no row. */}
        {menuRow?.settleable && menuRow.thread.autoCompact !== undefined ? (
          chatThreadCli(menuRow.thread) === "claude-code" ? (
            <SheetOption
              icon={<CollapseIcon size={iconSize.sm} />}
              label={appCopy.phone.conversations.conversationsScreen.autoCompact}
              onPress={() => {
                const enabled = !menuRow.thread.autoCompact;
                changeInSheet(menuRow, { kind: "auto-compact", enabled }, { autoCompact: enabled });
              }}
              sub={WORDS.autoCompactSub}
              switchedOn={menuRow.thread.autoCompact === true}
            />
          ) : (
            <SheetOption
              disabled
              icon={<CollapseIcon size={iconSize.sm} />}
              label={appCopy.phone.conversations.conversationsScreen.autoCompact}
              onPress={() => undefined}
              sub={appCopy.phone.conversations.conversationsScreen.claudeOnly}
              switchedOn={false}
            />
          )
        ) : null}
        {menuRow?.settleable ? (
          <HighlightSwatches
            onPick={(color) => {
              const starred = menuRow.thread.highlight?.starred === true;
              changeInSheet(menuRow, { kind: "color", color }, { highlight: highlightWith(starred, color) });
            }}
            value={menuRow.thread.highlight?.color ?? null}
          />
        ) : null}
      </BottomSheet>
      <BottomSheet
        onClose={() => setRenameRow(null)}
        title={
          renameRow
            ? appCopy.phone.conversations.conversationsScreen.renameTitle(chatRowTitle(renameRow).title)
            : appCopy.phone.conversations.conversationsScreen.rename
        }
        visible={renameRow !== null}
      >
        <TextInput
          accessibilityLabel={appCopy.phone.conversations.conversationsScreen.chatName}
          maxLength={500}
          onChangeText={setRenameDraft}
          onSubmitEditing={saveRename}
          placeholder={appCopy.phone.conversations.conversationsScreen.chatName}
          placeholderTextColor={theme.colors.textSubtle}
          ref={renameInput}
          returnKeyType="done"
          selectTextOnFocus
          style={styles.renameInput}
          value={renameDraft}
        />
        <PrimaryButton
          disabled={!renameDraft.trim()}
          label={appCopy.phone.conversations.conversationsScreen.save}
          onPress={saveRename}
        />
      </BottomSheet>
      <BottomSheet
        onClose={() => setMoveRow(null)}
        title={
          moveRow
            ? appCopy.phone.conversations.conversationsScreen.moveTitle(chatRowTitle(moveRow).title)
            : appCopy.phone.conversations.conversationsScreen.moveToProject
        }
        visible={moveRow !== null}
      >
        {moveRow && moveTo === null ? (
          <View style={styles.sheetLoading}><SkeletonRows label={appCopy.phone.conversations.conversationsScreen.readingProjects} /></View>
        ) : null}
        {moveRow && moveTo && "failed" in moveTo ? (
          <StateBlock
            action={{ label: WORDS.tryAgain, onPress: () => readMoveTo(moveRow) }}
            body={moveTo.failed}
            failed
            title={WORDS.couldNotReadProjects}
          />
        ) : null}
        {moveRow && moveTo && "projects" in moveTo
          ? moveTo.projects.length === 0 || moveTo.projects.every((project) => project.key === moveTo.current)
            ? [<Text key="none" style={styles.empty}>{appCopy.phone.conversations.conversationsScreen.noOtherProject}</Text>]
            : moveTo.projects.map((project) => (
                <SheetOption
                  key={project.key}
                  label={project.projectName}
                  onPress={() => moveInto(moveRow, project, project.key === moveTo.current)}
                  selected={project.key === moveTo.current}
                  sub={project.key === moveTo.current ? appCopy.phone.conversations.conversationsScreen.current : undefined}
                />
              ))
          : null}
      </BottomSheet>
      <BottomSheet
        onClose={() => setTransferRow(null)}
        title={appCopy.workspace.sidebar.contextMenus.continueOnAnotherMachine}
        visible={transferRow !== null}
      >
        {transferRow && transferTo === null ? (
          <View style={styles.sheetLoading}><SkeletonRows label={appCopy.phone.conversations.conversationsScreen.readingProjects} /></View>
        ) : null}
        {transferRow && transferTo?.length === 0
          ? [<Text key="none" style={styles.empty}>{appCopy.workspace.sidebar.chatMenuTooltips.noOtherMachineHasIt}</Text>]
          : null}
        {transferRow && transferTo?.length ? (
          <Text style={styles.empty}>{appCopy.panels.agentChat.chatTransfer.whatMovesTo}</Text>
        ) : null}
        {transferRow && transferTo
          ? transferTo.map((machine) => (
              <SheetOption
                key={machine.place.environmentId}
                label={machine.place.name}
                onPress={() => {
                  setTransferRow(null);
                  void transferChat(
                    {
                      deviceId: transferRow.deviceId,
                      workspaceId: transferRow.thread.workspaceId,
                      agentId: transferRow.thread.agentId,
                      title: chatRowTitle(transferRow).title,
                    },
                    machine,
                  );
                  // Its chat says how far the move is.
                  onOpen({ deviceId: transferRow.deviceId, thread: transferRow.thread });
                }}
              />
            ))
          : null}
      </BottomSheet>
      <BottomSheet
        onClose={() => setSnoozeRow(null)}
        title={snoozeRow ? appCopy.phone.conversations.conversationsScreen.snooze2(chatRowTitle(snoozeRow).title) : appCopy.phone.conversations.conversationsScreen.snooze}
        visible={snoozeRow !== null}
      >
        {snoozeRow && snoozeCustom ? (
          <SnoozeTimePicker
            label={appCopy.phone.conversations.conversationsScreen.snooze}
            onPick={(wakeAt) => snoozeUntil(snoozeRow, wakeAt)}
          />
        ) : null}
        {snoozeRow && !snoozeCustom
          ? [
              ...resolveSnoozePresets(Date.now()).map((preset) => (
                <SheetOption
                  key={preset.id}
                  label={preset.label}
                  onPress={() => snoozeUntil(snoozeRow, preset.wakeAt)}
                  sub={preset.whenLabel}
                />
              )),
              <SheetOption
                key="custom"
                label={appCopy.phone.conversations.snoozeLogic.custom}
                onPress={() => setSnoozeCustom(true)}
              />,
            ]
          : null}
      </BottomSheet>
    </ScreenFrame>
  );
}

/**
 * A chat's highlight colour, as the desktop's row menu picks it: no colour,
 * then the seven hues, the chosen one ringed. Picking the chosen one again
 * leaves it as it is.
 */
function HighlightSwatches({
  value,
  onPick,
}: {
  value: ConversationHighlightColor | null;
  onPick: (color: ConversationHighlightColor | null) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { isDark } = useTheme();
  const words = appCopy.phone.conversations.conversationsScreen;
  return (
    <View style={styles.swatches}>
      {[null, ...CONVERSATION_HIGHLIGHT_COLORS].map((color) => {
        const chosen = color === value;
        return (
          <Pressable
            accessibilityLabel={color ? words.highlightColor(color, chosen) : words.noColor}
            accessibilityRole="button"
            accessibilityState={{ selected: chosen }}
            key={color ?? "none"}
            onPress={() => (chosen ? undefined : onPick(color))}
            style={styles.swatchHit}
          >
            <View style={[styles.swatchRing, chosen ? styles.swatchChosen : null]}>
              <View
                style={[
                  styles.swatch,
                  color ? { backgroundColor: conversationHighlightHexByTheme[isDark ? "dark" : "light"][color] } : styles.swatchNone,
                ]}
              />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The top bar's search: whether it is open, and the one 0→1 value its growth
 * and the bar buttons' fade both run on. Opening focuses the field as it
 * starts to grow, so the keyboard rises with the field rather than after it; closing (the close
 * mark or Android's back) drops the keyboard, empties the query and shrinks
 * it back into the button. Reduced motion jumps instead of growing.
 */
function useExpandingSearch(onClosed: () => void) {
  const reducedMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [origin, setOrigin] = useState(0);
  const progress = useRef(new Animated.Value(0)).current;
  const inputRef = useRef<TextInput>(null);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const buttonsOpacity = useMemo(
    () => progress.interpolate({ inputRange: [0, 0.35], outputRange: [1, 0], extrapolate: "clamp" }),
    [progress],
  );

  // Android raises the keyboard on a focus request whether or not the field
  // took the focus, and a field asked in the tick it opens does not take it:
  // the keyboard came up attached to nothing. So the field is asked on the
  // next frame, and again once grown if it still is not focused.
  const focusField = useCallback(() => {
    const input = inputRef.current;
    if (input && !input.isFocused()) input.focus();
  }, []);
  const run = useCallback(
    (toValue: 0 | 1, done?: () => void) => {
      progress.stopAnimation();
      if (reducedMotion) {
        progress.setValue(toValue);
        done?.();
        return;
      }
      Animated.timing(progress, {
        toValue,
        duration: motionDurations.base,
        easing: toValue ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) done?.();
      });
    },
    [progress, reducedMotion],
  );
  const show = useCallback(() => {
    setOpen(true);
    run(1, focusField);
  }, [focusField, run]);
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(focusField);
    return () => cancelAnimationFrame(frame);
  }, [focusField, open]);
  const close = useCallback(() => {
    inputRef.current?.blur();
    Keyboard.dismiss();
    setOpen(false);
    run(0);
    onClosedRef.current();
  }, [run]);

  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => sub.remove();
  }, [close, open]);

  // The search button leads the trailing buttons, so its disc starts the
  // trailing row's width (less the touch padding around the disc) from the
  // bar's right content edge.
  const onTrailingLayout = useCallback(
    (event: { nativeEvent: { layout: { width: number } } }) => setOrigin(event.nativeEvent.layout.width - (hitTargetMin - 40) / 2),
    [],
  );

  return { open, show, close, progress, buttonsOpacity, origin, inputRef, onTrailingLayout };
}

/**
 * The New button steps aside while the list is read downwards, where it covered
 * a row's time, and is back with the first scroll up and at the list's top. A
 * screen reader keeps it where it is: it reads nothing that is out of sight.
 */
function useStepsAside() {
  const reducedMotion = useReducedMotion();
  const [away, setAway] = useState(false);
  const last = useRef(0);
  const readAloud = useRef(false);
  useEffect(() => {
    const heard = (on: boolean) => {
      readAloud.current = on;
      if (on) setAway(false);
    };
    void AccessibilityInfo.isScreenReaderEnabled().then(heard, () => undefined);
    const listening = AccessibilityInfo.addEventListener("screenReaderChanged", heard);
    return () => listening.remove();
  }, []);
  const [aside] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const move = Animated.timing(aside, {
      toValue: away ? 1 : 0,
      duration: reducedMotion ? 0 : motionDurations.base,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    move.start();
    return () => move.stop();
  }, [aside, away, reducedMotion]);
  const onScroll = useCallback(({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    const { y } = contentOffset;
    const moved = y - last.current;
    if (Math.abs(moved) < STEP_ASIDE_AFTER) return;
    last.current = y;
    // The last rows end clear of it, and a pull past either end is not reading on.
    const atEnd = y + layoutMeasurement.height >= contentSize.height - STEP_ASIDE_AFTER;
    setAway(moved > 0 && y > 0 && !atEnd && !readAloud.current);
  }, []);
  return {
    away,
    onScroll,
    style: {
      opacity: aside.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
      transform: [{ translateY: aside.interpolate({ inputRange: [0, 1], outputRange: [0, NEW_BUTTON] }) }],
    },
  };
}
/** How far a finger has to move the list before the New button answers it. */
const STEP_ASIDE_AFTER = 8;

/**
 * One chat as the desktop sidebar draws it. In the recent view, three lines:
 * the project in its hue with the time, the title summary (with the agent's
 * name beside it only where a workspace holds several chats), then the CLI's
 * mark and what the chat is doing. The project view drops the first line,
 * since the header above has already named the project.
 *
 * One line, where Settings asks for it: the title, with the connection, the
 * project, both or neither before it, and the same trailing seat. The
 * surfaces stay; the CLI's mark, the model and the pull request do not, and
 * the pull request is still the row's action.
 *
 * Memoised: the list draws every row whenever the screen renders (a refresh,
 * a search keystroke, the clock), and a row whose chat has not moved is the
 * row it was.
 */
const ChatRow = memo(function ChatRow({
  row,
  said,
  query,
  state,
  time,
  settled,
  asleep,
  showDesktop,
  showProject,
  showConnection,
  lineDetail,
  nameMachine,
  onOpen,
  onMenu,
  onSettle,
  onSnooze,
  onWake,
  onMarkUnread,
  onSwipeOpen,
  onSwiping,
  onOpenPullRequest,
}: {
  row: ChatListRow;
  /** The message that a search found the chat by, and what was searched for; absent on any other row. */
  said?: SaidLine;
  query?: string;
  /** `chatRowState` for this chat now. */
  state: ChatRowState;
  /** When it last moved, as the seat says it (`formatChatSettledAt`). */
  time: string;
  /** Under "Earlier": the title drops to the resting ink, as a read mail does. */
  settled: boolean;
  /** On the Snoozed shelf: `time` is when it wakes. */
  asleep: boolean;
  showDesktop: boolean;
  showProject: boolean;
  /** Whether the row may name where it runs: not under a Connection header, which already has. */
  showConnection: boolean;
  /** What a one-line row shows before its title; null draws the row on two lines. */
  lineDetail: ChatLineDetail | null;
  /** A one-line row whose title another machine's row has too: it names its machine. */
  nameMachine: boolean;
  onOpen: (row: ChatListRow) => void;
  /** The row's long press: a sheet of what can be done to the chat. Absent where nothing can. */
  onMenu?: (row: ChatListRow) => void;
  /** Settle, as the screen reader's action on the row; absent where the desktop does not take it. */
  onSettle?: (row: ChatListRow) => void;
  /** Mark unread, as the screen reader's action on the row; absent where it is not offered. */
  onMarkUnread?: (row: ChatListRow) => void;
  /** Snooze (which asks when), on the row's swipe and as its action; absent where it is not offered. */
  onSnooze?: (row: ChatListRow) => void;
  /** Wake now, for a sleeping row, on its swipe and as its action. */
  onWake?: (row: ChatListRow) => void;
  /** The row's swipe came open; the list shuts the last one. */
  onSwipeOpen: (shut: () => void) => void;
  /** A swipe is being dragged, so the list holds its scroll. */
  onSwiping: (swiping: boolean) => void;
  /** The phone's own pull request viewer, where the chat's desktop serves it; absent, the browser. */
  onOpenPullRequest?: (url: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors, isDark } = useTheme();
  const { thread } = row;
  const activity = chatActivity(thread);
  const mark = chatCliMark(thread);
  const { title } = chatRowTitle(row);
  const working = activity.tone === "working";
  const projectInk = projectHueColor(row.projectHue, isDark ? "dark" : "light") ?? colors.textSubtle;
  const desktop = showDesktop ? row.desktopName : null;
  const project = showProject ? row.projectName : null;
  // Where the chat runs when that is not the desktop itself (a WSL
  // distribution, an SSH machine), and its pull request: both as the desktop
  // lists them, and absent from a desktop that does not.
  const machine = showConnection ? chatHostMark(thread.host) : null;
  const pr = pullRequestMark(thread.pullRequests, { includeClosed: false });
  // Whether a one-line row names a machine or a project besides its title.
  const leadsConnection = showConnection && (lineDetail === "connection" || lineDetail === "both");
  const leadsProject = !nameMachine && showProject && !!row.projectName && (lineDetail === "project" || lineDetail === "both");
  const lineNamed = nameMachine || leadsConnection || leadsProject;
  // The time, or the working mark while it works: at the end of the project
  // line in the recent view, of the title line in the project view.
  const seat = working ? (
    <WorkingMark size={12} />
  ) : (
    <Text style={styles.time}>{time}</Text>
  );
  // The row speaks as one element, so what is inside it, or behind its long
  // press, is offered as its actions.
  const actions = [
    ...(pr ? [{ name: "openPullRequest", label: appCopy.phone.conversations.conversationsScreen.openPullRequest(pr.text) }] : []),
    ...(onMarkUnread ? [{ name: "markUnread", label: appCopy.phone.conversations.conversationsScreen.markUnread }] : []),
    ...(onSnooze ? [{ name: "snooze", label: appCopy.phone.conversations.conversationsScreen.snooze }] : []),
    ...(onWake ? [{ name: "wake", label: appCopy.phone.conversations.conversationsScreen.wakeNow }] : []),
    ...(onSettle ? [{ name: "settle", label: appCopy.phone.conversations.conversationsScreen.settle }] : []),
  ];
  // The same, behind the row's swipe to the left: Snooze or Wake now, then
  // Settle outermost, which a full swipe does.
  const swipeActions: SwipeAction[] = [
    ...(onSnooze
      ? [
          {
            key: "snooze",
            label: appCopy.phone.conversations.conversationsScreen.snooze,
            icon: <ScheduleIcon size={iconSize.sm} tone="textPrimary" />,
            tone: "quiet" as const,
            onPress: () => onSnooze(row),
          },
        ]
      : []),
    ...(onWake
      ? [
          {
            key: "wake",
            label: appCopy.phone.conversations.conversationsScreen.wake,
            icon: <ScheduleIcon size={iconSize.sm} tone="textPrimary" />,
            tone: "quiet" as const,
            onPress: () => onWake(row),
          },
        ]
      : []),
    ...(onSettle
      ? [
          {
            key: "settle",
            label: appCopy.phone.conversations.conversationsScreen.settle,
            icon: <CheckIcon size={iconSize.sm} tone="buttonInk" />,
            tone: "primary" as const,
            onPress: () => onSettle(row),
          },
        ]
      : []),
  ];
  return (
    <SwipeRow actions={swipeActions} fullSwipe={!!onSettle} onOpen={onSwipeOpen} onSwiping={onSwiping}>
      <Pressable
        accessibilityHint={ACCESSIBILITY_HINT[state]}
        accessibilityLabel={[
          title,
          said ? [said.speaker, said.text].filter(Boolean).join(": ") : null,
          `${mark.label} chat`,
          chatModelName(thread),
          activity.text,
          project,
          project && row.worktree ? appCopy.phone.conversations.conversationsScreen.inAWorktree2 : null,
          desktop,
          machine ? `on ${machine.label}` : null,
          pr ? pr.spokenInRow : null,
          asleep ? appCopy.phone.conversations.conversationsScreen.snoozedWakes(time) : working ? null : time,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityActions={actions.length ? actions : undefined}
        onAccessibilityAction={(event) => {
          if (pr && event.nativeEvent.actionName === "openPullRequest") {
            if (onOpenPullRequest) onOpenPullRequest(pr.url);
            else openPullRequest(pr);
          }
          if (event.nativeEvent.actionName === "markUnread") onMarkUnread?.(row);
          if (event.nativeEvent.actionName === "snooze") onSnooze?.(row);
          if (event.nativeEvent.actionName === "wake") onWake?.(row);
          if (event.nativeEvent.actionName === "settle") onSettle?.(row);
        }}
        accessibilityRole="button"
        onLongPress={onMenu ? () => onMenu(row) : undefined}
        onPress={() => onOpen(row)}
        style={({ pressed }) => [
          styles.row,
          lineDetail ? styles.rowLine : null,
          state === "needs-input" ? styles.needsInput : null,
          state === "finished" ? styles.finished : null,
          pressed ? styles.pressed : null,
        ]}
      >
        {lineDetail ? (
          <View style={styles.line}>
            {leadsConnection ? (
              <View style={styles.lineLead}>
                {machine ? (
                  <MachineGlyph colour={machine.colour} kind={machine.kind} size={iconSize.xs} />
                ) : (
                  <RemoteMachineGlyph size={iconSize.xs} />
                )}
                <Text numberOfLines={1} style={styles.projectText}>
                  {chatConnection(row).name}
                </Text>
              </View>
            ) : null}
            {leadsProject ? (
              <View style={styles.lineLead}>
                {row.projectless ? <NoProjectGlyph size={iconSize.xs} /> : <FolderGlyph ink={projectInk} size={iconSize.xs} />}
                <Text numberOfLines={1} style={styles.projectText}>
                  {row.projectName}
                </Text>
              </View>
            ) : null}
            <Text
              numberOfLines={1}
              style={[styles.title, settled ? styles.titleSettled : null, state === "needs-input" ? styles.titleWarn : null]}
            >
              {title}
            </Text>
            {/* In the project's place, and after the title: titles start on one
                edge, and the name is only read to tell two like rows apart. */}
            {nameMachine ? (
              <Text numberOfLines={1} style={[styles.projectText, styles.lineMachine]}>
                {row.desktopName}
              </Text>
            ) : null}
            {working ? (
              <WorkingMark size={12} />
            ) : activity.tone === "warn" || activity.tone === "failed" ? (
              <View style={styles.lineSeat}>
                <LifecycleGlyph size={iconSize.xs} state={activity.tone === "warn" ? "needs_input" : "failed"} />
                {/* Its mark alone beside another name on the line, where the
                    words left the title two of its own; the row still says
                    them to a screen reader. */}
                {lineNamed ? null : (
                  <Text
                    numberOfLines={1}
                    style={[styles.activity, activity.tone === "warn" ? styles.activityWarn : styles.activityFailed]}
                  >
                    {activity.text || WORDS.needsYou}
                  </Text>
                )}
              </View>
            ) : (
              <Text style={styles.time}>{time}</Text>
            )}
          </View>
        ) : (
          <>
            {project || desktop || machine ? (
              <View style={styles.line}>
                {project ? (
                  <View style={styles.project}>
                    {/* Where the chat runs, when that is not the desktop itself,
                      leads the line in the folder's ink, as on the desktop's
                      sidebar (owner, 2026-11-07); its name is in the row's
                      spoken label, and in its colour on the chat's own page. */}
                    {machine ? <MachineGlyph colour={machine.colour} ink={projectInk} kind={machine.kind} size={iconSize.xs} /> : null}
                    {row.projectless ? (
                      <NoProjectGlyph size={iconSize.xs} />
                    ) : (
                      <FolderGlyph ink={projectInk} size={iconSize.xs} />
                    )}
                    <Text numberOfLines={1} style={styles.projectText}>
                      {project}
                    </Text>
                    {/* A chat in one of the project's worktrees wears the
                      project's name and the worktree's mark, as the desktop's
                      sidebar files it, not the worktree's folder ("pool-02"). */}
                    {row.worktree ? <WorktreeGlyph size={iconSize.xs} tone="textSubtle" /> : null}
                  </View>
                ) : null}
                {desktop ? (
                  <View style={styles.project}>
                    <RemoteMachineGlyph size={iconSize.xs} />
                    <Text numberOfLines={1} style={styles.projectText}>
                      {desktop}
                    </Text>
                  </View>
                ) : null}
                {machine && !project ? <MachineMarkLabel mark={machine} textStyle={styles.projectText} /> : null}
                <View style={styles.grow} />
                {seat}
              </View>
            ) : null}
            <View style={styles.line}>
              <Text
                numberOfLines={1}
                style={[
                  styles.title,
                  settled ? styles.titleSettled : null,
                  state === "needs-input" ? styles.titleWarn : null,
                ]}
              >
                {title}
              </Text>
              {project || desktop || machine ? null : seat}
            </View>
            <View style={styles.detail}>
              <View style={styles.markTile}>
                <CliLogo cli={mark.kind === "chat" ? null : mark.cli} label={mark.label} size={iconSize.xs} />
              </View>
              <View style={styles.modelPill}>
                <Text numberOfLines={1} style={styles.modelPillText}>
                  {chatModelName(thread)}
                </Text>
              </View>
              {activity.tone === "warn" ? <LifecycleGlyph size={iconSize.xs} state="needs_input" /> : null}
              {activity.tone === "failed" ? <LifecycleGlyph size={iconSize.xs} state="failed" /> : null}
              {activity.text ? (
                <Text
                  numberOfLines={1}
                  style={[
                    styles.activity,
                    working ? styles.activityWorking : null,
                    activity.tone === "warn" ? styles.activityWarn : null,
                    activity.tone === "failed" ? styles.activityFailed : null,
                  ]}
                >
                  {activity.text}
                </Text>
              ) : null}
              {pr ? (
                <>
                  <View style={styles.grow} />
                  <PullRequestMarkButton mark={pr} onOpen={onOpenPullRequest ? () => onOpenPullRequest(pr.url) : undefined} />
                </>
              ) : null}
            </View>
          </>
        )}
        {said ? (
          <Text numberOfLines={1} style={styles.said}>
            {said.speaker ? `${said.speaker}: ` : null}
            {matchSegments(said.text, query ?? "").map((part, index) => (
              <Text key={index} style={part.match ? styles.saidMatch : null}>
                {part.text}
              </Text>
            ))}
          </Text>
        ) : null}
      </Pressable>
    </SwipeRow>
  );
});

// How wide each placeholder row's project, title and model are. Fixed, so a
// redraw never reshuffles them, and uneven, as real chats are.
const SKELETON_CHATS: { project: `${number}%`; title: `${number}%`; model: `${number}%` }[] = [
  { project: "28%", title: "72%", model: "24%" },
  { project: "22%", title: "54%", model: "30%" },
  { project: "34%", title: "83%", model: "24%" },
  { project: "22%", title: "61%", model: "20%" },
  { project: "28%", title: "46%", model: "30%" },
  { project: "34%", title: "76%", model: "24%" },
  { project: "22%", title: "58%", model: "20%" },
];

/**
 * The chat list's shape while its first read is out: each row's project,
 * title and model where a chat's will be, at a chat row's own height, in
 * whichever row style Settings has. It carries no words on screen; a screen
 * reader hears that the chats are loading.
 */
function ChatListSkeleton({ line }: { line: boolean }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View
      accessible
      accessibilityLabel={appCopy.phone.conversations.conversationsScreen.loadingChats}
      accessibilityRole="progressbar"
      pointerEvents="none"
      style={styles.skeleton}
    >
      {SKELETON_CHATS.map((widths, index) => (
        // A fixed placeholder that never reorders, so the index is its identity.
        <View key={index} style={[styles.row, line ? styles.rowLine : null]}>
          {line ? null : (
            <View style={styles.skeletonMeta}>
              <SkeletonBlock style={[styles.skeletonBar, { width: widths.project }]} />
            </View>
          )}
          <View style={styles.skeletonTitle}>
            <SkeletonBlock style={[styles.skeletonTitleBar, { width: widths.title }]} />
          </View>
          {line ? null : (
            <View style={styles.detail}>
              <SkeletonBlock style={styles.skeletonMark} />
              <SkeletonBlock style={[styles.skeletonBar, { width: widths.model }]} />
            </View>
          )}
        </View>
      ))}
    </View>
  );
}

/**
 * The Snoozed shelf's fold: its name and how many sleep on it, opening and
 * closing the rows under it, as the desktop sidebar's fold row does.
 */
function ShelfHeader({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityLabel={appCopy.phone.conversations.conversationsScreen.snoozed2(count, count === 1 ? "chat" : "chats")}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={onToggle}
      style={({ pressed }) => [styles.shelfHeader, pressed ? styles.pressed : null]}
    >
      <ChevronIcon direction={open ? "down" : "right"} size={iconSize.xs} tone="textSubtle" />
      <Text style={styles.shelfHeaderText}>{appCopy.phone.conversations.conversationsScreen.snoozed}</Text>
      <Text style={styles.projectCount}>{count}</Text>
    </Pressable>
  );
}

/** A connection's or a project's header: its mark, its name, and how many chats. */
function GroupHeader({ name, on, mark, ink, count }: { name: string; on?: string | null; mark: ReactNode; ink?: string; count: number }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessibilityLabel={[name, on, `${count} ${count === 1 ? "chat" : "chats"}`].filter(Boolean).join(", ")} accessibilityRole="header" style={styles.projectHeader}>
      {mark}
      <Text numberOfLines={1} style={[styles.projectHeaderText, ink ? { color: ink } : styles.connectionHeaderText]}>
        {name}
      </Text>
      {on ? (
        <Text numberOfLines={1} style={[styles.projectCount, styles.groupOn]}>
          {on}
        </Text>
      ) : null}
      <Text style={styles.projectCount}>{count}</Text>
    </View>
  );
}

/** A desktop or machine in the Connection view: its mark in its colour (a desktop wears the remote mark). */
function ConnectionHeader({ name, on, mark, count }: { name: string; on?: string | null; mark: MachineMarkView | null; count: number }) {
  return (
    <GroupHeader
      count={count}
      mark={mark ? <MachineGlyph colour={mark.colour} kind={mark.kind} size={iconSize.sm} /> : <RemoteMachineGlyph size={iconSize.sm} />}
      name={name}
      on={on}
    />
  );
}

/** A project in the project view: its folder in its hue. */
function ProjectHeader({ name, on, hue, count, projectless }: { name: string; on?: string | null; hue: number | null; count: number; projectless: boolean }) {
  const { colors, isDark } = useTheme();
  const ink = projectHueColor(hue, isDark ? "dark" : "light") ?? colors.textMuted;
  return (
    <GroupHeader
      count={count}
      ink={ink}
      mark={projectless ? <NoProjectGlyph size={iconSize.sm} /> : <FolderGlyph ink={ink} size={iconSize.sm} />}
      name={name}
      on={on}
    />
  );
}

/** A chat's highlight with its star and colour, or none where it has neither. */
function highlightWith(starred: boolean, color: ConversationHighlightColor | null | undefined) {
  return starred || color ? { starred, ...(color ? { color } : {}) } : undefined;
}

// The surface reaches no screen reader; the hint is where it is spoken.
const ACCESSIBILITY_HINT: Record<ChatRowState, string> = {
  "needs-input": appCopy.phone.conversations.conversationsScreen.waitingForYourAnswer,
  finished: appCopy.phone.conversations.conversationsScreen.finishedWhileYouWereAway,
  failed: appCopy.phone.conversations.conversationsScreen.thisChatsLastTurnFailed,
  working: appCopy.phone.conversations.conversationsScreen.workingNow,
  idle: appCopy.phone.conversations.conversationsScreen.opensTheChat,
};

/** The New button's disc. */
const NEW_BUTTON = 60;

const createStyles = (theme: Theme) => {
  const { colors, painting } = theme;
  return StyleSheet.create({
    list: {
      flex: 1,
    },
    // Up to six round buttons (the agents, search, scheduled, the bell, an update
    // and Settings) beside the mark on a 360 pt phone: 4 pt between the
    // 44 pt targets puts the 40 pt discs 8 pt apart, and fits all six in the
    // bar's 320 pt with the mark. At 8 pt they ran 20 pt over and covered it.
    trailing: {
      flexDirection: "row",
      alignItems: "center",
      gap: space["2xs"],
    },
    row: {
      gap: space["2xs"],
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderRadius: radius.overlay,
      borderWidth: 1,
      borderColor: "transparent",
    },
    // One line: the same surface, as short as a touch target allows.
    rowLine: {
      minHeight: hitTargetMin,
      justifyContent: "center",
      paddingVertical: space.sm,
    },
    pressed: {
      backgroundColor: colors.bgHover,
    },
    // The attention surface, ring and all.
    needsInput: {
      backgroundColor: painting?.needsInput ?? colors.toneWarnSoft,
      borderColor: colors.toneWarn,
    },
    // The finished surface: one notch under the gold by construction.
    finished: {
      backgroundColor: painting?.finished ?? withAlpha(colors.toneGood, 0.1),
      borderColor: withAlpha(colors.toneGood, 0.55),
    },
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      minWidth: 0,
    },
    title: {
      flex: 1,
      minWidth: 0,
      fontSize: 16,
      lineHeight: 21,
      fontWeight: fontWeight.emphasis,
      letterSpacing: -0.2,
      color: colors.textPrimary,
    },
    titleSettled: {
      color: colors.textDefault,
      fontWeight: fontWeight.regular,
    },
    titleWarn: {
      color: colors.toneWarn,
    },
    time: {
      ...typography.meta,
      color: colors.textSubtle,
      fontVariant: ["tabular-nums"],
    },
    detail: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      minWidth: 0,
    },
    modelPill: {
      height: 20,
      paddingHorizontal: space.sm,
      borderRadius: radius.chip,
      borderWidth: 1,
      borderColor: colors.cardRing,
      backgroundColor: colors.controlFill,
      justifyContent: "center",
      flexShrink: 1,
      minWidth: 0,
    },
    modelPillText: {
      ...typography.micro,
      color: colors.textMuted,
    },
    // The message a search found the chat by, its words picked out by ink alone.
    said: {
      ...typography.meta,
      color: colors.textMuted,
    },
    saidMatch: {
      color: colors.textPrimary,
      fontWeight: fontWeight.emphasis,
    },
    searching: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      paddingHorizontal: space.lg,
      paddingVertical: space.lg,
    },
    searchingText: {
      ...typography.meta,
      color: colors.textMuted,
    },
    activity: {
      ...typography.meta,
      flexShrink: 1,
      color: colors.textSubtle,
    },
    activityWorking: {
      color: colors.toneGood,
    },
    activityWarn: {
      color: colors.toneWarn,
      fontWeight: fontWeight.medium,
    },
    activityFailed: {
      color: colors.toneError,
    },
    project: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      flexShrink: 1,
      minWidth: 0,
    },
    grow: {
      flex: 1,
    },
    // What leads a one-line row: never more than a third of it, so the title keeps the rest.
    lineLead: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      flexShrink: 1,
      maxWidth: "34%",
      minWidth: 0,
    },
    lineMachine: { flexShrink: 0, maxWidth: "30%" },
    lineSeat: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
    },
    // The CLI's mark on a small round tile, as the sidebar sets it.
    markTile: {
      width: 20,
      height: 20,
      borderRadius: radius.chip,
      backgroundColor: colors.controlFill,
      borderWidth: 1,
      borderColor: colors.cardRing,
      alignItems: "center",
      justifyContent: "center",
    },
    projectText: {
      ...typography.meta,
      flexShrink: 1,
      color: colors.textSubtle,
    },
    projectHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      paddingHorizontal: space.lg,
      paddingTop: space.xl,
      paddingBottom: space.xs,
    },
    projectHeaderText: {
      ...typography.heading,
      flexShrink: 1,
    },
    connectionHeaderText: {
      color: colors.textMuted,
    },
    projectCount: {
      ...typography.meta,
      color: colors.textSubtle,
      fontVariant: ["tabular-nums"],
    },
    // The Snoozed shelf's fold, set as "Earlier" is, with a chevron and a count.
    shelfHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      minHeight: hitTargetMin,
      paddingHorizontal: space.lg,
      paddingTop: space.lg,
      borderRadius: radius.overlay,
    },
    shelfHeaderText: {
      ...typography.meta,
      fontWeight: fontWeight.medium,
      color: colors.textSubtle,
    },
    sectionTitle: {
      ...typography.meta,
      fontWeight: fontWeight.medium,
      color: colors.textSubtle,
      paddingHorizontal: space.lg,
      paddingTop: space.xl,
      paddingBottom: space.xs,
    },
    staleBlock: {
      gap: space.sm,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
    },
    stale: {
      ...typography.meta,
      color: colors.textMuted,
    },
    renameInput: {
      ...typography.body,
      fontSize: 16,
      color: colors.textPrimary,
      ...raisedControl(theme),
      borderRadius: radius.control,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      marginBottom: space.md,
    },
    groupOn: { flexShrink: 1 },
    swatches: {
      flexDirection: "row",
      // The first ring starts a little left of the words above, so that its
      // colour lines up with them.
      marginLeft: -space.xs,
      paddingVertical: space.md,
    },
    // All eight on one line on any phone: each takes an eighth of it.
    swatchHit: {
      flex: 1,
      maxWidth: hitTargetMin,
      height: hitTargetMin,
      alignItems: "center",
      justifyContent: "center",
    },
    swatchRing: {
      padding: space["3xs"],
      borderRadius: 18,
      borderWidth: 2,
      borderColor: "transparent",
    },
    swatchChosen: {
      borderColor: colors.textPrimary,
    },
    swatch: {
      width: 26,
      height: 26,
      borderRadius: 13,
    },
    swatchNone: {
      borderWidth: 1.5,
      borderColor: colors.textSubtle,
    },
    // The placeholder rows, as far apart as the list sets its chats.
    skeleton: {
      gap: space["2xs"],
    },
    // Each bar sits in a box as tall as the words it stands in for.
    skeletonMeta: {
      height: typography.meta.lineHeight,
      justifyContent: "center",
    },
    skeletonTitle: {
      height: 21,
      justifyContent: "center",
    },
    skeletonBar: {
      height: 10,
      borderRadius: radius.control,
    },
    skeletonTitleBar: {
      height: 14,
      borderRadius: radius.control,
    },
    skeletonMark: {
      width: 20,
      height: 20,
      borderRadius: radius.chip,
    },
    sheetLoading: {
      paddingHorizontal: space.lg,
    },
    empty: {
      ...typography.meta,
      color: colors.textMuted,
      paddingHorizontal: space.lg,
      paddingVertical: space.lg,
    },
    fab: {
      position: "absolute",
      right: space.xl,
    },
  });
};
