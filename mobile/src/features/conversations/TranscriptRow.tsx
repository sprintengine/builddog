import { Fragment, memo, useCallback, useState, type ComponentProps } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ConversationSubagent, ConversationListedThread as ConversationThread } from "../../../../packages/conversation-protocol/src/public";
import { CopyButton } from "../../components/CopyButton";
import { unbroken } from "../../components/formatTimestamp";
import { CheckIcon, ChevronIcon, iconSize } from "../../components/glyphs";
import { MarkdownDocument, type QuoteMark } from "../../components/document/MarkdownDocument";
import { PrimaryButton } from "../../components/PrimaryButton";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { monoFontFamily } from "../../theme/fonts";
import { controlSize, fontWeight, radius, raisedCard, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import { SentPhotoSquares } from "./SentPhotoSquares";
import { AttachedFileCards } from "./AttachedFileCards";
import { messageTimeLabel } from "./chatActionsLogic";
import { STUDIO_NAME } from "./studioNotice";
import { compactionLabel, handoffLabel, planBody, planTitle, turnChangesLabel, turnMetaParts } from "./conversationLogic";
import type { ConversationRow } from "../../../../packages/conversation-timeline/src/public";
import {
  AgentLaneCard,
  FailedTurnCard,
  type FailedTurnAgain,
  type PhoneChatSignIn,
  SubagentStartRow,
  ChatSignIn,
  ThinkingRow,
  ToolGroup,
  AgentNoticeRow,
  SideQuestionRow,
  ReasoningBox,
  type StepDetailSource,
} from "./conversationParts";
import { failureWords } from "./failedTurn";
import { PlaceLight } from "./placeLight";
import { QuotedWords, QuoteReplyButton, ShareReplyButton } from "./QuoteViews";
import type { ChatQuoteToken } from "../../../../src/shared/chat-quotes";
import { ProjectTaskRow } from "./ProjectTaskRow";
import { readProjectThreadTask } from "../../../../src/shared/project-thread";
import { readResidentRoutineMessage } from "../../../../src/shared/residents";
import { RoutineMessage } from "../residents/RoutineMessage";
import { AskerLine } from "./RequestCard";
import { cliForChatProvider } from "./launchLogic";
import { isSubagentStart, subagentStartFacts } from "./subagentLogic";
import { SentWordsFold } from "./SentWordsFold";
import { CompactGlyph } from "./toolGlyphs";
import { messageCopyText } from "./copyText";
import { copy as appCopy } from "../../../../src/shared/copy";
import { noticePlace } from "../../../../src/shared/subagent-sign-in-place";
import { parseOptionLabel, readAnsweredQuestion } from "../../../../packages/conversation-timeline/src/public";

// One row of a chat's transcript, by its kind: the person's bubble, the reply,
// its steps, a plan, a settled question, and the quiet lines between them.

/** A line of the person's own words. */
const USER_LINE_HEIGHT = 22;

/** The person's bubble, with Copy at its foot on the open side, and the pictures they sent above the words. */
export function UserBubble({
  copyText,
  words,
  images,
  sent,
  onOpenQuote,
}: {
  /** What Copy copies: the message as it was sent. */
  copyText: string;
  /** What the bubble says. */
  words: string;
  images: ComponentProps<typeof SentPhotoSquares>["images"];
  sent: ComponentProps<typeof SentPhotoSquares>["sent"];
  onOpenQuote?: (quote: ChatQuoteToken) => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.userLine}>
      {messageCopyText(copyText) ? <CopyButton label={appCopy.phone.conversations.conversationScreen.copyMessage} text={messageCopyText(copyText)} /> : null}
      <View style={styles.user}>
        {images.length ? <SentPhotoSquares images={images} sent={sent} /> : null}
        {words ? (
          <SentWordsFold key={words} words={words} lineHeight={USER_LINE_HEIGHT}>
            <QuotedWords text={words} style={styles.userText} onOpenQuote={onOpenQuote} />
          </SentWordsFold>
        ) : null}
      </View>
    </View>
  );
}

/** Whether a subagent's sign-in is drawn in this row. */
export function drawsSubagentSignIn(row: ConversationRow, places: ReadonlyMap<string, ConversationSubagent>): boolean {
  if (places.size === 0) return false;
  if (row.kind === "tools") return row.tools.some((tool) => places.has(tool.id));
  return row.kind === "studio" && Boolean(row.notices?.some((_, index) => places.has(noticePlace(row.id, index))));
}

/**
 * One transcript row. Memoised: the list draws every mounted row whenever the
 * screen renders (a keystroke, the clock, a delta to the last reply), and a
 * row whose props are unchanged is the row it was, its Markdown unparsed.
 */
export const ConversationItem = memo(function ConversationItem({
  row,
  streaming,
  thread,
  replyText,
  source,
  now,
  cli,
  onOpenAgent,
  onOpenPlan,
  onOpenChanges,
  subagents,
  onOpenSubagent,
  onOpenAgents,
  onOpenQuote,
  onQuoteReply,
  marks,
  signIn,
  again,
  signInSubagent,
  signInPlaces,
}: {
  /** The ways on from a failed turn; only the chat's latest one is handed them. */
  again?: FailedTurnAgain;
  /** Where the chat shows its subagents' sign-ins; only a row that draws one is handed it. */
  signInPlaces?: ReadonlyMap<string, ConversationSubagent>;
  /** The sign-in of a subagent's CLI, where the phone can offer it; only a row that draws one is handed it. */
  signInSubagent?: (subagent: ConversationSubagent) => PhoneChatSignIn | { away: string } | undefined;
  /** The agent's own sign-in; only the latest failed turn of an agent that is not signed in is handed it. */
  signIn?: PhoneChatSignIn;
  /** The passages quotes mark in this reply; only an agent's reply is handed them. */
  marks?: readonly QuoteMark[];
  /** A sent message's quote, opened in its sheet; only a person's message draws one. */
  onOpenQuote?: (quote: ChatQuoteToken) => void;
  /** Quote from a finished turn's reply; only a turn's footer offers it. */
  onQuoteReply?: (turn: string) => void;
  /** The chat's subagents; only a row that starts one, or says what one asked, is handed them. */
  subagents?: ConversationSubagent[];
  onOpenSubagent?: (subagent: ConversationSubagent) => void;
  onOpenAgents?: () => void;
  row: ConversationRow;
  /** A reply, or a fold of its work, still arriving. */
  streaming: boolean;
  /** Only a turn's footer reads it. */
  thread?: ConversationThread;
  /** What a turn's footer copies as its reply; only a footer is handed it. */
  replyText?: (turn: string) => string;
  source: StepDetailSource;
  /** Only an agent's card reads it. */
  now?: number;
  /** The harness the chat runs on; only an agent's card reads it. */
  cli: string | null;
  onOpenAgent?: (laneId: string) => void;
  onOpenPlan?: (requestId: string) => void;
  onOpenChanges?: (turnSeq: number) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const { live, onNotice } = source;
  // Held, so the reply's Markdown is not parsed again for a new handler.
  const onLinkBlocked = useCallback(
    () => onNotice(appCopy.phone.conversations.conversationScreen.thisLinkCannotBeOpened),
    [onNotice],
  );
  if (row.kind === "message") {
    if (row.role === "user") {
      // The person's bubble, with Copy at its foot on the open side: beside
      // it rather than under it, so a message costs no extra line. Pictures
      // or files alone have no words to copy. The pictures they sent sit in
      // the bubble above the words, as on the desktop; a bubble of pictures
      // alone has no line of words under them.
      const images = row.images ?? [];
      const bubble = (words: string) => (
        <UserBubble
          copyText={row.text}
          words={words}
          images={images}
          sent={source.sentImages ?? null}
          onOpenQuote={onOpenQuote}
        />
      );
      // The person's words, then the files they attached by path under them.
      // A message of files alone has no bubble: its cards say it all.
      return row.files?.length ? (
        <View style={styles.userWithFiles}>
          {row.text || images.length ? bubble(row.text) : null}
          <AttachedFileCards files={row.files} />
        </View>
      ) : (
        bubble(row.text || (images.length ? "" : appCopy.phone.conversations.conversationScreen.imageAttachment))
      );
    }
    if (row.failure)
      return <FailedTurnCard title={row.failure.title} {...failureWords(row.failure)} signIn={signIn} again={again} />;
    return (
      <View style={styles.message}>
        <MarkdownDocument
          body={row.text}
          variant="chat"
          reply
          streaming={streaming}
          onLinkBlocked={onLinkBlocked}
          files={source.files}
          message={row.id}
          marks={marks}
        />
      </View>
    );
  }
  const signInsAt = (places: readonly string[]) =>
    places.flatMap((place) => {
      const subagent = signInPlaces?.get(place);
      const offered = subagent && signInSubagent?.(subagent);
      if (!offered) return [];
      const key = `${subagent.elsewhere?.environmentId ?? ""}:${subagent.providerId}`;
      return "away" in offered
        ? [
            <Text key={key} style={styles.meta}>
              {offered.away}
            </Text>,
          ]
        : [<ChatSignIn key={key} signIn={offered} />];
    });
  // A message Studio sent the chat itself: its quiet line under Studio's name,
  // as the desktop draws it, never the person's bubble and nothing to act on.
  // News about agents the chat launched: a step per agent, its reply behind
  // the disclosure, as the desktop draws it.
  const task = row.kind === "studio" ? readProjectThreadTask(row.text) : null;
  if (task) return <ProjectTaskRow task={task} source={source} onLinkBlocked={onLinkBlocked} message={row.id} />;
  // A project's routine came due: its name and what it asked, as in a dog bot's chat.
  const routine = row.kind === "studio" ? readResidentRoutineMessage(row.text) : null;
  if (routine) return <RoutineMessage {...routine} />;
  if (row.kind === "studio" && row.notices?.length)
    return (
      <View accessibilityLabel={appCopy.phone.conversations.conversationScreen.said(STUDIO_NAME)}>
        {row.notices.map((notice, index) => (
          <Fragment key={`${notice.agentId ?? notice.name}:${index}`}>
            <AgentNoticeRow notice={notice} ofProject={source.ofProject} at={row.at} onNotice={onNotice} files={source.files} message={`${row.id}:${index}`} />
            {signInsAt([noticePlace(row.id, index)])}
          </Fragment>
        ))}
      </View>
    );
  if (row.kind === "studio")
    return (
      <Text accessibilityLabel={appCopy.phone.conversations.conversationScreen.said2(STUDIO_NAME, row.text)} selectable style={styles.meta}>
        <Text style={styles.studioName}>{STUDIO_NAME}</Text>
        {` · ${row.text}`}
      </Text>
    );
  if (row.kind === "reasoning")
    return row.box ? (
      <ReasoningBox texts={row.texts ?? [row.text]} live={streaming} onNotice={onNotice} />
    ) : (
      <ThinkingRow text={row.text} live={streaming} onNotice={onNotice} />
    );
  if (row.kind === "tools") {
    const starts = row.tools.filter(isSubagentStart);
    if (!starts.length) return <ToolGroup tools={row.tools} source={source} />;
    const rest = row.tools.filter((tool) => !isSubagentStart(tool));
    const chatCli = cli;
    return (
      <View>
        {starts.map((tool) => {
          const { subagentId } = subagentStartFacts(tool, chatCli);
          const started = subagentId ? subagents?.find((candidate) => candidate.agentId === subagentId) : undefined;
          return (
            <View key={tool.id}>
            <PlaceLight ids={[tool.id]} />
            <SubagentStartRow
              tool={tool}
              chatCli={chatCli}
              subagent={started}
              now={Date.now()}
              onOpen={started && onOpenSubagent ? () => onOpenSubagent(started) : onOpenAgents}
            />
            </View>
          );
        })}
        {signInsAt(starts.map((tool) => tool.id))}
        {rest.length ? <ToolGroup tools={rest} source={source} /> : null}
      </View>
    );
  }
  if (row.kind === "agent")
    return (
      <AgentLaneCard
        lane={row.lane}
        now={now ?? Date.now()}
        cli={cli}
        onOpen={onOpenAgent ? () => onOpenAgent(row.lane.id) : undefined}
      />
    );
  if (row.kind === "compaction") {
    const label = compactionLabel(row);
    return (
      <View accessibilityRole="text" accessibilityLabel={label} style={styles.divider}>
        <View style={styles.rule} />
        <CompactGlyph color={colors.textSubtle} size={iconSize.xs - 1} />
        <Text style={styles.dividerText}>{label}</Text>
        <View style={styles.rule} />
      </View>
    );
  }
  if (row.kind === "handoff") {
    const label = handoffLabel(row);
    return (
      <View accessibilityRole="text" accessibilityLabel={label} style={styles.divider}>
        <View style={styles.rule} />
        <Text style={styles.dividerText}>{label}</Text>
        <View style={styles.rule} />
      </View>
    );
  }
  if (row.kind === "sideQuestion")
    return (
      <SideQuestionRow question={row.question} answer={row.answer} truncated={row.truncated} onNotice={source.onNotice} files={source.files} message={row.id} />
    );
  if (row.kind === "subagentAnswer") {
    const askedBy = subagents?.find((candidate) => candidate.agentId === row.subagentId);
    const lead = appCopy.panels.agentChat.subagentRequests;
    return (
      <View style={styles.message}>
        {row.questions?.length ? (
          <>
            <AskerLine
              lead={lead.questionFrom}
              asker={{
                name: row.name,
                cli: cliForChatProvider(row.providerId),
                ...(askedBy && onOpenSubagent ? { onOpen: () => onOpenSubagent(askedBy) } : {}),
              }}
            />
            <AnsweredQuestions questions={row.questions} answers={row.answers} outcome={row.approved ? null : lead.dismissed} />
          </>
        ) : (
          <>
            <Text style={styles.meta}>{row.summary}</Text>
            <Text style={styles.answeredPick}>{row.approved ? lead.allowed(row.name) : lead.denied(row.name)}</Text>
          </>
        )}
      </View>
    );
  }
  if (row.kind === "command")
    return row.note ? (
      <Text style={styles.meta}>{row.output}</Text>
    ) : (
      <View style={styles.commandBox}>
        <Text style={styles.commandHead}>{row.command ? `/${row.command}` : appCopy.phone.conversations.conversationScreen.commandOutput}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.commandBody}>
          <Text selectable style={styles.commandText}>
            {row.output}
          </Text>
        </ScrollView>
      </View>
    );
  if (row.kind === "meta") {
    // It wraps between its facts, never inside one.
    const parts = [...turnMetaParts(row, thread), messageTimeLabel(row.at, Date.now())].map(unbroken);
    const line = <Text style={styles.turnMeta}>{parts.join(" · ")}</Text>;
    const turn = row.turn;
    // The finished turn's footer is where its reply is copied from, as on the
    // desktop: one Copy per turn, there only once the reply is whole.
    return row.reply && turn && replyText ? (
      <View style={styles.metaLine}>
        {line}
        {onQuoteReply ? <QuoteReplyButton onPress={() => onQuoteReply(turn)} /> : null}
        <ShareReplyButton text={() => replyText(turn)} />
        <CopyButton label={appCopy.phone.conversations.conversationScreen.copyReply} text={() => replyText(turn)} />
      </View>
    ) : (
      line
    );
  }
  if (row.kind === "question") return <AnsweredQuestions
        questions={row.questions}
        answers={row.answers}
        outcome={
          row.status === "denied"
            ? appCopy.phone.conversations.conversationScreen.skipped
            : row.status === "cancelled"
              ? appCopy.phone.conversations.conversationScreen.notAnswered
              : null
        }
      />;
  if (row.kind === "plan")
    return (
      <PlanCard
        row={row}
        onOpen={onOpenPlan ? () => onOpenPlan(row.requestId) : undefined}
        files={source.files}
        onLinkBlocked={onLinkBlocked}
      />
    );
  // A turn that changed files: how many, and the lines in and out, when the
  // desktop counted them. With a checkpoint the files and their diffs are a
  // screen of their own, pushed over the chat as the agents are; asking needs
  // the desktop, so the row waits for the chat to be live. Without one the
  // counts are all there is to say.
  const changed = row.changes ? turnChangesLabel(row.changes) : null;
  const turnSeq = row.turnSeq;
  if (turnSeq === undefined || !onOpenChanges)
    return changed ? <Text style={styles.turnMeta}>{changed}</Text> : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !live }}
      accessibilityHint={appCopy.phone.conversations.conversationScreen.opensTheFilesThisTurn}
      disabled={!live}
      hitSlop={space.xs}
      onPress={() => onOpenChanges(turnSeq)}
      style={({ pressed }) => [styles.changes, pressed ? styles.changesPressed : null, live ? null : styles.changesDisabled]}
    >
      <Text style={styles.changesText}>{changed ?? appCopy.phone.conversations.conversationScreen.viewChangedFiles}</Text>
      <ChevronIcon direction="right" size={iconSize.xs} tone="textSubtle" />
    </Pressable>
  );
});

/**
 * Where the replies the reader has not seen yet begin (`unreadDivider.ts`):
 * the compaction divider's seam, so it reads as the transcript's own
 * furniture rather than a banner. The word is short because the place says
 * the rest.
 */
export function UnreadDivider() {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessibilityRole="text" accessibilityLabel={appCopy.phone.conversations.conversationScreen.newSinceYouLastLooked} style={styles.divider}>
      <View style={styles.rule} />
      <Text style={styles.dividerText}>{appCopy.phone.conversations.conversationScreen.new}</Text>
      <View style={styles.rule} />
    </View>
  );
}

const PLAN_STATUS: Record<"approved" | "denied" | "cancelled", string> = {
  approved: appCopy.phone.conversations.conversationScreen.approved,
  denied: appCopy.phone.conversations.conversationScreen.denied,
  cancelled: appCopy.phone.conversations.conversationScreen.notAnswered,
};
/**
 * A plan's place in the conversation: its title and opening lines, fading
 * out, and "Open plan" for the whole of it as a page. A plan is a document,
 * and a long one unrolled between replies would push everything else away.
 */
function PlanCard({
  row,
  onOpen,
  files,
  onLinkBlocked,
}: {
  files?: StepDetailSource["files"];
  onLinkBlocked: () => void;
  row: Extract<ConversationRow, { kind: "plan" }>;
  onOpen?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const body = planBody(row.plan);
  return (
    <View style={styles.plan}>
      <View style={styles.planHead}>
        <Text style={styles.badge}>{appCopy.phone.conversations.conversationScreen.pLAN}</Text>
        <Text numberOfLines={2} style={styles.planTitle}>
          {planTitle(row.plan) ?? appCopy.phone.conversations.conversationScreen.proposedPlan}
        </Text>
      </View>
      {body ? (
        <View style={styles.planBody}>
          <MarkdownDocument body={body} variant="chat" onLinkBlocked={onLinkBlocked} files={files} message={row.id} />
          {/* The fade: the opening lines, then the page for the rest. */}
          <View pointerEvents="none" style={styles.fade}>
            {[0.35, 0.7, 0.95].map((opacity) => (
              <View key={opacity} style={[styles.fadeBand, { backgroundColor: colors.bgSurfaceRaised, opacity }]} />
            ))}
          </View>
        </View>
      ) : null}
      <View style={styles.planFoot}>
        {onOpen ? <PrimaryButton label={appCopy.phone.conversations.conversationScreen.openPlan} variant="secondary" onPress={onOpen} /> : null}
        {row.status !== "pending" ? <Text style={styles.meta}>{PLAN_STATUS[row.status]}</Text> : null}
      </View>
    </View>
  );
}

/**
 * A settled question where it was asked: what was asked and what was picked. A
 * tap shows every option that was offered, as on the desktop.
 */
function AnsweredQuestions({
  questions,
  answers,
  outcome,
}: Pick<Extract<ConversationRow, { kind: "question" }>, "questions" | "answers"> & {
  /** What became of a question that got no answer, in words. */
  outcome: string | null;
}) {
  const styles = useThemedStyles(createStyles);
  const [open, setOpen] = useState<Record<number, boolean>>({});
  return (
    <View style={styles.message}>
      {questions.map((question, index) => {
        const answer = answers?.[question.question];
        const { picked, words } = answer ? readAnsweredQuestion(question, answer) : { picked: [], words: "" };
        const shown = open[index] ? question.options : picked;
        return (
          <Pressable
            key={question.question}
            accessibilityRole="button"
            accessibilityState={{ expanded: open[index] === true }}
            disabled={question.options.length === 0}
            onPress={() => setOpen((current) => ({ ...current, [index]: !current[index] }))}
            style={styles.answered}
          >
            <View style={styles.answeredLine}>
              <Text style={[styles.requestText, styles.grow]}>{question.question}</Text>
              {question.options.length ? (
                <ChevronIcon direction={open[index] ? "down" : "right"} size={iconSize.xs} tone="textSubtle" />
              ) : null}
            </View>
            {shown.map((option) => (
              <View key={option.label} style={styles.answeredLine}>
                <View style={styles.grow}>
                  <Text style={picked.includes(option) ? styles.answeredPick : styles.meta}>{parseOptionLabel(option.label).text}</Text>
                  {open[index] && option.description ? <Text style={styles.meta}>{option.description}</Text> : null}
                </View>
                {picked.includes(option) ? <CheckIcon size={iconSize.sm} tone="accentPrimary" /> : null}
              </View>
            ))}
            {words ? (
              <View style={styles.answeredLine}>
                <Text style={[styles.answeredPick, styles.grow]}>{words}</Text>
                <CheckIcon size={iconSize.sm} tone="accentPrimary" />
              </View>
            ) : null}
            {!answer && outcome ? <Text style={styles.meta}>{outcome}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    message: { gap: space.sm },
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
    userText: { ...typography.body, lineHeight: USER_LINE_HEIGHT, color: colors.textPrimary },
    // The bubble and its Copy, held to the right: the bubble keeps its 84%.
    userLine: { flexDirection: "row", justifyContent: "flex-end", alignItems: "flex-end", gap: space["2xs"] },
    userWithFiles: { gap: space.xs },
    studioName: { fontWeight: fontWeight.medium, color: colors.textSubtle },
    meta: { ...typography.meta, color: colors.textMuted },
    metaLine: { flexDirection: "row", alignItems: "center", gap: space.xs },
    turnMeta: {
      flexShrink: 1,
      ...typography.meta,
      fontSize: 12.5,
      color: colors.textSubtle,
      fontVariant: ["tabular-nums"],
    },
    divider: { flexDirection: "row", alignItems: "center", gap: space.md },
    rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.borderDefault },
    dividerText: { ...typography.meta, fontSize: 12.5, color: colors.textSubtle, flexShrink: 1 },
    commandBox: {
      ...raisedControl(theme),
      borderRadius: radius.overlay,
      overflow: "hidden",
    },
    commandHead: {
      fontFamily: monoFontFamily,
      fontSize: 12.5,
      color: colors.textSubtle,
      paddingHorizontal: space.lg,
      paddingVertical: space.xs,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.borderSubtle,
    },
    commandBody: { paddingHorizontal: space.lg, paddingVertical: space.sm },
    commandText: { fontFamily: monoFontFamily, fontSize: 12.5, lineHeight: 19, color: colors.textDefault },
    changes: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      minHeight: controlSize.xs,
      paddingHorizontal: space.lg,
      ...raisedControl(theme),
      borderRadius: radius.control,
    },
    changesPressed: { backgroundColor: colors.controlFillPressed },
    changesDisabled: { opacity: 0.5 },
    changesText: { ...typography.body, fontSize: 14, fontWeight: fontWeight.medium, color: colors.textPrimary },
    grow: { flex: 1 },
    requestText: { ...typography.body, color: colors.textDefault },
    answered: { gap: space.sm, padding: space.lg, ...raisedCard(theme) },
    answeredLine: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
    answeredPick: { ...typography.body, fontWeight: fontWeight.emphasis, color: colors.textPrimary },
    plan: {
      ...raisedCard(theme),
      overflow: "hidden",
    },
    planHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      paddingHorizontal: space.lg,
      paddingTop: space.lg,
      paddingBottom: space["2xs"],
    },
    badge: {
      ...typography.micro,
      letterSpacing: 0.4,
      color: colors.accentPrimary,
      backgroundColor: colors.accentPrimarySoft,
      borderRadius: radius.control,
      overflow: "hidden",
      paddingHorizontal: space.xs,
      paddingVertical: space["3xs"],
    },
    planTitle: {
      ...typography.body,
      fontSize: 16,
      fontWeight: fontWeight.emphasis,
      color: colors.textPrimary,
      flexShrink: 1,
    },
    planBody: { maxHeight: 118, overflow: "hidden", paddingHorizontal: space.lg },
    fade: { position: "absolute", left: 0, right: 0, bottom: 0 },
    fadeBand: { height: 14 },
    planFoot: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      paddingHorizontal: space.lg,
      paddingTop: space["2xs"],
      paddingBottom: space.lg,
    },
  });
};
