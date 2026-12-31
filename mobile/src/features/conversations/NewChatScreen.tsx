import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppState, Keyboard, Linking, Pressable, StyleSheet, Text, View } from "react-native";

import {
  createConversation,
  newCommandId,
  findLaunchedThread,
  threadFromLaunch,
  type LaunchedConversation,
} from "../../api/conversationLaunch";
import {
  CONVERSATION_MAX_IMAGES,
  type ConversationListedThread as ConversationThread,
} from "../../../../packages/conversation-protocol/src/public";
import { useChatOffers } from "../../api/chatOffers";
import { createDesktopConversationsApi } from "../../api/desktopConversations";
import type { WorkspaceCheckout } from "../../api/tailnetWorkspaces";
import type { MobileSession } from "../../api/types";
import { BottomSheet } from "../../components/BottomSheet";
import {
  BoltIcon,
  BranchGlyph,
  ChevronIcon,
  CliLogo,
  FolderGlyph,
  iconSize,
  NoProjectGlyph,
  RemoteMachineGlyph,
  ScheduleIcon,
  WorktreeGlyph,
} from "../../components/glyphs";
import { WorkingMark } from "../../components/WorkingMark";
import { haptics } from "../../components/haptics";
import { PrimaryButton } from "../../components/PrimaryButton";
import { CircleButton } from "../../components/CircleButton";
import { KeyboardRoom } from "../../components/KeyboardRoom";
import { Painting } from "../../components/Painting";
import { PopoutHost } from "../../components/Popout";
import { useScreenBottomInset } from "../../components/Screen";
import { SheetOption } from "../../components/SheetOption";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { canOperateSchedules, createScheduledAgentsApi } from "../../api/scheduledAgents";
import { useToast } from "../../components/Toast";
import { ScheduleSheet, ScheduleTag } from "../scheduled/ScheduleSheet";
import { localTimeZone } from "../../../../src/shared/schedule-editor";
import { DEFAULT_SCHEDULE_CRON, readPickedSchedule, type PickedSchedule } from "../scheduled/schedulePick";
import { defaultSendAt } from "../scheduled/sendTime";
import type { PhoneScheduleMenu } from "../scheduled/schedulePage";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { monoFontFamily } from "../../theme/fonts";
import { projectHueColor } from "../../theme/projectHue";
import { radius, raisedCard, raisedControl, space, touchSlop, typography, type Theme } from "../../theme/tokens";
import { DesktopGlyph } from "./ChatMarkViews";
import { MachineGlyph } from "../../components/glyphs/MachineGlyph";
import { chatSessionOf, containerChatDeviceId } from "./containerChats";
import { ChatComposer } from "./ChatComposer";
import { NeedsSettings } from "./needsSettings";
import { usePhoneKnowledgeBase } from "./KnowledgeBaseSheet";
import { ComposerStrip, STRIP_ITEM_HEIGHT, StripNote, type ComposerStripEntry } from "./ComposerStrip";
import { STRIP_DROP_ORDER } from "./composerStripLogic";
import { useChats } from "./ChatsContext";
import {
  CHAT_IMAGE_MAX_BYTES,
  composerOptions,
  type AttachSource,
  type PickedImage,
} from "./composerOptions";
import { chatListWithin, chatLaunchAvailability, chatOpenedKey, startedProjectKey } from "./conversationListLogic";
import { newChatStartKey, type NewChatStart } from "./folderPickLogic";
import { pickChatImages } from "./pickChatImage";
import { pickChatFile } from "./pickChatFile";
import { rememberSentFile } from "./chatFiles";
import { launchWithPhotos, type ChatOpening, type PhotoLaunchProgress } from "./photoLaunch";
import {
  newChatWorktreeOffered,
  listedPresets,
  offeredPermissionPresets,
  rememberedWorktreeOn,
  type CliRuntime,
  type PermissionPreset,
} from "./launchLogic";
import { NewChatGreeting, type GreetingProject } from "./NewChatGreeting";
import { ModelPickerSheet } from "./ModelPickerSheet";
import { ProjectPopout } from "./ProjectPopout";
import type { PlaceDesktop, ProjectPlaceRoutes } from "./ProjectPlaceButtons";
import { useNewChatDesktops, type ProjectChoice } from "./useProjectChoices";
import { providersByUse, recentSetups, sameSetup, setupsOfChats } from "./recentSetupLogic";
import { rememberSentPhoto } from "./sentPhotos";
import { dropUnsentChat, keepUnsentChat, nextUnsentChat } from "./unsentChats";
import {
  DESKTOP_DEFAULT_LABEL,
  effortLabel,
  hasFastMode,
  keptEffort,
  modelLevels,
  newChatProviders,
  pickedWindowLabel,
  pickerLabel,
  restoredModelPick,
  type PickerSelection,
} from "./modelPickerLogic";
import { knownModelPicks, loadModelPicks, rememberModelPick } from "../../storage/modelPicks";
import { rememberProjectPick } from "../../storage/projectPicks";
import { knownRecentSetups, rememberRecentSetup } from "../../storage/recentSetups";
import {
  keepNewChatPlacesFor,
  rememberNewChatPlace,
  rememberNewChatRuntimes,
  rememberNewChatWorktreeOn,
  savedNewChatPlace,
  savedNewChatRuntimes,
  savedNewChatWorktree,
} from "../../storage/newChatPlaces";
import { dictatedDraft, joinDictation, messageWithDictation } from "../dictation/dictationLogic";
import { useComposerDictation } from "../dictation/useComposerDictation";
import { holdCarriedWhileInFront, studioTargetOf } from "../../api/desktopStudio";
import { copy as appCopy } from "../../../../src/shared/copy";
import { errorMessage } from "../../../../src/shared/errors";
import { trimMessageText } from "../../../../src/shared/conversation/messageText";

/**
 * How long the list may take to answer after a launch before the chat opens
 * on what the tool said. The listed thread carries the model catalog and the
 * capabilities; the screen reads them again on its own, so waiting longer
 * would only hold a person on a spinner for a nicer first frame.
 */
const LISTED_THREAD_WAIT_MS = 4_000;

// The access tag, drawn under the touch floor and padded out to it with
// `touchSlop`.
const TAG_BUTTON_HEIGHT = 32;

/**
 * New chat, laid out as the desktop's: the painting behind the whole window,
 * the hound and one line in the room above, and at the foot the composer that
 * the chat itself wears (`ChatComposer`), in the same place, so that nothing
 * jumps when the chat starts. Dark and Light have the same page on their plain
 * ground. The keyboard waits for a tap on the box.
 *
 * Over the box a row of pills says where the chat runs: the project in its
 * hue, after the desktop's mark where there is more than one, the Worktree
 * switch where the desktop can cut one (on at the door, as the desktop's New
 * chat opens), and the branch: "from main" while the chat is to have a
 * worktree of its own, else the branch the folder is on, with the worktree's
 * mark when it is one. One line always (`ComposerStrip`).
 *
 * The model is picked in the sheet that an open chat has (`ModelPickerSheet`),
 * with a page of its own first: the desktop's default and the setups used last.
 * A CLI's page has a row per model, the context window on a model that has more
 * than one, the effort ramp where the CLI declares levels and the desktop takes
 * one, and the access. Each is sent only where the desktop advertises it.
 *
 * The "+" holds pictures, and Schedule where this pairing may operate the
 * desktop, as the desktop's "+" holds it: a switch that makes New a scheduled
 * agent. The schedule is then a tag beside the "+" (tap it for the picker,
 * × to start a chat now instead), the send wears the schedule's clock, and
 * sending makes the schedule on the desktop with `schedule.create`: the
 * words, the machine and project, the agent and model, the access and the
 * Worktree switch, all as picked here. Each run is a new chat started with
 * those words; the effort is the CLI's own, which a schedule does not carry.
 * "Start as" has one answer on the phone, which starts conversations only, so
 * it is not drawn; plan mode and a goal are not offered because the protocol
 * does not carry them. A picture cannot be
 * uploaded before the chat's session exists, so a launch that carries any
 * starts the chat bare and hands its words and pictures to the chat, which
 * sends them as its first message once it is live.
 *
 * A desktop that cannot take a chat says so in one line above the box, and
 * send stays off. One too old for `conversation.create` says the same when it
 * answers, prompt kept. Everything else defaults to the desktop's own
 * settings and is sent only when the person actually picked something:
 * presets are per-CLI, so forcing one at a CLI we did not pick is a refusal
 * with no visible cause.
 */
export function NewChatScreen({
  deviceId,
  desktopName,
  start: initialStart,
  projectName,
  initialSheet,
  initialScheduled = false,
  choice,
  onCancel,
  onOpenFolder,
  onImportFromGit,
  onNewProject,
  onStarted,
  onStarting,
  onStartRefused,
  onScheduled,
  project,
}: {
  /**
   * The project that the chat is to be the one chat of, before its first
   * message (features/projects). It says where the chat runs, so nothing here
   * moves it: no other place, no worktree, no container and no schedule.
   */
  project?: GreetingProject;
  deviceId: string;
  desktopName: string;
  /** Where the chat starts: one of the desktop's projects, a folder there, or no project. */
  start: NewChatStart;
  /** What the strip calls where it starts: the project's name, the folder's, or "No folder". */
  projectName: string;
  /** Changes when a place is chosen: New then moves to `start`, even back to the place it opened on. */
  choice: object;
  /** Opens with the model picker open, for a link that asks for it. */
  initialSheet?: "model";
  onCancel: () => void;
  onStarted: (deviceId: string, thread: ConversationThread, opening?: ChatOpening) => void;
  /**
   * The chat was sent and its desktop has not answered yet: shown at once as
   * starting, by the create's command id. `onStarted` or `onStartRefused`
   * follows with the same id.
   */
  onStarting?: (starting: { deviceId: string; commandId: string; desktopName: string; text: string }) => void;
  /** The desktop refused the chat that `onStarting` showed: New is in front again, with the words. */
  onStartRefused?: (commandId: string) => void;
  /** Opens as a scheduled agent, on the desktop's default repeat: New from the Scheduled list. */
  initialScheduled?: boolean;
  /** A schedule was made. Absent, the "+" offers no Schedule. */
  onScheduled?: () => void;
} & ProjectPlaceRoutes) {
  const { colors, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { sessions } = useSessionData();
  const insets = useSafeAreaInsets();
  const footInset = useScreenBottomInset();
  const { apiFor, chats, desktops, markChatOpened } = useChats();
  // What New keeps for each desktop goes with the desktop's pairing.
  useEffect(() => {
    if (desktops.length > 0) keepNewChatPlacesFor(desktops.map((desktop) => desktop.deviceId));
  }, [desktops]);

  // Where it runs. Starts as the place the person chose, and the project pill moves it.
  const [target, setTarget] = useState<{
    deviceId: string;
    desktopName: string;
    start: NewChatStart;
    projectName: string;
  }>({ deviceId, desktopName, start: initialStart, projectName });
  const startIn = target.start;
  const workspaceId = startIn.kind === "project" ? startIn.workspaceId : "";
  // The folder a chat or a schedule starts in, in place of the workspace: a
  // folder picked, or a project's own folder where its workspace is a
  // worktree chat's (`projectNewChatStart`).
  const launchFolder = startIn.kind === "none" ? undefined : startIn.folder;
  const projectFolder = startIn.kind === "project" ? startIn.folder : undefined;
  const api = apiFor(target.deviceId);
  // A project may be on one of a desktop's machines, whose server the desktop carries the phone to.
  const session = useMemo(() => chatSessionOf(sessions, target.deviceId) ?? null, [sessions, target.deviceId]);
  const carried = project && session?.machine ? session : null;
  useEffect(() => (carried ? holdCarriedWhileInFront(AppState, studioTargetOf(carried)) : undefined), [carried]);
  // What the desktop's Studio lets this pairing do there, from its welcome.
  const offers = useChatOffers(session);
  const availability = chatLaunchAvailability(offers, { machineName: target.desktopName });
  // A schedule runs in a project or a folder: under no project there is none to name.
  const scheduleOffered =
    !!onScheduled &&
    !project &&
    !!session &&
    canOperateSchedules(session) &&
    offers.schedulesOff === null &&
    target.start.kind !== "none";

  // What failed to start after New was closed on it, which New opens with once.
  const unsentOf = project?.id ?? "";
  const [unsent] = useState(() => nextUnsentChat(unsentOf));
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    if (unsent) dropUnsentChat(unsentOf, unsent);
    return () => {
      closed.current = true;
    };
  }, [unsent, unsentOf]);

  const [prompt, setPrompt] = useState(unsent?.text ?? "");
  // The prompt is a draft until Start, so dictation can fill it; the words are
  // read and fixed before anything runs. It is turned into text on this phone
  // or on the desktop that the chat will run on, as Settings says.
  const dictation = useComposerDictation(
    session,
    (spoken) => setPrompt((draft) => joinDictation(draft, spoken)),
    () => promptNow.current,
  );
  // The prompt as it is now, for a start that waited on the microphone.
  const promptNow = useRef(prompt);
  promptNow.current = prompt;
  // A start waiting for the microphone to settle its last words.
  const [finishingDictation, setFinishingDictation] = useState(false);
  // The photos and files the first message carries, in the order added; a
  // file is drawn by its name, a photo by its thumbnail.
  const [images, setImages] = useState<(PickedImage & { file?: true })[]>(unsent?.images ?? []);
  const [picking, setPicking] = useState(false);
  // What New read on this desktop and at this place last time, so that it
  // opens whole in its first frame and reads them again behind it
  // (`storage/newChatPlaces.ts`).
  const [opening] = useState(() => {
    const listed = savedNewChatRuntimes(deviceId);
    const place = savedNewChatPlace(`${deviceId}\n${newChatStartKey(initialStart)}`);
    return {
      runtimes: listed,
      pick: restoredModelPick(newChatProviders(listed), knownModelPicks()[deviceId]),
      place: initialStart.kind === "none" ? { ...place, git: false } : place,
      worktreeOn: savedNewChatWorktree(deviceId, place.folderPath) ?? true,
    };
  });
  const [runtimes, setRuntimes] = useState<CliRuntime[]>(opening.runtimes);
  // The CLI and model; no CLI is the desktop's own last-used one. New opens
  // on the pick last made here for the desktop.
  const [selection, setSelection] = useState<PickerSelection>(opening.pick?.selection ?? { cli: null, model: null });
  // The model's faster speed can cost more, so it starts off in every new chat.
  const [fast, setFast] = useState(false);
  // The effort picked on the CLI; null is Auto, the CLI's own default.
  const [effort, setEffort] = useState<string | null>(opening.pick?.effort ?? null);
  // The desktop whose remembered pick New has opened on, and whether the
  // person has picked here since: a pick made before the memory was read wins.
  const restoredFor = useRef<string | null>(null);
  const pickedHere = useRef(false);
  // Worktree opens where the project's New chat last left it on the desktop
  // (owner ruling 2026-12-03): on until the desktop says otherwise, as the
  // desktop's own New chat opens it. It is sent only where it is offered
  // (`worktreeOffered`).
  const [worktreeOn, setWorktreeOn] = useState(opening.worktreeOn);
  // Each place (desktop and project) where the person turned the switch here,
  // with how they left it: the desktop's memory no longer moves it there, and
  // coming back finds it as it was left.
  const worktreeTurned = useRef(new Map<string, boolean>());
  // A turn made before the place's folder was read, written once it is.
  const pendingWorktreeTurn = useRef<{ place: string; on: boolean } | null>(null);
  // A project's chat is not any other chat in the same folder.
  const placeName = project ? `made:${project.id}` : newChatStartKey(startIn);
  const placeKey = `${target.deviceId}\n${newChatStartKey(startIn)}`;
  const [preset, setPreset] = useState<PermissionPreset | null>(null);
  const [sheet, setSheet] = useState<"model" | "access" | "schedule" | null>(initialSheet ?? null);
  // Access is reached from the model sheet's row, and goes back there; from its tag, it goes back to New.
  const [accessReturn, setAccessReturn] = useState(false);
  // One sheet opens from another only once that one has gone.
  const sheetHandoff = useSheetHandoff();
  const closeAccess = () => {
    setSheet(null);
    if (accessReturn) sheetHandoff.after(() => setSheet("model"));
  };
  // The schedule while New is a scheduled agent; null while it starts a chat.
  // Written in this phone's zone, which is the person's.
  const [timezone] = useState(localTimeZone);
  const [scheduled, setScheduled] = useState<PickedSchedule | null>(() =>
    unsent?.scheduled ?? (initialScheduled ? { cron: DEFAULT_SCHEDULE_CRON, once: null } : null),
  );
  // A fresh container of the chat's own on the desktop's computer, picked in
  // the "+" (`chat-containers`). Only where the desktop offers it: behind
  // the same setting there, so a desktop that offers none offers none here.
  const [inContainer, setInContainer] = useState(unsent?.inContainer ?? false);
  // A container clones a project from its remote, so it is offered for a project only.
  const containerOffered = offers.chatContainers && startIn.kind === "project";
  // One was picked and can't be made here now, as after a policy came to forbid
  // it. The chat never runs on the desktop instead by itself: New asks. Before
  // the desktop has said what it offers, it only waits.
  const containerRefused = inContainer && offers.said && !containerOffered;
  // Whether New is still the screen in front. A container can take many
  // minutes to make, and a person who has left New meanwhile is not pulled
  // into the chat when it is ready: it is in the list.
  const inFront = useRef(true);
  useFocusEffect(
    useCallback(() => {
      inFront.current = true;
      return () => {
        inFront.current = false;
      };
    }, []),
  );
  const toast = useToast();
  useEffect(() => {
    if (initialSheet) setSheet(initialSheet);
  }, [initialSheet]);
  const [state, setState] = useState<
    { status: "editing" } | { status: "pending" } | { status: "error"; message: string; code?: string; settings?: boolean }
  >({
    status: "editing",
  });
  // The steps that a chat's fresh container has taken so far, as the desktop says them, while it is made.
  const [setupSteps, setSetupSteps] = useState<string[]>([]);
  // The project's hue, folder and checkout, for the strip and the Worktree
  // switch. Niceties: the strip names the project without them, New never
  // waits on them, and a checkout not yet read leaves Worktree offered.
  const [place, setPlace] = useState<{
    hue: number | null;
    folderPath: string | null;
    checkout: WorkspaceCheckout | null;
    /** Whether the folder is a git repository; null until the checkout read says. */
    git: boolean | null;
  }>(opening.place);
  // Set from the first tap until the launch settles: two taps inside one
  // frame both read the same `state`, and each would start a chat.
  const launching = useRef(false);
  // How far a launch with pictures got, so a retry after a failed upload uses
  // the chat that was started rather than starting another.
  const photoLaunch = useRef<PhotoLaunchProgress | null>(unsent?.progress ?? null);

  // The model list is the desktop's, never ours: `cli` and `cliModel` are blind
  // strings to the gateway, so a list kept here would be wrong the day the
  // desktop gained a model. A failure is silent — the chip simply offers no
  // models and the desktop's own default is used.
  const runtimesOf = target.deviceId;
  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    void api.listCliRuntimes().then((result) => {
      if (cancelled || !result.ok) return;
      rememberNewChatRuntimes(runtimesOf, result.data ?? []);
      setRuntimes(result.data ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [api, runtimesOf]);

  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    const deviceId = target.deviceId;
    // A place opens on what was read about it last time, and is read again.
    const known = savedNewChatPlace(placeKey);
    setPlace(known);
    // A place opens the switch as the person left it here, else as its
    // desktop said last time, else on until its desktop says otherwise.
    setWorktreeOn(worktreeTurned.current.get(placeKey) ?? savedNewChatWorktree(deviceId, known.folderPath) ?? true);
    // Under no project there is no folder until the chat is made, so no
    // checkout and no worktree to read.
    if (startIn.kind === "none") {
      setPlace({ hue: null, folderPath: null, checkout: null, git: false });
      return;
    }
    void (async () => {
      // A folder that no project names is its own path, and a repository
      // where the desktop's folder list marked it one. Its branch is not
      // read: the checkout read names a project.
      const listed = startIn.kind === "project" ? await api.listWorkspaces().catch(() => null) : null;
      const workspace = listed?.ok ? (listed.data ?? []).find((entry) => entry.workspaceId === workspaceId) : undefined;
      if (cancelled) return;
      // A project list that did not answer leaves what was read last time.
      if (startIn.kind === "project" && !listed?.ok) return;
      const folderPath = launchFolder ?? workspace?.folderPath ?? null;
      // A project's own folder came from a worktree of it, so it is a
      // repository; its checkout is not read through the worktree chat.
      const facts = {
        hue: workspace?.projectHue ?? null,
        folderPath,
        ...(startIn.kind === "folder" ? { git: startIn.repository } : projectFolder ? { git: true } : {}),
      };
      rememberNewChatPlace(placeKey, facts);
      setPlace((current) => ({ ...current, ...facts }));
      const pending = pendingWorktreeTurn.current;
      if (folderPath && pending?.place === placeKey) {
        // Turned while the folder was still being read: remember it now.
        pendingWorktreeTurn.current = null;
        rememberNewChatWorktreeOn(deviceId, folderPath, pending.on);
        void api.rememberNewChatWorktree(folderPath, pending.on).catch(() => null);
      } else if (folderPath && !worktreeTurned.current.has(placeKey)) {
        void api
          .readNewChatMemory(folderPath)
          .catch(() => null)
          .then((memory) => {
            // A desktop that did not answer leaves the switch as it was left last time.
            if (memory?.ok) rememberNewChatWorktreeOn(deviceId, folderPath, rememberedWorktreeOn(memory));
            if (cancelled || worktreeTurned.current.has(placeKey) || !memory?.ok) return;
            setWorktreeOn(rememberedWorktreeOn(memory));
          });
      }
      if (startIn.kind !== "project" || projectFolder) return;
      const checkout = await api.readCheckout({ workspaceId, folderPath }).catch(() => null);
      if (cancelled || !checkout?.ok) return;
      // An answer with no checkout is a folder that is no repository.
      rememberNewChatPlace(placeKey, { checkout: checkout.data ?? null, git: checkout.data != null });
      setPlace((current) => ({ ...current, checkout: checkout.data ?? null, git: checkout.data != null }));
    })();
    return () => {
      cancelled = true;
    };
    // `placeKey` names the place, which is everything here that `startIn` holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, placeKey]);

  // The picker's rail, as the desktop's own: its catalog and the CLI's effort levels.
  const providers = useMemo(() => newChatProviders(runtimes), [runtimes]);
  useEffect(() => {
    const deviceId = target.deviceId;
    if (providers.length === 0 || restoredFor.current === deviceId) return;
    restoredFor.current = deviceId;
    pickedHere.current = false;
    void loadModelPicks().then((picks) => {
      if (restoredFor.current !== deviceId || pickedHere.current) return;
      const restored = restoredModelPick(providers, picks[deviceId]);
      if (!restored) return;
      setSelection(restored.selection);
      setEffort(restored.effort);
    });
  }, [providers, target.deviceId]);
  const pickModel = (next: PickerSelection, nextEffort: string | null) => {
    pickedHere.current = true;
    setSelection(next);
    // As the effort, the faster speed is not carried to another CLI, whose page showed it off.
    if (next.cli !== selection.cli || !hasFastMode(providers.find((entry) => entry.cli === next.cli) ?? null, next.model)) {
      setFast(false);
    }
    setEffort(nextEffort);
    rememberModelPick(target.deviceId, next, nextEffort);
  };
  const provider = providers.find((entry) => entry.cli === selection.cli) ?? null;
  const pickedFast = fast && hasFastMode(provider, selection.model);
  // The levels that the picked model runs, and the picked one as it can run it.
  const levels = modelLevels(provider, selection.model);
  const pickedEffort = keptEffort(levels, effort);
  const worktreeOffered = !project && newChatWorktreeOffered({
    advertised: !!session,
    folderPath: place.folderPath,
    git: place.git,
  });
  // The presets this machine runs, cut to the chosen CLI's own list where the
  // desktop gives one, or to what any CLI there lists with no CLI chosen.
  const presetsOf = (cli: string | null) =>
    offeredPermissionPresets({
      fourPresets: offers.permissionModes,
      listed: listedPresets(runtimes, cli),
      cli: cli ?? undefined,
    });
  const presetMeta = presetsOf(selection.cli).find((entry) => entry.id === preset) ?? null;
  // A preset the chosen CLI (or another machine) does not run is dropped
  // rather than sent: the desktop would refuse it, or quietly run another.
  useEffect(() => {
    if (preset && !presetMeta) setPreset(null);
  }, [preset, presetMeta]);
  const hasWords = dictatedDraft(prompt, dictation.interim).trim().length > 0 || dictation.wordsComing;
  const hasContent = hasWords || images.length > 0;
  // A schedule's runs start from its words, at a time still to come, with
  // the pictures and files that the desktop keeps for it where it can.
  const scheduleReads = scheduled ? readPickedSchedule(scheduled, timezone, Date.now()).ok : true;
  const scheduleCarries = images.length === 0 || offers.scheduleAttachments;
  const canSend =
    availability.available &&
    (scheduled ? hasWords && scheduleCarries && scheduleReads : hasContent) &&
    !(inContainer && (!containerOffered || images.length > 0 || scheduled)) &&
    state.status !== "pending" &&
    !picking;
  // What the picker leads with, and the order of its CLIs: what this phone started, then what the listed chats run on.
  const started = knownRecentSetups();
  const listedSetups = useMemo(() => setupsOfChats(chats), [chats]);
  // A schedule does not carry the faster speed, so no row has it then.
  const recents = recentSetups({
    started,
    listed: listedSetups,
    providers,
    accessOffered: presetsOf,
    fastOffered: !scheduled,
  }).map((recent) => ({
    ...recent,
    selected: sameSetup(recent.setup, {
      ...selection,
      effort: pickedEffort,
      fast: pickedFast && !scheduled,
      access: preset,
    }),
  }));
  // The trigger names the model (the CLI's mark beside it names the CLI),
  // then the effort where one is picked.
  const modelText = pickerLabel(providers, selection, DESKTOP_DEFAULT_LABEL);
  const modelLabel = [
    modelText,
    pickedEffort && provider ? effortLabel(levels, pickedEffort) : null,
    pickedFast && !scheduled ? appCopy.ui.cliModelPicker.fast : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const windowLabel = pickedWindowLabel(providers, selection);
  const severalDesktops = useNewChatDesktops().length > 1;
  const desktop = desktops.find((entry) => entry.deviceId === target.deviceId) ?? {
    deviceId: target.deviceId,
    name: target.desktopName,
    machineMark: null,
  };
  const projectInk = projectHueColor(place.hue, isDark ? "dark" : "light") ?? colors.textSubtle;
  // The project's knowledge base on the desktop: picking one here is what the
  // project's next chats there are told (owner ruling 2026-12-03).
  const knowledge = usePhoneKnowledgeBase(api ?? null, target.deviceId, place.folderPath);
  const optionRows = composerOptions({
    attach: {
      held: images.length,
      max: CONVERSATION_MAX_IMAGES,
      busy: picking,
      files: offers.attachFiles,
    },
    schedule: scheduleOffered
      ? { on: scheduled !== null, busy: picking, keepsAttachments: offers.scheduleAttachments }
      : null,
    container: containerOffered
      ? { on: inContainer, label: appCopy.phone.conversations.composerOptions.freshContainerOn(target.desktopName) }
      : null,
  });

  // The "+"'s Schedule page, as the desktop's "+" menu has it: a quick time
  // makes New a scheduled agent that runs once then; Custom… opens the
  // schedule's own sheet, on what is set or a one-time run at the next whole
  // hour; Don't schedule starts a chat again.
  const openSchedule = () => {
    if (!scheduled) setScheduled({ cron: DEFAULT_SCHEDULE_CRON, once: defaultSendAt(Date.now()) });
    setSheet("schedule");
    if (state.status === "error") setState({ status: "editing" });
  };
  const scheduleMenu: PhoneScheduleMenu | null =
    scheduleOffered
      ? {
          target: "chat",
          currentAt: scheduled?.once ?? null,
          on: scheduled !== null,
          onPick: (at) => {
            setScheduled((current) => ({ cron: current?.cron ?? DEFAULT_SCHEDULE_CRON, once: at }));
            if (state.status === "error") setState({ status: "editing" });
          },
          onClear: () => setScheduled(null),
        }
      : null;

  // Another machine may not let this phone schedule at all.
  useEffect(() => {
    if (!scheduleOffered) setScheduled(null);
  }, [scheduleOffered]);

  // How far each picture and file has got while the chat starts, by its file.
  const [photoDone, setPhotoDone] = useState<Record<string, number>>({});
  const photoProgress = (uri: string) => (done: number) => setPhotoDone((held) => ({ ...held, [uri]: done }));

  // A start or a schedule that failed. New says so over the words that it still
  // holds. Once the person has closed New, a notice says so instead, and the
  // next New opens with the words. A chat that did start does not come back.
  const failed = (
    draft: string,
    { title, message, code, started, returns }: { title: string; message?: string; code?: string; started?: boolean; returns?: boolean },
  ) => {
    setState({ status: "error", message: [title, message].filter(Boolean).join(" "), ...(code ? { code } : {}) });
    // `returns`: New comes to the front again by itself.
    if (!closed.current && (inFront.current || returns)) return;
    if (closed.current && !started)
      keepUnsentChat(unsentOf, { text: draft, images, scheduled, inContainer, progress: photoLaunch.current });
    const kept = started ? undefined : appCopy.phone.conversations.newChatScreen.yourMessageIsInNewChat;
    toast.show({ title, message: [message, kept].filter(Boolean).join(" "), tone: "error" });
  };

  const scheduleRun = async (paired: MobileSession, draft: string, picked: PickedSchedule, options: { worktree: boolean }) => {
    if (picked.once !== null && picked.once <= Date.now()) {
      setState({ status: "error", message: appCopy.phone.conversations.newChatScreen.thatTimeHasPassedPick });
      return;
    }
    // The pictures and files go up to the desktop first, as a chat's do, and
    // the schedule names them by their uploads. One that fails to go leaves
    // the words and every attachment in New, and nothing is scheduled.
    const conversations = createDesktopConversationsApi(studioTargetOf(paired));
    const uploadIds: string[] = [];
    for (const image of images) {
      const upload = { uri: image.uri, name: image.name, mediaType: image.mediaType };
      const progress = photoProgress(image.uri);
      uploadIds.push(image.file ? await conversations.uploadFile(upload, progress) : await conversations.uploadImage(upload, progress));
    }
    const api = createScheduledAgentsApi(studioTargetOf(paired));
    const result = await api.create({
      workspaceId,
      ...(launchFolder ? { folder: launchFolder } : {}),
      prompt: draft,
      cron: picked.cron,
      once: picked.once,
      timezone,
      cli: selection.cli,
      model: selection.cli ? selection.model : null,
      worktree: options.worktree,
      permissionPreset: preset,
      uploadIds,
    });
    if (!result.ok) {
      // Nothing was scheduled, so the words stay where they are.
      failed(draft, { title: result.message ?? appCopy.phone.conversations.newChatScreen.didNotScheduleIt(target.desktopName) });
      return;
    }
    setState({ status: "editing" });
    toast.show(appCopy.phone.conversations.newChatScreen.scheduledOn(target.desktopName, result.data?.scheduleWords), "success");
    onScheduled?.();
  };

  // The model picker leads with what chats were started with. One that was refused is not among them.
  const rememberSetup = () => {
    if (!selection.cli) return;
    void rememberRecentSetup({ cli: selection.cli, model: selection.model, effort: pickedEffort, fast: pickedFast, access: preset });
  };

  // The agent and how it runs, as a launch takes them.
  const pickedSetup = {
    cli: selection.cli ?? undefined,
    cliModel: selection.cli ? (selection.model ?? undefined) : undefined,
    effort: pickedEffort ?? undefined,
    fast: pickedFast || undefined,
    permissionPreset: preset ?? undefined,
  };

  const startChat = async (paired: MobileSession, draft: string, options: { worktree: boolean }) => {
    const text = trimMessageText(draft);
    // The chat list's + opens New here next, however New came to this place.
    const startedKey = startedProjectKey(startIn);
    if (startedKey && !project) void rememberProjectPick(target.deviceId, startedKey);
    if (inContainer) {
      await startInContainer(paired, text);
      return;
    }
    const carrying = images;
    const launchTarget = { ...studioTargetOf(paired), machineName: target.desktopName };
    const launchInput = {
      workspaceId,
      ...(launchFolder ? { folder: launchFolder } : {}),
      ...(startIn.kind === "none" ? { noProject: true } : {}),
      ...(project ? { projectId: project.id } : {}),
      newChat: true,
      ...pickedSetup,
      worktree: options.worktree,
    };
    let conversation: LaunchedConversation;
    let opening: { text: string; uploads: { id: string; name: string }[] } | null = null;
    // A chat a try with pictures already started here is used again even if
    // the person has since taken every picture out: a second launch would
    // leave the first chat empty beside it.
    const resuming =
      photoLaunch.current?.conversation &&
      photoLaunch.current.target.deviceId === target.deviceId &&
      photoLaunch.current.target.workspaceId === placeName;
    if (carrying.length || resuming) {
      // With pictures the chat starts bare, the pictures are uploaded for it
      // from here, and the chat sends them with these words as its first message.
      // Anything that fails leaves the words and every picture in New.
      const conversations = createDesktopConversationsApi(studioTargetOf(paired));
      const launched = await launchWithPhotos(
        {
          // The place's key, not a workspace: only a try at this same place is resumed.
          target: { deviceId: target.deviceId, workspaceId: placeName, machineName: target.desktopName },
          images: carrying,
          progress: photoLaunch.current,
        },
        {
          create: () => createConversation(launchTarget, launchInput),
          upload: async (image) => {
            const upload = { uri: image.uri, name: image.name, mediaType: image.mediaType };
            if (image.file) {
              const id = await conversations.uploadFile(upload, photoProgress(image.uri));
              // The chat's first message draws it as a file by this name.
              rememberSentFile(id, image.name);
              return id;
            }
            const id = await conversations.uploadImage(upload, photoProgress(image.uri));
            // The photo is on this phone: the chat's first message shows it from here.
            rememberSentPhoto(id, image.uri);
            return id;
          },
        },
      );
      photoLaunch.current = launched.progress;
      if (!launched.ok) {
        failed(draft, { title: launched.message, code: launched.code });
        return;
      }
      conversation = launched.conversation;
      opening = { text, uploads: launched.uploads };
    } else {
      // Shown as starting at once, rather than after the desktop has cut the
      // worktree and started the CLI, which is when it answers. Pictures go
      // the long way above: they are uploaded first, and New keeps them.
      const commandId = newCommandId();
      onStarting?.({ deviceId: target.deviceId, commandId, desktopName: target.desktopName, text });
      const result = await createConversation(launchTarget, { ...launchInput, prompt: text }, { commandId });
      if (!result.ok) {
        // Nothing was started, so the prompt stays where it is, and New comes back to it.
        failed(draft, { ...result, returns: true });
        onStartRefused?.(commandId);
        return;
      }
      conversation = result.conversation;
    }
    photoLaunch.current = null;
    rememberSetup();
    const thread =
      (await listedThread(paired, conversation)) ??
      threadFromLaunch(conversation, { now: Date.now(), permissionPreset: preset ?? undefined });
    // Opened as it starts, so the list does not greet the person's own new
    // chat as something that finished while they were away.
    markChatOpened(chatOpenedKey(target.deviceId, thread.agentId));
    setState({ status: "editing" });
    onStarted(target.deviceId, thread, opening ?? undefined);
  };

  // A chat in a fresh container: the desktop makes the container, clones the
  // project into it and starts the chat there, which can take minutes, and
  // the chat opens in it as any container chat does. Nothing is attached.
  const startInContainer = async (paired: MobileSession, text: string) => {
    setSetupSteps([]);
    const result = await createConversation(
      { ...studioTargetOf(paired), machineName: target.desktopName },
      {
        workspaceId,
        newChat: true,
        container: true,
        prompt: text,
        ...pickedSetup,
      },
      { onContainerSetup: setSetupSteps },
    );
    if (!result.ok) {
      failed(text, result);
      return;
    }
    rememberSetup();
    const environmentId = result.conversation.container?.environmentId;
    if (!environmentId) {
      failed(text, { title: appCopy.phone.conversations.newChatScreen.didNotSayWhereItsContainer(target.desktopName), started: true });
      return;
    }
    const deviceId = containerChatDeviceId(target.deviceId, environmentId);
    const thread = threadFromLaunch(result.conversation, { now: Date.now(), permissionPreset: preset ?? undefined });
    markChatOpened(chatOpenedKey(deviceId, thread.agentId));
    setState({ status: "editing" });
    if (inFront.current) onStarted(deviceId, thread);
  };

  // `worktree: false` is "Start without a worktree", after the desktop could
  // not make one.
  const start = async (overrides: { worktree?: boolean } = {}) => {
    if (!canSend || !session || launching.current) return;
    launching.current = true;
    haptics.tap();
    setPhotoDone({});
    setState({ status: "pending" });
    let draft = prompt;
    try {
      // Started while the microphone listens: the microphone stops, the start
      // waits for the words it was still hearing to settle, and they go in
      // the prompt rather than reaching the box after it.
      if (dictation.state !== "idle") {
        setFinishingDictation(true);
        const spoken = await dictation.finishForSend();
        setFinishingDictation(false);
        // Left while it waited, or the desktop did not write the recording
        // out (a toast says so, and the microphone tries it again): nothing
        // starts, and the prompt stays to be started again.
        if (spoken === null) {
          setState({ status: "editing" });
          return;
        }
        draft = messageWithDictation(promptNow.current, spoken);
        setPrompt(draft);
        if (!draft.trim() && !images.length) {
          setState({ status: "editing" });
          return;
        }
      }
      const worktreeChosen = !inContainer && (overrides.worktree ?? (worktreeOffered && worktreeOn));
      if (scheduled) await scheduleRun(session, draft, scheduled, { worktree: worktreeChosen });
      else await startChat(session, draft, { worktree: worktreeChosen });
    } catch (error) {
      haptics.error();
      failed(draft, { title: errorMessage(error, appCopy.phone.conversations.newChatScreen.theChatDidNotStart) });
    } finally {
      launching.current = false;
    }
  };

  const attach = async (source: AttachSource) => {
    setSheet(null);
    if (picking || images.length >= CONVERSATION_MAX_IMAGES) return;
    setPicking(true);
    try {
      // The library hands back as many as the tray has room for; each is
      // uploaded once the chat has started (photoLaunch.ts).
      const picked =
        source === "file"
          ? await pickChatFile().then((file) => (file ? { images: [{ ...file, file: true as const }], problem: null } : null))
          : await pickChatImages(
              source === "camera",
              CHAT_IMAGE_MAX_BYTES,
              CONVERSATION_MAX_IMAGES - images.length,
            );
      if (!picked) return;
      setImages((current) =>
        [...current, ...picked.images.filter((image) => !current.some((held) => held.uri === image.uri))].slice(
          0,
          CONVERSATION_MAX_IMAGES,
        ),
      );
      if (picked.problem) setState({ status: "error", message: picked.problem });
      else if (state.status === "error") setState({ status: "editing" });
    } catch (error) {
      setState({
        status: "error",
        // Only the phone's Settings can allow the camera or the photos now.
        settings: error instanceof NeedsSettings,
        message: errorMessage(error, source === "file" ? appCopy.phone.conversations.newChatScreen.theFileCouldNotBe : appCopy.phone.conversations.newChatScreen.thePictureCouldNotBe),
      });
    } finally {
      setPicking(false);
    }
  };

  const movedMachine = () => {
    // A fresh container is picked on one desktop: another is asked again.
    setInContainer(false);
    // Models, efforts and presets are the other machine's to offer.
    setRuntimes([]);
    setSelection({ cli: null, model: null });
    setEffort(null);
    // Coming back before the other machine's models were read restores the remembered pick again.
    restoredFor.current = null;
    setFast(false);
    if (state.status === "error") setState({ status: "editing" });
  };

  const boxWords = project
    ? appCopy.projects.message(project.name)
    : appCopy.phone.conversations.newChatScreen.describeATaskIn(target.projectName);
  const branch = place.checkout?.branch ?? null;
  const worktree = place.checkout?.worktree ?? null;
  // With Worktree on, the branch is the one the new worktree is cut from:
  // the main checkout's, even where the project was asked about through one
  // of its worktrees.
  const cutting = worktreeOffered && worktreeOn && !inContainer;
  const fromBranch = cutting ? (place.checkout?.mainBranch ?? null) : null;
  const moveTo = (next: ProjectChoice) => {
    setTarget(next);
    if (next.deviceId !== target.deviceId) movedMachine();
    else {
      // The person chose a place that takes no container.
      if (next.start.kind !== "project") setInContainer(false);
      if (state.status === "error") setState({ status: "editing" });
    }
  };
  // A place that a screen over New came back with: a folder, a clone or a new project. The words are kept.
  const chosen = useRef(choice);
  useEffect(() => {
    if (chosen.current === choice) return;
    chosen.current = choice;
    moveTo({ deviceId, desktopName, start: initialStart, projectName });
    // Only a choice moves New; what it holds then is read as it stands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice]);
  /** A screen opens over New, and the keyboard does not stay over it. */
  const leaveFor = (open: (desktop: PlaceDesktop) => void) => (desktop: PlaceDesktop) => {
    Keyboard.dismiss();
    open(desktop);
  };
  const toggleWorktree = () => {
    const next = !worktreeOn;
    setWorktreeOn(next);
    // The project's next new chats open the switch here too, on every client.
    worktreeTurned.current.set(placeKey, next);
    if (place.folderPath) rememberNewChatWorktreeOn(target.deviceId, place.folderPath, next);
    if (api && place.folderPath) void api.rememberNewChatWorktree(place.folderPath, next).catch(() => null);
    else pendingWorktreeTurn.current = { place: placeKey, on: next };
    if (state.status === "error" && state.code === "worktree_unavailable") setState({ status: "editing" });
  };
  // The context strip says where the chat runs: the project in its hue, with
  // the desktop's mark before it where there is more than one, Worktree where
  // the desktop can cut one, and the branch: the one the worktree is cut from
  // while Worktree is on, else the folder's, with the worktree's mark where
  // the folder is one. One line: the branch shrinks from the front, then items
  // leave for the "⋮".
  // With a fresh container picked, the machine is the container, so its mark
  // is there however many desktops there are.
  const machineName = inContainer
    ? appCopy.phone.conversations.containerChats.containerOn(target.desktopName)
    : severalDesktops
      ? target.desktopName
      : null;
  const machineGlyph = inContainer ? (
    <MachineGlyph colour="neutral" ink={colors.textSubtle} kind="container" size={iconSize.xs} />
  ) : severalDesktops ? (
    <DesktopGlyph desktop={desktop} />
  ) : null;
  const projectReadAs = machineName
    ? appCopy.phone.conversations.newChatScreen.projectOn(target.projectName, machineName)
    : appCopy.phone.conversations.newChatScreen.project(target.projectName);
  const stripEntries: ComposerStripEntry[] = project
    ? startIn.kind === "folder"
      ? [
          {
            id: "project",
            drop: STRIP_DROP_ORDER.project,
            overflowLabel: projectReadAs,
            overflow: () => <StripNote icon={<FolderGlyph ink={projectInk} size={iconSize.sm} />} label={target.projectName} />,
            render: () => (
              <View accessible accessibilityLabel={projectReadAs} style={styles.stripItem}>
                {machineGlyph}
                <FolderGlyph ink={projectInk} size={iconSize.xs} />
                <Text numberOfLines={1} style={styles.stripText}>
                  {target.projectName}
                </Text>
              </View>
            ),
          },
        ]
      : []
    : [
    {
      id: "project",
      drop: STRIP_DROP_ORDER.project,
      overflowLabel: projectReadAs,
      overflow: ({ open }) => (
        <SheetOption
          disabled={state.status === "pending"}
          icon={startIn.kind === "none" ? <NoProjectGlyph size={iconSize.sm} /> : <FolderGlyph ink={projectInk} size={iconSize.sm} />}
          label={target.projectName}
          onPress={open}
          opens
          readAs={projectReadAs}
        />
      ),
      popout: (place) => (
        <ProjectPopout
          {...place}
          current={target}
          onChoose={moveTo}
          onImportFromGit={leaveFor(onImportFromGit)}
          onNewProject={leaveFor(onNewProject)}
          onOpenFolder={leaveFor(onOpenFolder)}
          scheduled={scheduled !== null}
        />
      ),
      render: (_, popout) => (
        <Pressable
          accessibilityLabel={projectReadAs}
          accessibilityRole="button"
          accessibilityState={{ expanded: popout.open, disabled: state.status === "pending" }}
          disabled={state.status === "pending"}
          hitSlop={touchSlop(STRIP_ITEM_HEIGHT)}
          onPress={popout.onOpen}
          style={({ pressed }) => [styles.stripItem, pressed || popout.open ? styles.controlPressed : null]}
        >
          {machineGlyph}
          {startIn.kind === "none" ? <NoProjectGlyph size={iconSize.xs} /> : <FolderGlyph ink={projectInk} size={iconSize.xs} />}
          <Text numberOfLines={1} style={styles.stripText}>
            {target.projectName}
          </Text>
          <ChevronIcon direction="down" size={iconSize.xs - 2} tone="textSubtle" />
        </Pressable>
      ),
    },
    ...(worktreeOffered && !inContainer
      ? [
          {
            id: "worktree",
            drop: STRIP_DROP_ORDER.worktree,
            overflowLabel: worktreeOn ? appCopy.phone.conversations.newChatScreen.worktree : appCopy.phone.conversations.newChatScreen.noWorktree,
            overflow: () => (
              <SheetOption
                icon={<WorktreeGlyph size={iconSize.sm} tone="textMuted" />}
                label={appCopy.phone.conversations.newChatScreen.worktree}
                onPress={toggleWorktree}
                switchedOn={worktreeOn}
              />
            ),
            // The desktop's switch, in its words: "Worktree" while the chat is
            // to run in one of its own, "No worktree" once turned off.
            render: () => (
              <Pressable
                accessibilityHint={
                  worktreeOn ? appCopy.phone.conversations.newChatScreen.runsInItsOwnWorktree : appCopy.phone.conversations.newChatScreen.runInItsOwnWorktree
                }
                accessibilityLabel={appCopy.phone.conversations.newChatScreen.worktree}
                accessibilityRole="switch"
                accessibilityState={{ checked: worktreeOn }}
                hitSlop={touchSlop(STRIP_ITEM_HEIGHT)}
                onPress={toggleWorktree}
                style={({ pressed }) => [
                  styles.stripItem,
                  worktreeOn ? styles.stripItemOn : null,
                  pressed ? styles.controlPressed : null,
                ]}
              >
                <WorktreeGlyph size={iconSize.xs} tone={worktreeOn ? "textPrimary" : "textSubtle"} />
                <Text numberOfLines={1} style={[styles.stripText, worktreeOn ? styles.stripTextOn : null]}>
                  {worktreeOn ? appCopy.phone.conversations.newChatScreen.worktree : appCopy.phone.conversations.newChatScreen.noWorktree}
                </Text>
              </Pressable>
            ),
          },
        ]
      : []),
    // A fresh container clones the project afresh: no folder's branch is its.
    ...(inContainer
      ? []
      : cutting
      ? fromBranch
        ? [
            {
              id: "branch",
              drop: STRIP_DROP_ORDER.branch,
              branch: fromBranch,
              overflowLabel: appCopy.phone.conversations.newChatScreen.from(fromBranch),
              overflow: () => (
                <StripNote
                  icon={<BranchGlyph size={iconSize.sm} tone="textMuted" />}
                  label={`${appCopy.phone.conversations.newChatScreen.fromLabel} ${fromBranch}`}
                />
              ),
              render: (label: string) => (
                <View accessible accessibilityLabel={appCopy.phone.conversations.newChatScreen.aNewWorktreeFrom(fromBranch)} style={styles.stripItem}>
                  <Text style={styles.stripText}>{appCopy.phone.conversations.newChatScreen.fromLabel}</Text>
                  <Text ellipsizeMode="head" numberOfLines={1} style={[styles.stripText, styles.mono]}>
                    {label}
                  </Text>
                </View>
              ),
            },
          ]
        : []
      : branch
      ? [
          {
            id: "branch",
            drop: STRIP_DROP_ORDER.branch,
            branch,
            overflowLabel: worktree ? appCopy.phone.conversations.newChatScreen.branchWorktree(branch, worktree) : appCopy.phone.conversations.newChatScreen.branch(branch),
            overflow: () => (
              <StripNote
                icon={<BranchGlyph size={iconSize.sm} tone="textMuted" />}
                label={worktree ? appCopy.phone.conversations.newChatScreen.branchWorktree(branch, worktree) : branch}
              />
            ),
            render: (label: string) => (
              <View
                accessible
                accessibilityLabel={worktree ? appCopy.phone.conversations.newChatScreen.branchInWorktree(branch, worktree) : appCopy.phone.conversations.newChatScreen.branch(branch)}
                style={styles.stripItem}
              >
                {worktree ? <WorktreeGlyph size={iconSize.xs} tone="textSubtle" /> : null}
                {/* Already cut to fit by the strip's layout; "head" only if a
                    measurement was a point out, so the end still shows. */}
                <Text ellipsizeMode="head" numberOfLines={1} style={[styles.stripText, styles.mono]}>
                  {label}
                </Text>
              </View>
            ),
          },
        ]
      : []),
  ];

  // The access presets of the chosen CLI, for the sheet that the model sheet's Access row and the tag open.
  const pickAccess = (next: PermissionPreset | null) => {
    setPreset(next);
    closeAccess();
  };
  const accessRows = (
    <>
      <SheetOption
        label={appCopy.phone.conversations.newChatScreen.desktopDefault}
        onPress={() => pickAccess(null)}
        selected={presetMeta === null}
        sub={appCopy.phone.conversations.newChatScreen.desktopDefaultAccess}
      />
      {presetsOf(selection.cli).map((entry) => (
        <SheetOption
          key={entry.id}
          label={entry.label}
          onPress={() => pickAccess(entry.id)}
          selected={entry.id === preset}
          sub={entry.hint}
        />
      ))}
    </>
  );

  return (
    <PopoutHost style={styles.root}>
      <Painting kind="scene" />
      <KeyboardRoom style={styles.body}>
        <NewChatGreeting project={project} />
        {/* The box stands where an open chat has its own, so it does not move
            once the chat has started. */}
        <View style={[styles.foot, { paddingBottom: Math.max(footInset, space.md) }]}>
          {availability.available ? null : (
            <View style={styles.notice}>
              <Text style={styles.lede}>{availability.reason}</Text>
            </View>
          )}
          {inContainer && state.status !== "editing" && setupSteps.length > 0 ? (
            // The container's making, step by step: those done above, the one under way with the working
            // mark. A failure is said below them, in the error's own place.
            <View style={[styles.notice, styles.setupBlock]}>
              {(state.status === "pending" ? setupSteps.slice(0, -1) : setupSteps).map((step, index) => (
                <Text key={`${index}:${step}`} style={styles.lede}>
                  {step}
                </Text>
              ))}
              {state.status === "pending" ? (
                <View accessibilityLiveRegion="polite" style={styles.setupCurrent}>
                  <Text style={styles.setupCurrentText}>{setupSteps.at(-1)}</Text>
                  <WorkingMark size={12} />
                </View>
              ) : null}
            </View>
          ) : null}
          {state.status === "pending" && !inContainer ? (
            <View accessibilityLiveRegion="polite" style={[styles.notice, styles.setupCurrent]}>
              <WorkingMark size={14} />
              <Text style={styles.setupCurrentText}>
                {scheduled
                  ? appCopy.phone.conversations.newChatScreen.schedulingOn(target.desktopName)
                  : appCopy.phone.conversations.newChatScreen.startingOn(target.desktopName)}
              </Text>
            </View>
          ) : null}
          {state.status === "error" ? (
            <View style={[styles.notice, styles.errorBlock]}>
              <Text accessibilityRole="alert" style={styles.error}>
                {state.message}
              </Text>
              {state.settings ? <OpenSettingsButton /> : null}
              {/* Nothing was started; the desktop's reason says why the
                  folder cannot have a worktree, and this is the way on. */}
              {state.code === "worktree_unavailable" ? (
                <PrimaryButton
                  label={appCopy.phone.conversations.newChatScreen.startWithoutAWorktree}
                  onPress={() => {
                    setWorktreeOn(false);
                    void start({ worktree: false });
                  }}
                  variant="secondary"
                />
              ) : null}
            </View>
          ) : dictation.error ? (
            <View style={[styles.notice, styles.errorBlock]}>
              <Text
                accessibilityLiveRegion="polite"
                style={dictation.errorTone === "quiet" ? styles.lede : styles.error}
              >
                {dictation.error}
              </Text>
              {dictation.needsSettings ? <OpenSettingsButton /> : null}
            </View>
          ) : null}
          {containerRefused && state.status !== "pending" ? (
            <View style={[styles.notice, styles.errorBlock]}>
              <Text accessibilityLiveRegion="polite" style={styles.lede}>
                {offers.chatContainers
                  ? appCopy.phone.conversations.newChatScreen.aFreshContainerNeedsAProject
                  : appCopy.phone.conversations.newChatScreen.noFreshContainerOn(target.desktopName)}
              </Text>
              <PrimaryButton
                label={appCopy.phone.conversations.newChatScreen.runOn(target.desktopName)}
                onPress={() => setInContainer(false)}
                variant="secondary"
              />
            </View>
          ) : null}

          <ChatComposer
            action={{
              kind: "send",
              label: finishingDictation
                ? appCopy.phone.conversations.newChatScreen.finishingDictation
                : state.status === "pending"
                  ? scheduled
                    ? appCopy.phone.conversations.newChatScreen.scheduling
                    : inContainer
                      ? appCopy.phone.conversations.newChatScreen.makingItsContainer
                      : appCopy.phone.conversations.newChatScreen.startingTheChat
                  : scheduled
                    ? appCopy.phone.conversations.newChatScreen.schedule
                    : appCopy.phone.conversations.newChatScreen.startChat,
              disabled: !canSend,
              onPress: () => void start(),
              schedule: scheduled !== null,
            }}
            attachments={images.map((image, index) => ({
              key: `${image.uri}-${index}`,
              name: image.name,
              ...(image.file ? { file: true } : { uri: image.uri }),
              ...(state.status === "pending" ? { done: photoDone[image.uri] ?? 0 } : {}),
              onRemove: () => setImages((current) => current.filter((_, at) => at !== index)),
            }))}
            attachmentsLocked={state.status === "pending"}
            dictation={{
              state: dictation.state,
              onToggle: dictation.toggle,
              disabled: state.status === "pending",
              meter: dictation.meter,
              retry: dictation.retry,
            }}
            input={{
              // The phone's recogniser types into the box as it hears, so
              // there is no second copy of the words above it; the box holds
              // still while it does. Recording for a desktop types nothing
              // until the text comes back, so the box stays the person's.
              accessibilityLabel: boxWords,
              editable: state.status !== "pending" && dictation.typing,
              onChangeText: (value) => {
                setPrompt(value);
                if (state.status === "error") setState({ status: "editing" });
              },
              placeholder: dictation.placeholder ?? boxWords,
              value: dictatedDraft(prompt, dictation.interim),
            }}
            options={{
              rows: optionRows,
              disabled: state.status === "pending" || picking,
              busy: picking,
              onAttach: (source) => void attach(source),
              onSchedule: openSchedule,
              onContainer: () => {
                setInContainer((on) => !on);
                if (state.status === "error") setState({ status: "editing" });
              },
              schedule: scheduleMenu,
              knowledge,
            }}
            picker={{
              cli: selection.cli ?? "claude-code",
              label: modelLabel,
              // A tag shares the row: the mark alone, the tag keeping its words.
              compact: scheduled !== null || presetMeta !== null,
              accessibilityLabel: [
                appCopy.phone.conversations.newChatScreen.agentAndModel2(provider && selection.model !== null ? `${provider.label} ${modelText}` : modelText),
                windowLabel ? `${windowLabel} context` : null,
                pickedEffort && provider ? appCopy.phone.conversations.newChatScreen.effort(effortLabel(levels, pickedEffort)) : null,
              ]
                .filter(Boolean)
                .join(", "),
              onPress: () => setSheet("model"),
              open: sheet === "model",
            }}
            strip={<ComposerStrip entries={stripEntries} />}
            tags={
              // A tag for each choice that is not the default: the schedule,
              // and the access chosen in the model picker. Tap one to change it.
              <>
              {scheduled ? (
                <ScheduleTag
                  onPress={() => setSheet("schedule")}
                  onRemove={() => setScheduled(null)}
                  schedule={scheduled}
                  timezone={timezone}
                />
              ) : null}
              {presetMeta ? (
                <Pressable
                  accessibilityLabel={appCopy.phone.conversations.newChatScreen.access(presetMeta.label)}
                  accessibilityRole="button"
                  hitSlop={touchSlop(TAG_BUTTON_HEIGHT)}
                  onPress={() => {
                    setAccessReturn(false);
                    setSheet("access");
                  }}
                  style={({ pressed }) => [styles.tagButton, pressed ? styles.controlPressed : null]}
                >
                  <BoltIcon size={iconSize.xs} tone="textMuted" />
                  <Text numberOfLines={1} style={styles.tagText}>
                    {presetMeta.chip}
                  </Text>
                </Pressable>
              ) : null}
              </>
            }
          />
        </View>
      </KeyboardRoom>
      <View style={[styles.back, { top: insets.top + space.xs }]}>
        <CircleButton
          icon={<ChevronIcon direction="left" size={iconSize.md} tone="textPrimary" />}
          label={appCopy.phone.conversations.newChatScreen.goBack}
          onPress={onCancel}
          variant="floating"
        />
      </View>

      <ModelPickerSheet
        access={{
          label: presetMeta?.label ?? appCopy.phone.conversations.newChatScreen.desktopDefault,
          onPress: () => {
            setAccessReturn(true);
            setSheet(null);
            sheetHandoff.after(() => setSheet("access"));
          },
        }}
        effort={
          provider
            ? { levels, value: pickedEffort, defaultLevel: provider.defaultLevel, onChange: (next) => pickModel(selection, next) }
            : null
        }
        // A schedule does not carry it.
        fast={!scheduled && hasFastMode(provider, selection.model) ? { on: pickedFast, onChange: setFast } : null}
        lead={{
          label: appCopy.phone.conversations.newChatScreen.recentSetups,
          icon: <ScheduleIcon size={iconSize.xs} tone="textMuted" />,
          // Where the choice in use is ticked.
          open: selection.cli === null || recents.some((recent) => recent.selected),
          rows: (
            <>
              <SheetOption
                icon={<RemoteMachineGlyph size={iconSize.sm} />}
                label={DESKTOP_DEFAULT_LABEL}
                onPress={() => pickModel({ cli: null, model: null }, null)}
                selected={selection.cli === null}
                sub={appCopy.phone.conversations.newChatScreen.desktopDefaultModel}
              />
              {recents.map((recent) => (
                <SheetOption
                  icon={<CliLogo cli={recent.setup.cli} size={iconSize.sm} />}
                  key={recent.key}
                  label={recent.name}
                  labelLines={1}
                  onPress={() => {
                    const { setup } = recent;
                    pickModel({ cli: setup.cli, model: setup.model }, setup.effort);
                    setFast(setup.fast);
                    setPreset(setup.access);
                    setSheet(null);
                  }}
                  readAs={`${recent.name}, ${recent.detail}`}
                  selected={recent.selected}
                  sub={recent.detail}
                />
              ))}
            </>
          ),
        }}
        onClose={() => setSheet(null)}
        onDismiss={sheetHandoff.onDismiss}
        onSelect={(next) => pickModel(next, next.cli === selection.cli ? effort : null)}
        providers={providersByUse(providers, [...started, ...listedSetups])}
        selection={selection}
        title={appCopy.phone.conversations.newChatScreen.agentAndModel}
        visible={sheet === "model"}
      />

      <BottomSheet
        onClose={closeAccess}
        onDismiss={sheetHandoff.onDismiss}
        title={appCopy.phone.conversations.newChatScreen.access2}
        visible={sheet === "access"}
      >
        {accessRows}
      </BottomSheet>

      {scheduled ? (
        <ScheduleSheet
          onChange={setScheduled}
          onClose={() => setSheet(null)}
          onceOffered
          schedule={scheduled}
          timezone={timezone}
          visible={sheet === "schedule"}
        />
      ) : null}
    </PopoutHost>
  );
}

/** The way to the phone's Settings, where it was told not to let the app use something. */
function OpenSettingsButton() {
  return (
    <PrimaryButton
      label={appCopy.phone.conversations.conversationScreen.openSettings}
      onPress={() => void Linking.openSettings().catch(() => undefined)}
      variant="secondary"
    />
  );
}

/**
 * The listed thread for a chat that has just started, or null when the list
 * is slow or failed. Never throws: the tool's own answer is enough to open on.
 */
function listedThread(session: MobileSession, conversation: LaunchedConversation): Promise<ConversationThread | null> {
  const listed = createDesktopConversationsApi(studioTargetOf(session))
    .list()
    .then((threads) => findLaunchedThread(threads, conversation));
  return chatListWithin(listed, LISTED_THREAD_WAIT_MS).catch(() => null);
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: colors.agentSurface,
    },
    body: {
      flex: 1,
    },
    back: {
      position: "absolute",
      left: space.lg,
    },
    foot: {
      paddingHorizontal: space.lg,
      paddingTop: space.sm,
      gap: space.sm,
    },
    // What the page has to say stands on a card, never bare on the painting.
    notice: {
      ...raisedCard(theme),
      padding: space.lg,
    },
    lede: {
      ...typography.meta,
      color: colors.textSubtle,
      paddingHorizontal: space["2xs"],
    },
    tagText: {
      ...typography.meta,
      color: colors.textDefault,
      flexShrink: 1,
    },
    controlPressed: {
      backgroundColor: colors.controlFillPressed,
    },
    tagButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: space["2xs"],
      height: TAG_BUTTON_HEIGHT,
      paddingHorizontal: space.sm,
      ...raisedControl(theme),
      borderRadius: radius.chip,
      flexShrink: 1,
      minWidth: 0,
    },
    stripItem: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      minHeight: STRIP_ITEM_HEIGHT,
      paddingHorizontal: space.md,
      ...raisedControl(theme),
      borderRadius: radius.chip,
    },
    stripText: {
      ...typography.meta,
      color: colors.textDefault,
      flexShrink: 1,
    },
    // Worktree on: a pressed switch.
    stripItemOn: {
      backgroundColor: colors.controlFillPressed,
    },
    stripTextOn: {
      color: colors.textPrimary,
    },
    mono: {
      fontFamily: monoFontFamily,
    },
    error: {
      ...typography.meta,
      color: colors.toneError,
      textAlign: "center",
    },
    errorBlock: {
      gap: space.xs,
      alignItems: "center",
    },
    setupBlock: {
      gap: space["2xs"],
    },
    setupCurrent: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      paddingHorizontal: space["2xs"],
    },
    setupCurrentText: {
      ...typography.meta,
      color: colors.textPrimary,
    },
  });
};
