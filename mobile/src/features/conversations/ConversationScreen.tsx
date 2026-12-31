import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Alert,
  FlatList,
  Keyboard,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import {
  CONVERSATION_MAX_IMAGES,
  type ConversationCommand,
  type ConversationWirePermissionPreset as ConversationPermissionPreset,
  type ConversationSubagent,
  type ConversationListedThread as ConversationThread,
} from "../../../../packages/conversation-protocol/src/public";
import { PEER_MISMATCH_SENTENCE } from "../../api/tailnetTransport";
import { heldForEachCall, studioTargetOf } from "../../api/desktopStudio";
import { chatSessionOf, desktopIdOf } from "./containerChats";
import { createDesktopConversationsApi, type ConversationApi, type ConversationConnectionState } from "../../api/desktopConversations";
import { chatOffersNow } from "../../api/chatOffers";
import { clockTime } from "../../components/formatTimestamp";
import { BottomSheet } from "../../components/BottomSheet";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { haptics } from "../../components/haptics";
import { CircleButton } from "../../components/CircleButton";
import { ChevronIcon, ScheduleIcon, iconSize } from "../../components/glyphs";
import { SheetOption } from "../../components/SheetOption";
import { VisualCommentsContext, VisualTurnContext } from "../../components/document/visualComments";
import type { QuoteMark } from "../../components/document/MarkdownDocument";
import { PrimaryButton } from "../../components/PrimaryButton";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { ScreenFrame, useScreenBottomInset } from "../../components/Screen";
import { WorkingMark } from "../../components/WorkingMark";
import { projectOfChat } from "../projects/phoneProjects";
import { ProjectMark } from "../projects/ProjectTile";
import { ResidentInChat } from "../residents/ResidentInChat";
import { ResidentFigure } from "../residents/ResidentFigure";
import { onBubble } from "../residents/residentLines";
import { RoutineMessage } from "../residents/RoutineMessage";
import { readResidentRoutineMessage } from "../../../../src/shared/residents";
import { SkeletonBlock } from "../../components/Skeleton";
import { useReducedMotion } from "../../components/motion";
import { useNow, useSecondsClock } from "../../components/useNow";
import { ChatDesktopClock, useDesktopClock } from "./desktopClock";
import { changeComposerDraft, flushComposerDrafts, holdComposerDraft, loadComposerDrafts, peekComposerDraft, saveComposerDraft } from "../../storage/composerDrafts";
import { chatCommentBox, holdOpenChat, sendIntoChat } from "./commentBox";
import { draftKey } from "./composerDrafts";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import {
  floatingControl,
  fontWeight,
  radius,
  raisedControl,
  space,
  touchSlop,
  typography,
  type Theme,
  withAlpha,
} from "../../theme/tokens";
import type { WorkspaceCheckout } from "../../api/tailnetWorkspaces";
import { useChats } from "./ChatsContext";
import { followUpAction, followUpSendLabel, steerOffered } from "./followUp";
import { chatHostMark, stripPullRequest } from "./chatMarks";
import { openPullRequest } from "./ChatMarkViews";
import { ChatPills } from "./ChatPills";
import { ProjectSheet, type ProjectTab } from "./ProjectSheet";
import { ThreadQuestions } from "./ThreadQuestions";
import { useProjectNow } from "./useProjectNow";
import { lastPersonAt, projectCountsOf } from "../../../../src/shared/conversation/projectThreads";
import { phonePillFacts } from "./chatPillsLogic";
import { useChatPref } from "../../storage/chatPrefs";
import { ChatComposer } from "./ChatComposer";
import { ChatTransferBar } from "./ChatTransferBar";
import { useRunningTransfer } from "./chatTransfer";
import { McpComposerButton, SkillsComposerButton } from "./ChatToolButtons";
import { usePhoneKnowledgeBase } from "./KnowledgeBaseSheet";
import { knowledgeLocation } from "./knowledgeBaseLogic";
import { conversationChanges } from "./composerStripLogic";
import { contextRingLabel, contextRingValue } from "./contextUsage";
import {
  CHAT_IMAGE_MAX_BYTES,
  chatAttach,
  composerOptions,
  type AttachSource,
  type PickedImage,
} from "./composerOptions";
import { openingStillInBox, type ChatOpening } from "./photoLaunch";
import { pickChatImages } from "./pickChatImage";
import { isMarkedUpload, uploadMarkedPictures } from "./markedPictures";
import { NeedsSettings } from "./needsSettings";
import {
  addingAgain,
  addingAt,
  addingFailed,
  addingGone,
  notAdded,
  startAdding,
  stillAdding,
  type AddingUpload,
} from "./addingUploads";
import { pastedTextFile, pickChatFile } from "./pickChatFile";
import { attachmentsOnlyText, rememberSentFile, sentFileName, splitSentUploads } from "./chatFiles";
import { useChatImages, useSentImages } from "./ConversationImage";
import { useChatSecretAsks } from "./SecretAskCard";
import { useReplyFiles } from "./ReplyFiles";
import { useChatFileViews } from "./ShownStepCards";
import type { FileViewFile } from "./shownSteps";
import { useChatEditorShown } from "./editorShown";
import type { ResidentLook, StudioEditorShown } from "../../../../packages/studio-protocol/src/public";
import { SentPhotoSquares } from "./SentPhotoSquares";
import { ChatPage, type ChatPageRow } from "./ChatPage";
import { PendingCard } from "./RequestCard";
import { ConversationItem, UnreadDivider, UserBubble, drawsSubagentSignIn } from "./TranscriptRow";
import { serverWords, usageMeta, usageReset, usageSub, usageTone, usageWindow } from "./chatPanelLogic";
import { phoneChatActivity } from "./chatActivity";
import { rememberSentPhoto, sentPhotoUri } from "./sentPhotos";
import { AttachedFileCards } from "./AttachedFileCards";
import { askedInTranscript, declinedWithWords } from "./questionStepLogic";
import {
  cliModelLabel,
  composerActionKind,
  DEFAULT_MODEL_ID,
  modelControl,
  modelLabel,
  permissionChoices,
  permissionLabel,
  retryLabel,
  rowStreaming,
  SEND_SETTLE_MS,
  streamingTurn,
  turnChangesLabel,
} from "./conversationLogic";
import { isSubagentStart, type ChangedTurn, type ConversationRow } from "../../../../packages/conversation-timeline/src/public";
import { type FailedTurnAgain, type PhoneChatSignIn, ChatSignIn, type StepDetailSource } from "./conversationParts";
import { markUnreadOffered } from "./chatLifecycleLogic";
import { chatOpenedKey } from "./conversationListLogic";
import { afterSignIn, signInFailureRowId } from "./chatSignInLogic";
import { failedMessageAgain, latestFailedRow, ownMessageWaits } from "./failedTurn";
import { agentSignInName } from "../../../../packages/client-runtime/src/public";
import { dictatedDraft, joinDictation, messageWithDictation } from "../dictation/dictationLogic";
import { goneRequests, LOST_REQUEST_SENTENCE } from "./sendRules";
import { ComposerTray, ComposerTrayAction, ComposerTrayRow } from "./ComposerTray";
import { SendTimeSheet, SendTimeTag } from "../scheduled/ScheduleSheet";
import { scheduledMessageStatus } from "../scheduled/scheduledMessages";
import { defaultSendAt } from "../scheduled/sendTime";
import type { PhoneScheduleMenu } from "../scheduled/schedulePage";
import { useComposerDictation } from "../dictation/useComposerDictation";
import type { OpenArtifact } from "./ArtifactCard";
import { useArtifactList, useChatArtifacts } from "./useChatArtifacts";
import { usePublishConversation } from "./liveConversation";
import { ChatAroundProvider } from "./chatAround";
import { PlaceLight, PlaceLightProvider, usePlaceLight } from "./placeLight";
import { rowLight } from "./chatPlaceLogic";
import { useChatRequest } from "./useChatRequest";
import { ComposerQuoteChips, QuotedWords, QuotePicker, QuoteSheet } from "./QuoteViews";
import {
  joinQuoteDraft,
  withExtensionQuote,
  withQuoteToken,
  makeQuote,
  markdownPlain,
  messageForDesktop,
  messageInline,
  quoteRefusalText,
  quoteSource,
  splitQuoteDraft,
} from "./quoteLogic";
import {
  quoteHasSource,
  nextQuoteNumber,
  quoteAnchorKey,
  quoteIsFromReply,
  quoteToken,
  withQuoteComment,
  withoutQuote,
  type ChatQuoteToken,
} from "../../../../src/shared/chat-quotes";
import {
  backgroundWorkLabel,
  formatElapsed,
  harnessName,
  parentRelation,
  subagentCounts,
  workingLabel,
  chatSubagentName,
  subagentSignInPlaces,
  type SubagentChatParent,
} from "./subagentLogic";
import {
  promptCacheAutoCompactLine,
  promptCacheCompactsByItself,
  promptCacheLine,
  promptCacheNeedsAttention,
  promptCacheReadingKey,
  promptCacheState,
} from "./promptCache";
import { chatOpenedSince, unreadDividerRowId, unreadDividerTurn } from "./unreadDivider";
import { useChatVisits } from "./useChatVisits";
import { replyCopyText } from "./copyText";
import { connectionShown, jumpMark, jumpToLatest, keepsFollowing, newRepliesSince, transcriptScrollable, type JumpMark } from "./jumpToLatest";
import { usePhoneConversation, type SendAs } from "./usePhoneConversation";
import { useHeldWhileInFront, usePhonePlaces } from "./usePhonePlaces";
import { openedSubagent, sessionElsewhere, subagentDeviceId, type SubagentTarget } from "./threadPlaces";
import { closeRequestDrafts, requestDraftRefused } from "./requestDrafts";
import { withoutSentWords } from "./webLinks";
import { heldMove, pendingLine, queuedBubbles, queuedCarryLine, queuedLine, resumeOffered, type QueuedBubble } from "./queuedSends";
import { sideQuestionOf } from "./sideQuestion";
import { toolDetailChat } from "./toolOutput";
import { chatThreadCli, cliForChatProvider, type CliRuntime } from "./launchLogic";
import { ModelPickerSheet } from "./ModelPickerSheet";
import {
  chatProvider,
  hasFastMode,
  MODEL_SET_ONCE_NOTE,
  otherChatProviders,
  readOnlyProvider,
} from "./modelPickerLogic";
import { copy as appCopy } from "../../../../src/shared/copy";
import { errorMessage } from "../../../../src/shared/errors";
import { leadingSlashCommand } from "../../../../src/shared/conversation/commands";
import * as Crypto from "expo-crypto";
import type { PhoneThisChat } from "./ChatActionsSheet";
import { forkAgentId, messageTimeLabel, phoneActionMessages, phoneChatActions, type ChatActionMessage } from "./chatActionsLogic";
import { draftAfterEdit, draftWithReferenceNames } from "../../../../src/shared/chat-reference";
import { ComposerReferenceList, useComposerReferences } from "./ComposerReferences";
import { longPasteIn } from "../../../../src/shared/long-paste";
import { ChatSkillsSheet } from "./ChatSkillsSheet";
import { ChatMcpSheet, usePhoneMcpServers } from "./ChatMcpSheet";
import { phoneMcpPill, readMcpSignInAnswer, type McpSignIn } from "./chatMcpLogic";
import { chatActionCommands, commandIntoDraft, mcpServersReportedBy } from "../../../../packages/conversation-timeline/src/public";
import { skillIntoDraft, skillsPillCount, type SkillsRead } from "./chatSkillsLogic";
import { rememberSkillUse } from "../../storage/skillUses";
import type { PhonePanel } from "../panels/panelLogic";
import { useSurfacePanels } from "../panels/useSurfacePanels";
import { trimMessageText } from "../../../../src/shared/conversation/messageText";

/** No turn to open: one list, so what is worked out from it is not worked out again. */
const NO_SUBAGENTS: ConversationSubagent[] = [];
const NO_TURNS: (ChangedTurn & { turnSeq: number })[] = [];
/** The row being read stays where it is while what is above it changes height. */
const HOLD_PLACE = { minIndexForVisible: 0 };

// What the header says about a link that is down or refused. A chat that is
// live, or on its way there, says nothing (`connectionShown`).
const CONNECTION_WORDS: Record<ConversationConnectionState, string> = {
  connecting: "",
  synchronizing: "",
  live: "",
  offline: appCopy.phone.conversations.conversationScreen.offline,
  unavailable: appCopy.phone.conversations.conversationScreen.unavailable,
  blocked: appCopy.phone.conversations.conversationScreen.noAccess,
  revoked: appCopy.phone.conversations.conversationScreen.revoked,
};

// How long the transcript's size must hold still before the list is shown.
// It cannot be shown on the first size change, even for a transcript that
// was recalled from memory and is there on the first frame. The list draws
// its rows from the top, the first dozen at once and the rest in batches as
// it scrolls to the end, so its first size covers only the first dozen.
// Shown then, it would run visibly down the history as the rest are drawn.
// The list draws a batch at most 50 ms after the last (its default
// `updateCellsBatchingPeriod`), so this is the shortest wait that outlasts
// that gap, with two frames to spare. It holds for rows that arrive after the
// chat opened too, which reach the list the same way. It was 180 ms.
const LAND_QUIET_MS = 80;

// The skeleton's two exchanges: how wide the person's bubble is, then how
// wide each line of the reply under it is.
const SKELETON_EXCHANGES: { ask: `${number}%`; reply: `${number}%`[] }[] = [
  { ask: "58%", reply: ["94%", "88%", "62%"] },
  { ask: "40%", reply: ["90%", "46%"] },
];

/**
 * The transcript's shape while it is on its way, drawn where its rows will
 * be: the person's words as a bubble on the right, and the reply as lines
 * of text under it, each the size of the real thing. It carries no words on
 * screen; a screen reader hears that the chat is loading.
 */
function TranscriptSkeleton({ style }: { style?: StyleProp<ViewStyle> }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View
      accessible
      accessibilityLabel={appCopy.phone.conversations.conversationScreen.loading}
      accessibilityRole="progressbar"
      pointerEvents="none"
      style={[styles.skeleton, style]}
    >
      {SKELETON_EXCHANGES.map((exchange, index) => (
        // A fixed placeholder that never reorders, so the index is its identity.
        <View key={index} style={styles.skeleton}>
          <SkeletonBlock style={[styles.skeletonBubble, { width: exchange.ask }]} />
          <View style={styles.skeletonReply}>
            {exchange.reply.map((width, line) => (
              <SkeletonBlock key={line} style={[styles.skeletonLine, { width }]} />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

/** What the chat of a long-lived agent has of its own: its face, its painting, and what stands in it. */
type ConversationResident = {
  name: string;
  look: ResidentLook;
  /** Its painting, which the chat stands on in every theme. */
  backdrop: ReactNode;
  /** Beside the title: the way to its routines. */
  actions: ReactNode;
  /** Whether its desktop keeps the keys that it is given, so that none is typed into its container. */
  keepsKeys: boolean;
  /** After its last message: the keys that it waits for, and its browser, live. */
  foot: ReactNode;
};

export function ConversationScreen({
  deviceId,
  thread,
  onBack,
  onPairAgain,
  apiOverride,
  onOpenAgents,
  onOpenAgent,
  onOpenWorkflow,
  onOpenPlan,
  onOpenChanges,
  onOpenEditorShown,
  onOpenFile,
  onOpenArtifact,
  onOpenPullRequest,
  onOpenPanel: openPanel,
  opening,
  onOpeningTaken,
  initialSheet,
  parent,
  onOpenParent,
  onOpenSubagent,
  onOpenChat,
  onOpenLinked,
  resident,
}: {
  /** Set in the chat of one of the person's long-lived agents (features/residents). */
  resident?: ConversationResident;
  /** Another chat of the same desktop, by its ids there: a fork made from the "+" opens in it. */
  onOpenChat?: (target: { workspaceId: string; agentId: string }) => void;
  /** A chat on any paired desktop, by its address: where a chat that moved away continues. */
  onOpenLinked?: (address: { environmentId: string; chatId: string }) => void;
  /** A chat this one started, opened as a chat of its own over this one. */
  onOpenSubagent?: (target: SubagentTarget) => void;
  /** The chat this one was started from, when it is a subagent: its screen links back up to it. */
  parent?: SubagentChatParent;
  /** Goes to `parent`. */
  onOpenParent?: () => void;
  deviceId: string;
  thread: ConversationThread;
  /**
   * The first message of a chat New started with pictures: its words and the
   * pictures New already uploaded for this chat. It opens in the box
   * and is sent once the chat is live.
   */
  opening?: ChatOpening;
  /** Called once `opening` has been taken, so a remount never sends it twice. */
  onOpeningTaken?: () => void;
  /** Opens with the model sheet up, for a link that asks for it. */
  initialSheet?: "model";
  onBack: () => void;
  onPairAgain?: () => void;
  apiOverride?: ConversationApi;
  /** The Agents screen for this chat; absent where there is none to push. */
  onOpenAgents?: () => void;
  /** One agent's own thread, by the id of the call that spawned it, at one of its steps when `item` names one. */
  onOpenAgent?: (laneId: string, item?: string) => void;
  /** Opens a workflow's board over the chat, by the workflow's task. */
  onOpenWorkflow?: (taskId: string) => void;
  /** A proposed plan as a page, by its request id. */
  onOpenPlan?: (requestId: string) => void;
  /** The chat's pull request in the phone's viewer, where its desktop serves it; absent, the browser. */
  onOpenPullRequest?: (url: string) => void;
  /** The files a checkpointed turn changed, by the turn's sequence number. */
  onOpenChanges?: (turnSeq: number) => void;
  /** What the chat's editor shows (`editor.open`), opened on the phone that sent the chat's latest message. */
  onOpenEditorShown?: (shown: StudioEditorShown) => void;
  /** Opens a file that a reply links to, to read. */
  onOpenFile?: (file: FileViewFile) => void;
  /** Opens something that the chat's agent made and named, full screen over the chat. */
  onOpenArtifact?: OpenArtifact;
  /** An extension's surface panel on this chat's desktop, kept for this chat's workspace. */
  onOpenPanel?: (panel: PhonePanel) => void;
}) {
  const { sessions, markDeviceRevoked } = useSessionData();
  const {
    apiFor,
    chats,
    conversationsApiOverride,
    offersOverride,
    followUpBehavior,
    markUnreadChat,
    openedAt,
    recentWorkspaces,
    settleChat,
    projects,
  } = useChats();
  // A chat in one of the desktop's chat containers, or on one of its WSL
  // distributions or SSH machines, is reached through the desktop, on a
  // connection of its own that is held only while the chat is open and the
  // app is in front: opening a container chat starts its container.
  const session = chatSessionOf(sessions, deviceId);
  const container = session?.container;
  const machine = session?.machine;
  useHeldWhileInFront(session);
  const places = usePhonePlaces();
  // The phone opens panels from the desktop itself, not from a container or
  // a machine, so such a chat offers none rather than a broken screen.
  const onOpenPanel = container || machine ? undefined : openPanel;
  const chat = usePhoneConversation(session, thread, apiOverride ?? conversationsApiOverride ?? undefined, offersOverride);
  // Files of any type, beside photos, where the desktop takes them.
  const filesOffered = chat.offers.attachFiles;
  const activeThread = chat.effectiveThread;
  // The chat as the list last read it.
  const listedRow =
    chats.find(
      (row) =>
        row.deviceId === deviceId &&
        row.thread.workspaceId === thread.workspaceId &&
        row.thread.agentId === thread.agentId,
    ) ?? null;
  // What had been seen of the chat when it came on screen: its visit clock as
  // the thread it was opened with and the list's latest read have it, taken
  // before the visit below moves it, and held until the chat is left. The
  // "New" divider is placed against it (`unreadDivider.ts`).
  const [openedSince] = useState(() =>
    chatOpenedSince(
      [
        thread,
        listedRow?.thread,
      ],
      Date.now(),
    ),
  );
  // The desktop hears that this chat is on screen, so a turn read here is
  // not news there.
  useChatVisits({ deviceId, workspaceId: thread.workspaceId }, chat.busy);
  // The chat's pictures, fetched from the desktop when it says it serves them.
  const images = useChatImages(chat.offers, chat.api, thread);
  // The pictures the person sent, where the desktop serves them too.
  const sentImages = useSentImages(chat.offers, chat.api, thread);
  // The files the chat's agent showed, where the desktop serves them here.
  const fileViews = useChatFileViews(chat.offers, chat.api, thread);
  const secretAsks = useChatSecretAsks(chat.offers, chat.api, thread, !resident?.keepsKeys);
  // What the chat's agent made and named, which its cards draw and its page lists.
  const artifacts = useChatArtifacts(chat.offers, chat.api, { deviceId, workspaceId: thread.workspaceId, agentId: thread.agentId });
  const artifactList = useArtifactList(artifacts);
  // The files and pictures that its replies name, relative ones in the chat's folder.
  const [replyFolder, setReplyFolder] = useState<string | null>(null);
  const files = useReplyFiles(chat.offers, chat.api, toolDetailChat(deviceId, thread.workspaceId, thread.agentId), replyFolder, onOpenFile);
  // What the chat's editor shows, opened here when this phone sent the latest message.
  useChatEditorShown(
    chat.api,
    { deviceId, workspaceId: thread.workspaceId, agentId: thread.agentId },
    chat.pills.entries,
    onOpenEditorShown,
  );
  // The pushed agent, plan and changes screens read this chat's state from here
  // rather than opening a second socket (see liveConversation.ts).
  usePublishConversation(
    { deviceId, workspaceId: thread.workspaceId, agentId: thread.agentId },
    { ...chat, deviceId, images, files, ...(parent ? { parent } : {}) },
  );
  const styles = useThemedStyles(createStyles);
  const inset = useScreenBottomInset();
  const { agentSurface: ground } = useTheme().colors;
  // The chat's title as last drawn, for a subagent opened from it to name.
  const chatTitleRef = useRef("");
  // The seconds that count ("Working · 42s") tick in their own text through
  // useSecondsClock; this clock only ages the quieter times, every 30 s.
  const now = useNow(false);
  // A chat New started with pictures opens with its first message in the
  // box, the pictures already uploaded, so it is never out of sight: if the
  // chat does not go live, or the send is refused, it is still there to send.
  // Anything else opens with what was last typed here and not sent
  // (`composerDrafts.ts`), so leaving the chat or the app loses no words.
  const draftId = draftKey({ deviceId, workspaceId: thread.workspaceId, agentId: thread.agentId });
  const [text, setText] = useState(() => opening?.text ?? peekComposerDraft(draftId) ?? "");
  // Whether the box has been given its draft. Until it has, the empty box is
  // not a draft to keep: it would forget the one about to be read.
  const draftRestored = useRef(opening?.text !== undefined || peekComposerDraft(draftId) !== undefined);
  useEffect(() => {
    if (draftRestored.current) return;
    let live = true;
    void loadComposerDrafts().then(() => {
      if (!live) return;
      draftRestored.current = true;
      const kept = peekComposerDraft(draftId);
      if (kept) setText((typed) => typed || kept);
    });
    return () => {
      live = false;
    };
  }, [draftId]);
  useEffect(() => {
    if (draftRestored.current) saveComposerDraft(draftId, text);
  }, [draftId, text]);
  // A comment written over an artifact or a picture goes into the draft from there.
  useEffect(() => holdComposerDraft(draftId, setText), [draftId]);
  useEffect(() => flushComposerDrafts, []);
  // Dictation adds to the draft; it never sends. What was said lands where
  // typing would, to be read and fixed before it goes. It is turned into text
  // on this phone or on the chat's desktop, as Settings says.
  const dictation = useComposerDictation(
    session ?? null,
    (spoken) => setText((draft) => joinDictation(draft, spoken)),
    () => draft.current,
  );
  // The draft as it is now, for a send that waited on the microphone.
  const draft = useRef(text);
  draft.current = text;
  // The photos and files the next message carries, by upload id; a file is
  // drawn by its name, a photo by its copy on this phone.
  const [uploads, setUploads] = useState<{ id: string; name: string; file?: true }[]>(() =>
    (opening?.uploads ?? []).map((upload) => (sentFileName(upload.id) ? { ...upload, file: true as const } : upload)),
  );
  // Those still on their way there, and any that did not get there.
  const [adding, setAdding] = useState<AddingUpload[]>([]);
  const addingNow = useRef(adding);
  const changeAdding = (next: (held: AddingUpload[]) => AddingUpload[]) => {
    addingNow.current = next(addingNow.current);
    setAdding(addingNow.current);
  };
  const uploading = stillAdding(adding);
  // The phone's picker is up, or what it gave back is being read.
  const [picking, setPicking] = useState(false);
  // The draft's quotes as chips and its words as the box holds them.
  const draftQuotes = useMemo(() => splitQuoteDraft(text), [text]);
  const setWords = (words: string) => setText(joinQuoteDraft(draftQuotes.quotes.map((quote) => quote.token), words));
  // A reply being quoted from (its turn and its Markdown), and a quote shown
  // in its sheet: the draft's to edit, or a sent one's to read.
  const [quoting, setQuoting] = useState<{ turn: string; reply: string } | null>(null);
  const [shownQuote, setShownQuote] = useState<{ quote: ChatQuoteToken; draft: boolean } | null>(null);
  // The passage Go to source last went to, lit in its reply.
  const [markedQuote, setMarkedQuote] = useState<ChatQuoteToken | null>(null);
  const [sending, setSending] = useState(false);
  // A send waiting for the microphone to settle its last words. The ref holds
  // a second tap off before the state has drawn the button busy.
  const [finishingDictation, setFinishingDictation] = useState(false);
  const sendHeld = useRef(false);
  // A send has just emptied the box: the button stays Send a moment, so a
  // second tap does not land on Stop.
  const [justSent, setJustSent] = useState(false);
  useEffect(() => {
    if (!justSent) return;
    const timer = setTimeout(() => setJustSent(false), SEND_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [justSent]);
  const [requestId, setRequestId] = useState<string | null>(null);
  // How tall the queued bubble floating over the transcript is, so the last
  // reply can scroll clear of it.
  const [floatHeight, setFloatHeight] = useState(0);
  const [footRoom, setFootRoom] = useState(0);
  // The same at the top: the title, and the line under it when there is one.
  const [headHeight, setHeadHeight] = useState(HEAD_HEIGHT);
  const headRoom = space.xs + headHeight + space.lg;
  const headRoomNow = useRef(headRoom);
  headRoomNow.current = headRoom;
  const list = useRef<FlatList<ConversationRow>>(null);
  const following = useRef(true);
  // Opening a chat lands on its last message, not at the top with a visible
  // run down the history. The list stays hidden until it has settled at the
  // end: every size change scrolls to the real content height (the list's own
  // scrollToEnd trusts estimates for rows it has not measured, and stopped
  // short above a long last reply), and it shows once a size change has gone
  // unanswered for a beat. Only a finger decides that the reader has left the
  // end; a jump the list makes itself, or a row growing under it, never does.
  const [landed, setLanded] = useState(false);
  // Whether the chat opened with its transcript already in hand, recalled
  // from memory. Such a chat never shows the skeleton while it lands: the
  // wait is short enough that a skeleton would only flash.
  const [openedWithRows] = useState(() => chat.rows.length > 0);
  // Where the reader left the end, while they are away from it; null while
  // following. The mark is what "N new replies" counts from (`jumpToLatest.ts`),
  // taken once as the reader leaves and kept through a page of history loaded
  // while away.
  const [jumpFrom, setJumpFrom] = useState<JumpMark | null>(null);
  const away = jumpFrom !== null;
  // The turn still arriving: its reply draws a diagram or a formula only once
  // the block is complete, and is not yet news to the jump's count.
  const liveTurn = useMemo(() => streamingTurn(chat.replies), [chat.replies]);
  const follow = (value: boolean) => {
    following.current = value;
    setJumpFrom((mark) => (value ? null : (mark ?? jumpMark(chat.rows, liveTurn, chat.turnBusy))));
  };
  const dragging = useRef(false);
  // Where the list stood as the finger took hold of it: only a move up from there leaves the end.
  const dragOrigin = useRef(0);
  // Where the finger took hold of the list, until its drag has put the keyboard
  // away; null for a drag that began in an answer's field, which selects words
  // there and keeps the keyboard.
  const dragFrom = useRef<number | null>(null);
  const fieldTouched = useRef(false);
  // A finger lifted without a fling sends no momentum events, so nothing
  // ended the drag: rows streaming in long after could then read as the
  // reader leaving the end. The release ends it unless momentum announces
  // itself within this beat. 160ms is longer than either platform takes to
  // send the first momentum event after a fling, and short enough that a
  // reply streaming in just after a slow drag still follows the end.
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearRelease = () => {
    if (releaseTimer.current) clearTimeout(releaseTimer.current);
    releaseTimer.current = null;
  };
  useEffect(() => clearRelease, []);
  const landTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The "New" divider: above the first reply the reader has not seen, as the
  // chat stood when it was opened. It holds its row while the agent streams on.
  const unreadTurn = useMemo(() => unreadDividerTurn(chat.replies, openedSince), [chat.replies, openedSince]);
  const unreadRowId = useMemo(() => unreadDividerRowId(chat.rows, unreadTurn), [chat.rows, unreadTurn]);
  const unreadIndex = unreadRowId ? chat.rows.findIndex((row) => row.id === unreadRowId) : -1;
  const unreadIndexRef = useRef(unreadIndex);
  unreadIndexRef.current = unreadIndex;
  // A chat opened with replies its reader has not seen opens at the divider,
  // with what is new below it to read down into, instead of at the end, where
  // the reader would have to scroll back to find where they left off. Once per
  // opening, and only while the chat would have opened at the end anyway:
  // from the landing below, or, when the divider is only known once the
  // desktop has caught the chat up, as it goes live, unless a finger has
  // moved it since. After that it is spent.
  const unreadLanding = useRef<"pending" | "spent">("pending");
  const scrollRetries = useRef(0);
  const landAtUnread = () => {
    const index = unreadIndexRef.current;
    if (unreadLanding.current === "spent" || index < 0 || !following.current) return false;
    unreadLanding.current = "spent";
    follow(false);
    scrollRetries.current = 0;
    list.current?.scrollToIndex({ index, viewPosition: 0, viewOffset: headRoomNow.current, animated: false });
    return true;
  };
  const contentHeight = useRef(0);
  // Whether the transcript runs past the screen, held as state only for the
  // jump control and set only when it flips: a size change per streamed token
  // must not draw the screen again.
  const viewportHeight = useRef(0);
  const scrollableNow = useRef(false);
  const [scrollable, setScrollable] = useState(false);
  const measureScrollable = () => {
    const next = transcriptScrollable(contentHeight.current, viewportHeight.current);
    if (next === scrollableNow.current) return;
    scrollableNow.current = next;
    setScrollable(next);
  };
  const reducedMotion = useReducedMotion();
  // What came in under a finger waits for it: the list is not pulled from
  // under a drag, and is brought to the end once that is over.
  const heldBack = useRef(false);
  const dragOver = () => {
    dragging.current = false;
    if (heldBack.current && following.current)
      list.current?.scrollToOffset({ offset: contentHeight.current, animated: false });
    heldBack.current = false;
  };
  // Back to the end, following again: `follow(true)` by hand, so the control
  // keeps one handler and its memo. The drag that came before ends here, its
  // release beat too, or the glide down, or the beat running out after it,
  // would read as the reader leaving the end again.
  const jumpToEnd = useCallback(() => {
    if (releaseTimer.current) clearTimeout(releaseTimer.current);
    releaseTimer.current = null;
    dragging.current = false;
    following.current = true;
    setJumpFrom(null);
    list.current?.scrollToOffset({ offset: contentHeight.current, animated: !reducedMotion });
  }, [reducedMotion]);
  useEffect(() => {
    // However the history arrives, the chat is never left blank.
    const fallback = setTimeout(() => setLanded(true), 1_500);
    return () => {
      clearTimeout(fallback);
      if (landTimer.current) clearTimeout(landTimer.current);
    };
  }, []);
  // What a press in an extension's panel asked of this chat: a place to go to,
  // which is lit for a moment, or a quote for the box.
  const scrollOffset = useRef(0);
  const { lit, light } = usePlaceLight({
    offset: () => scrollOffset.current,
    scrollTo: (offset) => list.current?.scrollToOffset({ offset, animated: false }),
    held: () => dragging.current,
  });
  const messageBox = useRef<TextInput>(null);
  // What the chat already says, whose quotes keep their numbers while they are in sight.
  const said = () => [
    ...chat.rows.flatMap((row) => (row.kind === "message" && row.role === "user" ? [row.text] : [])),
    ...chat.optimistic.map((item) => item.text),
    ...chat.desktopHeld.map((message) => message.text),
    ...chat.desktopScheduled.map((message) => message.text),
  ];
  useChatRequest({
    target: { deviceId, workspaceId: thread.workspaceId, agentId: thread.agentId },
    chat,
    landed: landed || (chat.state === "live" && !chat.rows.length),
    takesQuotes: chat.offers.operate && chat.state !== "blocked",
    onPlace: (place) => {
      if (place.at === "agent") {
        onOpenAgent?.(place.laneId, place.item);
        return;
      }
      follow(false);
      scrollRetries.current = 0;
      light(place.lit);
      list.current?.scrollToIndex({ index: place.index, viewPosition: 0.1, animated: false });
    },
    onQuote: (words) => {
      const next = withExtensionQuote(draft.current || (peekComposerDraft(draftId) ?? ""), words, said());
      if (next === null) {
        chat.setNotice(appCopy.phone.panels.quoteTooLong);
        return;
      }
      setText(next);
      // Once the chat's screen has slid in: a keyboard that comes up during the slide is dropped again.
      setTimeout(() => messageBox.current?.focus(), 400);
    },
  });
  const mounted = useRef(true);
  // Ends what a send waits for when the chat is left, so that the message goes then.
  const onLeave = useRef<() => void>(() => undefined);
  // A revoked phone is recorded against its desktop; when that desktop is the
  // active one the session gate takes over and offers pairing again.
  useEffect(() => {
    if (chat.state === "revoked") markDeviceRevoked(desktopIdOf(deviceId));
  }, [chat.state, deviceId, markDeviceRevoked]);
  // Where the chat runs, as the chat list names it: the project (the
  // folder's name, from the desktop's workspace list, read once) and the
  // machine. A pairing that cannot list workspaces shows the machine alone.
  const [project, setProject] = useState<string | null>(null);
  // The chat's title summary: its workspace's name, which is what the list
  // leads with. The thread's own title is the agent's name when it has one.
  const [workspaceTitle, setWorkspaceTitle] = useState<string | null>(null);
  // The chat's page, which its title opens.
  const [pageOpen, setPageOpen] = useState(false);
  // The panels of the desktop's extensions, read as the chat's page opens.
  const panels = useSurfacePanels(onOpenPanel ? session : undefined, pageOpen);
  // The branch the chat's checkout is on, and its worktree's name when the
  // folder is one, for the chat's page. A nicety like the project: the chat
  // never waits on it.
  const [checkout, setCheckout] = useState<WorkspaceCheckout | null>(null);
  const workspacesApi = apiFor(deviceId);
  // The chat's folder on the desktop, which names its project there: the
  // knowledge base the "+" sets is that project's.
  const [chatFolder, setChatFolder] = useState<string | null>(null);
  const [caret, setCaret] = useState(0);
  const references = useComposerReferences({
    words: draftQuotes.words,
    caret,
    open: { deviceId, workspaceId: thread.workspaceId, agentId: thread.agentId },
    own: thread.pullRequests,
    workspacesApi: workspacesApi ?? null,
    delegates: !parent,
  });
  // Read as the chat opens: the Knowledge pill says where it is. A dog bot is
  // given its own instructions in its place, so its chat has none.
  const knowledge = usePhoneKnowledgeBase(resident ? null : (workspacesApi ?? null), deviceId, chatFolder, { eager: true });
  useEffect(() => {
    let current = true;
    // The list it was opened from has usually just read this; that answer
    // is taken rather than asked for again.
    void recentWorkspaces(deviceId)
      ?.then(async (result) => {
        if (!current || !result.ok || !workspacesApi) return;
        const workspace = result.data?.find((entry) => entry.workspaceId === thread.workspaceId);
        setProject(workspace?.projectName ?? null);
        setChatFolder(workspace?.folderPath ?? null);
        setReplyFolder(workspace?.folderPath ?? null);
        setWorkspaceTitle(workspace?.name?.trim() || null);
        const read = await workspacesApi.readCheckout({
          workspaceId: thread.workspaceId,
          folderPath: workspace?.folderPath ?? null,
        });
        if (current && read.ok) setCheckout(read.data ?? null);
      })
      .catch(() => {
        /* The chip is a nicety; the chat does not wait on it. */
      });
    return () => {
      current = false;
    };
  }, [workspacesApi, recentWorkspaces, deviceId, thread.workspaceId]);
  // The desktop picker's own rows for the chat's CLI, where the desktop lists
  // them: they name the chat's models' families, windows and New marks. The
  // chat's own list still decides what it can switch to.
  const [cliRuntimes, setCliRuntimes] = useState<readonly CliRuntime[]>([]);
  const catalogCli = session ? (activeThread.models?.cli ?? null) : null;
  useEffect(() => {
    if (!catalogCli || !workspacesApi) return;
    let current = true;
    void workspacesApi
      .listCliRuntimes()
      .then((result) => {
        if (current && result.ok) setCliRuntimes(result.data ?? []);
      })
      .catch(() => {
        /* The chat's own list is enough to pick from. */
      });
    return () => {
      current = false;
    };
  }, [workspacesApi, catalogCli]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onLeave.current();
    };
  }, []);
  useEffect(() => {
    if (!landed || chat.state !== "live" || unreadLanding.current === "spent") return;
    // A frame later, so the rows this commit drew are laid out before the list moves.
    requestAnimationFrame(() => {
      if (mounted.current) landAtUnread();
      unreadLanding.current = "spent";
    });
    // `landAtUnread` reads refs; the landing happens once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landed, chat.state]);
  const canOperate =
    chat.offers.operate && chat.state !== "blocked";
  const canAct = canOperate && chat.state === "live";
  // The chat's model, and the models of its CLI it can switch to. Hidden
  // unless the desktop lists them and this phone may operate the chat.
  const model = modelControl(chat.offers, activeThread);
  // The permission preset is offered only where the desktop lists it: an
  // older one says nothing, and the chip would be guessing.
  const preset = canOperate ? activeThread.permissionPreset : undefined;
  const presetChoices = preset ? permissionChoices(chat.offers, activeThread) : [];
  const [sheet, setSheet] = useState<"model" | "permission" | "changes" | "more" | "sendAt" | null>(initialSheet ?? null);
  // The time the next message is scheduled for, while the "+"'s Schedule is
  // on (`conversation-scheduled-sends`): Send then hands it to the desktop to
  // send at that time rather than now. Null sends as usual.
  const [sendAt, setSendAt] = useState<number | null>(null);
  useEffect(() => {
    if (initialSheet) setSheet(initialSheet);
  }, [initialSheet]);
  // The access sheet is reached from the model sheet's Access row; closing it
  // goes back there.
  const [accessReturn, setAccessReturn] = useState<"model" | null>(null);
  // One sheet opens from another only once that one has gone.
  const sheetHandoff = useSheetHandoff();
  const closeAccess = () => {
    setSheet(null);
    if (accessReturn) sheetHandoff.after(() => setSheet(accessReturn));
  };
  const [changing, setChanging] = useState<"model" | "permission" | "fast" | "effort" | null>(null);
  // Said once the link has been down a moment: a blink of the network mends itself.
  const [offline, setOffline] = useState(false);
  // Kept up while it tries, and counted from when the link was first lost,
  // however often it has tried since: it goes when the chat is back.
  const lostTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (chat.state === "live") {
      if (lostTimer.current) clearTimeout(lostTimer.current);
      lostTimer.current = null;
      setOffline(false);
    } else if (chat.state === "offline") {
      lostTimer.current ??= setTimeout(() => setOffline(true), 1_200);
    }
  }, [chat.state]);
  useEffect(
    () => () => {
      if (lostTimer.current) clearTimeout(lostTimer.current);
      lostTimer.current = null;
    },
    [],
  );
  // What the last switch said: the desktop's caveat (a switch mid-turn applies
  // from the next turn) or why it refused. A row in the composer's tray,
  // cleared by the next pick, by a dismiss, and, for a caveat, once the turn
  // it was about has ended: it spoke of that reply, and a line still there
  // an hour later is about nothing.
  const [controlNote, setControlNote] = useState<{
    text: string;
    alert: boolean;
    /** Only the phone's Settings can put it right: the note leads there. */
    settings?: true;
  } | null>(null);
  const wasBusy = useRef(chat.busy);
  useEffect(() => {
    if (wasBusy.current && !chat.busy) setControlNote((note) => (note?.alert ? note : null));
    wasBusy.current = chat.busy;
  }, [chat.busy]);
  // "Not now" on the cache row holds for the reading it was said about.
  const [cacheDismissed, setCacheDismissed] = useState<string | null>(null);
  // Runs one switch at a time, and says what the desktop answered.
  const change = async (what: NonNullable<typeof changing>, run: () => ReturnType<typeof chat.setModel>) => {
    if (changing) return;
    setChanging(what);
    setControlNote(null);
    const result = await run();
    if (!mounted.current) return;
    setChanging(null);
    if (!result.ok) setControlNote({ text: result.message, alert: true });
    else if (result.notice) setControlNote({ text: result.notice, alert: false });
  };
  // A model of another agent moves the chat to it (`cli`).
  const chooseModel = async (modelId: string, cli?: string) => {
    setSheet(null);
    if (cli || modelId !== (activeThread.modelId || "default")) await change("model", () => chat.setModel(modelId, cli));
  };
  // From a permission card: this request is allowed, and the chat stops
  // asking. The desktop applies a switch to the reply that is running.
  const allowAndBypass = (requestId: string) => {
    if (command({ kind: "resolveApproval", requestId, decision: "once" })) void choosePreset("bypass");
  };
  const choosePreset = async (next: ConversationPermissionPreset) => {
    setSheet(null);
    if (next !== preset) await change("permission", () => chat.setPermissionPreset(next));
  };
  // Permissions and plans are asked above the composer, and questions at the
  // end of the conversation, where they stay once they are answered.
  const docked = chat.pending.filter((item) => !askedInTranscript(item));
  const questions = chat.pending.filter(askedInTranscript);
  const requestIndex = Math.max(
    0,
    docked.findIndex((item) => item.id === requestId),
  );
  const pending = docked[requestIndex];
  // The desktop lost the chat's session, and every request in it went too. The
  // turn went with them, so nothing here works or waits for an answer: words
  // sent now are a new message. The next turn clears them.
  const gone = goneRequests(chat.pending, chat.actionErrors);
  const requestsGone = gone.size > 0;
  // What words sent now answer: the request on show, else the question that
  // the agent waits on.
  const wordsAnswer = requestsGone ? undefined : (pending ?? questions.find(declinedWithWords));
  // The dock shows the composer only while nothing else needs the person: a
  // request to answer, a lost link or grant takes its place. The microphone
  // goes off with it, keeping what it heard, rather than listening on behind
  // a card with no control to stop it.
  // A chat that went to another machine, or is on its way there, takes no
  // messages here: a bar in the composer's place says where it is.
  const { transfer } = chat;
  const transferring = useRunningTransfer({ deviceId, workspaceId: thread.workspaceId }) !== null || transfer !== null;
  const composerShown =
    canOperate &&
    !transferring &&
    (!pending || chat.takesDeclines || requestsGone) &&
    chat.state !== "revoked" && chat.state !== "blocked" && chat.state !== "unavailable";
  const stopDictation = dictation.stop;
  useEffect(() => {
    if (!composerShown) stopDictation();
  }, [composerShown, stopDictation]);
  const command = (input: ConversationCommand) => {
    try {
      chat.command(input);
      return true;
    } catch (error) {
      haptics.error();
      chat.setNotice(
        errorMessage(error, appCopy.phone.conversations.conversationScreen.couldNotSendTheAction),
      );
      return false;
    }
  };
  // The request that words sent now decline. A command declines none: it waits for a turn of its own.
  const declines =
    composerShown && chat.takesDeclines && wordsAnswer && sendAt === null && leadingSlashCommand(text.trim()) === null
      ? wordsAnswer.id
      : undefined;
  const skipsQuestion = declines !== undefined && wordsAnswer?.entry.requestKind === "question";
  const stopReply = () => {
    haptics.tap();
    void command({ kind: "interrupt" });
  };
  const queue = async (message: string, uploadIds: string[], steer = false, declining?: string) => {
    await chat.queueSend(message, uploadIds, { steer, ...(declining ? { declines: declining } : {}) });
    follow(true);
  };
  // `alternate`: the send's long press, the other of Queue and Steer.
  const send = async (alternate = false) => {
    if (
      !canOperate ||
      uploading ||
      sending ||
      sendHeld.current ||
      (!dictatedDraft(text, dictation.interim).trim() && !uploads.length && !dictation.wordsComing)
    )
      return;
    if (notAdded(adding)) {
      chat.setNotice(appCopy.phone.conversations.conversationScreen.oneWasNotAdded);
      return;
    }
    sendHeld.current = true;
    haptics.tap();
    setSending(true);
    setControlNote(null);
    try {
      // Sent while the microphone listens: the microphone stops, the send
      // waits for the words it was still hearing to settle, and they go in
      // this one message rather than reaching the box after it.
      let message = text;
      if (dictation.state !== "idle") {
        setFinishingDictation(true);
        const spoken = await dictation.finishForSend();
        if (!mounted.current || spoken === null) return;
        setFinishingDictation(false);
        message = messageWithDictation(draft.current, spoken);
        setText(message);
      }
      if (!message.trim() && !uploads.length) return;
      // `/btw` is asked beside the chat, never sent into it.
      const aside = sideQuestionOf(message, {
        answers: activeThread.capabilities?.sideQuestion,
        uploads: uploads.length,
      });
      if (aside) {
        if ("refusal" in aside) {
          chat.setNotice(aside.refusal);
          return;
        }
        setText("");
        askAside(aside.question, message);
        return;
      }
      if (sendAt !== null) {
        // Scheduled: the desktop keeps the words and sends them at the time,
        // whether or not this phone is awake then. Words alone, as the
        // desktop's Schedule takes them.
        if (uploads.length) {
          chat.setNotice(appCopy.phone.conversations.conversationScreen.aScheduledMessageCarriesText);
          return;
        }
        if (sendAt <= Date.now()) {
          chat.setNotice(appCopy.phone.conversations.conversationScreen.thatTimeHasPassedPick);
          return;
        }
        const result = await chat.scheduleMessage(messageForDesktop(trimMessageText(message), chat.quoteTokens), sendAt);
        if (!mounted.current) {
          // The box is gone and its words are the chat's draft: those that the
          // desktop now keeps leave it, or they would be sent a second time.
          if (result.ok) void changeComposerDraft(draftId, (kept) => withoutSentWords(kept, message));
          return;
        }
        if (!result.ok) {
          chat.setNotice(result.message);
          return;
        }
        setText((box) => withoutSentWords(box, message));
        setSendAt(null);
        return;
      }
      // Decided as the message goes, not when the button was drawn: the turn
      // may have ended while the microphone finished.
      const action = followUpAction({
        turnBusy: chat.turnBusy,
        steerable: steerOffered({
          declared: chat.takesSteer,
          chatSteers: activeThread.capabilities?.steer,
          turnBusy: chat.turnBusy,
        }),
        behavior: followUpBehavior,
        alternate,
      });
      // A quote goes as its token where the desktop expands one, and as
      // words everywhere else.
      const words = messageForDesktop(message, chat.quoteTokens);
      const address = { deviceId, workspaceId: thread.workspaceId, agentId: thread.agentId };
      const api = chat.api;
      const left = new Promise<void>((resolve) => (onLeave.current = resolve));
      const marked =
        api && chat.quoteTokens && activeThread.capabilities?.images
          ? await uploadMarkedPictures(words, api, address, CONVERSATION_MAX_IMAGES - uploads.length, left)
          : [];
      const uploadIds = [...uploads.map((upload) => upload.id), ...marked];
      const steer = action === "steer";
      // Left while its pictures were made: the screen's own link is closed, and the message goes without it.
      if (!mounted.current && api) await sendIntoChat(address, api, words, uploadIds, { steer, declines });
      else await queue(words, uploadIds, steer, declines);
      if (mounted.current) {
        setText((box) => withoutSentWords(box, message));
        setUploads((held) => held.filter((upload) => !uploads.includes(upload)));
      } else void changeComposerDraft(draftId, (kept) => withoutSentWords(kept, message));
    } catch (error) {
      const why = errorMessage(error, appCopy.phone.conversations.conversationScreen.couldNotQueueTheMessage);
      if (mounted.current) chat.setNotice(why);
      else {
        const { leftNotSent, leftNotSentBody } = appCopy.phone.conversations.conversationScreen;
        Alert.alert(leftNotSent, leftNotSentBody(why, uploads.length > 0));
      }
    } finally {
      sendHeld.current = false;
      if (mounted.current) {
        setFinishingDictation(false);
        setSending(false);
        setJustSent(true);
      }
    }
  };
  // Compacting is a message like any other: the CLI reads `/compact` itself.
  const compact = () =>
    void queue("/compact", []).catch((error: Error) => chat.setNotice(error.message));
  // A message's words, back in the box after what is typed there.
  const returnToBox = (words: string) => setText((typed) => (typed.trim() ? `${typed}\n${words}` : words));
  const messageToBox = (item: { text: string; uploads?: string[] }) => {
    returnToBox(item.text);
    setUploads((previous) => [
      ...previous,
      ...(item.uploads ?? [])
        .filter((id) => !previous.some((upload) => upload.id === id) && !isMarkedUpload(id))
        .map((id, index) => {
          const name = sentFileName(id);
          return name ? { id, name, file: true as const } : { id, name: appCopy.phone.conversations.conversationScreen.image(previous.length + index + 1) };
        }),
    ]);
  };
  // Edit takes a queued message back into the composer, images included, and
  // withdraws it: it is sent again only when sent again.
  const editQueued = (item: { commandId: string; text: string; uploads: string[] }) => {
    void Promise.resolve(chat.cancelQueued(item.commandId))
      .then(() => {
        if (mounted.current) messageToBox(item);
      })
      .catch((error: Error) => chat.setNotice(error.message));
  };
  // A message the desktop holds is taken back from it first, and only once
  // it gives the message back do its words return to the composer; one
  // already on its way into the chat stays where it is, and the desktop's
  // reason says so.
  const editHeld = (queuedId: string, words: string) => {
    void chat.cancelHeld(queuedId).then((result) => {
      if (!mounted.current) return;
      if (!result.ok) {
        chat.setNotice(result.message);
        return;
      }
      returnToBox(words);
    });
  };
  // A scheduled message is taken back from the desktop first, then its words
  // return to the composer still set for its time, beside whatever is there,
  // as the desktop's Edit does; Delete lets it go, and Send now (Retry, for one refused) sends it.
  const editScheduled = (scheduledId: string, words: string, at: number) => {
    void chat.cancelScheduled(scheduledId).then((result) => {
      if (!mounted.current) return;
      if (!result.ok) {
        chat.setNotice(result.message);
        return;
      }
      returnToBox(words);
      setSendAt(at > Date.now() ? at : defaultSendAt(Date.now()));
    });
  };
  const actOnDesktop = (action: Promise<{ ok: true } | { ok: false; message: string }>) => {
    void action.then((result) => {
      if (mounted.current && !result.ok) chat.setNotice(result.message);
    });
  };
  // The answer shows in the transcript, where the desktop keeps it. A question
  // that got none is back in the composer, ahead of what was typed since.
  const askAside = (question: string, message: string) => {
    const asking = { text: appCopy.phone.conversations.sideQuestion.askingTheAgent, alert: false };
    setControlNote(asking);
    void chat.askSideQuestion(question).then((result) => {
      if (!mounted.current) return;
      setControlNote((note) => (note === asking ? null : note));
      if (result.ok) return;
      setText((previous) => (previous.trim() ? `${message}\n${previous}` : message));
      chat.setNotice(result.message);
    });
  };
  // The pictures, picked or taken, and the files, uploaded for the chat at
  // once so that send has only ids to carry. Each is in the box from the
  // moment it is picked, with how far it has got, and one that did not go
  // stays there with the reason and another try. One at a time: two would
  // share the same link and both be slower to show anything.
  const apiNow = useRef(chat.api);
  apiNow.current = chat.api;
  const uploadLine = useRef<Promise<void>>(Promise.resolve());
  const uploadOne = (key: string, pasted?: string) => {
    const run = async () => {
      const entry = addingNow.current.find((each) => each.key === key);
      if (!entry || !mounted.current) return;
      const words = appCopy.phone.conversations.conversationScreen;
      try {
        const api = apiNow.current;
        if (!api) throw new Error(words.desktopUnavailable);
        const progress = (done: number) => {
          if (mounted.current) changeAdding((held) => addingAt(held, key, done));
        };
        const id = entry.file ? await api.uploadFile(entry.picked, progress) : await api.uploadImage(entry.picked, progress);
        // Its message, while on its way, draws a file by this name and a photo from this phone.
        if (entry.file) rememberSentFile(id, entry.picked.name);
        else rememberSentPhoto(id, entry.picked.uri);
        // Taken out of the box while it went: the message does not carry it.
        if (!mounted.current || !addingNow.current.some((each) => each.key === key)) return api.discardUploads([id]);
        changeAdding((held) => addingGone(held, key));
        setUploads((held) => [...held, { id, name: entry.picked.name, ...(entry.file ? { file: true as const } : {}) }]);
      } catch (error) {
        if (!mounted.current || !addingNow.current.some((each) => each.key === key)) return;
        if (pasted !== undefined) {
          // A long paste that cannot go as a file is words again.
          changeAdding((held) => addingGone(held, key));
          returnToBox(pasted);
          return;
        }
        changeAdding((held) => addingFailed(held, key, errorMessage(error, entry.file ? words.fileUploadFailed : words.imageUploadFailed)));
      }
    };
    uploadLine.current = uploadLine.current.then(run);
  };
  const add = (picked: readonly PickedImage[], file: boolean, pasted?: string) => {
    const added = picked
      .slice(0, Math.max(0, CONVERSATION_MAX_IMAGES - uploads.length - addingNow.current.length))
      .map((each) => ({ key: Crypto.randomUUID(), picked: each, ...(file ? { file: true as const } : {}) }));
    changeAdding((held) => startAdding(held, added));
    for (const each of added) uploadOne(each.key, pasted);
  };
  // A chat at rest takes pictures and files as a live one does: they are this
  // phone's uploads until the send that carries them, which resumes the chat.
  const attach = async (source: AttachSource) => {
    const room = CONVERSATION_MAX_IMAGES - uploads.length - adding.length;
    if (!canAct || picking || sending || !(source === "file" ? filesOffered : activeThread.capabilities?.images) || room <= 0) return;
    setPicking(true);
    try {
      if (source === "file") {
        const file = await pickChatFile();
        if (file && mounted.current) add([file], true);
      } else {
        const picked = await pickChatImages(source === "camera", CHAT_IMAGE_MAX_BYTES, room);
        if (picked && mounted.current) {
          add(picked.images, false);
          if (picked.problem) chat.setNotice(picked.problem);
        }
      }
    } catch (error) {
      if (!mounted.current) return;
      const words = appCopy.phone.conversations.conversationScreen;
      const text = errorMessage(error, source === "file" ? words.fileUploadFailed : words.imageUploadFailed);
      if (error instanceof NeedsSettings) setControlNote({ text, alert: true, settings: true });
      else chat.setNotice(text);
    } finally {
      if (mounted.current) setPicking(false);
    }
  };
  // A long paste goes with the message as a text file, as on the desktop. The
  // words come back to the box when it cannot be sent as one.
  const typeWords = (words: string) => {
    const shown = draftWithReferenceNames(draftQuotes.words);
    const long = longPasteIn(shown, words);
    const next = draftAfterEdit(draftQuotes.words, long ? long.rest : words);
    if (!long || !canAct || !filesOffered || sending || uploads.length + adding.length >= CONVERSATION_MAX_IMAGES) {
      setWords(draftAfterEdit(draftQuotes.words, words));
      return;
    }
    setWords(next);
    pastedTextFile(long.pasted).then(
      (file) => {
        if (mounted.current) add([file], true, long.pasted);
      },
      () => {
        if (mounted.current) returnToBox(long.pasted);
      },
    );
  };
  // New's first message goes once, the first moment the chat can take it,
  // and only while the box still holds it as New left it: once the person
  // edits it, it is theirs to send. The route forgets it as soon as it is in
  // the box, so a remount never offers it twice; the send itself is the
  // outbox's, kept and retried under one command id like any other.
  const openingPending = useRef(opening ?? null);
  useEffect(() => {
    if (opening) onOpeningTaken?.();
    // Taken once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const first = openingPending.current;
    if (!first || !canAct || sending || uploading) return;
    openingPending.current = null;
    if (openingStillInBox(first, { text, uploads })) void send();
    // `send` reads the box as it is now; it is not a trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canAct, sending, uploading, text, uploads]);
  const inProject = projectOfChat(projects, { deviceId, workspaceId: thread.workspaceId, agentId: thread.agentId });
  // The chat of a project itself: its threads and what they made are its own to list.
  const inProjectChat = inProject !== null && !parent;
  // Held while nothing in it changes, so a row reading it is drawn again only
  // when its own content moves (see ConversationItem).
  const live = chat.state === "live";
  const stepChat = toolDetailChat(deviceId, thread.workspaceId, thread.agentId);
  const { setNotice } = chat;
  const onLinkBlocked = useCallback(
    () => setNotice(appCopy.phone.conversations.conversationScreen.thisLinkCannotBeOpened),
    [setNotice],
  );
  // A question that closes without the answer being written here gives the
  // words back: it was dismissed, or answered on another device.
  const { actionErrors } = chat;
  useEffect(() => {
    for (const requestId of Object.keys(actionErrors)) requestDraftRefused(stepChat, requestId);
    if (!live) return;
    const words = closeRequestDrafts(stepChat, new Set(chat.pending.map((item) => item.id)));
    if (!words.length) return;
    setText((typed) => [typed.trim() ? typed : "", ...words].filter(Boolean).join("\n"));
    setControlNote({ text: appCopy.phone.conversations.conversationScreen.answerKeptInTheBox, alert: false });
  }, [live, stepChat, chat.pending, actionErrors]);
  // An artifact opens with the name of this chat, which its header leads back to.
  const openOverChat = useRef<OpenArtifact | undefined>(undefined);
  openOverChat.current = (target) =>
    onOpenArtifact?.({ ...target, owner: { name: chatTitleRef.current, cli: chatThreadCli(activeThread) } });
  const opensArtifacts = onOpenArtifact !== undefined;
  const openArtifact = useMemo<OpenArtifact | undefined>(
    () => (opensArtifacts ? (target) => openOverChat.current?.(target) : undefined),
    [opensArtifacts],
  );
  const source = useMemo<StepDetailSource>(
    () => ({
      ofProject: inProjectChat,
      request: chat.request,
      live,
      onNotice: chat.setNotice,
      images,
      sentImages,
      files,
      chat: stepChat,
      fileViews,
      secretAsks,
      artifacts,
      ...(openArtifact ? { onOpenArtifact: openArtifact } : {}),
      desktopName: session?.desktopName ?? null,
      workflows: chat.pills.workflows,
      ...(onOpenWorkflow ? { onOpenWorkflow } : {}),
    }),
    [
      inProjectChat,
      chat.request,
      live,
      chat.setNotice,
      images,
      sentImages,
      files,
      stepChat,
      fileViews,
      secretAsks,
      artifacts,
      openArtifact,
      session?.desktopName,
      chat.pills.workflows,
      onOpenWorkflow,
    ],
  );
  const cliModel = cliModelLabel(activeThread);
  // Where it runs and its pull request, from the list as it last read: a pull
  // request opened while the chat is open appears on the next list read. The
  // header keeps a closed one, as the record of where the work went.
  const listedThread = listedRow?.thread ?? thread;
  // Settle, from the header's More button, where the desktop takes it. The
  // chat goes back to the list at once, where it is already gone; a refusal
  // brings it back there with a toast saying why.
  const settle = listedRow?.settleable
    ? () => {
        setSheet(null);
        void settleChat(listedRow);
        onBack();
      }
    : null;
  // Mark unread, from the same menu, where the desktop takes it and the
  // chat's agent has finished something. Looking at the chat is what reads
  // it, so marking it takes the person back to the list, where its row shows
  // the mark; nothing stamps it seen again until it is next opened.
  const markUnread =
    listedRow &&
    markUnreadOffered(listedRow, {
      now,
      openedAt: openedAt[chatOpenedKey(listedRow.deviceId, listedRow.thread.agentId)] ?? null,
    })
      ? () => {
          setSheet(null);
          void markUnreadChat(listedRow);
          onBack();
        }
      : null;
  const machineMark = chatHostMark(listedThread.host);
  // The pull request the chat's page names, picked as the desktop's strip
  // picks it.
  const pr = stripPullRequest(listedThread.pullRequests);
  // The header says how the link is and nothing else. What went wrong with
  // an action is said where it happened: on its request's card, or in the
  // composer's tray, where it can be dismissed.
  // Connecting and catching up are how every chat opens, so they say nothing:
  // the transcript, or its skeleton, is on screen meanwhile. Only a link that
  // is down or refused is said, in the warning's ink.
  const status = CONNECTION_WORDS[connectionShown(chat.state, offline)];
  const statusShown = status !== "" && !(offline && composerShown);
  // One of a project's threads, opened from the project's chat.
  const isThread =
    parent !== undefined &&
    projectOfChat(projects, { deviceId, workspaceId: thread.workspaceId, ...parent.at, agentId: parent.agentId }) !== null;
  const [projectOpen, setProjectOpen] = useState(false);
  const [projectTab, setProjectTab] = useState<ProjectTab>("threads");
  const openProjectAt = useCallback((tab: ProjectTab) => {
    setProjectTab(tab);
    setProjectOpen(true);
  }, []);
  const openProject = useCallback(() => openProjectAt("threads"), [openProjectAt]);
  const projectGoing = useProjectNow({
    on: inProjectChat,
    offers: chat.offers,
    api: chat.api,
    deviceId,
    workspaceId: thread.workspaceId,
    agentId: thread.agentId,
    threads: chat.subagents,
    personAt: useMemo(() => lastPersonAt(chat.pills.entries, chat.page.hasMore), [chat.pills.entries, chat.page.hasMore]),
  });
  const projectPills = projectGoing ? { counts: projectCountsOf(projectGoing, inProject?.routines?.length), onOpen: openProjectAt } : null;
  // "See subagents", and the page's row for them, lead to a project's own list.
  const openAgents = inProjectChat ? openProject : onOpenAgents;
  // A project's list is a sheet, so from the page it waits until the page has gone.
  const openAgentsFromPage = inProjectChat ? () => sheetHandoff.after(openProject) : onOpenAgents;
  // A subagent shares its parent's workspace, whose name is the parent's: it
  // goes by its own.
  const chatTitle = resident
    ? resident.name
    : inProject
    ? inProject.name
    : parent
    ? chat.listedTitle || thread.title || appCopy.phone.conversations.conversationScreen.subagent
    : chat.listedTitle || listedThread.agentTitle || listedThread.chatTitle || workspaceTitle || thread.title || appCopy.phone.conversations.conversationScreen.conversation;
  // What the agent touched: the chat page's rows, the subagents it started
  // with Studio among them.
  const subagents = useMemo(() => subagentCounts(chat.lanes, chat.subagents), [chat.lanes, chat.subagents]);
  const activity = useMemo(() => {
    const all = phoneChatActivity(chat.rows, chat.lanes);
    // A project's thread is about what came of it, so its page has no row for changed files. Each turn still opens its own.
    const read = isThread ? { ...all, order: all.order.filter((kind) => kind !== "changes") } : all;
    return subagents.total && !read.order.includes("agents")
      ? { ...read, order: [...read.order.filter((kind) => kind !== "library"), "agents" as const, ...read.order.filter((kind) => kind === "library")] }
      : read;
  }, [chat.rows, chat.lanes, subagents.total, isThread]);
  const hasSubagents = subagents.total > 0;
  chatTitleRef.current = chatTitle;
  const cacheState = chat.promptCache ? promptCacheState(chat.promptCache, now) : null;
  const cacheRow =
    !chat.busy &&
    chat.promptCache &&
    cacheState &&
    cacheState.kind !== "warm" &&
    promptCacheNeedsAttention(cacheState) &&
    cacheDismissed !== promptCacheReadingKey(chat.promptCache)
      ? promptCacheCompactsByItself(
          cacheState,
          chat.promptCache,
          // The desktop's Auto compact switch for the chat, which works on a
          // Claude chat alone.
          listedThread.autoCompact === true &&
            (activeThread.models?.cli ?? cliForChatProvider(activeThread.providerId)) === "claude-code" &&
            (inProject ? "project" : true),
        )
        ? { key: promptCacheReadingKey(chat.promptCache), line: promptCacheAutoCompactLine(cacheState), auto: true }
        : { key: promptCacheReadingKey(chat.promptCache), line: promptCacheLine(cacheState), auto: false }
      : null;
  // Messages drawn in the queued bubble rather than at the transcript's foot:
  // the phone's own and those on their way to the desktop.
  const queuedIds = new Set([...chat.queued, ...chat.handing].map((item) => item.commandId));
  const hasText = !!dictatedDraft(text, dictation.interim).trim() || uploads.length > 0 || dictation.wordsComing;
  // A desktop that stops keeping scheduled messages after a redial takes
  // Schedule with it: the next Send goes as usual.
  useEffect(() => {
    if (!chat.holdsScheduled && sendAt !== null) setSendAt(null);
  }, [chat.holdsScheduled, sendAt]);
  // The "+"'s Schedule page: a quick time sets when the next message goes, as
  // the desktop's "+" menu does; Custom… opens the time's own sheet, on the
  // time already set or the next whole hour.
  const openSendTime = () => {
    if (sendAt === null) setSendAt(defaultSendAt(Date.now()));
    setSheet("sendAt");
  };
  const scheduleMenu: PhoneScheduleMenu | null = chat.holdsScheduled
    ? { target: "message", currentAt: sendAt, on: sendAt !== null, onPick: setSendAt, onClear: () => setSendAt(null) }
    : null;
  // What the "+" holds: pictures, where the chat's agent reads them, and
  // files, where the desktop takes them (any agent reads a file by its
  // path).
  const optionRows = composerOptions({
    schedule: chat.holdsScheduled ? { on: sendAt !== null, busy: uploading } : null,
    attach: chatAttach(activeThread, filesOffered, { held: uploads.length + adding.length, max: CONVERSATION_MAX_IMAGES, busy: picking }),
  });
  const stoppable = chat.busy && !requestsGone && !!activeThread.capabilities?.interrupt;
  // What the send does while a reply runs, and what its long press does.
  const steerable = steerOffered({
    declared: chat.takesSteer,
    chatSteers: activeThread.capabilities?.steer,
    turnBusy: chat.turnBusy,
  });
  const followUp = followUpAction({ turnBusy: chat.turnBusy && !requestsGone, steerable, behavior: followUpBehavior, alternate: false });
  const followUpLabel = followUpSendLabel({ action: followUp, steerable, behavior: followUpBehavior });
  // not-copy: Claude is the name of the agent, which stays the same in every language.
  const agentName = /claude/i.test(activeThread.models?.cli ?? activeThread.providerId ?? "")
    ? "Claude"
    : appCopy.phone.conversations.conversationScreen.theAgent;
  const chatCli = activeThread.models?.cli ?? cliForChatProvider(activeThread.providerId);
  // The model sheet, New's picker: the model, and the access in its sheet (the
  // desktop's engine picker keeps it there). An open chat reaches it from the
  // Model row of its page, not from a pill in the composer: the page already
  // says what the chat runs, and the box keeps to what the next message needs.
  const accessOffered = !!preset && presetChoices.length > 0;
  // The desktop's other agents, where it moves a chat from one to another.
  const otherAgents = useMemo(
    () =>
      chat.offers.agentSwitch && catalogCli && !parent
        ? otherChatProviders(cliRuntimes, catalogCli)
        : [],
    [chat.offers.agentSwitch, catalogCli, parent, cliRuntimes],
  );
  // The desktop's picker, opened on the chat's own CLI as its chat opens it.
  // Where the desktop lists no models for the chat, the sheet (opened for its
  // Access row) shows the chat's model alone, read-only.
  const pickerProvider =
    model && activeThread.models && (model.editable || !otherAgents.length)
      ? chatProvider(
          activeThread.models,
          cliRuntimes.find((runtime) => runtime.id === catalogCli) ?? null,
          activeThread.modelId && activeThread.modelId !== DEFAULT_MODEL_ID ? activeThread.modelId : null,
          activeThread.capabilities?.reasoningEfforts,
        )
      : readOnlyProvider({
          cli: chatCli ?? activeThread.providerId,
          label: activeThread.models?.cliLabel || chatCli || appCopy.phone.conversations.conversationScreen.chat,
          modelName: shortModelLabel(activeThread),
        });
  const pickerLabel = changing === "model" ? appCopy.phone.conversations.conversationScreen.switching : (model?.label ?? shortModelLabel(activeThread));
  // Offered where the model or the access is the desktop's to say; it opens
  // where either can change.
  const modelSheetOffered = !!(model || preset);
  const openModelSheet =
    modelSheetOffered && (model?.editable || otherAgents.length > 0 || accessOffered) && canAct && !changing
      ? () => sheetHandoff.after(() => setSheet("model"))
      : undefined;

  // What the chat changed, for its page's Changes row and the branch.
  const changes = useMemo(() => conversationChanges(chat.changedTurns), [chat.changedTurns]);
  const openable = (onOpenChanges && changes?.openable) || NO_TURNS;
  // The changed-files sheet's rows, worked out when the turns change rather
  // than on every keystroke: a locale time builds its formatter each call.
  const openableRows = useMemo(
    () =>
      openable.map((turn) => ({
        turn,
        label: turn.changes ? turnChangesLabel(turn.changes) : appCopy.phone.conversations.conversationScreen.viewChangedFiles,
        time: messageTimeLabel(turn.at, Date.now()),
      })),
    [openable],
  );
  const openChanges = openable.length
    ? () => (openable.length === 1 ? onOpenChanges?.(openable[0].turnSeq) : setSheet("changes"))
    : undefined;
  // The list of turns is a sheet too, and waits for the page in the same way.
  const openChangesFromPage = openable.length > 1 ? () => sheetHandoff.after(() => setSheet("changes")) : openChanges;
  const branch = checkout?.branch ?? null;
  const worktree = checkout?.worktree ?? null;
  const ring = contextRingValue(chat.context);
  const ringLabel = ring ? contextRingLabel(ring) : null;
  // ── What can be done to the chat as a whole: the "+"'s This chat ──
  // (ChatActionsSheet.tsx). The same actions the desktop's "+" offers for the
  // chat, as far as this desktop serves them to this pairing; each runs there.
  const actionEntries = chat.pills.entries;
  const actionIds = phoneChatActions({
    cli: chatCli,
    capabilities: activeThread.capabilities,
    offers: { operate: canAct, handoff: chat.offers.handoff, rewind: chat.offers.rewind, fork: chat.offers.fork },
    hasReply: actionEntries.some((entry) => entry.kind === "assistant"),
    subagent: !!parent,
  });
  const actionMessages = useMemo(() => phoneActionMessages(actionEntries), [actionEntries]);
  const forkFrom = (message: ChatActionMessage) => {
    const providerId = activeThread.providerId ?? chatCli ?? "conversation";
    const newAgentId = forkAgentId(providerId, Crypto.randomUUID().replace(/-/gu, "").slice(0, 16));
    void chat.chatAction({ kind: "fork", newAgentId, side: "user", turnSeq: message.seq }).then((result) => {
      if (!mounted.current) return;
      if (!result.ok) {
        chat.setNotice(result.message);
        return;
      }
      // The fork holds the chat up to before this message, which waits in
      // its box to be sent again, changed or not, as the desktop's does.
      const address = result.answer.address as { chatId?: unknown; agentId?: unknown } | undefined;
      const workspaceId = typeof address?.chatId === "string" ? address.chatId : thread.workspaceId;
      const agentId = typeof address?.agentId === "string" ? address.agentId : newAgentId;
      saveComposerDraft(draftKey({ deviceId, workspaceId, agentId }), message.text);
      const name = typeof result.answer.name === "string" ? result.answer.name : null;
      if (onOpenChat) onOpenChat({ workspaceId, agentId });
      else if (name) setControlNote({ text: appCopy.phone.conversations.chatActions.forked(name), alert: false });
    });
  };
  const [rewinding, setRewinding] = useState<{ message: ChatActionMessage; busy: boolean; error: string | null } | null>(null);
  const rewindTo = (message: ChatActionMessage) => {
    setRewinding({ message, busy: false, error: null });
  };
  const confirmRewind = async () => {
    if (!rewinding) return;
    const { message } = rewinding;
    setRewinding({ message, busy: true, error: null });
    const result = await chat.chatAction({ kind: "rewind", turnSeq: message.seq });
    if (!mounted.current) return;
    if (!result.ok) {
      setRewinding({ message, busy: false, error: result.message });
      return;
    }
    setRewinding(null);
    // The message comes back to the box, as Edit from here leaves it.
    setText((typed) => (typed.trim() ? `${message.text}\n\n${typed}` : message.text));
  };
  // The skills the chat's CLI runs, for the Skills button's sheet: read from the
  // desktop each time the sheet opens (asking may start the CLI there), and
  // offered where this phone may put a message in the box.
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [skillsRead, setSkillsRead] = useState<SkillsRead>({ state: "idle" });
  const skillsAsked = useRef(0);
  const skillsReadable = canOperate && Boolean(chat.api) && chat.offers.commandList;
  const openSkills = () => {
    setSkillsOpen(true);
    readSkills();
  };
  const readSkills = () => {
    const api = chat.api;
    if (!api) return;
    const asked = ++skillsAsked.current;
    setSkillsRead((current) => (current.state === "ready" ? current : { state: "loading" }));
    void api.skills({ workspaceId: thread.workspaceId, agentId: thread.agentId }).then((answer) => {
      if (asked !== skillsAsked.current || !mounted.current) return;
      setSkillsRead((current) =>
        answer.ok
          ? { state: "ready", skills: answer.skills, commands: answer.commands }
          : // A list read before stays; the failure is said only when nothing is known.
            current.state === "ready"
            ? current
            : { state: "failed", message: answer.message },
      );
    });
  };
  const thisChat: PhoneThisChat | null = actionIds.length
    ? {
        offered: actionIds,
        messages: actionMessages,
        running: chat.turnBusy,
        contextPercent: ring?.percentage ?? null,
        onCompact: compact,
        onHandoff: () => actOnDesktop(chat.chatAction({ kind: "handoff" })),
        onFork: forkFrom,
        onRewind: rewindTo,
        // The agent's own commands, as the desktop's Actions card lists them:
        // read with the skills, from the same `/` list on the desktop.
        commands: chatActionCommands(skillsRead.state === "ready" ? skillsRead.commands : [], actionIds),
        commandsLoading: skillsReadable && skillsRead.state !== "ready" && skillsRead.state !== "failed",
        onOpenActions: () => {
          if (skillsReadable) readSkills();
        },
        onCommand: (command) => setText((typed) => commandIntoDraft(typed, command).draft),
      }
    : null;
  // The chat page's facts that are controls, as the desktop's panel lists
  // them: the branch, the pull request, the servers its agents linked, the
  // model, the permissions, the context and the usage. The chat screen keeps
  // none of them under its composer; the page is where they are read and
  // changed.
  const usageNow = usageWindow(chat.usageLimits, chatThreadCli(activeThread));
  // What the chat has going on, one pill each above the composer: the rules
  // the desktop's row reads (`chatPillsLogic.ts`), over what this phone is sent.
  const [pillsShown, setPillsShown] = useChatPref("pillsShown");
  const [trayMinimised, setTrayMinimised] = useChatPref("trayMinimised");
  const pillFacts = useMemo(
    () =>
      phonePillFacts({
        entries: chat.pills.entries,
        activeTurn: chat.pills.activeTurn,
        // Only for a live session, as the desktop shows them: a transcript
        // read back after a restart names a goal and a process that are gone.
        // The shells and monitors only between turns.
        goal: activeThread.sessionId ? chat.pills.goal : null,
        backgroundTasks: activeThread.sessionId && !chat.pills.activeTurn ? chat.pills.backgroundTasks : [],
        lanes: chat.lanes,
        // A project's threads are counted at the row's head (`ProjectSheet.tsx`).
        subagents: inProjectChat ? NO_SUBAGENTS : chat.subagents,
        providerId: activeThread.providerId ?? null,
        pullRequests: activeThread.pullRequests ?? listedThread.pullRequests,
        localServers: activeThread.localServers ?? listedThread.localServers,
        scheduledCount: chat.desktopScheduled.length,
        scheduledFailed: chat.desktopScheduled.filter((message) => message.failure !== undefined).length,
        workflows: chat.pills.workflows,
      }),
    [
      chat.pills,
      activeThread.sessionId,
      chat.lanes,
      chat.subagents,
      inProjectChat,
      activeThread.providerId,
      activeThread.pullRequests,
      listedThread.pullRequests,
      activeThread.localServers,
      listedThread.localServers,
      chat.desktopScheduled,
    ],
  );
  // Behind the desktop's command list (`conversation.listCommands`), as the
  // desktop's Skills button is; gone once a read says the chat has none, as there.
  const skillsCount = skillsPillCount(skillsRead);
  const skillsPill =
    canOperate && chat.api && chat.offers.commandList && (skillsCount === null || skillsCount > 0 || skillsOpen)
      ? { count: skillsCount, onOpen: openSkills }
      : null;
  // The MCP servers the chat's agent has in its project on the desktop, how
  // each connected and its tools, for the MCP button: read as the chat opens and
  // again as a turn starts and ends, since a turn is when the CLI reports them.
  const [mcpOpen, setMcpOpen] = useState(false);
  const mcpServers = usePhoneMcpServers(
    workspacesApi ?? null,
    thread.workspaceId,
    thread.agentId,
    chatCli ?? null,
    chat.pills.activeTurn,
  );
  const { chatAction } = chat;
  const signInToMcpServer = useCallback<McpSignIn>(
    async (serverId, callbackUrl) => {
      const done = await chatAction({
        kind: "mcpServerAction",
        serverId,
        action: "sign-in",
        ...(callbackUrl === undefined ? {} : { callbackUrl }),
      });
      return done.ok ? readMcpSignInAnswer(done.answer) : done;
    },
    [chatAction],
  );
  const mcpPillFacts = phoneMcpPill(mcpServers.read, mcpServersReportedBy(chatCli));
  const mcpPill = mcpPillFacts
    ? {
        connected: mcpPillFacts.connected,
        total: mcpPillFacts.total,
        known: mcpPillFacts.known,
        needing: mcpPillFacts.needing,
        onOpen: () => {
          setMcpOpen(true);
          mcpServers.reread();
          // The skills a server's plugin brings are the chat's own list.
          if (skillsReadable && skillsRead.state !== "ready") readSkills();
        },
      }
    : null;
  const servers = serverWords(activeThread.localServers ?? listedThread.localServers);
  // A reset later today reads as its time; one further off names its day too.
  const clock = (at: number) =>
    at - Date.now() > 20 * 3_600_000
      ? `${new Date(at).toLocaleDateString([], { weekday: "short" })} ${clockTime(at)}`
      : clockTime(at);
  const pageRows: ChatPageRow[] = [
    // Where a project's thread keeps its work is the project's to know, so its page leaves the branch out.
    ...(branch && !isThread
      ? [
          {
            key: "branch",
            label: appCopy.phone.conversations.conversationScreen.branch,
            meta: branch,
            ...(worktree ? { sub: appCopy.phone.conversations.conversationScreen.inWorktree(worktree) } : {}),
            ...(openChanges ? { onPress: openChanges } : {}),
          },
        ]
      : []),
    ...(pr
      ? [
          {
            key: "pr",
            label: appCopy.phone.conversations.conversationScreen.pullRequest,
            meta: pr.text,
            ...((title) => (title ? { sub: title } : {}))(
              (activeThread.pullRequests ?? listedThread.pullRequests)?.find((entry) => entry.number === pr.mark.number)?.title,
            ),
            onPress: () => (onOpenPullRequest ? onOpenPullRequest(pr.mark.url) : openPullRequest(pr.mark)),
          },
        ]
      : []),
    ...(servers
      ? [{ key: "server", label: (activeThread.localServers ?? listedThread.localServers ?? []).length > 1 ? appCopy.phone.conversations.conversationScreen.servers : appCopy.phone.conversations.conversationScreen.server, meta: servers.meta, sub: `${servers.sub} · on ${session?.desktopName ?? "the desktop"}` }]
      : []),
    ...(modelSheetOffered
      ? [
          {
            key: "model",
            label: appCopy.phone.conversations.conversationScreen.model,
            meta: pickerLabel,
            ...(model && !model.editable ? { sub: appCopy.phone.conversations.conversationScreen.setWhenTheChatStarted } : {}),
            ...(openModelSheet ? { onPress: openModelSheet } : {}),
          },
        ]
      : []),
    ...(preset
      ? [
          {
            key: "permissions",
            label: appCopy.phone.conversations.conversationScreen.permissions,
            meta: permissionLabel(preset),
            ...(accessOffered && canAct ? { onPress: () => sheetHandoff.after(() => setSheet("permission")) } : {}),
          },
        ]
      : []),
    ...(ring && ringLabel
      ? [{ key: "context", label: appCopy.phone.conversations.conversationScreen.context, meta: `${ring.percentage}%`, sub: ringLabel, ...(ring.high ? { tone: "warn" as const } : {}) }]
      : []),
    ...(usageNow
      ? [
          {
            key: "usage",
            label: appCopy.phone.conversations.conversationScreen.usage,
            meta: usageMeta(usageNow.window),
            sub: usageSub(usageNow.window, clock),
            tone: usageTone(usageNow.window),
            view: "usage" as const,
          },
        ]
      : []),
  ];
  const usageViews = chat.usageLimits
    .filter((plan) => plan.windows.length)
    .map((plan) => ({
      // not-copy: Claude and Codex are the names of the providers, which stay the same in every language.
      plan: [plan.provider === "claude" ? "Claude" : plan.provider === "codex" ? "Codex" : plan.provider, plan.plan]
        .filter(Boolean)
        .join(" · "),
      windows: plan.windows.map((window) => ({
        id: window.id,
        label: window.label,
        meta: usageMeta(window),
        sub: usageReset(window, clock),
        tone: usageTone(window),
      })),
    }));
  // The queued bubble floats over the transcript's foot; the jump control
  // stands above it.
  // What waits: the desktop's list where it holds messages, the phone's own
  // otherwise or beside it (`queuedSends.ts`).
  const bubbles = useMemo(
    () => queuedBubbles({ desktop: chat.desktopHeld, handing: chat.handing, phone: chat.queued }),
    [chat.desktopHeld, chat.handing, chat.queued],
  );
  const canResume = resumeOffered(chat.desktopHeld, chat.turnBusy);
  const queuedShown = bubbles.length > 0 && canOperate && !pending;
  // The pills show wherever the chat can be read; the composer, with the MCP
  // and Skills buttons beside its "+", only while `composerShown`.
  const pillsShownHere = chat.state !== "revoked" && chat.state !== "blocked" && chat.state !== "unavailable";
  // Counted only while away, and from the mark back to the end, so a delta
  // costs the rows since the reader left.
  const newReplies = useMemo(
    () => (jumpFrom ? newRepliesSince(chat.rows, jumpFrom, liveTurn, chat.turnBusy) : 0),
    [jumpFrom, chat.rows, liveTurn, chat.turnBusy],
  );
  const jump = jumpToLatest({
    away,
    landed,
    scrollable,
    newReplies,
    questionWaiting: questions.length > 0,
    waiting: queuedShown ? bubbles.length : 0,
    notSent: queuedShown ? bubbles.filter((bubble) => bubble.where === "desktop" && bubble.failure !== undefined).length : 0,
  });
  // Read back up, the messages that wait would cover what is being read, so
  // the control at the end counts them instead. The room under the last
  // message stays as it was: less of it would bring the end up to the reader.
  const queueFolded = queuedShown && jump !== null;
  const queueFoldedNow = useRef(queueFolded);
  queueFoldedNow.current = queueFolded;
  // A turn's footer copies its reply from the rows as they are when pressed:
  // read through a ref, the footer's handler never changes, and a delta to
  // the reply above it does not draw the footer again.
  const rowsNow = useRef(chat.rows);
  rowsNow.current = chat.rows;
  const replyText = useCallback((turn: string) => replyCopyText(rowsNow.current, turn), []);
  // Every passage a quote of this chat marks, by the turn it came from: the
  // draft's first, then the sent messages', one mark per passage. Each turn's
  // list is kept while it says the same, so a delta or a keystroke leaves a
  // reply's props as they were.
  const draftTokens = draftQuotes.quotes.map((quote) => quote.token).join("\n");
  const marksHeld = useRef(new Map<string, { key: string; marks: QuoteMark[] }>());
  // The person's sent words, which are all the marks read from the rows. The
  // list is kept while it says the same, so a streamed word in a reply, which
  // changes the rows but none of these, does not work the marks out again or
  // give every row's renderer a new identity.
  const sentTextsHeld = useRef<string[]>([]);
  const sentTexts = useMemo(() => {
    const next: string[] = [];
    for (const row of chat.rows) if (row.kind === "message" && row.role === "user") next.push(row.text);
    const held = sentTextsHeld.current;
    if (next.length === held.length && next.every((text, index) => text === held[index])) return held;
    sentTextsHeld.current = next;
    return next;
  }, [chat.rows]);
  const marksByTurn = useMemo(() => {
    const seen = new Set<string>();
    const byTurn = new Map<string, QuoteMark[]>();
    const add = (quote: ChatQuoteToken, sent: boolean) => {
      // A visual's words are its own, so the reply around it is not marked for them.
      if (!quoteIsFromReply(quote)) return;
      const key = quoteAnchorKey(quote);
      if (seen.has(key)) return;
      seen.add(key);
      const list = byTurn.get(quote.turnId) ?? [];
      list.push({ n: quote.n, exact: quote.exact, prefix: quote.prefix, suffix: quote.suffix, sent });
      byTurn.set(quote.turnId, list);
    };
    for (const quote of splitQuoteDraft(draftTokens).quotes) add(quote, false);
    if (markedQuote) add(markedQuote, false);
    for (const text of sentTexts) for (const quote of splitQuoteDraft(text).quotes) add(quote, true);
    const out = new Map<string, QuoteMark[]>();
    for (const [turn, marks] of byTurn) {
      const key = JSON.stringify(marks);
      const held = marksHeld.current.get(turn);
      out.set(turn, held?.key === key ? held.marks : marks);
      marksHeld.current.set(turn, { key, marks: out.get(turn)! });
    }
    return out;
  }, [draftTokens, markedQuote, sentTexts]);
  // Quoting: a finished turn's footer opens the reply to pick from, and a
  // sent message's chip opens its quote.
  const quoteReply = useCallback((turn: string) => {
    const reply = replyCopyText(rowsNow.current, turn);
    // Picked from as it reads, its Markdown taken off.
    if (reply.trim()) setQuoting({ turn, reply: markdownPlain(reply) });
  }, []);
  // The chat's own way to send a comment that is written over something else, while this screen is open under it.
  const sendComment = useRef<(message: string, uploadIds: string[], as?: SendAs) => Promise<void>>(async () => undefined);
  sendComment.current = async (message, uploadIds, as) => {
    if (as) return queue(message, uploadIds, as.steer, as.declines);
    const steers =
      followUpAction({
        turnBusy: chat.turnBusy,
        steerable: steerOffered({
          declared: chat.takesSteer,
          chatSteers: activeThread.capabilities?.steer,
          turnBusy: chat.turnBusy,
        }),
        behavior: followUpBehavior,
        alternate: false,
      }) === "steer";
    await queue(message, uploadIds, steers);
  };
  const saidNow = useRef(said);
  saidNow.current = said;
  useEffect(
    () =>
      holdOpenChat(
        { deviceId, workspaceId: thread.workspaceId, agentId: thread.agentId },
        { send: (message, uploadIds, as) => sendComment.current(message, uploadIds, as), said: () => saidNow.current() },
      ),
    [deviceId, thread.workspaceId, thread.agentId],
  );
  const { api: chatApi, quoteTokens } = chat;
  const takesPictures = activeThread.capabilities?.images === true;
  const visualComments = useMemo(
    () =>
      canOperate
        ? chatCommentBox({
            chat: { deviceId, workspaceId: thread.workspaceId, agentId: thread.agentId },
            name: chatTitle,
            desktop: session ?? null,
            api: chatApi ?? null,
            quoteTokens,
            takesPictures: () => takesPictures,
          })
        : null,
    [canOperate, deviceId, thread.workspaceId, thread.agentId, chatTitle, session, chatApi, quoteTokens, takesPictures],
  );
  const openSentQuote = useCallback((quote: ChatQuoteToken) => setShownQuote({ quote, draft: false }), []);
  // A subagent this chat started, opened over it with the way back up.
  const openSubagent = useMemo(
    () =>
      onOpenSubagent
        ? (subagent: ConversationSubagent) =>
            onOpenSubagent(
              openedSubagent(subagent, { deviceId, thread: activeThread, name: chatTitleRef.current, main: !parent }, places),
            )
        : undefined,
    [onOpenSubagent, activeThread, deviceId, parent, places],
  );
  // A chat whose agent is not signed in shows the agent's own sign-in in
  // place of its latest failed turn. It runs on the machine that runs the
  // chat, which points it at the config folder of the chat's agent. Once it
  // has finished, and only while that turn is still the chat's latest and
  // nothing runs, the failed message goes again once the chat's stream is
  // live. A message that cannot be repeated exactly goes back to the
  // composer instead (`afterSignIn`).
  const signInName = agentSignInName(chatThreadCli(activeThread));
  const signInCalls = chat.api?.signIn;
  const signInProvider = activeThread.providerId;
  const signInRowId = !chat.turnBusy ? signInFailureRowId(chat.rows) : null;
  const inSubagent = parent !== undefined;
  const turnBusyNow = useRef(chat.turnBusy);
  turnBusyNow.current = chat.turnBusy;
  const [resendWhenLive, setResendWhenLive] = useState<string | null>(null);
  useEffect(() => {
    if (resendWhenLive === null || chat.state !== "live") return;
    setResendWhenLive(null);
    chat.queueSend(resendWhenLive).catch((error: unknown) => chat.setNotice(errorMessage(error)));
  }, [resendWhenLive, chat]);
  const chatSignIn = useMemo((): PhoneChatSignIn | undefined => {
    if (!chat.offers.providerSignInFlow || !canOperate || !signInName || !signInCalls || !signInProvider || !signInRowId)
      return undefined;
    return {
      name: signInName,
      ...signInSteps(signInCalls, { providerId: signInProvider, workspaceId: thread.workspaceId, agentId: thread.agentId }),
      onSignedIn: () => {
        const next = turnBusyNow.current ? null : afterSignIn(rowsNow.current, signInRowId, inSubagent);
        if (!next) return;
        if ("send" in next) setResendWhenLive(next.send);
        else setText((typed) => (typed.trim() ? typed : next.putBack));
      },
    };
  }, [chat.offers.providerSignInFlow, canOperate, signInName, signInCalls, signInProvider, signInRowId, inSubagent, thread.workspaceId, thread.agentId]);
  // The chat's latest failed turn, while nothing has come after it: its card
  // carries the ways on. The buttons go as one is pressed, since the message
  // then stands at the foot, on its way, and they stay away while it does,
  // however the chat was opened; they come back if it could not be queued.
  const failedRow = useMemo(() => (chat.turnBusy ? null : latestFailedRow(chat.rows)), [chat.rows, chat.turnBusy]);
  const [answeredRow, setAnsweredRow] = useState<string | null>(null);
  const failedId = failedRow && !chatSignIn && failedRow.id !== answeredRow && !ownMessageWaits(chat.optimistic) ? failedRow.id : null;
  const failedActions = failedRow?.failure.actions.join(" ") ?? "";
  const retryable = failedId !== null && failedMessageAgain(chat.rows, failedId, inSubagent) !== null;
  const againNow = useRef({ compact: () => {}, retry: () => {} });
  const answerFailure = (message: string) => {
    if (!failedId) return;
    setAnsweredRow(failedId);
    queue(message, []).catch((error: unknown) => {
      if (!mounted.current) return;
      setAnsweredRow(null);
      chat.setNotice(errorMessage(error, appCopy.phone.conversations.conversationScreen.couldNotQueueTheMessage));
    });
  };
  againNow.current = {
    compact: () => answerFailure("/compact"),
    retry: () => {
      const next = failedId ? failedMessageAgain(chat.rows, failedId, inSubagent) : null;
      if (!failedId || !next) return;
      if ("putBack" in next) {
        setText((typed) => (typed.trim() ? `${next.putBack}\n${typed}` : next.putBack));
        setControlNote({ text: appCopy.phone.conversations.conversationScreen.failedMessageIsBack, alert: false });
        messageBox.current?.focus();
        return;
      }
      answerFailure(next.send);
    },
  };
  const failedAgain = useMemo((): FailedTurnAgain | undefined => {
    if (!failedId || !composerShown) return undefined;
    const offers = (action: string) => failedActions.split(" ").includes(action);
    const desktop = session?.desktopName;
    return {
      ...(retryable && ["retry", "install_cli"].some(offers) ? { onRetry: () => againNow.current.retry() } : {}),
      ...(offers("compact") ? { onCompact: () => againNow.current.compact() } : {}),
      ...(desktop && ["sign_in", "install_cli", "update_cli", "open_file"].some(offers) ? { fixOn: desktop } : {}),
    };
  }, [failedId, failedActions, retryable, composerShown, session?.desktopName]);
  // A subagent whose CLI is not signed in has that CLI's sign-in under the row
  // that says it failed, or under its start until that row is there.
  // The desktop carries on with its task once the sign-in has finished, so
  // nothing is sent from here.
  const signInHere = useCallback(
    (subagent: Pick<ConversationSubagent, "providerId" | "workspaceId" | "agentId">): PhoneChatSignIn | undefined => {
      const name = agentSignInName(chatThreadCli(subagent));
      if (!chat.offers.providerSignInFlow || !canOperate || !name || !signInCalls) return undefined;
      const { providerId, workspaceId, agentId } = subagent;
      return { name, ...signInSteps(signInCalls, { providerId, workspaceId, agentId }), onSignedIn: () => undefined };
    },
    [chat.offers.providerSignInFlow, canOperate, signInCalls],
  );
  // A thread on another machine is signed in on that machine, or says where
  // to do it when this phone doesn't reach it.
  const signInSubagent = useCallback(
    (subagent: ConversationSubagent): PhoneChatSignIn | { away: string } | undefined => {
      const { providerId, agentId, elsewhere } = subagent;
      if (!elsewhere) return signInHere(subagent);
      const there = sessionElsewhere(subagent, places);
      if (!there) return { away: appCopy.projects.thread.signInThere(chatSubagentName(subagent), elsewhere.machine) };
      const studio = studioTargetOf(there);
      const name = agentSignInName(chatThreadCli(subagent));
      const offers = offersOverride ?? chatOffersNow(studio);
      const calls = (conversationsApiOverride ?? createDesktopConversationsApi(studio)).signIn;
      if (!offers.providerSignInFlow || !offers.operate || !name || !calls) return undefined;
      return {
        name,
        ...signInSteps(heldForEachCall(studio, calls), { providerId, workspaceId: elsewhere.chatId, agentId }),
        onSignedIn: () => undefined,
      };
    },
    [signInHere, places, offersOverride, conversationsApiOverride],
  );
  const signInPlaces = useMemo(() => subagentSignInPlaces(chat.rows, chat.subagents), [chat.rows, chat.subagents]);
  const neverStarted =
    parent?.signedOut && signInProvider
      ? signInHere({ providerId: signInProvider, workspaceId: thread.workspaceId, agentId: thread.agentId })
      : undefined;
  // Each row is handed only what it draws: the clock to an agent's card, the
  // thread to a turn's footer. Typing, the clock and a delta to another row
  // then leave a row's props as they were, and its memo keeps it as drawn.
  // The clock, the streaming turn and whether a turn is busy stay as inputs
  // rather than refs: they change at a turn's start and end and every 30 s,
  // not with each streamed batch, and a row must be drawn again when they do.
  const onPaper = resident !== undefined;
  const renderRow = useCallback(
    ({ item }: { item: ConversationRow }) => {
      const row = (
        <ConversationItem
          row={item}
          streaming={rowStreaming(item, liveTurn, chat.turnBusy)}
          thread={item.kind === "meta" ? activeThread : undefined}
          replyText={item.kind === "meta" ? replyText : undefined}
          source={source}
          now={item.kind === "agent" ? now : undefined}
          cli={item.kind === "agent" || (item.kind === "tools" && item.tools.some(isSubagentStart)) ? chatThreadCli(activeThread) : null}
          onOpenAgent={onOpenAgent}
          onOpenPlan={onOpenPlan}
          onOpenChanges={onOpenChanges}
          // Only a row that starts a subagent reads the list, so the others
          // keep their props as a subagent moves.
          subagents={item.kind === "subagentAnswer" || (item.kind === "tools" && item.tools.some(isSubagentStart)) ? chat.subagents : undefined}
          onOpenQuote={item.kind === "message" && item.role === "user" ? openSentQuote : undefined}
          onQuoteReply={item.kind === "meta" && canOperate ? quoteReply : undefined}
          marks={
            item.kind === "message" && item.role === "assistant"
              ? item.turn
                ? marksByTurn.get(item.turn)
                : undefined
              : undefined
          }
          onOpenSubagent={openSubagent}
          onOpenAgents={openAgents}
          signInSubagent={drawsSubagentSignIn(item, signInPlaces) ? signInSubagent : undefined}
          signInPlaces={drawsSubagentSignIn(item, signInPlaces) ? signInPlaces : undefined}
          signIn={item.id === signInRowId ? chatSignIn : undefined}
          again={item.id === failedId ? failedAgain : undefined}
        />
      );
      // On an agent's painting nothing stands bare: what is not a bubble or a card already is put on one.
      const routine =
        onPaper && item.kind === "message" && item.role === "user" ? readResidentRoutineMessage(item.text) : null;
      const shown = routine ? <RoutineMessage {...routine} /> : onPaper && onBubble(item) ? <View style={styles.paper}>{row}</View> : row;
      const placed = (
        <VisualTurnContext.Provider value={("turn" in item && item.turn) || null}>
          <PlaceLight ids={[rowLight(item.id)]} over />
          {shown}
        </VisualTurnContext.Provider>
      );
      // The divider rides the row it stands above, so it scrolls with it and
      // landing on the row lands on the divider.
      return item.id === unreadRowId ? (
        <View style={styles.unreadCell}>
          <UnreadDivider />
          {placed}
        </View>
      ) : (
        placed
      );
    },
    [activeThread, replyText, source, now, onOpenAgent, onOpenPlan, onOpenChanges, unreadRowId, styles.unreadCell, liveTurn, chat.turnBusy, chat.subagents, openSubagent, openAgents, openSentQuote, quoteReply, canOperate, marksByTurn, signInRowId, chatSignIn, failedId, failedAgain, signInSubagent, signInPlaces, onPaper, styles.paper],
  );
  // The turn's working line at the transcript's foot; in a long-lived
  // agent's chat it stands to the right of the agent.
  const writeMessage = () => messageBox.current?.focus();
  const workingLine = chat.busy && !requestsGone ? (
    <View style={[styles.working, resident ? styles.paper : null]} accessibilityLiveRegion="polite">
      <WorkingMark label={appCopy.phone.conversations.conversationScreen.working} />
      <Text style={styles.workingText}>
        {chat.retrying
          ? retryLabel(chat.retrying)
          : chat.inBackground
            ? backgroundWorkLabel(chat.lanes, activeThread.backgroundWork?.agents)
            : workingLabel(chat.lanes)}
      </Text>
      {chat.workingSince !== undefined ? (
        <WorkingElapsed since={chat.workingSince} style={styles.workingTime} />
      ) : null}
      {openAgents && hasSubagents ? (
        <Pressable
          accessibilityRole="link"
          hitSlop={space.md}
          onPress={openAgents}
          style={styles.workingLink}
        >
          <Text style={styles.link}>{appCopy.phone.conversations.conversationScreen.seeSubagents}</Text>
        </Pressable>
      ) : null}
    </View>
  ) : null;

  const screen = (
    <ScreenFrame backdrop={resident?.backdrop} ground="agent">
      <View
        // Asked as each finger goes down, before the field under it hears of it.
        onStartShouldSetResponderCapture={() => {
          fieldTouched.current = false;
          return false;
        }}
        style={styles.stage}
      >
        {/* No header bar: a back button and the chat's title float over the
            transcript, and the title opens the chat's page (ChatPage) — who
            and where the chat is, what its agent touched, and what the More
            menu held. A link that is down or refused says so
            under the title. */}
        <View
          pointerEvents="box-none"
          onLayout={(event) => setHeadHeight(event.nativeEvent.layout.height)}
          style={styles.float}
        >
          <CircleButton
            icon={<ChevronIcon direction="left" size={iconSize.md} tone="textPrimary" />}
            label={appCopy.phone.conversations.conversationScreen.goBack}
            variant="floating"
            onPress={onBack}
          />
          <View pointerEvents="box-none" style={styles.floatTitle}>
            <Pressable
              accessibilityHint={appCopy.phone.conversations.conversationScreen.chatDetailsAndWhatIts}
              accessibilityLabel={appCopy.phone.conversations.conversationScreen.chatDetails(chatTitle)}
              accessibilityRole="button"
              onPress={() => setPageOpen(true)}
              style={({ pressed }) => [styles.titlePill, pressed ? styles.titlePillPressed : null]}
            >
              {resident ? <ResidentFigure clip="waiting-for-input" look={resident.look} size={28} still /> : null}
              {inProject ? <ProjectMark project={inProject} size={24} /> : null}
              <Text numberOfLines={1} style={styles.titlePillText}>
                {chatTitle}
              </Text>
              <ChevronIcon direction="right" size={iconSize.sm} tone="textMuted" />
            </Pressable>
            {parent && onOpenParent ? (
              // A subagent's way up, under its name, as the desktop's band
              // over a subagent's chat leads back to its parent.
              <Pressable
                accessibilityHint={appCopy.phone.conversations.conversationScreen.goesToTheChatThat}
                accessibilityLabel={(isThread ? appCopy.projects.thread.threadOf : appCopy.phone.conversations.conversationScreen.subagentOf)(parent.name)}
                accessibilityRole="link"
                hitSlop={space.sm}
                onPress={onOpenParent}
              >
                <Text numberOfLines={1} style={styles.floatStatus}>
                  {(isThread ? appCopy.projects.thread.threadOf2 : appCopy.phone.conversations.conversationScreen.subagentOf2)(
                    <Text key="parent" style={styles.link}>
                      {parent.name}
                    </Text>,
                  )}
                </Text>
              </Pressable>
            ) : null}
            {/* It hangs under the title and takes no room there: coming and
                going with the link, it moved the whole chat. Over the composer
                the same is said in a whole sentence, so not twice. */}
            {statusShown ? (
              <View pointerEvents="none" style={styles.floatStatusHung}>
                <Text accessibilityLiveRegion="polite" style={[styles.floatStatus, styles.warnInk]}>
                  {status}
                </Text>
              </View>
            ) : null}
          </View>
          {resident ? <View style={styles.floatActions}>{resident.actions}</View> : null}
        </View>
        <PlaceLightProvider value={lit}>
        <VisualCommentsContext.Provider value={visualComments}>
        <FlatList
          ref={list}
          data={chat.rows}
          keyExtractor={(row) => row.id}
          // Room under the last row for the queued bubble floating over it, so
          // the last reply can scroll clear. Padding, not a spacer in the
          // footer: Android's scroll range did not take in a footer spacer
          // that grew after the list had laid out.
          contentContainerStyle={[
            styles.transcript,
            { paddingTop: headRoom, paddingBottom: space.lg + footRoom },
          ]}
          initialNumToRender={12}
          maxToRenderPerBatch={8}
          windowSize={7}
          // The system holds the row being read in the same frame as something
          // above it changes height; a scroll sent from here comes a frame or
          // more late, and at the end of a chat each one showed as a flicker.
          // While following, only once the chat has landed: before that it
          // fought the scroll to the end, and a history arriving in pages could
          // leave the chat stranded mid-way. And only for a list that scrolls:
          // one that does not never sends the scroll that the list waits for
          // after rows arrive above.
          maintainVisibleContentPosition={away || (landed && scrollable) ? HOLD_PLACE : undefined}
          onLayout={(event) => {
            const { height } = event.nativeEvent.layout;
            const changed = height !== viewportHeight.current;
            viewportHeight.current = height;
            measureScrollable();
            // The keyboard opened or closed under a reader who is at the end:
            // they stay there. A frame later, as below.
            // Not under a finger, which is on its way up from the end and put
            // the keyboard away itself.
            if (changed && landed && following.current && !dragging.current) {
              requestAnimationFrame(() => list.current?.scrollToOffset({ offset: contentHeight.current, animated: false }));
            }
          }}
          onScrollBeginDrag={(event) => {
            clearRelease();
            dragging.current = true;
            dragOrigin.current = event.nativeEvent.contentOffset.y;
            dragFrom.current = fieldTouched.current ? null : event.nativeEvent.contentOffset.y;
          }}
          onScrollEndDrag={(event) => {
            // Where the finger let go decides, not where streamed rows have
            // moved the end to by the time the beat is up.
            const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
            const atEnd = contentSize.height - contentOffset.y - layoutMeasurement.height < 64;
            const movedUp = contentOffset.y < dragOrigin.current;
            clearRelease();
            releaseTimer.current = setTimeout(() => {
              releaseTimer.current = null;
              const next = keepsFollowing({ following: following.current, atEnd, movedUp });
              if (next !== following.current) follow(next);
              dragOver();
            }, 160);
          }}
          onMomentumScrollBegin={clearRelease}
          onMomentumScrollEnd={() => {
            clearRelease();
            if (dragging.current) dragOver();
          }}
          onScroll={(event) => {
            scrollOffset.current = event.nativeEvent.contentOffset.y;
            if (!dragging.current) return;
            const { layoutMeasurement, contentOffset, contentSize } =
              event.nativeEvent;
            // Reading back up puts the keyboard away, as messaging apps do.
            if (dragFrom.current !== null && dragFrom.current - contentOffset.y > space.md) {
              dragFrom.current = null;
              Keyboard.dismiss();
            }
            const atEnd = contentSize.height - contentOffset.y - layoutMeasurement.height < 64;
            const next = keepsFollowing({ following: following.current, atEnd, movedUp: contentOffset.y < dragOrigin.current });
            if (next !== following.current) follow(next);
          }}
          scrollEventThrottle={32}
          // A question is answered in the list: a tap on it counts while the keyboard is up.
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={(_, height) => {
            // A frame later: the size reaches JS before the native scroll view
            // has it, and a scroll sent at once is clamped to the old end —
            // each batch of rows the list renders then left the chat one
            // batch short of its last message.
            contentHeight.current = height;
            measureScrollable();
            // Not under a finger either: a list that is still measuring its
            // rows on the way down would be pulled about beneath it.
            if (dragging.current) heldBack.current = true;
            else if (following.current) {
              requestAnimationFrame(() => list.current?.scrollToOffset({ offset: height, animated: false }));
            }
            if (landed || !chat.rows.length) return;
            if (landTimer.current) clearTimeout(landTimer.current);
            landTimer.current = setTimeout(() => {
              // The measured height, not the list's scrollToEnd, which works
              // from its estimates and came to rest a line above the end. A
              // chat with replies the reader has not seen lands on its divider.
              if (following.current && !landAtUnread()) {
                list.current?.scrollToOffset({ offset: contentHeight.current, animated: false });
              }
              requestAnimationFrame(() => setLanded(true));
            }, LAND_QUIET_MS);
          }}
          // A row the list has not measured yet: near it by the average, then
          // onto it once it has drawn. A few tries, then the place is left be.
          onScrollToIndexFailed={({ index, averageItemLength }) => {
            list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
            if (scrollRetries.current++ >= 3) return;
            requestAnimationFrame(() => list.current?.scrollToIndex({ index, viewPosition: 0, viewOffset: headRoomNow.current, animated: false }));
          }}
          style={landed || !chat.rows.length ? null : styles.landing}
          ListHeaderComponent={
            chat.page.hasMore ? (
              <PrimaryButton
                label={
                  chat.loadingEarlier
                    ? appCopy.phone.conversations.conversationScreen.loadingEarlierMessages
                    : appCopy.phone.conversations.conversationScreen.loadEarlierMessages
                }
                busy={chat.loadingEarlier}
                disabled={!live}
                variant="ghost"
                onPress={() => {
                  follow(false);
                  void chat.loadEarlier();
                }}
              />
            ) : null
          }
          // A chat with no rows yet draws the shape of its transcript; one
          // that is live and still empty says how to begin.
          ListEmptyComponent={
            neverStarted ? (
              <ChatSignIn signIn={neverStarted} />
            ) : chat.state === "live" ? (
              <Text style={[styles.meta, resident ? styles.paper : null]}>
                {appCopy.phone.conversations.conversationScreen.sendAMessageToContinue}
              </Text>
            ) : (
              <TranscriptSkeleton />
            )
          }
          renderItem={renderRow}
          ListFooterComponent={
            <>
              {chat.clippedCount > 0 ? (
                <View>
                  <Text style={styles.meta}>{appCopy.phone.conversations.conversationScreen.partOfThisChatWas}</Text>
                  <PrimaryButton label={appCopy.phone.conversations.conversationScreen.showInFull} variant="ghost" onPress={() => void chat.restoreClipped()} />
                </View>
              ) : null}
              {chat.optimistic
                .filter((item) => !queuedIds.has(item.commandId))
                .map((item) => {
                  const carried = splitSentUploads(item.uploads ?? []);
                  return (
                    <View key={item.commandId} style={styles.user}>
                      {carried.photos.length ? (
                        <SentPhotoSquares images={carried.photos.map((id) => ({ id }))} sent={null} />
                      ) : null}
                      {carried.files.length ? (
                        <AttachedFileCards files={carried.files.map((file) => ({ path: file.name }))} />
                      ) : null}
                      {item.text || !item.uploads?.length ? (
                        <QuotedWords
                          text={item.text || appCopy.phone.conversations.conversationScreen.imageAttachment}
                          style={styles.userText}
                          onOpenQuote={openSentQuote}
                        />
                      ) : null}
                      <Text
                        accessibilityRole={item.stale ? "alert" : undefined}
                        style={styles.meta}
                      >
                        {item.failed !== undefined
                          ? appCopy.phone.conversations.conversationScreen.notSent(item.failed)
                          : pendingLine(item, Date.now())}
                      </Text>
                      {item.failed !== undefined ? (
                        <View style={styles.metaLine}>
                          {canOperate ? (
                            <>
                              <PrimaryButton
                                label={appCopy.phone.conversations.conversationScreen.sendAgain}
                                variant="ghost"
                                onPress={() =>
                                  void chat.sendAgain(item.commandId).catch((error: Error) => chat.setNotice(error.message))
                                }
                              />
                              <PrimaryButton
                                label={appCopy.phone.conversations.conversationScreen.edit}
                                variant="ghost"
                                onPress={() => {
                                  chat.dismissFailed(item.commandId);
                                  messageToBox(item);
                                  messageBox.current?.focus();
                                }}
                              />
                            </>
                          ) : null}
                          <PrimaryButton
                            label={appCopy.phone.conversations.conversationScreen.remove}
                            variant="ghost"
                            onPress={() => chat.dismissFailed(item.commandId)}
                          />
                        </View>
                      ) : item.stale ? (
                        // It waited while the phone was away and was not sent
                        // without asking (`queuedSends.ts`): the person says.
                        <View style={styles.metaLine}>
                          <PrimaryButton
                            label={appCopy.phone.conversations.conversationScreen.sendNow}
                            variant="ghost"
                            disabled={!canAct}
                            onPress={() =>
                              void chat.sendNow(item.commandId).catch((error: Error) => chat.setNotice(error.message))
                            }
                          />
                          <PrimaryButton
                            label={appCopy.phone.conversations.conversationScreen.discard}
                            variant="ghost"
                            onPress={() =>
                              void chat.cancelQueued(item.commandId).catch((error: Error) => chat.setNotice(error.message))
                            }
                          />
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              {questions.map((item) => (
                <PendingCard
                  key={item.id}
                  pending={item}
                  command={command}
                  enabled={canAct && !gone.has(item.id) && !chat.pendingActionIds.has(item.id)}
                  agentName={agentName}
                  // Said once: on the request over the composer, where there is one.
                  error={gone.has(item.id) ? (pending ? undefined : LOST_REQUEST_SENTENCE) : chat.actionErrors[item.id]}
                  gone={gone.has(item.id)}
                  onWriteMessage={pending ? undefined : writeMessage}
                  plans={chat.offers.plans}
                  chat={stepChat}
                  files={files}
                  onLinkBlocked={onLinkBlocked}
                  onFieldTouch={() => {
                    fieldTouched.current = true;
                  }}
                />
              ))}
              {parent ? null : (
                <ThreadQuestions
                  subagents={chat.subagents}
                  session={session}
                  chat={activeThread}
                  api={apiOverride ?? conversationsApiOverride ?? undefined}
                  offers={offersOverride}
                  onOpen={openSubagent}
                  onFieldTouch={() => {
                    fieldTouched.current = true;
                  }}
                />
              )}
              {resident?.foot}
              {resident ? (
                // The agent sits at the bottom left, after the last message, with the
                // turn's working line to its right, as the desktop seats it.
                <View style={styles.residentFoot}>
                  <ResidentInChat
                    activeTurn={chat.pills.activeTurn}
                    awaitingApproval={chat.pills.awaitingApproval}
                    entries={chat.pills.entries}
                    backgroundAgents={activeThread.backgroundWork?.agents ?? 0}
                    resident={resident}
                  />
                  <View style={styles.residentStatus}>{workingLine}</View>
                </View>
              ) : (
                workingLine
              )}
            </>
          }
        />
        </VisualCommentsContext.Provider>
        </PlaceLightProvider>
        {/* While rows that arrived after the chat opened land, the skeleton
            stays where it was, over the hidden list, so nothing blinks
            between it and the transcript. */}
        {!landed && chat.rows.length && !openedWithRows ? (
          <TranscriptSkeleton
            style={[
              styles.skeletonOver,
              styles.transcript,
              { paddingTop: headRoom },
            ]}
          />
        ) : null}
        {/* Words that scroll under the title, the pills and the composer fade
            into the ground, so nothing collides with them or is cut off hard.
            A painting is not faded over: there the words are on bubbles. */}
        {resident ? null : (
          <>
            <View
              pointerEvents="none"
              style={[
                styles.edgeFade,
                {
                  top: 0,
                  height: space.xs + headHeight + (statusShown ? STATUS_HEIGHT : 0) + space.xl,
                  experimental_backgroundImage: `linear-gradient(${ground}, ${withAlpha(ground, 0.92)} 50%, ${withAlpha(ground, 0)})` },
              ]}
            />
            <View
              pointerEvents="none"
              style={[
                styles.edgeFade,
                {
                  bottom: 0,
                  // Up behind the jump control too, which floats as well.
                  height: floatHeight + (jump ? JUMP_HEIGHT + space.sm : 0) + space.xl,
                  experimental_backgroundImage: `linear-gradient(${withAlpha(ground, 0)}, ${withAlpha(ground, 0.92)} 60%, ${ground})`,
                },
              ]}
            />
          </>
        )}
        {/* The foot that floats over the end of the conversation, as on the
            desktop: the messages that wait to go, then what the chat has going
            on, one pill each (in a read-only chat and beside a pending request
            too). Its measured height is the room under the last message, so
            the last reply comes to rest clear of it, and a touch beside its
            pills passes through to the conversation. */}
        <View
          pointerEvents="box-none"
          style={styles.floatFoot}
          onLayout={(event) => {
            const { height } = event.nativeEvent.layout;
            setFloatHeight(height);
            if (!queueFoldedNow.current) setFootRoom(height);
          }}
        >
          {queuedShown && !queueFolded ? (
            <QueuedList scrolls={bubbles.length > 3}>
              {bubbles.map((bubble) => (
                <QueuedEntry
                  key={bubble.key}
                  bubble={bubble}
                  live={chat.state === "live"}
                  canAct={canAct}
                  sendNow={
                    bubble.where === "handing"
                      ? null
                      : !chat.turnBusy
                      ? bubble.where === "desktop" && bubble.onHold
                        ? "steer"
                        : null
                      : bubble.where === "desktop" &&
                          !bubble.command &&
                          chat.takesSteer &&
                          activeThread.capabilities?.steer
                        ? "steer"
                        : activeThread.capabilities?.interrupt
                          ? "stop"
                          : null
                  }
                  onSendNow={() =>
                    bubble.where === "desktop"
                      ? actOnDesktop(chat.sendHeldNow(bubble.queuedId))
                      : void command({ kind: "interrupt" })
                  }
                  onEdit={() => {
                    if (bubble.where === "phone") editQueued(bubble);
                    else if (bubble.where === "desktop") editHeld(bubble.queuedId, bubble.text);
                  }}
                  onRemove={() => {
                    if (bubble.where === "phone")
                      void Promise.resolve(chat.cancelQueued(bubble.commandId)).catch((error: Error) =>
                        chat.setNotice(error.message),
                      );
                    else if (bubble.where === "desktop") actOnDesktop(chat.cancelHeld(bubble.queuedId));
                  }}
                  moves={(["up", "down"] as const).flatMap((way) => {
                    const to = bubble.where === "desktop" ? heldMove(chat.desktopHeld, bubble.queuedId, way) : null;
                    return to && bubble.where === "desktop"
                      ? [{ way, move: () => actOnDesktop(chat.moveHeld(bubble.queuedId, to)) }]
                      : [];
                  })}
                />
              ))}
            </QueuedList>
          ) : null}
          {pillsShownHere ? (
            <ChatPills
              facts={pillFacts}
              project={projectPills}
              shown={pillsShown}
              onShownChange={setPillsShown}
              onOpenAgent={(agent) => {
                if (agent.subagent && openSubagent) openSubagent(agent.subagent);
                else if (agent.lane && onOpenAgent) onOpenAgent(agent.lane.id);
              }}
              {...(onOpenWorkflow ? { onOpenWorkflow } : {})}
              onOpenPullRequest={(pr) => (onOpenPullRequest ? onOpenPullRequest(pr.url) : openPullRequest(pr))}
              {...(canAct ? { onStopBackground: () => void command({ kind: "interrupt" }) } : {})}
              knowledge={knowledgeLocation(knowledge?.state ?? null)}
              knowledgeModel={canAct ? knowledge : null}
              // With no composer to stand beside, MCP comes into the row, so
              // that a read-only chat still shows a server that failed.
              mcp={composerShown ? null : mcpPill}
              scheduledRows={
                <View>
                  {chat.desktopScheduled.map((message) => {
                    const failed = message.failure !== undefined;
                    return (
                      <ComposerTrayRow
                        key={`scheduled-${message.id}`}
                        group
                        tone={failed ? "warn" : "neutral"}
                        glyph={failed ? undefined : <ScheduleIcon size={iconSize.sm} tone="textSubtle" />}
                        actions={
                          message.sending ? null : (
                            <>
                              <ComposerTrayAction
                                disabled={!canAct}
                                label={failed ? appCopy.phone.conversations.conversationScreen.retry : appCopy.phone.conversations.conversationScreen.sendNow}
                                onPress={() => actOnDesktop(chat.sendScheduledNow(message.id))}
                              />
                              <ComposerTrayAction
                                disabled={!canAct}
                                label={appCopy.phone.conversations.conversationScreen.edit}
                                onPress={() => editScheduled(message.id, message.text, message.sendAt)}
                              />
                              <ComposerTrayAction
                                disabled={!canAct}
                                label={appCopy.phone.conversations.conversationScreen.delete}
                                onPress={() => actOnDesktop(chat.cancelScheduled(message.id))}
                              />
                            </>
                          )
                        }
                      >
                        <Text accessibilityLabel={appCopy.phone.conversations.conversationScreen.scheduledMessage(scheduledMessageStatus(message, now), messageInline(message.text))} numberOfLines={3} style={styles.scheduledRow}>
                          <Text style={styles.scheduledWhen}>{scheduledMessageStatus(message, now)}</Text>
                          {`  ${messageInline(message.text)}`}
                        </Text>
                      </ComposerTrayRow>
                    );
                  })}
                </View>
              }
            />
          ) : null}
        </View>
        {jump ? (
          <JumpToLatest
            accessibilityLabel={jump.accessibilityLabel}
            label={jump.label}
            lift={floatHeight}
            onPress={jumpToEnd}
          />
        ) : null}
      </View>
      <View
        style={[
          styles.dock,
          resident && !composerShown ? styles.dockPaper : null,
          { paddingBottom: Math.max(inset, space.md) },
        ]}
      >
        {chat.state === "revoked" || chat.state === "blocked" ? (
          <>
            <Text accessibilityRole="alert" style={styles.meta}>
              {chat.state === "revoked"
                ? appCopy.phone.conversations.conversationScreen.thisDesktopRevokedThisPhone
                : chat.notice === PEER_MISMATCH_SENTENCE
                  ? chat.notice
                  : appCopy.phone.conversations.conversationScreen.thisPhoneNoLongerHas}
            </Text>
            {onPairAgain ? (
              <PrimaryButton label={appCopy.phone.conversations.conversationScreen.pairAgain} onPress={onPairAgain} />
            ) : null}
          </>
        ) : chat.state === "unavailable" ? (
          <>
            <Text accessibilityRole="alert" style={styles.meta}>
              {chat.notice || appCopy.phone.conversations.conversationScreen.theDesktopCouldNotOpen}
            </Text>
            <PrimaryButton label={appCopy.phone.conversations.conversationScreen.tryAgain} onPress={chat.retry} />
          </>
        ) : transferring ? (
          <ChatTransferBar
            chat={{ deviceId, workspaceId: thread.workspaceId, agentId: thread.agentId, title: thread.chatTitle ?? thread.title }}
            onOpen={onOpenLinked}
            transfer={transfer}
          />
        ) : pending || canOperate ? (
          <>
            {docked.map((item) => (
              <View
                key={item.id}
                style={item.id === pending?.id ? undefined : styles.hidden}
              >
                <PendingCard
                  pending={item}
                  command={command}
                  enabled={canAct && !requestsGone && !chat.pendingActionIds.has(item.id)}
                  agentName={agentName}
                  error={requestsGone ? LOST_REQUEST_SENTENCE : chat.actionErrors[item.id]}
                  gone={requestsGone}
                  onWriteMessage={composerShown ? writeMessage : undefined}
                  chat={stepChat}
                  files={files}
                  onLinkBlocked={onLinkBlocked}
                  onOpenPlan={onOpenPlan ? () => onOpenPlan(item.id) : undefined}
                  pager={
                    docked.length > 1
                      ? {
                          index: requestIndex,
                          count: docked.length,
                          onGo: (index) => setRequestId(docked[index].id),
                        }
                      : undefined
                  }
                  plans={chat.offers.plans}
                  onBypass={
                    preset && preset !== "bypass" && !changing && presetChoices.some((choice) => choice.id === "bypass")
                      ? () => allowAndBypass(item.id)
                      : undefined
                  }
                />
              </View>
            ))}
            {/* One box, so the tray runs under the composer rather than
                standing a gap above it. */}
            {composerShown ? (
              <View>
                <ComposerTray minimise={{ minimised: trayMinimised, onChange: setTrayMinimised }}>
                  {offline ? (
                    <ComposerTrayRow
                      key="offline"
                      tone="warn"
                      actions={<ComposerTrayAction label={appCopy.phone.conversations.conversationScreen.tryNow} onPress={chat.retry} />}
                    >
                      {appCopy.phone.conversations.conversationScreen.cantReachDesktop(
                        session?.desktopName ?? appCopy.phone.conversations.conversationScreen.theDesktop,
                      )}
                    </ComposerTrayRow>
                  ) : null}
                  {chat.notice ? (
                    <ComposerTrayRow key="notice" tone="error" onDismiss={() => chat.setNotice("")}>
                      {chat.notice}
                    </ComposerTrayRow>
                  ) : null}
                  {controlNote ? (
                    <ComposerTrayRow
                      key="control"
                      tone={controlNote.alert ? "error" : "neutral"}
                      actions={controlNote.settings ? <OpenSettingsAction /> : undefined}
                      onDismiss={() => setControlNote(null)}
                    >
                      {controlNote.text}
                    </ComposerTrayRow>
                  ) : null}
                  {dictation.error ? (
                    <ComposerTrayRow
                      key="dictation"
                      tone={dictation.errorTone === "quiet" ? "neutral" : "error"}
                      actions={dictation.needsSettings ? <OpenSettingsAction /> : undefined}
                      onDismiss={dictation.dismissError}
                    >
                      {dictation.error}
                    </ComposerTrayRow>
                  ) : null}
                  {cacheRow ? (
                    <ComposerTrayRow
                      key="cache"
                      // A chat the desktop compacts by itself is told so, with
                      // nothing to press; otherwise the cache is a warning.
                      tone={cacheRow.auto ? "neutral" : "warn"}
                      actions={
                        cacheRow.auto ? undefined : (
                          <ComposerTrayAction label={appCopy.phone.conversations.conversationScreen.compact} onPress={compact} />
                        )
                      }
                      onDismiss={() => setCacheDismissed(cacheRow.key)}
                    >
                      {cacheRow.line}
                    </ComposerTrayRow>
                  ) : null}
                </ComposerTray>
                <ChatComposer
                  strip={
                    references && !sending ? (
                      <ComposerReferenceList rows={references.rows} onPick={(row) => setWords(references.pick(row))} />
                    ) : null
                  }
                  action={
                    composerActionKind({
                      hasText,
                      stoppable: stoppable && sendAt === null,
                      dictating: dictation.state !== "idle",
                      sending,
                      justSent,
                    }) === "stop"
                      ? { kind: "stop", label: appCopy.phone.conversations.conversationScreen.stop, disabled: !canAct, onPress: stopReply }
                      : {
                          kind: "send",
                          label: finishingDictation
                            ? appCopy.phone.conversations.conversationScreen.finishingDictation
                            : sending
                            ? appCopy.phone.conversations.conversationScreen.saving
                            : sendAt !== null
                              ? appCopy.phone.conversations.conversationScreen.schedule
                              : followUp !== "send"
                              ? followUpLabel.label
                              : chat.state === "offline"
                                ? appCopy.phone.conversations.conversationScreen.sendWhenOnline
                                : appCopy.phone.conversations.conversationScreen.send,
                          disabled: uploading || sending || !hasText,
                          onPress: () => void send(),
                          ...(sendAt !== null
                            ? { schedule: true }
                            : {
                                ...(followUp !== "send" ? { followUp } : {}),
                                ...(followUpLabel.hint ? { hint: followUpLabel.hint } : {}),
                                ...(steerable ? { onLongPress: () => void send(true) } : {}),
                              }),
                        }
                  }
                  // Stop stays in reach while words wait in the box: the send
                  // took its place, and emptying the box to find it lost them.
                  // What a Stop held back goes on, where the send would stand idle.
                  spelled={
                    declines && hasText
                      ? { label: skipsQuestion ? appCopy.phone.conversations.conversationScreen.skipAndSend : appCopy.phone.conversations.conversationScreen.declineAndSend, disabled: !canAct || uploading || sending, onPress: () => void send() }
                      :
                    canResume && !hasText && !uploads.length && !adding.length && !sending && sendAt === null && dictation.state === "idle"
                      ? { label: appCopy.phone.conversations.conversationScreen.resume, disabled: !canAct, onPress: () => actOnDesktop(chat.resumeHeld()) }
                      : null
                  }
                  stop={
                    stoppable && hasText
                      ? { label: appCopy.phone.conversations.conversationScreen.stop, disabled: !canAct, onPress: stopReply }
                      : null
                  }
                  attachments={[
                    ...uploads.map((upload) => ({
                      key: upload.id,
                      name: upload.name,
                      ...(upload.file ? { file: true } : { uri: sentPhotoUri(upload.id) }),
                      onRemove: () => {
                        setUploads((previous) => previous.filter((item) => item.id !== upload.id));
                        apiNow.current?.discardUploads([upload.id]);
                      },
                    })),
                    ...adding.map((each) => ({
                      key: each.key,
                      name: each.picked.name,
                      ...(each.file ? { file: true } : { uri: each.picked.uri }),
                      done: each.done,
                      failed: each.failed,
                      onRetry: () => {
                        changeAdding((held) => addingAgain(held, each.key));
                        uploadOne(each.key);
                      },
                      onRemove: () => changeAdding((held) => addingGone(held, each.key)),
                    })),
                  ]}
                  attachmentsLocked={sending}
                  dictation={{
                    state: dictation.state,
                    onToggle: dictation.toggle,
                    disabled: sending,
                    meter: dictation.meter,
                    retry: dictation.retry,
                  }}
                  input={{
                    // The phone's recogniser types into the box as it hears,
                    // and the box holds still while it does. Recording for a
                    // desktop types nothing until the text comes back, so the
                    // box stays the person's.
                    accessibilityLabel: appCopy.phone.conversations.conversationScreen.message,
                    // A send being saved does not hold it still: that would put
                    // the keyboard away between two messages.
                    editable: dictation.typing,
                    // The box holds the words; the quotes ride in front of them
                    // as chips, and a chat, pull request or model named in
                    // the words shows as its name.
                    onChangeText: typeWords,
                    onCaret: setCaret,
                    placeholder:
                      dictation.placeholder ??
                      (!declines
                        ? inProject
                          ? appCopy.projects.message(inProject.name)
                          : isThread
                            ? appCopy.projects.thread.message
                            : appCopy.phone.conversations.conversationScreen.reply
                        : skipsQuestion
                          ? appCopy.phone.conversations.conversationScreen.sendingSkipsTheQuestion
                        : pending?.entry.requestKind === "plan"
                          ? appCopy.phone.conversations.conversationScreen.sendingDeclinesThePlan
                          : appCopy.phone.conversations.conversationScreen.sendingDeclinesTheRequest),
                    value: dictatedDraft(draftWithReferenceNames(draftQuotes.words), dictation.interim),
                    box: messageBox,
                  }}
                  quotes={
                    <ComposerQuoteChips
                      quotes={draftQuotes.quotes}
                      onOpen={(quote) => setShownQuote({ quote, draft: true })}
                    />
                  }
                  options={{
                    rows: optionRows,
                    disabled: !canAct || picking,
                    busy: picking,
                    onAttach: (source) => void attach(source),
                    onSchedule: openSendTime,
                    schedule: scheduleMenu,
                    thisChat,
                    knowledge: canAct ? knowledge : null,
                  }}
                  tags={
                    sendAt !== null ? (
                      <SendTimeTag at={sendAt} onPress={() => setSheet("sendAt")} onRemove={() => setSendAt(null)} />
                    ) : null
                  }
                  tools={
                    mcpPill || skillsPill ? (
                      <>
                        {mcpPill ? <McpComposerButton {...mcpPill} /> : null}
                        {skillsPill ? <SkillsComposerButton {...skillsPill} /> : null}
                      </>
                    ) : null
                  }
                />
              </View>
            ) : null}
          </>
        ) : parent ? (
          // No box where a message would not go: the way to the parent instead.
          <View style={styles.blockedBar}>
            <Text style={styles.blockedText}>{appCopy.phone.conversations.conversationScreen.toReachThisSubagentSpeak(parent.name)}</Text>
            <Text style={styles.meta}>{appCopy.phone.conversations.conversationScreen.thisPairingMayFollowThe}</Text>
            {onOpenParent ? (
              <PrimaryButton label={appCopy.phone.conversations.conversationScreen.goTo(parent.main ? appCopy.phone.conversations.conversationScreen.theMainChat : appCopy.phone.conversations.conversationScreen.theParentAgent)} onPress={onOpenParent} />
            ) : null}
          </View>
        ) : (
          <Text style={styles.meta}>{appCopy.phone.conversations.conversationScreen.readOnlyPairWithConversation}</Text>
        )}
      </View>
      {modelSheetOffered ? (
        <ModelPickerSheet
          // Access lives with the model, as New and the desktop's engine
          // picker keep it: a preset is the CLI's, and each spells bypass
          // its own way.
          access={
            accessOffered && preset
              ? {
                  label: permissionLabel(preset),
                  onPress: () => {
                    setAccessReturn("model");
                    setSheet(null);
                    sheetHandoff.after(() => setSheet("permission"));
                  },
                }
              : null
          }
          effort={
            canAct && pickerProvider.levels.length
              ? {
                  levels: pickerProvider.levels,
                  value: activeThread.reasoningEffort ?? null,
                  defaultLevel: null,
                  onChange: (effort) => void change("effort", () => chat.setReasoningEffort(effort)),
                }
              : null
          }
          fast={
            canAct && hasFastMode(pickerProvider, activeThread.modelId || null)
              ? { on: activeThread.fast === true, onChange: (on) => void change("fast", () => chat.setFastMode(on)) }
              : null
          }
          // A chat whose CLI cannot switch mid-conversation shows its list
          // as the record of what it runs, with the desktop's note.
          locked={!model?.editable && !otherAgents.length}
          note={(cli) =>
            cli !== pickerProvider.cli
              ? appCopy.phone.conversations.conversationScreen.getsTheConversation
              : model && !model.editable
                ? MODEL_SET_ONCE_NOTE
                : null
          }
          onClose={() => setSheet(null)}
          onDismiss={sheetHandoff.onDismiss}
          onSelect={(next) => void chooseModel(next.model ?? DEFAULT_MODEL_ID, !next.cli || next.cli === pickerProvider.cli ? undefined : next.cli)}
          providers={[pickerProvider, ...otherAgents]}
          selection={{
            cli: pickerProvider.cli,
            model: model && activeThread.modelId && activeThread.modelId !== DEFAULT_MODEL_ID ? activeThread.modelId : null,
          }}
          title={appCopy.phone.conversations.conversationScreen.model}
          visible={sheet === "model"}
        />
      ) : null}
      {sendAt !== null ? (
        <SendTimeSheet at={sendAt} onChange={setSendAt} onClose={() => setSheet(null)} visible={sheet === "sendAt"} />
      ) : null}
      {preset ? (
        <BottomSheet onClose={closeAccess} onDismiss={sheetHandoff.onDismiss} title={appCopy.phone.conversations.conversationScreen.access} visible={sheet === "permission"}>
          {presetChoices.map((choice) => (
            <SheetOption
              key={choice.id}
              label={choice.label}
              sub={choice.hint}
              selected={preset === choice.id}
              onPress={() => void choosePreset(choice.id)}
            />
          ))}
        </BottomSheet>
      ) : null}
      {/* Quoting: the reply to pick a passage from, and a quote's sheet. */}
      <QuotePicker
        reply={quoting?.reply ?? null}
        onClose={() => setQuoting(null)}
        onDismiss={sheetHandoff.onDismiss}
        onQuote={(selection) => {
          if (!quoting) return;
          const made = makeQuote({
            turnId: quoting.turn,
            reply: quoting.reply,
            drawn: true,
            ...selection,
            // Never a number this chat already used while its quotes are in sight.
            n: nextQuoteNumber([text, ...said()]),
          });
          if ("refused" in made) {
            chat.setNotice(quoteRefusalText(made.refused));
            return;
          }
          const token = quoteToken(made.quote);
          setQuoting(null);
          setText((current) => withQuoteToken(current, token));
          // Its comment next, as the desktop opens its editor under the words.
          const shown = splitQuoteDraft(token).quotes[0];
          if (shown) sheetHandoff.after(() => setShownQuote({ quote: shown, draft: true }));
        }}
      />
      <QuoteSheet
        quote={shownQuote?.quote ?? null}
        draft={shownQuote?.draft ?? false}
        onClose={() => setShownQuote(null)}
        {...(shownQuote?.draft
          ? {
              onSaveComment: (comment: string) => {
                const token = shownQuote.quote.token;
                setText((current) => withQuoteComment(current, token, comment));
                setShownQuote(null);
              },
              onRemove: () => {
                const token = shownQuote.quote.token;
                setText((current) => withoutQuote(current, token));
                setShownQuote(null);
              },
            }
          : {})}
        // A quote of a web page in a desktop's browser pane, or one from an extension, has no reply to go to here.
        {...(shownQuote && (shownQuote.quote.page || !quoteHasSource(shownQuote.quote))
          ? {}
          : {
              onGoToSource: () => {
                if (!shownQuote) return;
                const row = quoteSource(chat.rows, shownQuote.quote);
                setShownQuote(null);
                if (!row) {
                  chat.setNotice(
                    chat.page.hasMore
                      ? appCopy.phone.conversations.conversationScreen.thatReplyIsInAn
                      : appCopy.phone.conversations.conversationScreen.thatReplyIsNoLonger,
                  );
                  return;
                }
                const index = chat.rows.indexOf(row);
                setMarkedQuote(shownQuote.quote);
                // The reader leaves the end, or the next change in the chat's height would take them back to it.
                follow(false);
                scrollRetries.current = 0;
                list.current?.scrollToIndex({ index, viewPosition: 0.1, animated: !reducedMotion });
              },
            })}
      />
      {projectGoing && inProject ? (
        <ProjectSheet
          visible={projectOpen}
          project={inProject}
          now={projectGoing}
          own={activeThread.pullRequests ?? []}
          tab={projectTab}
          onTab={setProjectTab}
          onClose={() => setProjectOpen(false)}
          onOpenThread={openSubagent}
          onOpenPullRequest={(pr) => (onOpenPullRequest ? onOpenPullRequest(pr.url) : openPullRequest(pr))}
          onOpenArtifact={({ artifact, agentId, thread: maker }) => {
            const { id: artifactId, title, format } = artifact;
            if (agentId === thread.agentId) return openArtifact?.({ artifactId, title, format });
            const made = chat.subagents.find((each) => each.agentId === agentId);
            if (!made) return onOpenArtifact?.({ artifactId, title, format, agentId, under: [thread.agentId] });
            const target = { artifactId, title, format, agentId, owner: { name: maker ?? made.title, cli: cliForChatProvider(made.providerId) } };
            if (!made.elsewhere) return onOpenArtifact?.({ ...target, workspaceId: made.workspaceId, under: [thread.agentId] });
            const there = subagentDeviceId(made, deviceId, places);
            // It was listed from there a moment ago, so this is a pairing that ended meanwhile: the thread says so.
            if (!there) return openSubagent?.(made);
            onOpenArtifact?.({ ...target, deviceId: there, workspaceId: made.elsewhere.chatId });
          }}
        />
      ) : null}
      {/* The chat's page, which its title opens. */}
      <ChatPage
        rows={pageRows}
        usage={usageViews}
        onDismiss={sheetHandoff.onDismiss}
        visible={pageOpen}
        onClose={() => setPageOpen(false)}
        title={chatTitle}
        cli={activeThread.models?.cli ?? cliForChatProvider(activeThread.providerId)}
        // The harness and its model, as the desktop's panel heads a chat. A project's thread goes by its name alone.
        chips={[
          project,
          machineMark?.label ?? session?.desktopName,
          isThread
            ? null
            : [chatThreadCli(activeThread) ? harnessName(chatThreadCli(activeThread)!) : null, shortModelLabel(activeThread)]
                .filter(Boolean)
                .join(" · "),
        ].filter(
          (chip): chip is string => Boolean(chip),
        )}
        facts={placeFacts({
          machine: session?.desktopName ?? null,
          runsOn: machineMark?.label ?? null,
          address: session?.baseUrl ?? null,
          cliModel: isThread ? null : cliModel,
        })}
        activity={activity}
        diff={changes ? { added: changes.addedLines, removed: changes.removedLines, files: changes.files } : null}
        onOpenChanges={openChangesFromPage}
        panels={onOpenPanel ? panels.map((panel) => ({ key: panel.key, title: panel.title, onPress: () => onOpenPanel(panel) })) : []}
        onOpenAgents={hasSubagents ? openAgentsFromPage : undefined}
        subagents={subagents}
        parent={parent && onOpenParent ? { relation: parentRelation({ kind: "chat", ...parent }), name: parent.name, onPress: onOpenParent } : undefined}
        actions={[
          ...(markUnread
            ? [
                {
                  label: appCopy.phone.conversations.conversationScreen.markUnread,
                  sub: appCopy.phone.conversations.conversationScreen.markUnreadSub(session?.desktopName),
                  onPress: markUnread,
                },
              ]
            : []),
          ...(settle
            ? [
                {
                  label: appCopy.phone.conversations.conversationScreen.settle,
                  sub: appCopy.phone.conversations.conversationScreen.settleSub(session?.desktopName),
                  onPress: settle,
                },
              ]
            : []),
        ]}
        sent={sentImages}
        images={images}
        artifacts={openArtifact ? (artifactList ?? []) : []}
        onOpenArtifact={openArtifact}
      />
      {/* More than one turn changed files: which one to open. */}
      <BottomSheet onClose={() => setSheet(null)} title={appCopy.phone.conversations.conversationScreen.changedFiles} visible={sheet === "changes"}>
        {openableRows.map(({ turn, label, time }) => (
          <SheetOption
            key={turn.id}
            label={label}
            onPress={() => {
              setSheet(null);
              onOpenChanges?.(turn.turnSeq);
            }}
            sub={time}
          />
        ))}
      </BottomSheet>
      <ConfirmSheet
        visible={rewinding !== null}
        title={appCopy.phone.conversations.chatActions.rewindTitle}
        body={appCopy.phone.conversations.chatActions.rewindBody}
        confirm={appCopy.phone.conversations.chatActions.rewind}
        busyLabel={appCopy.phone.conversations.conversationScreen.rewinding}
        busy={rewinding?.busy}
        error={rewinding?.error}
        onConfirm={() => void confirmRewind()}
        onCancel={() => setRewinding(null)}
      />
      <ChatMcpSheet
        visible={mcpOpen}
        read={mcpServers.read}
        reported={mcpServersReportedBy(chatCli)}
        skills={skillsRead.state === "ready" ? skillsRead.skills : []}
        onClose={() => setMcpOpen(false)}
        actions={chat.effectiveThread.capabilities?.mcpServerActions}
        onReread={mcpServers.reread}
        onSignedIn={mcpServers.reread}
        {...(canOperate ? { signIn: signInToMcpServer } : {})}
        {...(skillsReadable
          ? {
              onPickSkill: (skill: { name: string; description?: string; insertText?: string }) => {
                setMcpOpen(false);
                rememberSkillUse(skill.name);
                setText((typed) => skillIntoDraft(typed, skill));
              },
            }
          : {})}
      />
      <ChatSkillsSheet
        visible={skillsOpen}
        read={skillsRead}
        onClose={() => setSkillsOpen(false)}
        onPick={(skill) => {
          setSkillsOpen(false);
          rememberSkillUse(skill.name);
          setText((typed) => skillIntoDraft(typed, skill));
        }}
      />
    </ScreenFrame>
  );
  return (
    <ChatAroundProvider chat={{ deviceId, workspaceId: thread.workspaceId }}>
      <ChatDesktopClock chat={chat}>{screen}</ChatDesktopClock>
    </ChatAroundProvider>
  );
}

/**
 * A chat that New has sent to a desktop that has not answered yet: the
 * person's message in their bubble, and under the chat's name one line that
 * says where it is starting. The chat's own screen takes its place when the
 * desktop answers, and New comes back if the desktop refuses it.
 */
export function StartingChatScreen({
  text,
  desktopName,
  onBack,
}: {
  text: string;
  desktopName: string;
  onBack: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const title = text.trim().split(/\r?\n/u)[0]?.trim() || appCopy.phone.conversations.conversationScreen.conversation;
  return (
    <ScreenFrame ground="scene">
      <View style={styles.stage}>
        <View pointerEvents="box-none" style={styles.float}>
          <CircleButton
            icon={<ChevronIcon direction="left" size={iconSize.md} tone="textPrimary" />}
            label={appCopy.phone.conversations.conversationScreen.goBack}
            variant="floating"
            onPress={onBack}
          />
          <View pointerEvents="box-none" style={styles.floatTitle}>
            <View style={styles.titlePill}>
              <Text numberOfLines={1} style={styles.titlePillText}>
                {title}
              </Text>
            </View>
          </View>
        </View>
        <ScrollView contentContainerStyle={[styles.transcript, styles.underFloat]}>
          <UserBubble copyText={text} words={text} images={[]} sent={null} />
          <View style={styles.starting}>
            <WorkingMark />
            <Text accessibilityLiveRegion="polite" style={styles.startingText}>
              {appCopy.phone.conversations.conversationScreen.startingOn(desktopName)}
            </Text>
          </View>
        </ScrollView>
      </View>
    </ScreenFrame>
  );
}

/** The way to the phone's Settings, where it was told not to let the app use something. */
function OpenSettingsAction() {
  return (
    <ComposerTrayAction
      label={appCopy.phone.conversations.conversationScreen.openSettings}
      onPress={() => void Linking.openSettings().catch(() => undefined)}
    />
  );
}

/** An agent's sign-in on the desktop, for the chat it is needed in. */
function signInSteps(
  calls: NonNullable<ConversationApi["signIn"]>,
  chat: { providerId: string; workspaceId: string; agentId: string },
): Omit<PhoneChatSignIn, "name" | "onSignedIn"> {
  return {
    start: () => calls.start(chat),
    paste: (id, code) => calls.paste(id, code),
    wait: (id) => calls.wait(id),
    cancel: (id) => calls.cancel(id),
  };
}

/** The queued messages over the transcript's foot. More than a few scroll, so that they never cover the chat. */
function QueuedList({ scrolls, children }: { scrolls: boolean; children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  return scrolls ? (
    <ScrollView contentContainerStyle={styles.floating} style={styles.floatingScroll}>
      {children}
    </ScrollView>
  ) : (
    <View pointerEvents="box-none" style={styles.floating}>
      {children}
    </View>
  );
}

/**
 * One message waiting for a turn of its own, in the dashed bubble over the
 * transcript's foot. A tap on it takes it back into the composer, and a long
 * press moves it among the others that the desktop holds. One the chat refused
 * when its turn came says why in the error ink. A message on its way to the
 * desktop offers nothing until the desktop has it: it can be acted on only by
 * the id the desktop's list gives it. Not memoised: the screen hands it fresh
 * handlers each draw, and there are few of them, against a transcript the list
 * already holds still.
 */
function QueuedEntry({
  bubble,
  live,
  canAct,
  sendNow,
  onSendNow,
  onEdit,
  onRemove,
  moves,
}: {
  bubble: QueuedBubble;
  live: boolean;
  canAct: boolean;
  /** How the message can go now: into the running turn, or in place of it. */
  sendNow: "steer" | "stop" | null;
  onSendNow: () => void;
  onEdit: () => void;
  onRemove: () => void;
  /** The places it can move to, one up or one down. */
  moves: { way: "up" | "down"; move: () => void }[];
}) {
  const styles = useThemedStyles(createStyles);
  const words = appCopy.phone.conversations.conversationScreen;
  const [moving, setMoving] = useState(false);
  const failed = bubble.where === "desktop" && bubble.failure !== undefined;
  const uploads = bubble.where === "desktop" ? [] : (bubble.uploads ?? []);
  const carries = bubble.where === "desktop" ? queuedCarryLine(bubble.carries) : null;
  // One that waits from an agent's routine goes by the routine's title.
  const text = readResidentRoutineMessage(bubble.text)?.title || bubble.text || (uploads.length ? attachmentsOnlyText(uploads) : (carries ?? ""));
  const line = queuedLine(bubble, live);
  const actionable = bubble.where === "phone" || (bubble.where === "desktop" && canAct);
  const moveLabel = (way: "up" | "down") => (way === "up" ? words.moveUp : words.moveDown);
  return (
    <View pointerEvents="box-none" style={styles.queuedItem}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint={bubble.where === "desktop" ? words.takesItBackFromThe2 : words.takesItBackIntoThe}
        accessibilityActions={actionable ? moves.map(({ way }) => ({ name: way, label: moveLabel(way) })) : []}
        disabled={!actionable}
        onAccessibilityAction={(event) =>
          moves.find(({ way }) => way === event.nativeEvent.actionName)?.move()
        }
        onLongPress={moves.length ? () => setMoving(true) : undefined}
        onPress={onEdit}
        style={({ pressed }) => [styles.queuedBubble, pressed ? styles.jumpPressed : null]}
      >
        <Text numberOfLines={6} style={styles.queuedText}>
          {messageInline(text)}
        </Text>
        {carries && bubble.text ? (
          <Text numberOfLines={1} style={[styles.meta, styles.queuedMeta]}>
            {carries}
          </Text>
        ) : null}
      </Pressable>
      {line || actionable ? (
        <View style={styles.queuedLine}>
          {line ? (
            <Text
              accessibilityRole={failed ? "alert" : undefined}
              numberOfLines={2}
              style={[styles.meta, styles.queuedMeta, failed ? styles.queuedFailed : null]}
            >
              {line}
            </Text>
          ) : null}
          {sendNow && !failed ? (
            <Pressable
              accessibilityRole="button"
              accessibilityHint={sendNow === "stop" ? words.stopsTheReplyTheQueued : undefined}
              disabled={!canAct}
              hitSlop={space.md}
              onPress={onSendNow}
            >
              <Text style={styles.queuedAction}>{sendNow === "stop" ? words.stopAndSend : words.sendNow}</Text>
            </Pressable>
          ) : null}
          {actionable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityHint={words.takesItBackFromThe}
              hitSlop={space.md}
              onPress={onRemove}
            >
              <Text style={styles.queuedAction}>{words.remove}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <BottomSheet onClose={() => setMoving(false)} title={text} visible={moving}>
        {moves.map(({ way, move }) => (
          <SheetOption
            key={way}
            label={moveLabel(way)}
            onPress={() => {
              setMoving(false);
              move();
            }}
          />
        ))}
      </BottomSheet>
    </View>
  );
}

/** The jump control's drawn height; its touch area pads out to the floor. */
const JUMP_HEIGHT = 32;

/**
 * "Jump to latest", or "2 new replies" when replies finished while the reader
 * was away: a solid pill floating over the transcript's foot, centred above
 * the composer and above a queued message when one floats there. Solid rather
 * than outlined, so the text it floats over does not run through its label.
 */
const JumpToLatest = memo(function JumpToLatest({
  label,
  accessibilityLabel,
  lift,
  onPress,
}: {
  label: string;
  accessibilityLabel: string;
  /** The height of what floats beneath it. */
  lift: number;
  onPress: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View pointerEvents="box-none" style={[styles.jumpRow, { bottom: space.sm + lift }]}>
      <Pressable
        accessibilityHint={appCopy.phone.conversations.conversationScreen.scrollsToTheEndOf}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        hitSlop={touchSlop(JUMP_HEIGHT)}
        onPress={onPress}
        style={({ pressed }) => [styles.jump, pressed ? styles.jumpPressed : null]}
      >
        <ChevronIcon direction="down" size={iconSize.xs} tone="textPrimary" />
        <Text numberOfLines={1} style={styles.jumpText}>
          {label}
        </Text>
      </Pressable>
    </View>
  );
});

/** The floating back button and title, before they are measured. */
const HEAD_HEIGHT = 40;
/** The line that hangs under the title while the link is down, and the gap over it. */
const STATUS_HEIGHT = 22;

const createStyles = (theme: Theme) => {
  const { colors, depth } = theme;
  return StyleSheet.create({
    warnInk: { color: colors.toneWarn },
    stage: { flex: 1 },
    // The back button and the title, over the transcript's top.
    float: {
      position: "absolute",
      top: space.xs,
      left: space.lg,
      right: space.lg,
      zIndex: 2,
      elevation: 2,
      flexDirection: "row",
      alignItems: "flex-start",
      gap: space.sm,
    },
    // The working mark on a disc of its own.
    startingText: { ...typography.meta, color: colors.textMuted },
    starting: {
      alignSelf: "flex-start",
      alignItems: "center",
      flexDirection: "row",
      gap: space.sm,
      minHeight: 44,
      paddingHorizontal: space.xl,
      ...raisedControl(theme),
      borderRadius: radius.chip,
    },
    floatTitle: { flexShrink: 1, alignItems: "flex-start", gap: space["3xs"] },
    titlePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: space["2xs"],
      height: 40,
      maxWidth: "100%",
      paddingLeft: space.xl,
      paddingRight: space.md,
      borderRadius: radius.chip,
      ...floatingControl(theme),
    },
    titlePillPressed: { backgroundColor: colors.controlFillPressed },
    titlePillText: { ...typography.heading, color: colors.textPrimary, flexShrink: 1 },
    // On a ground of its own, so that words scrolling under it never run through it.
    floatStatus: {
      ...typography.micro,
      color: colors.textMuted,
      marginLeft: space.md,
      paddingHorizontal: space.md,
      paddingVertical: space["3xs"],
      borderRadius: radius.chip,
      overflow: "hidden",
      backgroundColor: colors.agentSurface,
    },
    floatStatusHung: { position: "absolute", top: "100%", left: 0, paddingTop: space["2xs"] },
    blockedBar: {
      gap: space.sm,
      padding: space.lg,
      borderRadius: radius.overlay,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.borderDefault,
    },
    blockedText: { ...typography.meta, fontSize: 13.5, color: colors.textDefault },
    // Room at the top for the floating back button and title.
    underFloat: { paddingTop: space.xs + HEAD_HEIGHT + space.lg },
    landing: { opacity: 0 },
    edgeFade: { position: "absolute", left: 0, right: 0 },
    skeletonOver: { ...StyleSheet.absoluteFillObject },
    // The transcript's own spacing: each bubble and each reply as far apart
    // as its rows are.
    skeleton: { gap: space.lg },
    // One line of the person's words in their bubble, with its padding and hairlines.
    skeletonBubble: {
      alignSelf: "flex-end",
      height: 22 + space.md * 2 + 2,
      borderRadius: radius.shell,
      borderBottomRightRadius: radius.control,
    },
    // A reply's lines are 22 high: a bar and the gap under it.
    skeletonReply: { gap: space.md },
    skeletonLine: { height: 22 - space.md, borderRadius: radius.control },
    transcript: { paddingHorizontal: space["2xl"], paddingVertical: space.lg, gap: space.lg },
    // The person's words, raised off the conversation as a control is.
    user: {
      alignSelf: "flex-end",
      maxWidth: "84%",
      paddingVertical: space.md,
      paddingHorizontal: space.lg,
      ...raisedControl(theme),
      borderRadius: radius.shell,
      borderBottomRightRadius: radius.control,
      gap: space.xs,
    },
    userText: { ...typography.body, lineHeight: 22, color: colors.textPrimary },
    meta: { ...typography.meta, color: colors.textMuted },
    // A scheduled message in the tray: when it goes, then its words.
    scheduledRow: { ...typography.meta, color: colors.textDefault },
    scheduledWhen: { color: colors.textMuted, fontWeight: fontWeight.medium },
    metaLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xs },
    // The divider and the row it stands above, a transcript's gap apart.
    unreadCell: { gap: space.lg },
    working: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingTop: space.xs },
    workingText: { ...typography.body, fontSize: 14, color: colors.toneGood },
    // Whole on one line: a time that wrapped as it grew moved the end of the chat.
    workingTime: { ...typography.body, fontSize: 14, color: colors.textSubtle, fontVariant: ["tabular-nums"], flexShrink: 0 },
    workingLink: { marginLeft: "auto" },
    // The agent's row keeps its height whether or not a turn is running, so
    // nothing moves when one starts or ends.
    residentFoot: { flexDirection: "row", alignItems: "flex-end", gap: space.sm, paddingTop: space.sm },
    residentStatus: { flex: 1 },
    link: {
      ...typography.body,
      fontSize: 14,
      fontWeight: fontWeight.medium,
      color: colors.textPrimary,
      textDecorationLine: "underline",
      textDecorationColor: colors.buttonOutline,
    },
    floatFoot: { position: "absolute", left: 0, right: 0, bottom: 0 },
    floating: {
      paddingHorizontal: space.xl,
      paddingBottom: space.sm,
      gap: space.sm,
    },
    floatingScroll: { maxHeight: 280, flexGrow: 0 },
    jumpRow: { position: "absolute", left: 0, right: 0, alignItems: "center" },
    jump: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      height: JUMP_HEIGHT,
      paddingHorizontal: space.lg,
      borderRadius: radius.chip,
      ...floatingControl(theme),
    },
    jumpPressed: { backgroundColor: colors.controlFillPressed },
    jumpText: { ...typography.meta, fontWeight: fontWeight.medium, color: colors.textPrimary },
    queuedItem: { alignItems: "flex-end", gap: space["2xs"] },
    queuedBubble: {
      maxWidth: "84%",
      paddingVertical: space.sm,
      paddingHorizontal: space.lg,
      borderRadius: radius.shell,
      borderBottomRightRadius: radius.control,
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: colors.buttonOutline,
      backgroundColor: colors.agentSurface,
      boxShadow: depth.float,
    },
    queuedText: { ...typography.body, fontSize: 14.5, color: colors.textMuted },
    queuedMeta: { flexShrink: 1 },
    queuedFailed: { color: colors.toneError },
    queuedLine: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.lg,
      paddingHorizontal: space.xs,
      paddingVertical: space["3xs"],
      borderRadius: radius.control,
      backgroundColor: colors.agentSurface,
    },
    queuedAction: {
      ...typography.meta,
      fontWeight: fontWeight.emphasis,
      color: colors.textPrimary,
    },
    // What an agent says and does, on its painting: the person's bubble's shape, on the other side.
    paper: {
      alignSelf: "flex-start",
      maxWidth: "92%",
      paddingVertical: space.sm,
      paddingHorizontal: space.lg,
      borderRadius: radius.shell,
      borderBottomLeftRadius: radius.control,
      borderWidth: 1,
      borderColor: colors.cardRing,
      backgroundColor: colors.bgSurfaceRaised,
    },
    // It keeps its own width, so that a long name is cut short and does not run under it.
    floatActions: { flexGrow: 1, flexShrink: 0, flexDirection: "row", justifyContent: "flex-end" },
    dockPaper: { backgroundColor: colors.bgSurfaceRaised },
    dock: {
      paddingHorizontal: space.lg,
      paddingTop: space.sm,
      gap: space.sm,
    },
    hidden: { display: "none" },
  });
};

/** "· 4m 12s" beside the working line, ticking on its own. */
function WorkingElapsed({ since, style }: { since: number; style: object }) {
  const ahead = useDesktopClock();
  const now = useSecondsClock(true) + ahead();
  return <Text style={style}>· {formatElapsed(Math.max(0, now - since))}</Text>;
}

/** The model as the header names it beside the CLI's logo: "Opus 5.5", or "Default model". */
function shortModelLabel(thread: ConversationThread): string {
  if (!thread.modelId || thread.modelId === DEFAULT_MODEL_ID) return appCopy.phone.conversations.conversationScreen.defaultModel;
  return modelLabel(thread);
}

/** What the machine button opens: where this chat runs and who is running it. */
function placeFacts(input: {
  machine: string | null;
  /** Where the chat runs when that is not the paired desktop itself: "WSL: Ubuntu". */
  runsOn: string | null;
  address: string | null;
  cliModel: string | null;
}): { label: string; value: string }[] {
  const host = input.address?.replace(/^[a-z]+:\/\//iu, "").replace(/\/.*$/u, "") ?? null;
  return [
    // The phone reaches every chat through the desktop it paired with. A chat
    // that desktop runs in WSL or on an SSH machine says so, from a desktop
    // that lists its host; the paired one is then how it is reached.
    input.runsOn ? { label: appCopy.phone.conversations.conversationScreen.runsOn, value: input.runsOn } : null,
    input.machine
      ? { label: input.runsOn ? appCopy.phone.conversations.conversationScreen.reachedThrough : appCopy.phone.conversations.conversationScreen.machine, value: appCopy.phone.conversations.conversationScreen.pairedOverTailscale(input.machine) }
      : null,
    host ? { label: appCopy.phone.conversations.conversationScreen.address, value: host } : null,
    input.cliModel ? { label: appCopy.phone.conversations.conversationScreen.runs, value: input.cliModel } : null,
  ].filter((fact): fact is { label: string; value: string } => fact !== null);
}
