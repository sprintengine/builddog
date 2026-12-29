import { Fragment, useEffect, useState } from "react";
import { Linking, Modal, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View, type StyleProp, type TextStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BottomSheet } from "../../components/BottomSheet";
import { CircleButton } from "../../components/CircleButton";
import { MarkdownDocument } from "../../components/document/MarkdownDocument";
import { ChevronIcon, QuoteIcon, ShareIcon } from "../../components/glyphs";
import { useToast } from "../../components/Toast";
import { useReducedMotion } from "../../components/motion";
import { PrimaryButton } from "../../components/PrimaryButton";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { markedLine } from "../../theme/fonts";
import {
  fontWeight,
  hitTargetMin,
  iconSize,
  radius,
  raisedControl,
  space,
  touchSlop,
  typography,
  type Theme,
} from "../../theme/tokens";
import { parseModelLink, sentReferences } from "../../../../src/shared/chat-reference";
import { quoteLabel, type ChatQuote, type ChatQuoteToken } from "../../../../src/shared/chat-quotes";
import { parseChatLink } from "../../../../packages/studio-protocol/src/chat-link";
import { ChatLinkText } from "./ChatLinkText";
import { messageParts } from "./quoteLogic";
import { webLinkParts } from "./webLinks";
import { sayWhereItGoes } from "../../components/document/SiteMark";
import { copy } from "../../../../src/shared/copy";

// A quote, drawn as the desktop draws it (`agentChat/chatQuotes.tsx`): a chip
// with its number in a small gold pill, the quote mark and a label (the
// comment, or the start of the passage), in the quote's gold. A tap shows the
// quote in a sheet: the passage, muted, the comment, and Go to source; a chip
// in the composer edits its comment there, or takes the quote back out.

/** A chip in the composer, above the box: a control of its own. */
export function ComposerQuoteChips({
  quotes,
  onOpen,
}: {
  quotes: readonly ChatQuoteToken[];
  onOpen: (quote: ChatQuoteToken) => void;
}) {
  const styles = useThemedStyles(createStyles);
  if (!quotes.length) return null;
  return (
    <View style={styles.chips}>
      {quotes.map((quote) => (
        <Pressable
          key={quote.token}
          accessibilityHint={copy.phone.conversations.quoteViews.opensTheQuoteToEdit}
          accessibilityLabel={copy.phone.conversations.quoteViews.quote(quote.n, quoteLabel(quote))}
          accessibilityRole="button"
          onPress={() => onOpen(quote)}
          style={({ pressed }) => [styles.chip, pressed ? styles.pressed : null]}
        >
          <Text style={[styles.number, styles.numberDraft]}>{quote.n}</Text>
          <QuoteIcon size={iconSize.xs} tone="quoteInk" />
          <Text numberOfLines={1} style={styles.chipLabel}>
            {quoteLabel(quote)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/**
 * A person's words with the quotes they carry drawn as chips where each
 * stood, reading as words in the sentence. A message with none is its text.
 */
export function QuotedWords({
  text,
  style,
  onOpenQuote,
}: {
  text: string;
  style: StyleProp<TextStyle>;
  onOpenQuote?: (quote: ChatQuoteToken) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const parts = messageParts(text);
  return (
    <Text selectable style={[markedLine, style]}>
      {parts.map((part, index) =>
        part.kind === "words" ? (
          <WordsWithReferences key={index} text={part.text} />
        ) : (
          <Text
            key={`${index}:${part.quote.n}`}
            accessibilityLabel={copy.phone.conversations.quoteViews.quote(part.quote.n, quoteLabel(part.quote))}
            accessibilityRole="button"
            onPress={onOpenQuote ? () => onOpenQuote(part.quote) : undefined}
            style={styles.inlineChip}
          >
            <Text style={[styles.number, styles.numberSent]}>{` ${part.quote.n} `}</Text>
            {` “${quoteLabel(part.quote)}”`}
          </Text>
        ),
      )}
    </Text>
  );
}

/** Words with each chat, pull request or model that they name drawn as its name; a press opens a chat or a pull request. */
function WordsWithReferences({ text }: { text: string }) {
  const styles = useThemedStyles(createStyles);
  const references = sentReferences(text);
  if (!references.length) return <WordsWithLinks text={text} />;
  let at = 0;
  return (
    <>
      {references.map(({ from, to, label, href }) => {
        const before = <WordsWithLinks text={text.slice(at, from)} />;
        at = to;
        const chat = parseChatLink(href);
        return (
          <Fragment key={from}>
            {before}
            {chat ? (
              <ChatLinkText link={chat} href={href} label={label} style={[styles.referenceName, styles.referenceLink]} />
            ) : parseModelLink(href) ? (
              <Text style={styles.referenceName}>{label}</Text>
            ) : (
              <Text
                accessibilityRole="link"
                onPress={() => void Linking.openURL(href).catch(() => undefined)}
                style={[styles.referenceName, styles.referenceLink]}
              >
                {label}
              </Text>
            )}
          </Fragment>
        );
      })}
      <WordsWithLinks text={text.slice(at)} />
    </>
  );
}

/** Plain words with the web addresses in them opening on a tap; held, one says where it goes, as in a reply. */
function WordsWithLinks({ text }: { text: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <>
      {webLinkParts(text).map(({ text: words, href }, index) => {
        if (!href) return words;
        const open = () => void Linking.openURL(href).catch(() => undefined);
        return (
          <Text key={index} accessibilityRole="link" onLongPress={sayWhereItGoes(href, open)} onPress={open} style={styles.referenceLink}>
            {words}
          </Text>
        );
      })}
    </>
  );
}

/**
 * A quote's sheet: the passage in the muted ink, the comment, and the way to
 * the reply it came from. A draft's quote edits its comment here and can be
 * taken out; what was sent is not edited.
 */
export function QuoteSheet({
  quote,
  draft,
  onClose,
  onSaveComment,
  onRemove,
  onGoToSource,
}: {
  quote: ChatQuote | null;
  draft: boolean;
  onClose: () => void;
  onSaveComment?: (comment: string) => void;
  onRemove?: () => void;
  onGoToSource?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [comment, setComment] = useState(quote?.comment ?? "");
  useEffect(() => setComment(quote?.comment ?? ""), [quote]);
  return (
    <BottomSheet onClose={onClose} title={quote ? copy.phone.conversations.quoteViews.quote2(quote.n) : copy.phone.conversations.quoteViews.quote3} visible={quote !== null}>
      {quote ? (
        <View style={styles.sheet}>
          <ScrollView nestedScrollEnabled style={styles.passage}>
            {quote.page || quote.visual ? (
              // A page's or a visual's words as it showed them, not read as markdown.
              <Text selectable style={styles.pageWords}>
                {quote.quote}
              </Text>
            ) : (
              <MarkdownDocument body={quote.quote} variant="chat" tone="muted" onLinkBlocked={() => undefined} />
            )}
          </ScrollView>
          {draft ? (
            <TextInput
              accessibilityLabel={copy.phone.conversations.quoteViews.commentOnQuote(quote.n)}
              multiline
              onChangeText={setComment}
              placeholder={copy.phone.conversations.quoteViews.addACommentOptional}
              placeholderTextColor={colors.textMuted}
              style={styles.comment}
              value={comment}
            />
          ) : quote.comment.trim() ? (
            <Text selectable style={styles.commentText}>
              {quote.comment.trim()}
            </Text>
          ) : null}
          <View style={styles.actions}>
            {draft && onRemove ? <PrimaryButton label={copy.phone.conversations.quoteViews.takeItOut} variant="ghost" onPress={onRemove} /> : null}
            {onGoToSource ? <PrimaryButton label={copy.phone.conversations.quoteViews.goToSource} variant="ghost" onPress={onGoToSource} /> : null}
            {draft && onSaveComment ? (
              <PrimaryButton label={copy.phone.conversations.quoteViews.done} onPress={() => onSaveComment(comment)} />
            ) : null}
          </View>
        </View>
      ) : null}
    </BottomSheet>
  );
}

/**
 * Picking the passage: the reply's words full screen in a box that selects
 * and does not edit (no keyboard comes up), as a phone's text selection goes,
 * handles and all, then Quote. Selecting nothing quotes the whole reply.
 */
export function QuotePicker({
  reply,
  onClose,
  onQuote,
  onDismiss,
}: {
  /** iOS: told once the picker has gone, for what opens after it (`useSheetHandoff`). */
  onDismiss?: () => void;
  /** The reply's Markdown, or null while no reply is being quoted. */
  reply: string | null;
  onClose: () => void;
  onQuote: (selection: { start: number; end: number }) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  useEffect(() => setSelection({ start: 0, end: 0 }), [reply]);
  const picked = selection.end > selection.start;
  return (
    <Modal
      animationType={reducedMotion ? "none" : "slide"}
      onDismiss={onDismiss}
      onRequestClose={onClose}
      visible={reply !== null}
    >
      <View accessibilityViewIsModal style={[styles.picker, { paddingTop: insets.top, paddingBottom: insets.bottom + space.lg }]}>
        <View style={styles.pickerHead}>
          <CircleButton
            icon={<ChevronIcon direction="left" size={iconSize.md} tone="textPrimary" />}
            label={copy.phone.conversations.quoteViews.backToTheChat}
            onPress={onClose}
          />
          <Text accessibilityRole="header" style={styles.pickerTitle}>{copy.phone.conversations.quoteViews.quoteFromThisReply}</Text>
        </View>
        <TextInput
          accessibilityHint={copy.phone.conversations.quoteViews.selectTheWordsToQuote}
          accessibilityLabel={copy.phone.conversations.quoteViews.theReply}
          // Selectable, never edited: no keyboard, and what is typed is not kept.
          caretHidden
          contextMenuHidden={false}
          multiline
          onChangeText={() => undefined}
          onSelectionChange={(event) => setSelection(event.nativeEvent.selection)}
          scrollEnabled
          showSoftInputOnFocus={false}
          style={styles.replyBox}
          value={reply ?? ""}
        />
        <PrimaryButton
          label={picked ? copy.phone.conversations.quoteViews.quoteSelection : copy.phone.conversations.quoteViews.quoteTheWholeReply}
          onPress={() => onQuote(picked ? selection : { start: 0, end: reply?.length ?? 0 })}
        />
      </View>
    </Modal>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    referenceName: { fontWeight: fontWeight.emphasis },
    referenceLink: { textDecorationLine: "underline" },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: space["2xs"],
      maxWidth: "100%",
      minHeight: 32,
      paddingHorizontal: space.md,
      ...raisedControl(theme),
      borderRadius: radius.chip,
      backgroundColor: colors.quoteTintSent,
      borderColor: colors.quoteTint,
    },
    pressed: { opacity: 0.6 },
    chipLabel: { ...typography.meta, color: colors.quoteInk, flexShrink: 1 },
    number: {
      ...typography.micro,
      fontWeight: fontWeight.emphasis,
      color: colors.quoteOnBadge,
      fontVariant: ["tabular-nums"],
      overflow: "hidden",
    },
    numberDraft: {
      backgroundColor: colors.quoteBadge,
      borderRadius: radius.chip,
      paddingHorizontal: space.xs,
    },
    numberSent: { backgroundColor: colors.quoteBadgeSent },
    inlineChip: { color: colors.quoteInk },
    sheet: { gap: space.lg, paddingBottom: space.lg },
    passage: { borderLeftWidth: 2, borderLeftColor: colors.borderDefault, paddingLeft: space.md, maxHeight: 280, flexGrow: 0 },
    comment: {
      ...typography.body,
      color: colors.textPrimary,
      minHeight: hitTargetMin,
      padding: space.md,
      ...raisedControl(theme),
      borderRadius: radius.control,
    },
    commentText: { ...typography.body, color: colors.textDefault },
    pageWords: { ...typography.body, color: colors.textMuted },
    actions: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm, flexWrap: "wrap" },
    picker: { flex: 1, backgroundColor: colors.bgApp, paddingHorizontal: space.xl, gap: space.md },
    pickerHead: { flexDirection: "row", alignItems: "center", gap: space.md, paddingTop: space.xs },
    pickerTitle: { ...typography.title, color: colors.textPrimary, flexShrink: 1 },
    replyBox: {
      ...typography.body,
      flex: 1,
      color: colors.textPrimary,
      textAlignVertical: "top",
      padding: space.lg,
      ...raisedControl(theme),
      borderRadius: radius.control,
    },
  });
};

/** Beside a finished reply's Copy: quote from it into the next message. */
export function QuoteReplyButton({ onPress }: { onPress: () => void }) {
  const styles = useThemedStyles(createButtonStyles);
  return (
    <Pressable
      accessibilityHint={copy.phone.conversations.quoteViews.quoteWordsFromThisReply}
      accessibilityLabel={copy.phone.conversations.quoteViews.quoteFromThisReply}
      accessibilityRole="button"
      hitSlop={touchSlop(QUOTE_BOX, QUOTE_BOX)}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
    >
      <QuoteIcon size={iconSize.xs} tone="textSubtle" />
    </Pressable>
  );
}

/** Between the two: hands the finished reply to another app, through the system's share sheet. */
export function ShareReplyButton({ text }: { text: () => string }) {
  const styles = useThemedStyles(createButtonStyles);
  const toast = useToast();
  return (
    <Pressable
      accessibilityLabel={copy.phone.conversations.quoteViews.shareThisReply}
      accessibilityRole="button"
      hitSlop={touchSlop(QUOTE_BOX, QUOTE_BOX)}
      onPress={() =>
        // Closing the sheet without sharing is not a failure, and resolves.
        void Share.share({ message: text() }).catch(() => toast.show(copy.phone.conversations.quoteViews.couldNotShare, "error"))
      }
      style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
    >
      <ShareIcon size={iconSize.xs} tone="textSubtle" />
    </Pressable>
  );
}

// The size of Copy beside it, so the two read as one pair of controls.
const QUOTE_BOX = 24;
const createButtonStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    button: {
      alignItems: "center",
      justifyContent: "center",
      minWidth: QUOTE_BOX,
      height: QUOTE_BOX,
      paddingHorizontal: space["2xs"],
      borderRadius: radius.control,
    },
    pressed: { backgroundColor: colors.bgHover },
  });
