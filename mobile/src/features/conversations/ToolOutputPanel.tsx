import { memo, useMemo, useState, type ReactNode } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View, type TextStyle } from "react-native";

import { CopyButton } from "../../components/CopyButton";
import { sayWhereItGoes, SiteMark } from "../../components/document/SiteMark";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { monoFontFamily } from "../../theme/fonts";
import { fontWeight, radius, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import { displayText } from "../diff/unifiedDiff";
import {
  ansiLines,
  clipLines,
  EXPANDED_LINES,
  numberedLines,
  PREVIEW_LINES,
  showAllLabel,
  stripAnsi,
  styleAt,
  toolOutputView,
  type AnsiTone,
  type EditView,
  type ToolDetail,
  type ToolSummary,
} from "./toolOutput";
import { copy as appCopy } from "../../../../src/shared/copy";

// An opened tool step, drawn the way its kind reads (`toolOutput.ts` decides
// what each shows): a command on the terminal's ground, the inset a command's
// output stands on, with its exit status on its own line; a read's text with
// its line numbers in the gutter's ink; an edit as a diff; a search's lines; a
// fetch's text. Every long output shows a slice and "Show all", and Copy
// always copies the whole of it, escapes removed.

/** Where the step's detail stands: what the note under the panel says. */
export type ToolDetailState =
  | { kind: "ready" }
  | { kind: "running" }
  | { kind: "loading" }
  | { kind: "offline" }
  | { kind: "failed"; message: string };

export const ToolOutputPanel = memo(function ToolOutputPanel({
  tool,
  detail,
  state,
}: {
  tool: ToolSummary;
  detail: ToolDetail | null;
  state: ToolDetailState;
}) {
  const styles = useThemedStyles(createStyles);
  const { view, clipped } = useMemo(() => toolOutputView(tool, detail), [tool, detail]);
  const note =
    state.kind === "running"
      ? appCopy.phone.conversations.toolOutputPanel.showingTheOutputAsIt
      : state.kind === "failed"
        ? appCopy.phone.conversations.toolOutputPanel.couldNotLoadTheFullOutput(state.message)
        : state.kind === "offline" && !detail
          ? appCopy.phone.conversations.toolOutputPanel.theFullOutputLoadsWhen
          : clipped
            ? appCopy.phone.conversations.toolOutputPanel.theDesktopKeptTheStart
            : "";
  let body: ReactNode;
  switch (view.kind) {
    case "command":
      body = (
        <View style={styles.terminal}>
          <View style={styles.commandRow}>
            <Text style={[styles.mono, styles.prompt]}>$</Text>
            <Text selectable numberOfLines={8} style={[styles.mono, styles.command]}>
              {view.command || appCopy.phone.conversations.toolOutputPanel.command}
            </Text>
            {view.command ? <CopyButton label={appCopy.phone.conversations.toolOutputPanel.copyCommand} text={view.command} /> : null}
          </View>
          {view.output ? (
            <View style={styles.terminalOutput}>
              <OutputBlock output={view.output} mode="tail" ansi copyLabel={appCopy.phone.conversations.toolOutputPanel.copyOutput} />
            </View>
          ) : null}
          <Text style={[styles.status, view.failed ? styles.errorInk : view.running ? styles.liveInk : null]}>
            {view.running
              ? appCopy.phone.conversations.toolOutputPanel.running
              : view.exitCode !== undefined
                ? appCopy.phone.conversations.toolOutputPanel.exit(view.exitCode)
                : view.failed
                  ? appCopy.phone.conversations.toolOutputPanel.failed
                  : view.output
                    ? appCopy.phone.conversations.toolOutputPanel.done
                    : appCopy.phone.conversations.toolOutputPanel.donePrintedNothing}
          </Text>
        </View>
      );
      break;
    case "read":
      body = view.failed ? (
        <Panel heading={view.path} copy={view.output}>
          <Text selectable style={[styles.prose, styles.errorInk]}>
            {view.output || appCopy.phone.conversations.toolOutputPanel.theFileCouldNotBe}
          </Text>
        </Panel>
      ) : (
        <Panel heading={view.path} copy={view.output}>
          {view.output ? <ReadBlock output={view.output} /> : <Text style={styles.empty}>{appCopy.phone.conversations.toolOutputPanel.theFileIsEmpty}</Text>}
        </Panel>
      );
      break;
    case "edit":
      body = view.edits.length ? (
        <>
          {view.edits.map((edit, index) => (
            <EditBlock key={`${edit.path}:${index}`} edit={edit} subject={view.path} />
          ))}
          {view.failed && view.output ? (
            <Text selectable style={[styles.prose, styles.errorInk]}>
              {view.output}
            </Text>
          ) : null}
        </>
      ) : (
        <Panel heading={view.path} copy={view.output}>
          {view.output ? (
            <OutputBlock output={view.output} mode="head" />
          ) : (
            <Text style={styles.empty}>{appCopy.phone.conversations.toolOutputPanel.theStepRecordedNoChange}</Text>
          )}
        </Panel>
      );
      break;
    case "matches":
      body = (
        <Panel heading={view.heading} copy={view.output}>
          {view.output.trim() ? <OutputBlock output={view.output} mode="head" counted /> : <Text style={styles.empty}>{view.empty}</Text>}
        </Panel>
      );
      break;
    case "web":
      body = (
        <Panel heading={view.heading} copy={view.output}>
          {view.found ? (
            <>
              {view.found.links.map((page) => (
                <FoundPage key={page.url} {...page} />
              ))}
              {view.found.text ? <OutputBlock output={view.found.text} mode="head" prose /> : null}
            </>
          ) : view.output.trim() ? <OutputBlock output={view.output} mode="head" prose /> : <Text style={styles.empty}>{appCopy.phone.conversations.toolOutputPanel.nothingCameBack}</Text>}
        </Panel>
      );
      break;
    case "todo":
      body = (
        <Panel>
          {view.items.map((item, index) => (
            <View key={index} style={styles.todo}>
              <Text style={[styles.todoMark, item.status === "completed" ? styles.goodInk : item.status === "in_progress" ? styles.liveInk : null]}>
                {item.status === "completed" ? "✓" : item.status === "in_progress" ? "▸" : "○"}
              </Text>
              <Text style={[styles.prose, item.status === "completed" ? styles.done : null]}>{item.text}</Text>
            </View>
          ))}
        </Panel>
      );
      break;
    case "note":
      body = <Text style={styles.empty}>{view.text}</Text>;
      break;
    default:
      body = (
        <Panel copy={view.output || view.call}>
          {view.call ? (
            <Text selectable numberOfLines={6} style={[styles.mono, styles.call]}>
              {view.call}
            </Text>
          ) : null}
          {view.output ? <OutputBlock output={view.output} mode="head" /> : null}
          {!view.call && !view.output ? <Text style={styles.empty}>{appCopy.phone.conversations.toolOutputPanel.nothingToShow}</Text> : null}
        </Panel>
      );
  }
  return (
    <View style={styles.wrap}>
      {body}
      {note ? (
        <Text accessibilityLiveRegion="polite" style={[styles.note, state.kind === "failed" ? styles.errorInk : null]}>
          {note}
        </Text>
      ) : null}
    </View>
  );
});

/** A page that a web search found, by its title. Holding it says where it goes. */
function FoundPage({ title, url }: { title: string; url: string }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const open = () => void Linking.openURL(url).catch(() => undefined);
  return (
    <Text accessibilityRole="link" numberOfLines={2} onLongPress={sayWhereItGoes(url, open)} onPress={open} style={[styles.prose, styles.page]}>
      <SiteMark href={url} color={colors.textPrimary} />
      <Text style={styles.pageTitle}>{title}</Text>
    </Text>
  );
}

/** A contained panel: an optional heading in mono with Copy at its end, then what the step produced. */
function Panel({ heading, copy, children }: { heading?: string; copy?: string; children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  const copyable = copy ? stripAnsi(copy) : "";
  return (
    <View style={styles.panel}>
      {heading || copyable ? (
        <View style={styles.panelHead}>
          <Text numberOfLines={2} selectable style={[styles.mono, styles.heading]}>
            {heading}
          </Text>
          {copyable ? <CopyButton label={appCopy.phone.conversations.toolOutputPanel.copyOutput} text={() => copyable} /> : null}
        </View>
      ) : null}
      {children}
    </View>
  );
}

/**
 * A long output's slice, and the way to the rest. A command shows its last
 * lines, since its end is how it went, with how many came before; anything
 * else its first, with how many follow. Show all draws up to
 * `EXPANDED_LINES`. Terminal colours are read only in the slice drawn, from
 * the colour in force where it starts.
 */
const OutputBlock = memo(function OutputBlock({
  output,
  mode,
  ansi = false,
  prose = false,
  counted = false,
  copyLabel,
}: {
  output: string;
  mode: "head" | "tail";
  ansi?: boolean;
  /** Text to read rather than terminal text: the body face. */
  prose?: boolean;
  /** Say how many lines there are: a search's or a listing's matches. */
  counted?: boolean;
  /** Copy beside the block, when nothing above it offers one. */
  copyLabel?: string;
}) {
  const styles = useThemedStyles(createStyles);
  const [all, setAll] = useState(false);
  const clip = useMemo(() => clipLines(output, mode, all ? EXPANDED_LINES : PREVIEW_LINES), [output, mode, all]);
  const lines = useMemo(
    () => (ansi ? ansiLines(clip.text, styleAt(output, clip.offset)) : null),
    [ansi, clip, output],
  );
  const toggle =
    clip.hidden > 0 || all ? (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: all }}
        hitSlop={space.sm}
        onPress={() => setAll(!all)}
        style={({ pressed }) => [styles.toggle, pressed ? styles.pressed : null]}
      >
        <Text style={styles.toggleText}>{all ? appCopy.phone.conversations.toolOutputPanel.showLess : showAllLabel(clip)}</Text>
      </Pressable>
    ) : null;
  const hiddenLine =
    clip.hidden > 0 ? (
      <Text style={styles.hidden}>
        {mode === "tail"
          ? appCopy.phone.conversations.toolOutputPanel.earlierLines(clip.hidden)
          : appCopy.phone.conversations.toolOutputPanel.moreLines(clip.hidden)}
      </Text>
    ) : null;
  // One line above the text holds what is worth saying there (the count, or
  // how many earlier lines a command's tail leaves out) with Copy at its end,
  // rather than Copy taking a line of its own.
  const lead = counted ? (
    <Text style={styles.count}>
      {appCopy.phone.conversations.toolOutputPanel.lineCount(clip.total)}
    </Text>
  ) : mode === "tail" ? (
    hiddenLine
  ) : null;
  return (
    <View>
      {copyLabel ? (
        <View style={styles.blockHead}>
          {lead ?? <View />}
          <CopyButton label={copyLabel} text={() => stripAnsi(output)} />
        </View>
      ) : (
        lead
      )}
      {counted && mode === "tail" ? hiddenLine : null}
      <Text selectable style={prose ? styles.prose : [styles.mono, styles.output]}>
        {lines
          ? lines.map((line, index) => (
              <Text key={index}>
                {line.map((span, at) =>
                  span.tone || span.bold ? (
                    <Text key={at} style={[span.tone ? styles[TONE_STYLE[span.tone]] : null, span.bold ? styles.bold : null]}>
                      {span.text}
                    </Text>
                  ) : (
                    span.text
                  ),
                )}
                {index < lines.length - 1 ? "\n" : null}
              </Text>
            ))
          : stripAnsi(clip.text)}
      </Text>
      {mode === "head" ? hiddenLine : null}
      {toggle}
    </View>
  );
});

const TONE_STYLE: Record<AnsiTone, "ansiRed" | "ansiGreen" | "ansiYellow" | "ansiBlue" | "ansiCyan" | "ansiMuted"> = {
  red: "ansiRed",
  green: "ansiGreen",
  yellow: "ansiYellow",
  blue: "ansiBlue",
  magenta: "ansiBlue",
  cyan: "ansiCyan",
  muted: "ansiMuted",
};

/** A read's text, line numbers in the gutter's ink, unwrapped and scrolled sideways as code is. */
const ReadBlock = memo(function ReadBlock({ output }: { output: string }) {
  const styles = useThemedStyles(createStyles);
  const [all, setAll] = useState(false);
  const clip = useMemo(() => clipLines(output, "head", all ? EXPANDED_LINES : PREVIEW_LINES), [output, all]);
  const lines = useMemo(() => numberedLines(clip.text), [clip.text]);
  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Text selectable style={[styles.mono, styles.output]}>
          {lines.map((line, index) => (
            <Text key={index}>
              {line.no ? <Text style={styles.gutter}>{line.no.padStart(4)}  </Text> : null}
              {displayText(line.text)}
              {index < lines.length - 1 ? "\n" : null}
            </Text>
          ))}
        </Text>
      </ScrollView>
      {clip.hidden > 0 ? (
        <Text style={styles.hidden}>
          {appCopy.phone.conversations.toolOutputPanel.moreLines(clip.hidden)}
        </Text>
      ) : null}
      {clip.hidden > 0 || all ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: all }}
          hitSlop={space.sm}
          onPress={() => setAll(!all)}
          style={({ pressed }) => [styles.toggle, pressed ? styles.pressed : null]}
        >
          <Text style={styles.toggleText}>{all ? appCopy.phone.conversations.toolOutputPanel.showLess : showAllLabel(clip)}</Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const EDIT_PREVIEW_ROWS = 16;
const SIGN = { add: "+", del: "−", ctx: " " } as const;

/**
 * One file's change: its name when the row does not already say it, the
 * lines in and out, then the change as diff rows, the ones it added on the
 * good tone's wash and the ones it removed on the error's.
 */
const EditBlock = memo(function EditBlock({ edit, subject }: { edit: EditView; subject: string }) {
  const styles = useThemedStyles(createStyles);
  const [all, setAll] = useState(false);
  const rows = all ? edit.rows : edit.rows.slice(0, EDIT_PREVIEW_ROWS);
  const name = edit.path && edit.path !== subject ? edit.path : "";
  const summary = [
    edit.newFile ? appCopy.phone.conversations.toolOutputPanel.newFile : edit.contentsOnly ? appCopy.phone.conversations.toolOutputPanel.wholeFileWritten : "",
    edit.added ? `+${edit.added}` : "",
    edit.removed ? `−${edit.removed}` : "",
  ].filter(Boolean);
  return (
    <View style={styles.panel}>
      {name || summary.length ? (
        <View style={styles.panelHead}>
          <Text numberOfLines={1} style={[styles.mono, styles.heading]}>
            {name}
          </Text>
          <Text style={styles.count}>
            {summary.map((part, index) => (
              <Text
                key={part}
                style={part.startsWith("+") ? styles.goodInk : part.startsWith("−") ? styles.errorInk : null}
              >
                {index ? "  " : ""}
                {part}
              </Text>
            ))}
          </Text>
        </View>
      ) : null}
      <View>
        {rows.map((row, index) =>
          row.kind === "gap" ? (
            <Text key={index} style={[styles.mono, styles.gap]}>
              {row.text}
            </Text>
          ) : (
            <View key={index} style={[styles.diffRow, row.kind === "add" ? styles.added : row.kind === "del" ? styles.removed : null]}>
              <Text style={[styles.mono, styles.sign, row.kind === "add" ? styles.goodInk : row.kind === "del" ? styles.errorInk : null]}>
                {SIGN[row.kind]}
              </Text>
              <Text selectable style={[styles.mono, styles.diffText]}>
                {displayText(row.text) || " "}
              </Text>
            </View>
          ),
        )}
      </View>
      {edit.rows.length > EDIT_PREVIEW_ROWS ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: all }}
          hitSlop={space.sm}
          onPress={() => setAll(!all)}
          style={({ pressed }) => [styles.toggle, pressed ? styles.pressed : null]}
        >
          <Text style={styles.toggleText}>{all ? appCopy.phone.conversations.toolOutputPanel.showLess : appCopy.phone.conversations.toolOutputPanel.showAllLines(edit.rows.length)}</Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const CODE_SIZE = 12;
const CODE_LINE = 17;

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    wrap: { gap: space.xs, marginTop: space["2xs"], marginBottom: space.sm },
    pressed: { opacity: 0.6 },
    mono: { fontFamily: monoFontFamily, fontSize: CODE_SIZE, lineHeight: CODE_LINE },
    // A command and its output stand on one raised card.
    terminal: {
      ...raisedControl(theme),
      borderRadius: radius.overlay,
      overflow: "hidden",
    },
    commandRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: space.sm,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
    },
    prompt: { color: colors.textSubtle },
    command: { flex: 1, color: colors.textPrimary },
    terminalOutput: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderSubtle,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
    },
    status: {
      ...typography.meta,
      fontSize: 12,
      fontVariant: ["tabular-nums"],
      color: colors.textSubtle,
      paddingHorizontal: space.md,
      paddingBottom: space.sm,
    },
    output: { color: colors.textDefault },
    panel: {
      ...raisedControl(theme),
      borderRadius: radius.overlay,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      gap: space.xs,
      overflow: "hidden",
    },
    panelHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
    heading: { flex: 1, color: colors.textMuted },
    blockHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    count: { ...typography.meta, fontSize: 12, color: colors.textSubtle, fontVariant: ["tabular-nums"] },
    call: { color: colors.textSubtle },
    prose: { ...typography.body, fontSize: 14, color: colors.textDefault },
    page: { paddingVertical: space.xs },
    pageTitle: { color: colors.textPrimary, textDecorationLine: "underline" },
    empty: { ...typography.meta, color: colors.textMuted },
    hidden: { ...typography.meta, fontSize: 12, color: colors.textSubtle, paddingVertical: space["3xs"] },
    toggle: { alignSelf: "flex-start", paddingVertical: space["2xs"] },
    toggleText: { ...typography.meta, fontWeight: fontWeight.emphasis, color: colors.textPrimary },
    note: { ...typography.meta, fontSize: 12, color: colors.textSubtle },
    gutter: { color: colors.textDisabled },
    errorInk: { color: colors.toneError },
    goodInk: { color: colors.toneGood },
    liveInk: { color: colors.toneGood },
    bold: { fontWeight: fontWeight.emphasis } as TextStyle,
    ansiRed: { color: colors.toneError },
    ansiGreen: { color: colors.toneGood },
    ansiYellow: { color: colors.toneWarn },
    ansiBlue: { color: colors.toneMerged },
    ansiCyan: { color: colors.toneAccent },
    ansiMuted: { color: colors.textSubtle },
    todo: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
    todoMark: { ...typography.body, fontSize: 14, width: space.lg, color: colors.textSubtle },
    done: { color: colors.textSubtle, textDecorationLine: "line-through" },
    diffRow: { flexDirection: "row", alignItems: "flex-start" },
    added: { backgroundColor: colors.toneGoodSoft },
    removed: { backgroundColor: colors.toneErrorSoft },
    sign: { width: space.lg, textAlign: "center", color: colors.textSubtle },
    diffText: { flex: 1, color: colors.textDefault },
    gap: { color: colors.textSubtle, paddingVertical: space["3xs"] },
  });
};
