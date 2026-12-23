import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { CliLogo } from "../../components/glyphs/CliLogo";
import { PrimaryButton } from "../../components/PrimaryButton";
import type { StudioSignInDone, StudioSignInStarted } from "../../../../packages/studio-protocol/src/public";
import { useSecondsClock } from "../../components/useNow";
import { MarkdownDocument } from "../../components/document/MarkdownDocument";
import type { ReplyFiles } from "../../components/document/replyFiles";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { monoFontFamily } from "../../theme/fonts";
import {
  fontWeight,
  iconSize,
  radius,
  raisedCard,
  raisedControl,
  space,
  typography,
  type Theme,
} from "../../theme/tokens";
import type {
  AgentLane,
  LineCounts,
  RowTool,
} from "../../../../packages/conversation-timeline/src/public";
import {
  describeToolGroup,
  reasoningPreview,
  recordValue,
  stringValue,
  toolStep,
} from "./conversationLogic";
import { createToolDetailCache, readToolDetail, type ToolDetail } from "./toolOutput";
import { ToolOutputPanel, type ToolDetailState } from "./ToolOutputPanel";
import { ConversationPicture, type ChatImages, type SentImages } from "./ConversationImage";
import { picturesOfSteps, toolPicture } from "./conversationImageLogic";
import { PlaceLight, useLitPlace } from "./placeLight";
import { DisclosureGlyph, SideQuestionGlyph, ThoughtGlyph, ToolKindGlyph } from "./toolGlyphs";
import {
  type ConversationAgentNotice,
  type ConversationSubagent,
} from "../../../../packages/conversation-protocol/src/public";
import { agentNoticeTitle, stepsLineCounts } from "../../../../packages/conversation-timeline/src/public";
import {
  chatSubagentName,
  chatSubagentStatus,
  laneDetail,
  laneLabel,
  laneStatus,
  subagentEnded,
  subagentStartFacts,
} from "./subagentLogic";
import { cliForChatProvider } from "./launchLogic";
import type { ChatSecretAsks } from "./SecretAskCard";
import { drawsAsCard, ShownStepCard, type ChatFileViews } from "./ShownStepCards";
import { KnowledgeList, KnowledgeReadsRow, KnowledgeStepGlyph } from "./KnowledgeStepRows";
import { knowledgeSearchHead, knowledgeSourceCount, knowledgeStepRuns } from "./knowledgeStepLogic";
import {
  knowledgeSearchSources,
  type ConversationWorkflow,
} from "../../../../packages/conversation-protocol/src/public";
import type { usePhoneConversation } from "./usePhoneConversation";
import { copy } from "../../../../src/shared/copy";

// The pieces the chat and its agent screens draw alike: a quiet tool step, a
// run of steps that rests collapsed once settled, an agent's lane card and its
// row on the Agents screen.

export type RequestDetail = ReturnType<typeof usePhoneConversation>["request"];
/** What a step needs to open onto its detail: the desktop, when it is there to ask. */
export type StepDetailSource = {
  /** The files and pictures that the chat's replies name. */
  files?: ReplyFiles | null;
  request: RequestDetail;
  live: boolean;
  onNotice: (message: string) => void;
  /** The chat's pictures; null when the desktop does not serve them. */
  images: ChatImages | null;
  /** The pictures the person sent, as the desktop serves them; null or absent when it does not. */
  sentImages?: SentImages | null;
  /** The chat the steps are in (`toolDetailChat`): a step's id is unique only within it. */
  chat: string;
  /** The files the chat's agent showed, read from the desktop; null or absent where it does not serve them. */
  fileViews?: ChatFileViews | null;
  /** What the chat's agent asks the person for; null or absent where the desktop does not keep it. */
  secretAsks?: ChatSecretAsks | null;
  /** The paired desktop's name, where a card says something is done there. */
  desktopName?: string | null;
  /** The workflows the chat's agent started, for a Workflow call's row. */
  workflows?: readonly ConversationWorkflow[];
  /** Opens a workflow's board, by its task. */
  onOpenWorkflow?: (taskId: string) => void;
};

// Fetched details outlive the rows that asked: a row scrolled out of the
// chat's list unmounts, and scrolling back reads the detail from here rather
// than asking the desktop again (`createToolDetailCache`), kept by chat and
// step. Only a finished step's detail is fetched at all: a running step shows
// its output as the transcript brings it.
const toolDetails = createToolDetailCache();

/**
 * One step: its kind's glyph, a verb, the thing it acted on in mono, and how
 * it went wrong at the end, when it did. Tapping opens what it produced, read
 * the way its kind reads (`ToolOutputPanel`): a command's terminal text and
 * exit status, a read's file, an edit's change, a search's matches. The
 * transcript's preview shows at once and the whole detail, fetched from the
 * desktop the first time, replaces it; a step that was still running when it
 * was fetched is fetched again once it finishes. An image the agent read
 * opens onto the picture itself, and a picture Codex generated shows under
 * its step without the step being opened. Memoised: an agent's page and an
 * open fold draw many, and a step that has not changed stays as drawn.
 */
export const ToolStepRow = memo(function ToolStepRow({
  tool,
  source,
  knowledge = false,
}: {
  tool: RowTool;
  source: StepDetailSource;
  /** A search of the chat's knowledge base: its glyph and question, opening onto the sources it returned. */
  knowledge?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const { request, live, chat } = source;
  const cacheKey = `${chat}\0${tool.id}`;
  const [detail, setDetail] = useState<ToolDetail | null>(() => toolDetails.get(cacheKey) ?? null);
  const [fetchState, setFetchState] = useState<ToolDetailState>({ kind: "ready" });
  const plain = toolStep(tool);
  const search = useMemo(() => (knowledge ? knowledgeSearchHead(tool) : null), [knowledge, tool]);
  // Counted from the whole answer once it is fetched; the preview may be cut.
  // A fetched answer read as text alone (its structured part left out) that
  // names none keeps the preview's.
  const sources = useMemo(() => {
    if (!search) return [];
    const fetched = detail ? knowledgeSearchSources(detail.output) : [];
    return fetched.length ? fetched : search.sources;
  }, [search, detail]);
  const aside = search && sources.length ? `· ${knowledgeSourceCount(sources.length)}` : "";
  const step = search ? { ...plain, label: search.label, detail: aside } : plain;
  // A step that edited a file wears the lines that it added and removed, as a
  // run of steps does on its summary line, so every edit says how big it was.
  const lineCounts = useMemo(() => (search ? undefined : stepsLineCounts([tool])), [search, tool]);
  const linesWords = lineCounts
    ? copy.phone.conversations.conversationParts.linesAddedRemoved(lineCounts.added, lineCounts.removed)
    : "";
  const picture = source.images ? toolPicture(tool) : null;
  const expandsToPicture = picture?.placement === "expanded";
  const running = tool.status === "running";
  useEffect(() => {
    if (!open || expandsToPicture || detail) return;
    if (running) {
      setFetchState({ kind: "running" });
      return;
    }
    if (!live) {
      setFetchState({ kind: "offline" });
      return;
    }
    let current = true;
    setFetchState({ kind: "loading" });
    void request({ type: "getToolDetail", toolUseId: tool.id })
      .then((value) => {
        const read = readToolDetail(value);
        if (!read)
          throw new Error(
            stringValue(recordValue(value).message) || copy.phone.conversations.conversationParts.toolDetailUnavailable,
          );
        if (!current) return;
        toolDetails.set(cacheKey, read);
        setDetail(read);
        setFetchState({ kind: "ready" });
      })
      .catch((error: Error) => {
        if (current) setFetchState({ kind: "failed", message: error.message });
      });
    return () => {
      current = false;
    };
  }, [open, expandsToPicture, detail, running, live, request, tool.id, cacheKey]);
  return (
    <View>
      <PlaceLight ids={[tool.id]} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          [step.label, step.detail].filter(Boolean).join(" ") +
          (linesWords ? `, ${linesWords}` : "") +
          (step.end ? `, ${step.end}` : "")
        }
        accessibilityState={{ expanded: open }}
        hitSlop={space.xs}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.step, pressed ? styles.pressed : null]}
      >
        {search ? (
          <KnowledgeStepGlyph live={search.live} failed={search.failed} />
        ) : (
          <ToolKindGlyph kind={step.kind} color={step.live ? colors.toneGood : colors.textSubtle} />
        )}
        <Text numberOfLines={search ? 1 : undefined} style={[styles.stepLabel, search ? styles.knowledgeLabel : null, step.live ? styles.stepLabelLive : null]}>
          {step.label}
        </Text>
        <Text numberOfLines={1} style={styles.stepPath}>
          {step.detail}
        </Text>
        {lineCounts ? <LineCountPill counts={lineCounts} label={linesWords} /> : null}
        {step.end ? (
          <Text style={[styles.stepEnd, step.failed ? styles.errorInk : null]}>{step.end}</Text>
        ) : null}
      </Pressable>
      {picture?.placement === "inline" && source.images ? (
        <ConversationPicture images={source.images} picture={picture} toolUseId={tool.id} />
      ) : null}
      {open && expandsToPicture && picture && source.images ? (
        <ConversationPicture images={source.images} picture={picture} toolUseId={tool.id} />
      ) : open && sources.length ? (
        <KnowledgeList items={sources} />
      ) : open && !(source.images && tool.images?.length && !tool.output?.trim()) ? (
        <ToolOutputPanel tool={tool} detail={detail} state={fetchState} />
      ) : null}
      {open && !expandsToPicture && source.images
        ? tool.images?.map((path, index) => (
            <ConversationPicture
              key={index}
              image={index}
              images={source.images!}
              picture={{ label: path.split(/[\\/]/u).at(-1) || path }}
              toolUseId={tool.id}
            />
          ))
        : null}
    </View>
  );
});

/**
 * A run of steps. Settled steps rest behind one summary line ("Read 4 files ·
 * 1 search"), closed until tapped, with any failures in error ink so they are
 * never folded out of sight. Live work stays outside the fold, and so do the
 * pictures Codex generated: they are what their steps were for.
 */
export function ToolGroup({ tools, source }: { tools: RowTool[]; source: StepDetailSource }) {
  // The reads from the chat's knowledge base and its searches stand as rows of
  // their own between the folds of the rest, as the desktop draws them: using
  // the knowledge base is what they are there to show (owner ruling 2026-12-03).
  const runs = useMemo(() => knowledgeStepRuns(tools), [tools]);
  if (!runs) return <StepFold tools={tools} source={source} />;
  return (
    <>
      {runs.map((run) =>
        run.kind === "reads" ? (
          <View key={run.tools[0].id}>
            <PlaceLight ids={run.tools.map((tool) => tool.id)} />
            <KnowledgeReadsRow tools={run.tools} />
          </View>
        ) : run.kind === "search" ? (
          <ToolStepRow key={run.tools[0].id} tool={run.tools[0]} source={source} knowledge />
        ) : (
          <StepFold key={run.tools[0].id} tools={run.tools} source={source} />
        ),
      )}
    </>
  );
}

function StepFold({ tools, source }: { tools: RowTool[]; source: StepDetailSource }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  // What the agent showed the person is a card of its own, never one of the
  // run's steps (`ShownStepCards.tsx`).
  const cards = tools.filter((tool) => drawsAsCard(tool, source));
  const steps = cards.length ? tools.filter((tool) => !cards.includes(tool)) : tools;
  const settled = steps.filter((tool) => tool.status !== "running");
  const running = steps.filter((tool) => tool.status === "running");
  // A jump to a step that this fold hides opens it.
  const lit = useLitPlace();
  const holdsLit = lit !== null && settled.some((tool) => tool.id === lit);
  useEffect(() => {
    if (holdsLit) setOpen(true);
  }, [holdsLit]);
  const group = describeToolGroup(settled);
  const clauses = [group.head, ...group.rest].join(" · ");
  const lines = group.lines
    ? copy.phone.conversations.conversationParts.linesAddedRemoved(group.lines.added, group.lines.removed)
    : "";
  const summary = lines ? copy.phone.conversations.conversationParts.summaryWithLines(clauses, lines) : clauses;
  return (
    <View style={styles.steps}>
      {settled.length > 1 ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={group.failed ? copy.phone.conversations.conversationParts.failed(summary, group.failed) : summary}
            accessibilityState={{ expanded: open }}
            hitSlop={space.xs}
            onPress={() => setOpen(!open)}
            style={({ pressed }) => [styles.step, pressed ? styles.pressed : null]}
          >
            <ToolKindGlyph kind={group.kind} color={group.failed ? colors.toneError : colors.textSubtle} />
            <Text numberOfLines={1} style={styles.groupHead}>
              {group.head}
              {group.rest.length ? <Text style={styles.groupRest}> · {group.rest.join(" · ")}</Text> : null}
              {group.failed ? (
                <Text style={styles.errorInk}> · {copy.phone.conversations.conversationParts.failedCount(group.failed)}</Text>
              ) : null}
            </Text>
            {group.lines ? <LineCountPill counts={group.lines} label={lines} /> : null}
            <View style={styles.end}>
              <DisclosureGlyph open={open} color={colors.textDisabled} />
            </View>
          </Pressable>
          {open ? (
            <View style={styles.rail}>
              {settled.map((tool) => (
                <ToolStepRow key={tool.id} tool={tool} source={source} />
              ))}
            </View>
          ) : source.images ? (
            settled.map((tool) => {
              const picture = toolPicture(tool);
              return picture?.placement === "inline" && source.images ? (
                <ConversationPicture key={tool.id} images={source.images} picture={picture} toolUseId={tool.id} />
              ) : null;
            })
          ) : null}
        </>
      ) : (
        settled.map((tool) => <ToolStepRow key={tool.id} tool={tool} source={source} />)
      )}
      {source.images ? <StepPictures images={source.images} tools={settled} /> : null}
      {running.map((tool) => (
        <ToolStepRow key={tool.id} tool={tool} source={source} />
      ))}
      {cards.map((tool) => (
        <View key={tool.id}>
          <PlaceLight ids={[tool.id]} over />
          <ShownStepCard tool={tool} source={source} step={<ToolStepRow tool={tool} source={source} />} />
        </View>
      ))}
    </View>
  );
}

// Each is read whole from the chat's machine, over the phone's own connection.
const PICTURES_UNDER_A_RUN = 4;

/** What the agent looked at, small, under its run of steps, so that it is seen without opening a step. */
function StepPictures({ images, tools }: { images: ChatImages; tools: RowTool[] }) {
  const styles = useThemedStyles(createStyles);
  const pictures = picturesOfSteps(tools);
  if (!pictures.length) return null;
  return (
    <View style={styles.stepPictures}>
      {pictures.slice(0, PICTURES_UNDER_A_RUN).map(({ toolUseId, image, label }) => (
        <ConversationPicture key={`${toolUseId}:${image ?? ""}`} image={image} images={images} picture={{ label }} small toolUseId={toolUseId} />
      ))}
      {pictures.length > PICTURES_UNDER_A_RUN ? (
        <Text style={styles.morePictures}>+{pictures.length - PICTURES_UNDER_A_RUN}</Text>
      ) : null}
    </View>
  );
}

/**
 * The lines that a run's file edits added and removed, after its words: one
 * chip whose added half is green on a green wash and whose removed half is red
 * on a red wash, "−0" included, so the chips down a chat keep one shape. The
 * row's own name says the counts in words.
 */
function LineCountPill({ counts, label }: { counts: LineCounts; label: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessibilityLabel={label} style={styles.linePill}>
      <Text style={[styles.lineHalf, styles.lineAdded]}>+{counts.added}</Text>
      <Text style={[styles.lineHalf, styles.lineRemoved]}>−{counts.removed}</Text>
    </View>
  );
}

/**
 * What the model thought on its way to a reply, where in the turn it thought
 * it. Closed is its resting state, reasoning being how the answer was reached
 * rather than the answer: "Thinking" and the first line of it, quiet, or
 * "Thinking…" while it is still arriving. Open, it reads as Markdown in the
 * muted ink on the steps' rail, so its lists and code read as themselves
 * without competing with the reply. Closed, a delta costs its first line;
 * its Markdown is drawn only while it is open.
 */
export const ThinkingRow = memo(function ThinkingRow({
  text,
  live,
  onNotice,
}: {
  text: string;
  /** The model is thinking this now. */
  live: boolean;
  onNotice: (message: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const preview = useMemo(() => (open ? "" : reasoningPreview(text)), [open, text]);
  // Held, so an open thought is not parsed again for a new handler.
  const onLinkBlocked = useCallback(() => onNotice(copy.phone.conversations.conversationParts.linkCannotBeOpened), [onNotice]);
  const label = live ? copy.phone.conversations.conversationParts.thinkingNow : copy.phone.conversations.conversationParts.thinking;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={preview ? `${label} ${preview}` : label}
        accessibilityState={{ expanded: open }}
        hitSlop={space.xs}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.step, pressed ? styles.pressed : null]}
      >
        <ThoughtGlyph color={live ? colors.toneGood : colors.textSubtle} />
        <Text style={styles.groupHead}>{label}</Text>
        {preview ? (
          <Text numberOfLines={1} style={styles.thoughtPreview}>
            {preview}
          </Text>
        ) : null}
        <View style={styles.end}>
          <DisclosureGlyph open={open} color={colors.textDisabled} />
        </View>
      </Pressable>
      {open ? (
        <View style={[styles.rail, styles.thought]}>
          <MarkdownDocument body={text} variant="chat" tone="muted" onLinkBlocked={onLinkBlocked} />
        </View>
      ) : null}
    </View>
  );
});

/**
 * The newest thinking of a turn still working, out in the open where it
 * happened, as the desktop's Reasoning box (owner ruling 2026-11-20): an
 * agent's thinking often says what it is about to do, and its later words
 * assume the person read it. The steps after it come in below it. A labelled
 * box of its own, so it never reads as the reply, open until tapped shut; it
 * follows the newest words down unless the person has scrolled up to read.
 * Once a newer stretch begins, or the turn settles, it rests in its place as a
 * thinking row.
 */
export const ReasoningBox = memo(function ReasoningBox({
  texts,
  live,
  onNotice,
}: {
  texts: readonly string[];
  /** The model is thinking now, rather than running a step or writing. */
  live: boolean;
  onNotice: (message: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [open, setOpen] = useState(true);
  const scroll = useRef<ScrollView>(null);
  const atEnd = useRef(true);
  const onLinkBlocked = useCallback(() => onNotice(copy.phone.conversations.conversationParts.linkCannotBeOpened), [onNotice]);
  const label = copy.phone.conversations.conversationParts.reasoning;
  const preview = useMemo(() => (open ? "" : reasoningPreview(texts.at(-1) ?? "")), [open, texts]);
  return (
    <View style={styles.reasoningBox}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={preview ? `${label} ${preview}` : label}
        accessibilityState={{ expanded: open }}
        hitSlop={space.xs}
        onPress={() => {
          if (!open) atEnd.current = true;
          setOpen(!open);
        }}
        style={({ pressed }) => [styles.step, styles.reasoningHead, pressed ? styles.pressed : null]}
      >
        <ThoughtGlyph color={live ? colors.toneGood : colors.textSubtle} />
        <Text style={styles.groupHead}>{live ? `${label}\u2026` : label}</Text>
        {preview ? (
          <Text numberOfLines={1} style={styles.thoughtPreview}>
            {preview}
          </Text>
        ) : null}
        <View style={styles.end}>
          <DisclosureGlyph open={open} color={colors.textDisabled} />
        </View>
      </Pressable>
      {open ? (
        <ScrollView
          ref={scroll}
          nestedScrollEnabled
          style={styles.reasoningBody}
          contentContainerStyle={styles.reasoningContent}
          scrollEventThrottle={64}
          onScroll={({ nativeEvent }) => {
            const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
            atEnd.current = contentSize.height - contentOffset.y - layoutMeasurement.height <= 8;
          }}
          onContentSizeChange={() => {
            if (atEnd.current) scroll.current?.scrollToEnd({ animated: false });
          }}
        >
          {texts.map((text, index) => (
            <View key={index} style={index ? styles.reasoningNext : null}>
              <MarkdownDocument body={text} variant="chat" tone="muted" onLinkBlocked={onLinkBlocked} />
            </View>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
});

/**
 * A side question the person asked about the chat, kept by the desktop with
 * its answer: "Side question · Which file?" in the desktop marker's words and
 * glyph, the glyph in the warn tone as there, closed until tapped. Open, it is
 * the question whole and the answer the agent gave. It is never part of the
 * agent's conversation, so it reads as the chat's own furniture.
 */
export function SideQuestionRow({
  question,
  answer,
  truncated = false,
  onNotice,
  files,
  message,
}: {
  question: string;
  answer: string;
  truncated?: boolean;
  onNotice: (message: string) => void;
  files?: ReplyFiles | null;
  /** What tells its reply from the chat's others (`MarkdownDocument`). */
  message: string;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const onLinkBlocked = useCallback(() => onNotice(copy.phone.conversations.conversationParts.linkCannotBeOpened), [onNotice]);
  return (
    <View style={styles.steps}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copy.phone.conversations.conversationParts.sideQuestion(question)}
        accessibilityState={{ expanded: open }}
        hitSlop={space.xs}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.step, pressed ? styles.pressed : null]}
      >
        <SideQuestionGlyph color={colors.toneWarn} />
        <Text numberOfLines={1} style={styles.groupHead}>
          <Text style={styles.sideQuestionLabel}>{copy.phone.conversations.conversationParts.sideQuestion2}</Text> · {question}
        </Text>
        <View style={styles.end}>
          <DisclosureGlyph open={open} color={colors.textDisabled} />
        </View>
      </Pressable>
      {open ? (
        <View style={styles.rail}>
          <Text selectable style={styles.sideQuestion}>
            {question}
          </Text>
          <View style={styles.prose}>
            <MarkdownDocument body={answer} variant="chat" reply onLinkBlocked={onLinkBlocked} files={files} message={message} />
          </View>
          {truncated ? (
            <Text style={styles.thoughtPreview}>{copy.phone.conversations.conversationParts.answerTooLongToKeep}</Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Studio's news about an agent the chat launched (`agent-notice`), drawn as a
 * step, as the desktop draws it: the logo of the harness it runs on,
 * "Sub-agent Reviewer finished" and when, closed until tapped. Open, it is
 * the agent's reply as Markdown on the steps' rail. The words the chat's agent
 * was handed (which id, the reply quoted as untrusted output) are for that
 * agent, not the person.
 */
export function AgentNoticeRow({
  notice,
  at,
  onNotice,
  files,
  message,
}: {
  notice: ConversationAgentNotice;
  at: number;
  onNotice: (message: string) => void;
  files?: ReplyFiles | null;
  /** What tells its reply from the chat's others (`MarkdownDocument`). */
  message: string;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const onLinkBlocked = useCallback(() => onNotice(copy.phone.conversations.conversationParts.linkCannotBeOpened), [onNotice]);
  const title = agentNoticeTitle(notice);
  const reply = notice.reply?.trim() ?? "";
  const time = at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  const glyph = notice.cli ? (
    <CliLogo cli={notice.cli} size={iconSize.sm} />
  ) : (
    <ToolKindGlyph kind="subagent" color={colors.textSubtle} />
  );
  const head = (
    <>
      {glyph}
      <Text numberOfLines={1} style={styles.groupHead}>
        {title}
        {notice.kind === "failed" && notice.reason ? <Text style={styles.errorInk}> · {notice.reason}</Text> : null}
      </Text>
      <View style={[styles.end, styles.noticeEnd]}>
        {time ? <Text style={styles.noticeTime}>{time}</Text> : null}
        {reply ? <DisclosureGlyph open={open} color={colors.textDisabled} /> : null}
      </View>
    </>
  );
  return (
    <View style={styles.steps}>
      {reply ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.phone.conversations.conversationParts.itsReply(title)}
          accessibilityState={{ expanded: open }}
          hitSlop={space.xs}
          onPress={() => setOpen(!open)}
          style={({ pressed }) => [styles.step, pressed ? styles.pressed : null]}
        >
          {head}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={title} style={styles.step}>
          {head}
        </View>
      )}
      {open && reply ? (
        <View style={styles.rail}>
          {notice.replyTruncated ? (
            <Text style={styles.thoughtPreview}>{copy.phone.conversations.conversationParts.itsStartWasCutTo}</Text>
          ) : null}
          <View style={styles.prose}>
            <MarkdownDocument body={reply} variant="chat" reply onLinkBlocked={onLinkBlocked} files={files} message={message} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

function StatusText({ lane, now, style }: { lane: AgentLane; now: number; style?: object }) {
  const styles = useThemedStyles(createStyles);
  const tick = useSecondsClock(lane.status === "running");
  const status = laneStatus(lane, Math.max(now, tick));
  return (
    <Text
      numberOfLines={1}
      style={[
        styles.status,
        style,
        status.tone === "working" ? styles.statusWorking : status.tone === "failed" ? styles.errorInk : null,
      ]}
    >
      {status.text}
    </Text>
  );
}

/**
 * An agent in the transcript: its character, "Explore agent", how it is
 * doing, what it was sent to do, and what it is doing now while it runs.
 * Tapping opens its own thread.
 */
export function AgentLaneCard({
  lane,
  now,
  onOpen,
  cli,
}: {
  lane: AgentLane;
  now: number;
  onOpen?: () => void;
  /** The harness the chat runs on, whose agent this is: its logo is the lane's mark. */
  cli: string | null;
}) {
  const styles = useThemedStyles(createStyles);
  const detail = laneDetail(lane);
  return (
    <Pressable
      accessibilityRole={onOpen ? "button" : undefined}
      accessibilityLabel={`${laneLabel(lane)}, ${laneStatus(lane, now).text}${lane.task ? `, ${lane.task}` : ""}`}
      disabled={!onOpen}
      onPress={onOpen}
      style={({ pressed }) => [styles.lane, pressed ? styles.pressed : null]}
    >
      <CliLogo cli={cli} size={26} />
      <View style={styles.laneBody}>
        <View style={styles.laneTop}>
          <Text numberOfLines={1} style={styles.who}>
            {laneLabel(lane)}
          </Text>
          <StatusText lane={lane} now={now} />
        </View>
        {lane.task ? (
          <Text numberOfLines={1} style={styles.what}>
            {lane.task}
          </Text>
        ) : null}
        {lane.status === "running" && detail.text ? (
          <Text numberOfLines={1} style={styles.now}>
            {detail.text}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** An agent on the Agents screen: who, how it is doing, its task, and a detail line. */
export function AgentListRow({
  lane,
  now,
  onOpen,
  first,
  cli,
}: {
  lane: AgentLane;
  now: number;
  onOpen: () => void;
  first: boolean;
  cli: string | null;
}) {
  const styles = useThemedStyles(createStyles);
  const detail = laneDetail(lane);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${laneLabel(lane)}: ${lane.task || "agent"}, ${laneStatus(lane, now).text}`}
      onPress={onOpen}
      style={({ pressed }) => [styles.agentRow, first ? null : styles.agentRowRule, pressed ? styles.pressed : null]}
    >
      <View style={styles.agentGlyph}>
        <CliLogo cli={cli} size={26} />
      </View>
      <View style={styles.laneBody}>
        <View style={styles.laneTop}>
          <Text numberOfLines={1} style={styles.rowWho}>
            {laneLabel(lane)}
          </Text>
          <StatusText lane={lane} now={now} />
        </View>
        {lane.task ? <Text style={styles.rowWhat}>{lane.task}</Text> : null}
        {detail.text ? (
          <Text numberOfLines={1} style={[styles.now, detail.error ? styles.errorInk : null]}>
            {detail.text}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * `subagent.start` in the transcript: one row that says who was started and
 * opens it as a chat, in place of a tool call and its JSON, as the desktop's
 * row does. Where the desktop has not named the chat yet (or names none, an
 * older one), it opens the chat's Subagents list.
 */
export function SubagentStartRow({
  tool,
  chatCli,
  subagent,
  now,
  onOpen,
}: {
  tool: RowTool;
  chatCli: string | null;
  subagent: ConversationSubagent | undefined;
  now: number;
  onOpen?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { cli, words } = subagentStartFacts(tool, chatCli);
  const tick = useSecondsClock(!!subagent && !subagentEnded(subagent.status) && subagent.endedAt === undefined);
  const status = subagent ? chatSubagentStatus(subagent, Math.max(now, tick)) : null;
  return (
    <Pressable
      accessibilityRole={onOpen ? "button" : "text"}
      accessibilityLabel={[words, status?.text, onOpen ? copy.phone.conversations.conversationParts.openIt : null].filter(Boolean).join(". ")}
      disabled={!onOpen}
      onPress={onOpen}
      style={({ pressed }) => [styles.step, pressed ? styles.pressed : null]}
    >
      <CliLogo cli={cli} size={iconSize.sm} />
      <Text numberOfLines={1} style={styles.groupHead}>
        {words}
      </Text>
      {status ? (
        <Text
          numberOfLines={1}
          style={[
            styles.status,
            styles.statusKept,
            status.tone === "working"
              ? styles.statusWorking
              : status.tone === "waiting"
                ? styles.warnInk
                : status.tone === "failed"
                  ? styles.errorInk
                  : null,
          ]}
        >
          {status.text}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * A chat this one started (`subagent.start`) on a Subagents list: the logo of
 * the harness it runs on, its name, how it stands, and its task. Tapping opens
 * it as a chat of its own.
 */
export function SubagentChatRow({
  subagent,
  now,
  onOpen,
  first,
}: {
  subagent: ConversationSubagent;
  now: number;
  onOpen: () => void;
  first: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const tick = useSecondsClock(!subagentEnded(subagent.status) && subagent.endedAt === undefined);
  const status = chatSubagentStatus(subagent, Math.max(now, tick));
  const name = chatSubagentName(subagent);
  const task = subagent.task.trim() && subagent.task.trim() !== name ? subagent.task.trim() : "";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[name, status.text, subagent.readOnly ? copy.phone.conversations.conversationParts.readOnly : null, task || null]
        .filter(Boolean)
        .join(", ")}
      onPress={onOpen}
      style={({ pressed }) => [styles.agentRow, first ? null : styles.agentRowRule, pressed ? styles.pressed : null]}
    >
      <View style={styles.agentGlyph}>
        <CliLogo cli={cliForChatProvider(subagent.providerId)} size={26} />
      </View>
      <View style={styles.laneBody}>
        <View style={styles.laneTop}>
          <Text numberOfLines={1} style={styles.rowWho}>
            {name}
          </Text>
          <Text
            numberOfLines={1}
            style={[
              styles.status,
              styles.statusKept,
              status.tone === "working"
                ? styles.statusWorking
                : status.tone === "waiting"
                  ? styles.warnInk
                  : status.tone === "failed"
                    ? styles.errorInk
                    : null,
            ]}
          >
            {status.text}
          </Text>
        </View>
        {task ? (
          <Text numberOfLines={2} style={styles.rowWhat}>
            {task}
          </Text>
        ) : null}
        {subagent.readOnly || subagent.error ? (
          <Text numberOfLines={1} style={[styles.now, subagent.error ? styles.errorInk : null]}>
            {[subagent.readOnly ? copy.phone.conversations.conversationParts.readOnly : null, subagent.error ?? null].filter(Boolean).join(" · ")}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    pressed: { opacity: 0.6 },
    steps: { gap: 0 },
    step: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      minHeight: 32,
    },
    stepLabel: { ...typography.body, fontSize: 14, color: colors.textDefault },
    stepLabelLive: { color: colors.textPrimary },
    knowledgeLabel: { flexShrink: 1, color: colors.textMuted },
    stepPath: {
      flexShrink: 1,
      fontFamily: monoFontFamily,
      fontSize: 12.5,
      color: colors.textSubtle,
    },
    stepEnd: { ...typography.meta, marginLeft: "auto", paddingLeft: space.sm, color: colors.textDisabled },
    groupHead: { ...typography.body, fontSize: 14, color: colors.textMuted, flexShrink: 1 },
    // A failed turn: the desktop card's bordered box, its words neutral.
    failedCard: {
      gap: space.xs,
      padding: space.md,
      ...raisedCard(theme),
    },
    failedTitle: { ...typography.body, fontWeight: fontWeight.medium, color: colors.textPrimary },
    failedSentence: { ...typography.body, color: colors.textMuted },
    failedDetail: { ...typography.meta, fontFamily: monoFontFamily, color: colors.textSubtle },
    // A sign-in in place of a failure: the button alone, with no box around it.
    signInCard: { gap: space.xs },
    signInRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
    signInCode: {
      ...typography.body,
      flexGrow: 1,
      minWidth: 180,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs,
      ...raisedControl(theme),
      borderRadius: radius.control,
      color: colors.textPrimary,
    },
    signInShownCode: { ...typography.body, fontFamily: monoFontFamily, color: colors.textPrimary },
    groupRest: { color: colors.textSubtle },
    sideQuestionLabel: { color: colors.textDefault, fontWeight: fontWeight.medium },
    sideQuestion: { ...typography.body, fontSize: 14, color: colors.textPrimary, paddingTop: space.xs },
    end: { marginLeft: "auto", paddingLeft: space.sm },
    linePill: { flexDirection: "row", flexShrink: 0, marginLeft: space.sm, borderRadius: radius.chip, overflow: "hidden" },
    lineHalf: {
      ...typography.micro,
      fontFamily: monoFontFamily,
      fontVariant: ["tabular-nums"],
      paddingHorizontal: space.xs,
      paddingVertical: space["3xs"],
    },
    lineAdded: { color: colors.toneGood, backgroundColor: colors.toneGoodSoft },
    lineRemoved: { color: colors.toneError, backgroundColor: colors.toneErrorSoft },
    stepPictures: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm, paddingVertical: space.xs },
    morePictures: { ...typography.meta, color: colors.textSubtle },
    rail: {
      marginLeft: space.xs,
      paddingLeft: space.md,
      borderLeftWidth: 1,
      borderLeftColor: colors.borderSubtle,
    },
    errorInk: { color: colors.toneError },
    warnInk: { color: colors.toneWarn },
    prose: { paddingVertical: space.xs },
    thoughtPreview: { ...typography.body, fontSize: 14, color: colors.textSubtle, flexShrink: 1 },
    thought: { paddingTop: space["2xs"] },
    reasoningBox: {
      marginVertical: space.xs,
      ...raisedCard(theme),
    },
    reasoningHead: { paddingHorizontal: space.sm },
    reasoningBody: { maxHeight: 240, borderTopWidth: 1, borderTopColor: colors.borderSubtle },
    reasoningContent: { paddingHorizontal: space.md, paddingVertical: space.sm },
    reasoningNext: {
      marginTop: space.sm,
      paddingTop: space.sm,
      borderTopWidth: 1,
      borderTopColor: colors.borderSubtle,
    },
    noticeEnd: { flexDirection: "row", alignItems: "center", gap: space.xs },
    noticeTime: { ...typography.meta, color: colors.textSubtle },
    lane: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      paddingVertical: space.md,
      paddingHorizontal: space.lg,
      ...raisedCard(theme),
    },
    laneBody: { flex: 1, minWidth: 0, gap: space["3xs"] },
    laneTop: { flexDirection: "row", alignItems: "center", gap: space.sm },
    who: {
      ...typography.body,
      fontSize: 14,
      fontWeight: fontWeight.emphasis,
      color: colors.textPrimary,
      flexShrink: 1,
    },
    status: {
      ...typography.meta,
      fontSize: 12.5,
      marginLeft: "auto",
      color: colors.textSubtle,
      fontVariant: ["tabular-nums"],
    },
    statusWorking: { color: colors.toneGood, fontWeight: fontWeight.medium },
    // A subagent's status is never cut for its name: the name gives way.
    statusKept: { flexShrink: 0 },
    what: { ...typography.meta, fontSize: 13.5, color: colors.textMuted },
    now: { ...typography.meta, fontSize: 12.5, color: colors.textSubtle },
    agentRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: space.lg,
      padding: space.lg,
    },
    agentRowRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
    agentGlyph: { width: iconSize.lg + space.sm, paddingTop: space["3xs"] },
    rowWho: { ...typography.body, fontWeight: fontWeight.emphasis, color: colors.textPrimary, flexShrink: 1 },
    rowWhat: { ...typography.body, fontSize: 14, color: colors.textDefault },
  });
};

/**
 * A turn that failed, as the desktop's card says it: what went wrong as a
 * title, one sentence of what to do, and the provider's own words folded under
 * Details for a bug report. The actions are the desktop's to carry out; the
 * sentence names them.
 */
export const FailedTurnCard = memo(function FailedTurnCard({
  title,
  sentence,
  detail,
  signIn,
}: {
  title: string;
  sentence: string;
  detail?: string;
  /** The agent's own sign-in, shown in place of the title and the sentence, for an agent that is not signed in. */
  signIn?: PhoneChatSignIn;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const words = copy.phone.conversations.conversationParts;
  return (
    <View accessibilityRole="alert" style={signIn ? styles.signInCard : styles.failedCard}>
      {signIn ? (
        <ChatSignIn signIn={signIn} />
      ) : (
        <>
          <Text style={styles.failedTitle}>{title}</Text>
          <Text style={styles.failedSentence}>{sentence}</Text>
        </>
      )}
      {detail ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={words.failureDetailsOf(title)}
            accessibilityState={{ expanded: open }}
            hitSlop={space.xs}
            onPress={() => setOpen(!open)}
            style={({ pressed }) => [styles.step, pressed ? styles.pressed : null]}
          >
            <Text style={styles.groupHead}>{words.failureDetails}</Text>
            <View style={styles.end}>
              <DisclosureGlyph open={open} color={colors.textDisabled} />
            </View>
          </Pressable>
          {open ? (
            <Text selectable style={styles.failedDetail}>
              {detail}
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
});

/**
 * One chat's sign-in, on the machine that runs the chat: what it signs in to
 * ("Claude Code"), its calls there, and what happens once it has finished.
 */
export type PhoneChatSignIn = {
  name: string;
  start(): Promise<StudioSignInStarted>;
  paste(id: string, code: string): Promise<boolean>;
  wait(id: string): Promise<StudioSignInDone>;
  cancel(id: string): Promise<void>;
  onSignedIn(): void;
};

type SignInStep =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "waiting"; id: string; url: string; code: string | null; paste: boolean }
  | { kind: "failed"; message: string };

/**
 * A chat whose agent is not signed in shows one button in place of the
 * failure: "Sign in to Claude Code". The sign-in runs on the machine that
 * runs the chat, and its page opens in the phone's browser. While it waits,
 * the button gives way to the code to type on that page, or to a box for the
 * code that the page gives back. Once it has finished, the message that
 * failed goes again.
 */
export function ChatSignIn({ signIn }: { signIn: PhoneChatSignIn }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [step, setStep] = useState<SignInStep>({ kind: "idle" });
  const [code, setCode] = useState("");
  const words = copy.phone.conversations.conversationParts;
  const openPage = (url: string) => void Linking.openURL(url).catch(() => undefined);
  const failed = (error: unknown) =>
    setStep({ kind: "failed", message: error instanceof Error ? error.message : String(error) });

  const start = async () => {
    setStep({ kind: "starting" });
    try {
      const started = await signIn.start();
      if (!started.ok) return setStep({ kind: "failed", message: started.message });
      setStep({ kind: "waiting", id: started.id, url: started.url, code: started.code, paste: started.paste });
      openPage(started.url);
      const done = await signIn.wait(started.id);
      if (!done.ok) return setStep({ kind: "failed", message: done.message });
      setStep({ kind: "idle" });
      signIn.onSignedIn();
    } catch (error) {
      failed(error);
    }
  };

  const sendCode = (id: string) => {
    const typed = code.trim();
    if (!typed) return;
    signIn.paste(id, typed).then((taken) => {
      if (taken) return;
      void signIn.cancel(id).catch(() => undefined);
      setStep({ kind: "failed", message: words.thatCodeWasNotTaken });
    }, failed);
  };

  if (step.kind === "waiting")
    return (
      <View style={styles.signInRow}>
        <PrimaryButton variant="secondary" label={words.openThePage} onPress={() => openPage(step.url)} />
        {step.paste ? (
          <TextInput
            accessibilityLabel={words.pasteTheCodeFromThePage}
            placeholder={words.pasteTheCodeFromThePage}
            placeholderTextColor={colors.textSubtle}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="send"
            value={code}
            onChangeText={setCode}
            onSubmitEditing={() => sendCode(step.id)}
            style={styles.signInCode}
          />
        ) : step.code ? (
          <Text selectable style={styles.signInShownCode}>
            {step.code}
          </Text>
        ) : null}
        {step.paste ? (
          <PrimaryButton
            variant="secondary"
            label={words.signIn}
            disabled={!code.trim()}
            onPress={() => sendCode(step.id)}
          />
        ) : null}
      </View>
    );
  return (
    <>
      {step.kind === "failed" ? <Text style={styles.failedSentence}>{step.message}</Text> : null}
      <View style={styles.signInRow}>
        <PrimaryButton
          variant="secondary"
          label={words.signInTo(signIn.name)}
          disabled={step.kind === "starting"}
          onPress={() => void start()}
        />
      </View>
    </>
  );
}
