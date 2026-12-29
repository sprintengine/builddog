import { createContext, useCallback, useContext, useMemo, useRef, type ReactNode } from "react";
import { Linking, ScrollView, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import * as markdownLibrary from "react-native-markdown-display";
import Markdown, { AstRenderer, MarkdownIt, renderRules, type ASTNode, type RenderRules } from "react-native-markdown-display";

import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { locateQuote } from "../../../../src/shared/chat-quotes";
import { markedLine, monoFontFamily } from "../../theme/fonts";
import { radius, space, type Theme, fontWeight } from "../../theme/tokens";
import { linkOnlyWholeAddresses, markdownRuns, MARKDOWN_OPTIONS, type LinkFindingParser } from "./markdownRuns";
import { markdownParts, type MarkdownPart } from "./markdownParts";
import { ReplyContext, ReplyFence, ReplyMathBlock } from "./rich/ReplyBlocks";
import { ReplyFold, OpenFoldsContext } from "./rich/ReplyFold";
import { installReplyTags, type FoldingMarkdownIt } from "./rich/replyFolds";
import { installReplyMarkup, type ReplyMarkdownIt } from "./rich/replyMarkup";
import { installMarkdownMarks, type CoreMarkdownIt } from "./markdownMarks";
import { ReplyFilesContext, type ReplyFiles } from "./replyFiles";
import { ArtifactLinkText } from "../../features/conversations/ArtifactLinkText";
import { ChatLinkText } from "../../features/conversations/ChatLinkText";
import { parseArtifactLink, parseChatLink } from "../../../../packages/studio-protocol/src/chat-link";
import { sayWhereItGoes, SiteMark } from "./SiteMark";
import { SourceBlock } from "./SourceBlock";
import { AlertGlyph, CheckIcon, iconSize } from "../glyphs";
import type { MarkdownAlertKind } from "../../../../src/shared/conversation/markdownAlerts";
import { computeColumnWidths } from "./tableLayout";
import { copy } from "../../../../src/shared/copy";

interface MarkdownDocumentProps {
  body: string;
  /** Called with the href when a tap is refused because the scheme is not openable. */
  onLinkBlocked: (url: string) => void;
  /**
   * `chat` sets an assistant's reply at the desktop chat's scale: a roomier
   * body, headings told apart by weight rather than size, inline code as a
   * neutral pill, and each fence as a well headed by its language.
   */
  variant?: "document" | "chat";
  /**
   * An agent's reply, and only that: its ```mermaid fences draw as diagrams
   * and its display math is typeset (`rich/replyMarkup.ts`). A person's own
   * message, a plan and a document read as Markdown alone.
   */
  reply?: boolean;
  /** The reply is still arriving: a block draws only once nothing more can change it. */
  streaming?: boolean;
  /**
   * `muted` sets a chat's Markdown in the muted ink: an aside beside a reply,
   * such as the model's thinking, rather than the reply itself.
   */
  tone?: "default" | "muted";
  /** Passages quotes mark in this reply, lit where they are drawn. Only a chat's variant draws them. */
  marks?: readonly QuoteMark[];
  /**
   * Takes an openable link instead of the system: an extension's panel asks
   * the person before a web address opens.
   */
  onLinkPress?: (url: string) => void;
  /** Opens the files that a reply links to, and draws the pictures that it names. */
  files?: ReplyFiles | null;
  /** What tells the reply that `files` is for from the chat's others, the same each time that the reply is drawn. */
  message?: string;
}

// Stable instance: the library's default is constructed inside a default
// parameter, so it re-parses the whole document on every render. Its options
// are `MARKDOWN_OPTIONS`; HTML is not rendered into the native tree.
const markdownParser = linkOnlyWholeAddresses(MarkdownIt(MARKDOWN_OPTIONS) as unknown as LinkFindingParser) as unknown as ReturnType<typeof MarkdownIt>;
// An agent's reply: the same, and its display math, inline math and each
// fence's completeness besides.
const replyParser = linkOnlyWholeAddresses(MarkdownIt(MARKDOWN_OPTIONS) as unknown as LinkFindingParser) as unknown as ReturnType<typeof MarkdownIt>;
installReplyMarkup(replyParser as unknown as ReplyMarkdownIt);
installReplyTags(replyParser as unknown as FoldingMarkdownIt);
for (const parser of [markdownParser, replyParser]) installMarkdownMarks(parser as unknown as CoreMarkdownIt);
// A reply may name a file by its `file:` address. It is only ever read from the chat's machine (`ReplyFiles`).
const webLinks = replyParser.validateLink;
replyParser.validateLink = (url: string) => /^file:/iu.test(url.trim()) || webLinks(url);

const openableSchemes = /^(https?|mailto):/i;

/** A reply's Markdown cut into the parts that a comment can be put on, by the parser that draws them. */
export const replyMarkdownParts = (body: string): MarkdownPart[] => markdownParts(body, replyParser);

// The renderer `Markdown` would build for itself, built here so its styles
// are merged once per theme. Given only `style` and `rules`, every `Markdown`
// merges the library's defaults under ours, flattens each style and derives
// a text-free twin for each when it mounts (and again whenever it renders,
// since its own memo leans on default props it makes afresh): a third of the
// cost of drawing a short reply, paid by every reply a chat opens with.
// `styles` and `removeTextStyleProps` are exported by the library (7.0.2)
// but not declared in its types.
const { styles: libraryStyles, removeTextStyleProps } = markdownLibrary as unknown as {
  styles: Record<string, object>;
  removeTextStyleProps: (style: object) => object;
};
const Renderer = AstRenderer as unknown as new (
  rules: RenderRules,
  styles: object,
  onLinkPress: (url: string) => boolean,
  maxTopLevelChildren: null,
  topLevelMaxExceededItem: ReactNode,
  allowedImageHandlers: string[],
  defaultImageHandler: string,
  debugPrintTree: boolean,
) => AstRenderer;
// The library's defaults for what this app never sets: no cap on top-level
// blocks, and the image handlers our own `image` rule does not consult.
const TOP_LEVEL_EXCEEDED = <Text key="dotdotdot">...</Text>;
const IMAGE_HANDLERS = ["data:image/png;base64", "data:image/gif;base64", "data:image/jpeg;base64", "https://", "http://"];

/** `getStyle(mergeStyle = true, style)` from the library's index.js, once per theme's sheet. */
const mergedStyleCache = new WeakMap<object, object>();
function mergedStyles(style: Record<string, object>): object {
  const cached = mergedStyleCache.get(style);
  if (cached) return cached;
  const merged: Record<string, object> = {};
  for (const key of Object.keys(style)) merged[key] = { ...StyleSheet.flatten(style[key]) };
  for (const key of Object.keys(libraryStyles)) merged[key] = { ...libraryStyles[key], ...StyleSheet.flatten(style[key]) };
  for (const key of Object.keys(merged)) merged[`_VIEW_SAFE_${key}`] = removeTextStyleProps(merged[key]);
  const created = StyleSheet.create(merged);
  mergedStyleCache.set(style, created);
  return created;
}
const mergedRulesCache = new WeakMap<RenderRules, RenderRules>();
function mergedRules(rules: RenderRules): RenderRules {
  let merged = mergedRulesCache.get(rules);
  if (!merged) mergedRulesCache.set(rules, (merged = { ...renderRules, ...rules }));
  return merged;
}

// The column geometry `tableLayout.ts` computes, published once per table and
// read by every cell at its column index. Without it each library `tr` is an
// independent row View and no column survives its header.
const TableColumnWidthsContext = createContext<readonly number[] | null>(null);

// `th`/`td` horizontal padding, which the geometry has to account for.
const cellPadding = space.sm * 2;

function TableCell({
  columnIndex,
  style,
  children,
}: {
  columnIndex: number;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const widths = useContext(TableColumnWidthsContext);
  const width = widths?.[columnIndex];

  // The basis too, or a browser, which draws the phone's screenshots, shares the width out by `flex` and ignores it.
  return <View style={[style, width === undefined ? null : { width, flexBasis: width }]}>{children}</View>;
}

/** A passage a quote marks in a reply: found again by its words, as the desktop finds it. */
export type QuoteMark = { n: number; exact: string; prefix: string; suffix: string; sent: boolean };

// The marks reach each run of words by context, so marking a passage redraws
// the words and nothing is parsed again.
const QuoteMarksContext = createContext<readonly QuoteMark[] | null>(null);

/**
 * A run of words with any passage a quote marks lit in the quote's wash and
 * followed by its number, as the desktop marks it. A passage that runs across
 * formatting (bold in the middle, a line break) is not in any one run, and is
 * left unmarked rather than half marked.
 */
function MarkedText({ content, style }: { content: string; style: StyleProp<TextStyle> }) {
  const marks = useContext(QuoteMarksContext);
  const { colors } = useTheme();
  const found = marks?.length
    ? marks
        .map((mark) => ({ mark, at: locateQuote(content, mark) }))
        .filter((entry): entry is { mark: QuoteMark; at: { start: number; end: number } } => entry.at !== null)
        .sort((a, b) => a.at.start - b.at.start)
    : [];
  if (!found.length) return <Text style={style}>{content}</Text>;
  const pieces: ReactNode[] = [];
  let at = 0;
  for (const { mark, at: range } of found) {
    if (range.start < at) continue;
    pieces.push(content.slice(at, range.start));
    pieces.push(
      <Text key={`${mark.n}:${range.start}`} style={{ backgroundColor: mark.sent ? colors.quoteTintSent : colors.quoteTint }}>
        {content.slice(range.start, range.end)}
      </Text>,
    );
    pieces.push(
      <Text
        key={`${mark.n}:${range.start}:n`}
        accessibilityLabel={copy.phone.components.document.markdownDocument.quote(mark.n)}
        style={{ color: colors.quoteOnBadge, backgroundColor: mark.sent ? colors.quoteBadgeSent : colors.quoteBadge }}
      >
        {`\u2009${mark.n}\u2009`}
      </Text>,
    );
    at = range.end;
  }
  pieces.push(content.slice(at));
  return <Text style={style}>{pieces}</Text>;
}

/**
 * Full markdown render — headings, emphasis, links, inline and fenced code,
 * tables, nested lists, blockquotes — on the app's theme tokens.
 */
export function MarkdownDocument({
  body,
  onLinkBlocked,
  variant = "document",
  reply = false,
  streaming = false,
  tone = "default",
  marks,
  onLinkPress: takeLink,
  files = null,
  message = "",
}: MarkdownDocumentProps) {
  // They differ only in their values' literal types; all hand the same keys to the library.
  const factory = (
    variant === "chat" ? (tone === "muted" ? createChatMutedMarkdown : createChatMarkdown) : createMarkdown
  ) as typeof createMarkdown;
  const { markdownStyles, rules } = useThemedStyles(factory);

  // Anything the OS will not open as a document link (`javascript:`, custom app
  // schemes) is refused and reported rather than silently ignored.
  const onLinkPress = useCallback(
    (url: string) => {
      if (openableSchemes.test(url)) {
        if (!takeLink) return true;
        takeLink(url);
        return false;
      }
      if (!files?.open(url)) onLinkBlocked(url);
      return false;
    },
    [onLinkBlocked, takeLink, files],
  );

  const renderer = useMemo(
    () =>
      new Renderer(
        mergedRules(rules),
        mergedStyles(markdownStyles),
        onLinkPress,
        null,
        TOP_LEVEL_EXCEEDED,
        IMAGE_HANDLERS,
        "https://",
        false,
      ),
    [rules, markdownStyles, onLinkPress],
  );

  // A chat reply streams in. Drawn whole, every delta parsed and drew all of
  // it again; drawn in runs of blocks, a delta parses the last run, and the
  // runs before it are the same strings as last time. Documents never change
  // under the reader and are drawn whole.
  // A reply's runs are cut by the parser that draws them, so a `$$` block is
  // one block and never split between two runs.
  const parser = reply ? replyParser : markdownParser;
  const runs = useMemo(() => (variant === "chat" ? markdownRuns(body, parser) : null), [body, variant, parser]);
  const replyState = useMemo(() => (reply ? { streaming } : null), [reply, streaming]);

  // `Markdown` is memoized on prop identity; the renderer is theme-stable and
  // `onLinkPress` is pinned, so a run reparses only when its source or the
  // theme changes.
  const draw = (source: string, key?: number) => (
    <Markdown key={key} markdownit={parser} renderer={renderer}>
      {source}
    </Markdown>
  );
  // The runs stack as the whole body's View stacks its blocks: a plain
  // column, each block keeping its own margins. A reply is always held in
  // it, so growing past one run never remounts what is drawn.
  const drawn = runs ? <View>{runs.map((run, index) => draw(run, index))}</View> : draw(body);
  // The reply's state reaches its fences by context, so a reply that stops
  // streaming redraws its diagrams and formulas without reparsing the rest.
  const marked = marks?.length ? <QuoteMarksContext.Provider value={marks}>{drawn}</QuoteMarksContext.Provider> : drawn;
  // Which folds are open. A reply still arriving is drawn afresh as it grows, and an open fold stays open.
  const openFolds = useRef(new Set<string>()).current;
  const pictures = useMemo(() => (files ? { files, message } : null), [files, message]);
  const withFiles = pictures ? <ReplyFilesContext.Provider value={pictures}>{marked}</ReplyFilesContext.Provider> : marked;
  return replyState ? <ReplyContext.Provider value={replyState}><OpenFoldsContext.Provider value={openFolds}>{withFiles}</OpenFoldsContext.Provider></ReplyContext.Provider> : withFiles;
}

/** The mark of a checklist's item. The document owns the list, so it is not a control. */
function TaskBox({
  checked,
  styles,
}: {
  checked: boolean;
  styles: Pick<ReturnType<typeof createMarkdown>["markdownStyles"], "taskBox" | "taskMark" | "taskDone">;
}) {
  return (
    <View accessible accessibilityRole="checkbox" accessibilityState={{ checked, disabled: true }} style={styles.taskBox}>
      <View style={[styles.taskMark, checked ? styles.taskDone : null]}>
        {checked ? <CheckIcon size={iconSize.xs} tone="buttonInk" /> : null}
      </View>
    </View>
  );
}

// Each kind's ink and ground, as the desktop's alerts take them (`ALERTS` in its `markdown.tsx`).
const ALERT_TONES: Record<MarkdownAlertKind, { ink: keyof Theme["colors"]; ground: keyof Theme["colors"] }> = {
  note: { ink: "accentPrimary", ground: "toneAccentSoft" },
  tip: { ink: "toneGood", ground: "toneGoodSoft" },
  important: { ink: "toneMerged", ground: "toneNeutralSoft" },
  warning: { ink: "toneWarn", ground: "toneWarnSoft" },
  caution: { ink: "toneError", ground: "toneErrorSoft" },
};

function ReplyImage({ src, alt, named }: { src: string; alt: string; named: ReactNode }) {
  const reply = useContext(ReplyFilesContext);
  return reply?.files.picture(src, alt, reply.message) ?? named;
}

// Everything the library hardcodes in `lib/styles.js` (#000000 rules, #CCCCCC
// code borders, #F5F5F5 blockquote fills, `bold`) is overridden here: those
// defaults are merged under ours key-by-key, so an unlisted key keeps its
// hardcoded value.
const createMarkdown = (theme: Theme) => {
  const { colors } = theme;

  const markdownStyles = StyleSheet.create({
    body: {
      color: colors.textDefault,
      fontSize: 15,
      lineHeight: 22,
    },

    heading1: { color: colors.textPrimary, fontSize: 19, fontWeight: fontWeight.emphasis, lineHeight: 25, marginTop: space.xl, marginBottom: space.sm },
    heading2: { color: colors.textPrimary, fontSize: 17, fontWeight: fontWeight.emphasis, lineHeight: 23, marginTop: space.xl, marginBottom: space.sm },
    heading3: { color: colors.textPrimary, fontSize: 15, fontWeight: fontWeight.emphasis, lineHeight: 20, marginTop: space.lg, marginBottom: space["2xs"] },
    heading4: { color: colors.textPrimary, fontSize: 15, fontWeight: fontWeight.emphasis, lineHeight: 20, marginTop: space.lg, marginBottom: space["2xs"] },
    heading5: { color: colors.textMuted, fontSize: 15, fontWeight: fontWeight.emphasis, lineHeight: 20, marginTop: space.lg, marginBottom: space["2xs"] },
    heading6: { color: colors.textMuted, fontSize: 15, fontWeight: fontWeight.emphasis, lineHeight: 20, marginTop: space.lg, marginBottom: space["2xs"] },

    hr: { backgroundColor: colors.borderSubtle, height: 1, marginVertical: space.xl },

    strong: { color: colors.textPrimary, fontWeight: fontWeight.emphasis },
    em: { fontStyle: "italic" },

    blockquote: {
      backgroundColor: "transparent",
      borderColor: colors.borderStrong,
      borderLeftWidth: 2,
      marginLeft: 0,
      marginVertical: space.sm,
      paddingHorizontal: 0,
      paddingLeft: space.lg,
    },

    bullet_list: { marginTop: space["2xs"], marginBottom: space.sm },
    ordered_list: { marginTop: space["2xs"], marginBottom: space.sm },
    list_item: { marginBottom: space["2xs"] },
    bullet_list_icon: { color: colors.textSubtle, fontSize: 15, lineHeight: 22, marginLeft: 0, marginRight: space.sm },
    ordered_list_icon: {
      color: colors.textSubtle,
      fontSize: 15,
      fontVariant: ["tabular-nums"],
      lineHeight: 22,
      marginLeft: 0,
      marginRight: space.sm,
    },

    code_inline: {
      backgroundColor: colors.bgHover,
      borderRadius: radius.control,
      borderWidth: 0,
      color: colors.textPrimary,
      fontFamily: monoFontFamily,
      fontSize: 13,
      padding: 0,
      paddingHorizontal: space.xs,
    },

    // Tables carry one hairline idiom: a rule under every row, header cells
    // shaded rather than boxed. No outer border, no column separators.
    table: { borderRadius: 0, borderWidth: 0 },
    tableScroll: { marginVertical: space.sm },
    // The library pins every cell to `flex: 1`, which divides the phone's width
    // by the column count and shatters identifiers mid-word ("toneErro/r on").
    // `flex: 0` hands sizing to the shared column width TableCell applies.
    th: {
      backgroundColor: colors.bgHover,
      color: colors.textPrimary,
      flex: 0,
      fontSize: 13,
      fontVariant: ["tabular-nums"],
      fontWeight: fontWeight.emphasis,
      lineHeight: 18,
      padding: space.sm,
    },
    tr: { borderBottomColor: colors.borderSubtle, borderBottomWidth: 1, borderColor: colors.borderSubtle },
    td: {
      color: colors.textDefault,
      flex: 0,
      fontSize: 13,
      fontVariant: ["tabular-nums"],
      lineHeight: 18,
      padding: space.sm,
    },

    link: { color: colors.textPrimary, textDecorationLine: "underline" },
    blocklink: { borderColor: colors.borderSubtle },

    paragraph: { marginTop: 0, marginBottom: space.lg },

    // An alert: the desktop's box, with a hairline over its kind's soft tint.
    alert: {
      borderColor: colors.borderSubtle,
      borderRadius: radius.control,
      borderWidth: StyleSheet.hairlineWidth,
      marginVertical: space.sm,
      paddingHorizontal: space.md,
      paddingTop: space.sm,
    },
    alertHead: { alignItems: "center", flexDirection: "row", gap: space.xs, marginBottom: space["2xs"] },
    alertTitle: { fontSize: 15, fontWeight: fontWeight.emphasis },
    // A checklist's box stands where the bullet does, on the first line of its item.
    taskBox: { height: 22, justifyContent: "center", marginRight: space.sm },
    taskMark: {
      alignItems: "center",
      borderColor: colors.borderStrong,
      borderRadius: radius.control,
      borderWidth: 1,
      height: iconSize.sm,
      justifyContent: "center",
      width: iconSize.sm,
    },
    taskDone: { backgroundColor: colors.buttonBg, borderColor: colors.buttonBg },

    imageNotice: { color: colors.textMuted, fontSize: 13, lineHeight: 20, marginVertical: space["2xs"] },
  });

  const rules: RenderRules = {
    // Every run of words can be selected and copied: a path, a command or an
    // address in a reply is often the thing the reader came for. One run is
    // one paragraph, heading, list item or table cell, which is as far as a
    // selection reaches.
    textgroup: (node, children, _parent, styles) => (
      <Text key={node.key} selectable style={[markedLine, styles.textgroup]}>
        {children}
      </Text>
    ),
    // A single newline inside a paragraph is a *soft* break: it reflows as a
    // space, the way every other markdown renderer treats it. The library emits
    // a literal newline, which shatters hard-wrapped documents — and every
    // artifact this app reads is hard-wrapped.
    softbreak: (node) => <Text key={node.key}> </Text>,

    // Fences scroll horizontally instead of wrapping (see SourceBlock).
    fence: (node) => {
      // The renderer copies token.info onto its AST, but omits it from ASTNode's declaration.
      const info = (node as ASTNode & { sourceInfo?: unknown }).sourceInfo;
      return <SourceBlock key={node.key} content={trimTrailingNewline(node.content)} language={typeof info === "string" ? info : undefined} />;
    },
    code_block: (node) => <SourceBlock key={node.key} content={trimTrailingNewline(node.content)} />,

    // One column geometry for the whole table, so headers stay above their
    // values; wide tables scroll sideways rather than compress.
    table: (node, children, parent, styles) => (
      <ScrollView
        horizontal
        key={node.key}
        showsHorizontalScrollIndicator={false}
        style={markdownStyles.tableScroll}
      >
        <TableColumnWidthsContext.Provider value={computeColumnWidths(node, cellPadding)}>
          <View style={styles._VIEW_SAFE_table}>{children}</View>
        </TableColumnWidthsContext.Provider>
      </ScrollView>
    ),
    th: (node, children, parent, styles) => (
      <TableCell columnIndex={node.index} key={node.key} style={styles._VIEW_SAFE_th}>
        {children}
      </TableCell>
    ),
    td: (node, children, parent, styles) => (
      <TableCell columnIndex={node.index} key={node.key} style={styles._VIEW_SAFE_td}>
        {children}
      </TableCell>
    ),

    blockquote: (node, children, parent, styles) => {
      const kind = readAttribute(node, "alert") as MarkdownAlertKind | "";
      if (!kind)
        return (
          <View key={node.key} style={styles._VIEW_SAFE_blockquote}>
            {children}
          </View>
        );
      const { ink, ground } = ALERT_TONES[kind];
      return (
        <View key={node.key} style={[markdownStyles.alert, { backgroundColor: colors[ground] }]}>
          <View style={markdownStyles.alertHead}>
            <AlertGlyph kind={kind} tone={ink} />
            <Text style={[markdownStyles.alertTitle, { color: colors[ink] }]}>{copy.utils.markdown[kind]}</Text>
          </View>
          {children}
        </View>
      );
    },

    // The library picks the list marker from *any* list ancestor, so an ordered
    // list nested in a bullet list renders bullets, and a `start` attribute is
    // concatenated as a string rather than added. Both are fixed here. The
    // bullet is `•` on every platform (the library substitutes `·` on iOS).
    list_item: (node, children, parent, styles) => {
      const list = (parent as ASTNode[]).find(
        (ancestor) => ancestor.type === "bullet_list" || ancestor.type === "ordered_list",
      );
      const checked = readAttribute(node, "checked");
      const box = checked ? <TaskBox checked={checked === "true"} styles={markdownStyles} /> : null;

      if (list?.type === "ordered_list") {
        const start = Number(list.attributes?.start ?? 1);
        return (
          <View key={node.key} style={styles._VIEW_SAFE_list_item}>
            <Text style={styles.ordered_list_icon}>
              {(Number.isFinite(start) ? start : 1) + node.index}
              {node.markup}
            </Text>
            {box}
            <View style={styles._VIEW_SAFE_ordered_list_content}>{children}</View>
          </View>
        );
      }

      return (
        <View key={node.key} style={styles._VIEW_SAFE_list_item}>
          {box ?? (
            <Text accessible={false} style={styles.bullet_list_icon}>
              {"•"}
            </Text>
          )}
          <View style={styles._VIEW_SAFE_bullet_list_content}>{children}</View>
        </View>
      );
    },

    // Documents under review are not permitted to pull remote bytes onto the
    // phone, and their relative paths resolve against the desktop workspace, not
    // the device. The reference is named instead of silently dropped.
    image: (node) => {
      const source = readAttribute(node, "alt") || readAttribute(node, "src") || "unnamed";
      return (
        <Text key={node.key} style={markdownStyles.imageNotice}>{copy.phone.components.document.markdownDocument.imageNotLoaded}{source}
        </Text>
      );
    },
  };

  return { markdownStyles, rules };
};

// The chat's reply scale, over the document's: 15.5 on 1.6, every heading at
// body size and told apart by weight, as the desktop's chat sets a reply.
const CHAT_BODY: { fontSize: number; lineHeight: number } = { fontSize: 15.5, lineHeight: 25 };
// The words inside take the tag's style by its name, as they do for `strong`.
const tagged: NonNullable<RenderRules["strong"]> = (node, children) => <Text key={node.key}>{children}</Text>;
const createChatMarkdown = (theme: Theme) => {
  const { colors } = theme;
  const base = createMarkdown(theme);
  const heading = {
    color: colors.textPrimary,
    ...CHAT_BODY,
    fontWeight: fontWeight.emphasis,
    marginTop: space.sm,
    marginBottom: space["2xs"],
  };
  const markdownStyles = StyleSheet.create({
    ...base.markdownStyles,
    body: { ...base.markdownStyles.body, ...CHAT_BODY },
    heading1: heading,
    heading2: heading,
    heading3: heading,
    heading4: heading,
    heading5: { ...heading, color: colors.textMuted },
    heading6: { ...heading, color: colors.textMuted },
    bullet_list_icon: { ...base.markdownStyles.bullet_list_icon, ...CHAT_BODY },
    ordered_list_icon: { ...base.markdownStyles.ordered_list_icon, ...CHAT_BODY },
    taskBox: { ...base.markdownStyles.taskBox, height: CHAT_BODY.lineHeight },
    alertTitle: { ...base.markdownStyles.alertTitle, fontSize: CHAT_BODY.fontSize },
    code_inline: {
      ...base.markdownStyles.code_inline,
      backgroundColor: colors.bgSurfaceSelected,
      borderColor: colors.borderSubtle,
      borderRadius: radius.control,
      borderWidth: StyleSheet.hairlineWidth,
      fontSize: 13,
    },
    paragraph: { marginTop: 0, marginBottom: space.sm },
    kbd: { backgroundColor: colors.bgSurfaceSelected, color: colors.textMuted, fontFamily: monoFontFamily, fontSize: 13 },
    sub: { fontSize: 11 },
    sup: { fontSize: 11 },
    mark: { backgroundColor: colors.toneWarnSoft },
  });
  const rules: RenderRules = {
    ...base.rules,
    // A web link has its site's mark in front of it, as on the desktop. The
    // words are underlined on their own, so the line does not run under it.
    link: (node, children, _parent, styles, onLinkPress?: (url: string) => boolean) => {
      const href = readAttribute(node, "href");
      // Its words are its own address where it stands bare.
      const bare = node.children.length === 1 && node.children[0].content === href;
      // The words around it each set their own size, so a link that brings its own words sets it too.
      const named = bare ? [CHAT_BODY, styles.link] : styles.link;
      const artifact = parseArtifactLink(href);
      if (artifact) return <ArtifactLinkText key={node.key} link={artifact} label={bare ? null : children} style={named} />;
      const chat = parseChatLink(href);
      if (chat) {
        return <ChatLinkText key={node.key} link={chat} href={href} label={bare ? null : children} style={named} />;
      }
      const open = () => {
        if (href && onLinkPress?.(href) === true) void Linking.openURL(href).catch(() => undefined);
      };
      return (
        <Text
          key={node.key}
          accessibilityRole="link"
          onPress={open}
          onLongPress={sayWhereItGoes(href, open)}
        >
          <SiteMark href={href} color={String((StyleSheet.flatten(styles.link) as TextStyle).color)} />
          <Text style={styles.link}>{children}</Text>
        </Text>
      );
    },
    // A run of a reply's words, with a passage a quote marks lit in it.
    text: (node, _children, _parent, styles, inheritedStyles = {}) => (
      <MarkedText key={node.key} content={node.content} style={[inheritedStyles, styles.text]} />
    ),
    // A reply's fence may be a diagram or a formula (`ReplyFence`); anywhere
    // else, and any other fence, it is the code it is.
    fence: (node) => {
      const { sourceInfo: info, sourceMeta: meta } = node as ASTNode & { sourceInfo?: unknown; sourceMeta?: unknown };
      return (
        <ReplyFence
          key={node.key}
          content={trimTrailingNewline(node.content)}
          info={typeof info === "string" ? info : ""}
          meta={meta}
        />
      );
    },
    // Only a reply's parser makes these.
    math_block: (node) => (
      <ReplyMathBlock key={node.key} meta={(node as ASTNode & { sourceMeta?: unknown }).sourceMeta} tex={node.content} />
    ),
    // The tags that a reply may use (`rich/replyFolds.ts`): only a reply's parser makes them.
    fold: (node, children) => {
      const summary = node.children[0]?.type === "fold_summary";
      return (
        <ReplyFold
          key={node.key}
          // Its place in the reply, which holds as the reply grows past it.
          id={String(node.tokenIndex)}
          title={summary ? children[0] : <Text style={markdownStyles.body}>{copy.utils.markdown.details}</Text>}
        >
          {summary ? children.slice(1) : children}
        </ReplyFold>
      );
    },
    fold_summary: (node, children) => <View key={node.key}>{children}</View>,
    kbd: tagged,
    sub: tagged,
    sup: tagged,
    mark: tagged,
    // Inline math is its TeX in a code pill: a text run cannot hold a typeset
    // formula without breaking its line around it.
    math_inline: (node, children, parent, styles) => (
      <Text key={node.key} accessibilityLabel={node.content} style={styles.code_inline}>
        {node.content}
      </Text>
    ),
    code_block: (node) => <SourceBlock key={node.key} content={trimTrailingNewline(node.content)} header="code" />,
    // A picture that a reply names, where the chat can show it. Inside a link
    // the link is the control, so the picture stays its name there.
    image: (node, children, parent, styles, ...handlers) => {
      const named = base.rules.image!(node, children, parent, styles, ...handlers);
      if ((parent as ASTNode[]).some((ancestor) => ancestor.type === "link" || ancestor.type === "blocklink")) return named;
      return <ReplyImage key={node.key} src={readAttribute(node, "src")} alt={readAttribute(node, "alt")} named={named} />;
    },
  };
  return { markdownStyles, rules };
};

// The chat's scale in the muted ink, for what is said beside a reply rather
// than as it: the model's thinking. Emphasis, code and links step up one tier
// rather than to full strength, so they still read as themselves without the
// aside competing with the answer it led to.
const createChatMutedMarkdown = (theme: Theme) => {
  const { colors } = theme;
  const chat = createChatMarkdown(theme);
  const styles = chat.markdownStyles;
  const heading = { ...styles.heading1, color: colors.textMuted };
  const markdownStyles = StyleSheet.create({
    ...styles,
    body: { ...styles.body, color: colors.textMuted },
    heading1: heading,
    heading2: heading,
    heading3: heading,
    heading4: heading,
    heading5: heading,
    heading6: heading,
    strong: { ...styles.strong, color: colors.textDefault },
    code_inline: { ...styles.code_inline, color: colors.textDefault },
    link: { ...styles.link, color: colors.textDefault },
    th: { ...styles.th, color: colors.textDefault },
    td: { ...styles.td, color: colors.textMuted },
  });
  return { markdownStyles, rules: chat.rules };
};

function readAttribute(node: ASTNode, name: string): string {
  const value: unknown = node.attributes?.[name];
  return typeof value === "string" ? value.trim() : "";
}

function trimTrailingNewline(content: string): string {
  return content.endsWith("\n") ? content.slice(0, -1) : content;
}
