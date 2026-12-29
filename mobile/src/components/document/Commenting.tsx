import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { collectQuotes, mayHoldQuotes, type QuoteSpot } from "../../../../src/shared/chat-quotes";
import type { VisualPick } from "../../../../src/shared/visual-pick";
import { copy } from "../../../../src/shared/copy";
import { DictationButton } from "../../features/dictation/DictationButton";
import { dictatedDraft, joinDictation, messageWithDictation } from "../../features/dictation/dictationLogic";
import { useComposerDictation } from "../../features/dictation/useComposerDictation";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, space, typography, type Theme } from "../../theme/tokens";
import { CheckIcon, CloseIcon, CommentIcon, iconSize } from "../glyphs";
import { SendGlyph } from "../../features/conversations/toolGlyphs";
import { IconButton } from "../IconButton";
import { PrimaryButton } from "../PrimaryButton";
import { SendButton } from "../SendButton";
import { Toggle } from "../Toggle";
import type { CommentOutcome, VisualCitation, VisualComments } from "./visualComments";

// Commenting on something that is open full screen: an artifact, a mock-up, a
// diagram or a picture. A tap puts a numbered pin there and opens the comment's
// box at the foot of the same screen, so the person never leaves what they are
// commenting on. The words go to the chat at once, or wait in its draft for the
// next message, as the switch says; one that waits keeps its pin, and a tap on
// the pin opens its words again.

const words = copy.phone.components.document.commenting;

/** A place that was tapped, and what is there where that is known. */
export type CommentPlace = { spot: QuoteSpot; pick: VisualPick | null };
/** A comment's mark on what it is on. `now` is the one being written. */
export type CommentPin = { n: number; spot: QuoteSpot; now: boolean };

type Writing = {
  /** Tells one opening of the box from the next, for a send that ends after the person has gone on to another. */
  id: number;
  n: number;
  citation: VisualCitation;
  /** What it stands on: its pin is drawn on that alone. */
  contentKey: string;
  /** Its words as the box opened. */
  was: string;
  /** The one in the draft that this rewrites. */
  token?: string;
};

const NONE: VisualComments["draft"] = { subscribe: () => () => undefined, read: () => "" };
/** How long "On its way" stays at the foot. */
const SENT_MS = 4_000;
/** As the person last left the switch, for as long as the app runs. */
let sendsNow = true;

/**
 * The comments on one thing that is open: whether a tap picks a place, the
 * pins, and what stands at the screen's foot. `contentKey` tells this one's
 * comments from another's in the same draft, and `cite` makes a comment's quote.
 */
export function useCommenting({
  chat,
  contentKey,
  cite,
}: {
  chat: VisualComments | null;
  contentKey: string;
  cite: (place: CommentPlace) => VisualCitation;
}) {
  const source = chat?.draft ?? NONE;
  // A draft with no quotes in it reads the same however it is typed in, so typing draws nothing here again.
  const draft = useSyncExternalStore(source.subscribe, () => {
    const text = source.read();
    return mayHoldQuotes(text) ? text : "";
  });
  const kept = useMemo(
    () => (mayHoldQuotes(draft) ? collectQuotes(draft).filter((quote) => quote.visual?.key === contentKey) : []),
    [draft, contentKey],
  );
  const [on, setOn] = useState(false);
  const [writing, setWriting] = useState<Writing | null>(null);
  const [text, setText] = useState("");
  const [said, setSaid] = useState<{ text: string; failed: boolean } | null>(null);
  useEffect(() => {
    if (!said || said.failed) return;
    const timer = setTimeout(() => setSaid(null), SENT_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const opened = useRef(0);
  // What is written stays when another version comes on screen, which the agent
  // can bring by saving one: it is still about the version that it was put on.
  const writingNow = useRef(writing);
  writingNow.current = writing;

  const close = () => {
    setWriting(null);
    setText("");
    setSaid(null);
  };

  const place = (at: CommentPlace) => {
    if (!on || !chat) return;
    setSaid(null);
    // A second tap moves the pin, and the words that were typed go with it.
    setWriting((current) => ({
      id: current?.id ?? ++opened.current,
      n: current?.n ?? chat.nextNumber(),
      citation: cite(at),
      contentKey,
      was: current?.was ?? "",
      ...(current?.token ? { token: current.token } : {}),
    }));
  };
  const openPin = (n: number) => {
    const quote = kept.find((each) => each.n === n);
    if (!quote?.visual) return;
    // The box holds one comment, and words that were typed and not yet kept are not dropped for another.
    if (writing && text !== writing.was) return;
    const { from: _from, to: _to, token, n: number, comment, ...citation } = quote;
    setSaid(null);
    setText(comment);
    setWriting({ id: ++opened.current, n: number, citation: { ...citation, visual: quote.visual }, contentKey, was: comment, token });
  };
  const settle = (outcome: CommentOutcome, now: boolean, id?: number) => {
    if (!outcome.ok) return setSaid({ text: outcome.message, failed: true });
    // The box may hold another comment by now.
    if (writingNow.current?.id === id) close();
    setSaid(now && chat ? { text: words.onItsWay(chat.name), failed: false } : null);
  };

  const pins: CommentPin[] = [
    ...kept.flatMap(({ n, visual, token }) => (visual?.spot && token !== writing?.token ? [{ n, spot: visual.spot, now: false }] : [])),
    ...(writing?.contentKey === contentKey && writing.citation.visual.spot ? [{ n: writing.n, spot: writing.citation.visual.spot, now: true }] : []),
  ];

  let foot: ReactNode = null;
  if (chat && writing)
    foot = (
      <CommentBox
        chat={chat}
        error={said?.failed ? said.text : null}
        // The words and the switch are this comment's; a tap elsewhere keeps both.
        key={writing.token ?? "new"}
        onClose={close}
        onRemove={
          writing.token
            ? () => {
                chat.drop(writing.token!);
                close();
              }
            : undefined
        }
        onText={setText}
        onWritten={async (comment, now) => {
          const written = { citation: writing.citation, comment, ...(writing.token ? { instead: writing.token } : {}) };
          settle(await (now ? chat.send(written) : chat.keep(written)), now, writing.id);
        }}
        text={text}
        what={writing.citation.quote}
      />
    );
  else if (chat && (on || kept.length > 0 || said))
    foot = (
      <CommentsBar
        count={kept.length}
        name={chat.name}
        onSend={async () => settle(await chat.sendKept(kept.map((quote) => quote.token)), true)}
        said={said}
      />
    );

  return {
    on,
    pins,
    place,
    openPin,
    foot,
    /** A comment's box is open. */
    writing: writing !== null,
    /** Back puts the box away before it leaves the screen; false where none is open. */
    back: () => {
      if (!writing) return false;
      close();
      return true;
    },
    /** Puts away what is being written and stops picking, as the screen closes. */
    stop: () => {
      setOn(false);
      close();
    },
    button: chat ? (
      <IconButton
        icon={<CommentIcon size={iconSize.md} tone={on ? "accentPrimary" : "textPrimary"} />}
        label={words.comment}
        onPress={() => {
          setOn(!on);
          close();
        }}
        selected={on}
      />
    ) : null,
  };
}

/** What a tap does now, and the comments that wait, with the way to send them. */
function CommentsBar({
  count,
  name,
  said,
  onSend,
}: {
  count: number;
  name: string;
  said: { text: string; failed: boolean } | null;
  onSend: () => Promise<void>;
}) {
  const styles = useThemedStyles(createStyles);
  const [busy, setBusy] = useState(false);
  const mounted = useMounted();
  return (
    <View style={[styles.foot, styles.bar]}>
      <Text accessibilityLiveRegion="polite" style={[styles.hint, said?.failed ? styles.error : null]}>
        {said?.text ?? (count ? words.waiting(count) : words.tapAPart(name))}
      </Text>
      {count ? (
        <PrimaryButton
          busy={busy}
          label={words.sendCount(count)}
          onPress={() => {
            setBusy(true);
            void onSend().finally(() => {
              if (mounted.current) setBusy(false);
            });
          }}
          variant="secondary"
        />
      ) : null}
    </View>
  );
}

/** Where a comment is written: what it is on, whether it goes now, its words, the microphone and Send. */
function CommentBox({
  chat,
  what,
  text,
  onText,
  error,
  onClose,
  onRemove,
  onWritten,
}: {
  chat: VisualComments;
  what: string;
  text: string;
  onText: (change: string | ((text: string) => string)) => void;
  error: string | null;
  onClose: () => void;
  onRemove?: () => void;
  onWritten: (comment: string, now: boolean) => Promise<void>;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  // One that waits was kept on purpose, so it opens with the switch off.
  const [now, setNow] = useState(onRemove ? false : sendsNow);
  const [busy, setBusy] = useState(false);
  const mounted = useMounted();
  const latest = useRef(text);
  latest.current = text;
  const dictation = useComposerDictation(
    chat.desktop,
    (spoken) => onText((typed) => joinDictation(typed, spoken)),
    () => latest.current,
  );
  const shown = dictatedDraft(text, dictation.interim);
  const ready = !busy && (shown.trim().length > 0 || dictation.wordsComing);
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      let comment = text;
      if (dictation.state !== "idle") {
        const spoken = await dictation.finishForSend();
        if (!mounted.current || spoken === null) return;
        comment = messageWithDictation(latest.current, spoken);
        onText(comment);
      }
      if (comment.trim()) await onWritten(comment.trim(), now);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const problem = error ?? dictation.error;
  return (
    <View style={[styles.foot, styles.box]}>
      <View style={styles.row}>
        <Text numberOfLines={2} style={styles.what}>
          {words.on(what)}
        </Text>
        <IconButton icon={<CloseIcon size={iconSize.sm} tone="textMuted" />} label={words.close} onPress={onClose} />
      </View>
      <View style={styles.row}>
        <View style={styles.switchWords}>
          <Text numberOfLines={1} style={styles.switchLabel}>
            {words.sendTo(chat.name)}
          </Text>
          {now ? null : <Text style={styles.hint}>{words.keptForNext}</Text>}
        </View>
        <Toggle
          hint={words.keptForNext}
          label={words.sendTo(chat.name)}
          onValueChange={(next) => {
            sendsNow = next;
            setNow(next);
          }}
          value={now}
        />
      </View>
      <View style={styles.field}>
        <TextInput
          accessibilityLabel={words.addAComment}
          autoFocus
          editable={!busy && dictation.typing}
          multiline
          onChangeText={onText}
          placeholder={dictation.placeholder ?? words.addAComment}
          placeholderTextColor={colors.textMuted}
          style={styles.input}
          value={shown}
        />
        <DictationButton
          disabled={busy}
          meter={dictation.meter}
          onPress={dictation.toggle}
          retry={dictation.retry}
          state={dictation.state}
        />
        <SendButton
          disabled={!ready}
          label={now ? words.send : words.keep}
          onPress={() => void submit()}
          renderIcon={(ink) => (now ? <SendGlyph color={colors[ink]} size={iconSize.sm} /> : <CheckIcon size={iconSize.sm} tone={ink} />)}
        />
      </View>
      {problem ? (
        <Text accessibilityRole="alert" style={[styles.hint, styles.error]}>
          {problem}
        </Text>
      ) : null}
      {onRemove ? (
        <View style={styles.remove}>
          <PrimaryButton label={words.remove} onPress={onRemove} variant="ghost" />
        </View>
      ) : null}
    </View>
  );
}

function useMounted() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);
  return mounted;
}

/** The pins over something that the app itself draws; it fills that thing's own box. */
export function CommentPins({ pins, onOpen }: { pins: readonly CommentPin[]; onOpen: (n: number) => void }) {
  const styles = useThemedStyles(createStyles);
  if (!pins.length) return null;
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {pins.map(({ n, spot, now }) => (
        <Pressable
          accessibilityLabel={words.openPin(n)}
          accessibilityRole="button"
          disabled={now}
          hitSlop={space.sm}
          key={`${n}:${now}`}
          onPress={() => onOpen(n)}
          // Its sharp corner stands on the place.
          style={[styles.pin, { left: `${spot.x}%`, bottom: `${100 - spot.y}%` }, now ? styles.pinNow : null]}
        >
          <Text style={[styles.pinNumber, now ? styles.pinNumberNow : null]}>{n}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export const COMMENT_PIN_SIZE = 28;

const createStyles = ({ colors, depth }: Theme) =>
  StyleSheet.create({
    foot: { paddingHorizontal: space.xl, paddingTop: space.md, paddingBottom: space.md },
    bar: { flexDirection: "row", alignItems: "center", gap: space.lg },
    box: {
      gap: space.sm,
      backgroundColor: colors.bgSurface,
      borderTopWidth: 1,
      borderColor: colors.cardRing,
      borderTopLeftRadius: radius.overlay,
      borderTopRightRadius: radius.overlay,
    },
    row: { flexDirection: "row", alignItems: "center", gap: space.md },
    what: { ...typography.meta, color: colors.textMuted, flex: 1 },
    switchWords: { flex: 1, minWidth: 0 },
    switchLabel: { ...typography.body, color: colors.textPrimary, fontWeight: fontWeight.medium },
    hint: { ...typography.meta, color: colors.textMuted, flexShrink: 1, flexGrow: 1 },
    error: { color: colors.toneError },
    field: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: space.sm,
      padding: space.sm,
      paddingLeft: space.lg,
      borderWidth: 1,
      borderColor: colors.cardRing,
      borderRadius: radius.overlay,
      backgroundColor: colors.bgWell,
    },
    input: { ...typography.body, color: colors.textPrimary, flex: 1, minHeight: 36, maxHeight: 120, paddingVertical: space.xs, textAlignVertical: "center" },
    remove: { alignSelf: "flex-start" },
    pin: {
      position: "absolute",
      minWidth: COMMENT_PIN_SIZE,
      height: COMMENT_PIN_SIZE,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 2,
      borderColor: colors.bgApp,
      borderRadius: COMMENT_PIN_SIZE / 2,
      borderBottomLeftRadius: 2,
      backgroundColor: colors.quoteBadge,
      boxShadow: depth.lift,
    },
    pinNow: { backgroundColor: colors.buttonBg },
    pinNumber: { ...typography.meta, color: colors.quoteOnBadge, fontWeight: fontWeight.emphasis },
    pinNumberNow: { color: colors.buttonInk },
  });
