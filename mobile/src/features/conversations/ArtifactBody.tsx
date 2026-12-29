import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View, type GestureResponderEvent, type StyleProp, type ViewStyle } from "react-native";
import { SvgXml } from "react-native-svg";

import type { StudioArtifactFormat } from "../../../../packages/studio-protocol/src/public";
import { visualSpot } from "../../../../src/shared/visual-pick";
import { copy } from "../../../../src/shared/copy";
import { COMMENT_PIN_SIZE, CommentPins, type CommentPin, type CommentPlace } from "../../components/document/Commenting";
import { MarkdownDocument, replyMarkdownParts } from "../../components/document/MarkdownDocument";
import { markdownPartPick, type MarkdownPart } from "../../components/document/markdownParts";
import { useDrawnDiagram } from "../../components/document/rich/ReplyBlocks";
import { fitDrawing } from "../../components/document/rich/richRenderer";
import { VisualPage } from "../../components/document/rich/VisualBlock";
import { SkeletonBlock } from "../../components/Skeleton";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, space, typography, type Theme } from "../../theme/tokens";
import { PictureStage } from "./ConversationImage";
import { fitPicture } from "./conversationImageLogic";
import { markdownPlain } from "./quoteLogic";

// One version of an artifact, drawn by what it is, as the desktop draws it: a
// page in the sealed page that a reply's ```visual block has, a document as a
// reply's Markdown, a diagram as a ```mermaid block's drawing, a picture as
// itself. The card in the chat draws it small and still (`ArtifactPreview`).
// The full view has the whole of it, and says what was tapped while the person
// is commenting.

const words = copy.panels.agentChat.artifacts;

/** How much of an artifact its card shows. */
const PREVIEW_HEIGHT = 260;

/** What was read of a version: its source, or a picture's file on the phone. */
type Content = { text: string; uri?: string };

const nothing = () => undefined;

export function ArtifactWait({ style }: { style?: StyleProp<ViewStyle> }) {
  const styles = useThemedStyles(createStyles);
  return <SkeletonBlock label={words.opening} style={[styles.wait, style]} />;
}

/** Why a version is not drawn, and the way to ask again where that can help. */
export function ArtifactFailed({ message, again }: { message: string; again?: () => void }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.failed}>
      <Text accessibilityRole="alert" style={styles.failedTitle}>
        {words.couldNotShow}
      </Text>
      <Text style={styles.failedWords}>{message}</Text>
      {again ? (
        <Pressable accessibilityRole="button" hitSlop={space.md} onPress={again} style={({ pressed }) => (pressed ? styles.pressed : null)}>
          <Text style={styles.again}>{words.tryAgain}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// ── In the card ────────────────────────────────────────────────────────────

/** The top of a version, small and still. The card around it is the one thing to press. */
export function ArtifactPreview({ title, format, content }: { title: string; format: StudioArtifactFormat; content: Content }) {
  const styles = useThemedStyles(createStyles);
  const [failed, setFailed] = useState<string | null>(null);
  if (failed !== null) return <ArtifactFailed message={failed} />;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={styles.preview}
    >
      {format === "page" ? (
        <VisualPage maxHeight={PREVIEW_HEIGHT} onFail={setFailed} source={content.text} />
      ) : format === "document" ? (
        <MarkdownDocument body={content.text} onLinkBlocked={nothing} reply variant="chat" />
      ) : format === "diagram" ? (
        <DiagramDrawing maxHeight={PREVIEW_HEIGHT} source={content.text} />
      ) : content.uri ? (
        <PicturePreview
          label={title}
          onFail={() => setFailed(copy.phone.conversations.conversationImage.thisImageCouldNotBe)}
          uri={content.uri}
        />
      ) : null}
    </View>
  );
}

/** A picture at its own proportions, as large as the card has room for. */
function PicturePreview({ uri, label, onFail }: { uri: string; label: string; onFail: () => void }) {
  const styles = useThemedStyles(createStyles);
  const [width, setWidth] = useState(0);
  const [natural, setNatural] = useState<Size | null>(null);
  const size = natural && width ? fitPicture(natural, { maxWidth: width, maxHeight: PREVIEW_HEIGHT }) : null;
  return (
    <View onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)} style={styles.centred}>
      <Image
        accessibilityIgnoresInvertColors
        accessibilityLabel={label}
        onError={onFail}
        onLoad={({ nativeEvent }) => setNatural({ width: nativeEvent.source.width, height: nativeEvent.source.height })}
        resizeMode="contain"
        source={{ uri }}
        style={size ?? styles.unsized}
      />
    </View>
  );
}

/** A diagram at its own size, or as wide as there is room for. */
function DiagramDrawing({ source, maxHeight }: { source: string; maxHeight?: number }) {
  const styles = useThemedStyles(createStyles);
  const [width, setWidth] = useState(0);
  const { drawn, failure } = useDrawnDiagram(source);
  if (failure !== null) return <ArtifactFailed message={failure} />;
  if (!drawn || "error" in drawn) return <ArtifactWait />;
  const fit = fitDrawing(drawn, width, 0);
  const scale = maxHeight !== undefined && fit.height > maxHeight ? maxHeight / fit.height : 1;
  return (
    <View onLayout={({ nativeEvent }) => setWidth(Math.round(nativeEvent.layout.width))} style={styles.centred}>
      {width ? <SvgXml height={fit.height * scale} width={fit.width * scale} xml={drawn.svg} /> : null}
    </View>
  );
}

// ── Full screen ────────────────────────────────────────────────────────────

type StageProps = {
  title: string;
  format: StudioArtifactFormat;
  content: Content;
  /** A tap picks the place under it, and presses nothing in the artifact. */
  commenting: boolean;
  onPlace: (place: CommentPlace) => void;
  /** The comments that are on it, and what a tap on one of their pins does. */
  pins: readonly CommentPin[];
  onPin: (n: number) => void;
  /** The scroll's padding under the last of it. */
  foot: number;
  onLinkBlocked: (url: string) => void;
};

/** The whole of a version, with the screen's room. */
export function ArtifactStage(props: StageProps) {
  switch (props.format) {
    case "page":
      return <PageStage {...props} source={props.content.text} />;
    case "diagram":
      return <DiagramStage {...props} />;
    case "document":
      return <DocumentStage {...props} />;
    case "picture":
      return props.content.uri ? (
        <PictureStage
          commenting={props.commenting}
          label={props.title}
          onPin={props.onPin}
          onSpot={(spot) => props.onPlace({ spot, pick: null })}
          pins={props.pins}
          source={{ uri: props.content.uri }}
        />
      ) : (
        <ArtifactFailed message={copy.phone.conversations.conversationImage.thisImageCouldNotBe} />
      );
  }
}

/** A page, or a drawing put in one, sealed as a reply's visual is. It scrolls, a pinch zooms it, and it says what was tapped. */
function PageStage({
  source,
  commenting,
  onPlace,
  pins,
  onPin,
  onFail,
}: Pick<StageProps, "commenting" | "onPlace" | "pins" | "onPin"> & { source: string; onFail?: (note: string) => void }) {
  const styles = useThemedStyles(createStyles);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const fail = onFail ?? setFailed;
  if (failed !== null)
    return (
      <ArtifactFailed
        again={() => {
          setFailed(null);
          setAttempt((count) => count + 1);
        }}
        message={failed}
      />
    );
  return (
    <View style={styles.page}>
      <VisualPage
        commenting={commenting}
        fullScreen
        key={attempt}
        onComment={onPlace}
        onFail={fail}
        onPin={onPin}
        pins={pins}
        source={source}
      />
    </View>
  );
}

/**
 * A diagram's drawing goes in the sealed page too, which gives it the pinch
 * and knows which box was tapped. One that the page does not draw (a very
 * large one) is drawn as the card draws it, and a comment on it says where on
 * the diagram and not on what.
 */
function DiagramStage({ content, commenting, onPlace, pins, onPin, title, foot }: StageProps) {
  const styles = useThemedStyles(createStyles);
  const { drawn, failure } = useDrawnDiagram(content.text);
  const [unpaged, setUnpaged] = useState(false);
  const svg = drawn && !("error" in drawn) ? drawn.svg : null;
  // not-copy: this is the page that the drawing is put in, and no person reads it.
  const page = svg === null ? null : `<style>svg{display:block;max-width:100%;height:auto;margin:0 auto}</style>${svg}`;
  if (failure !== null) return <ArtifactFailed message={failure} />;
  if (page === null) return <ArtifactWait style={styles.stageWait} />;
  if (!unpaged) return <PageStage commenting={commenting} onFail={() => setUnpaged(true)} onPin={onPin} onPlace={onPlace} pins={pins} source={page} />;
  return (
    <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: foot }]}>
      <View>
        <Touchable commenting={commenting} label={title} onTap={(at, size) => onPlace({ spot: visualSpot(at, size), pick: null })}>
          <DiagramDrawing source={content.text} />
        </Touchable>
        <CommentPins onOpen={onPin} pins={pins} />
      </View>
    </ScrollView>
  );
}

/** Room for a pin above the place that it stands on. */
const PIN_ROOM = COMMENT_PIN_SIZE + space.sm;

/** A document, drawn a part at a time so that the part under a tap is known. */
function DocumentStage({ content, commenting, onPlace, pins, onPin, foot, onLinkBlocked }: StageProps) {
  const styles = useThemedStyles(createStyles);
  const parts = useMemo(() => replyMarkdownParts(content.text), [content.text]);
  const column = useRef<View>(null);
  const pick = useCallback(
    (part: MarkdownPart, at: Point, size: Size, view: View) =>
      column.current?.measureInWindow((left, top, width, height) =>
        view.measureInWindow((partLeft, partTop) => {
          const rect = { x: partLeft - left, y: partTop - top, ...size };
          onPlace({
            spot: visualSpot({ x: rect.x + at.x, y: rect.y + at.y }, { width, height }),
            pick: markdownPartPick(part, markdownPlain(part.source), rect),
          });
        }),
      ),
    [onPlace],
  );
  // The comment's box and the keyboard take the foot of the screen, so the pin
  // that is being written about is brought back into what is left of it.
  const scroller = useRef<ScrollView>(null);
  const seen = useRef({ at: 0, room: 0, height: 0 });
  const now = pins.find((pin) => pin.now)?.spot.y;
  const reveal = useCallback(() => {
    const { at, room, height } = seen.current;
    if (now === undefined || !room) return;
    const y = (now / 100) * height;
    if (y < at + PIN_ROOM || y > at + room - space.lg) scroller.current?.scrollTo({ y: Math.max(0, y - room / 2), animated: true });
  }, [now]);
  useEffect(reveal, [reveal]);
  return (
    <ScrollView
      contentContainerStyle={[styles.scroll, { paddingBottom: foot }]}
      keyboardShouldPersistTaps="handled"
      onLayout={({ nativeEvent }) => {
        seen.current.room = nativeEvent.layout.height;
        reveal();
      }}
      onScroll={({ nativeEvent }) => {
        seen.current.at = nativeEvent.contentOffset.y;
      }}
      ref={scroller}
      scrollEventThrottle={32}
    >
      <View
        ref={column}
        collapsable={false}
        onLayout={({ nativeEvent }) => {
          seen.current.height = nativeEvent.layout.height;
        }}
      >
        {parts.map((part, index) => (
          <Touchable
            commenting={commenting}
            key={index}
            label={markdownPlain(part.source)}
            onTap={(at, size, view) => pick(part, at, size, view)}
            style={part.tag === "li" && parts[index - 1]?.tag === "li" ? styles.nextItem : null}
          >
            <MarkdownDocument body={part.source} onLinkBlocked={onLinkBlocked} reply variant="chat" />
          </Touchable>
        ))}
        <CommentPins onOpen={onPin} pins={pins} />
      </View>
    </ScrollView>
  );
}

type Point = { x: number; y: number };
type Size = { width: number; height: number };

/**
 * Something that a comment can be put on. While the person is commenting it
 * has a cover over it that takes the tap, so a link or a word that can be
 * selected under the finger is picked and not pressed.
 */
function Touchable({
  commenting,
  label,
  onTap,
  style,
  children,
}: {
  commenting: boolean;
  label: string;
  onTap: (at: Point, size: Size, view: View) => void;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const box = useRef<View>(null);
  return (
    <View ref={box} collapsable={false} style={style}>
      {children}
      {commenting ? (
        <Pressable
          accessibilityHint={copy.phone.components.document.rich.visualBlock.tapToComment}
          accessibilityLabel={label}
          accessibilityRole="button"
          onPress={(event: GestureResponderEvent) => {
            const { pageX, pageY } = event.nativeEvent;
            const view = box.current;
            view?.measure((_x, _y, width, height, left, top) => onTap({ x: pageX - left, y: pageY - top }, { width, height }, view));
          }}
          style={({ pressed }) => [StyleSheet.absoluteFill, styles.cover, pressed ? styles.covered : null]}
        />
      ) : null}
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    wait: { height: 120, borderRadius: radius.control },
    stageWait: { margin: space.lg },
    failed: { gap: space.xs, padding: space.lg, alignItems: "flex-start" },
    failedTitle: { ...typography.body, color: colors.textPrimary, fontWeight: fontWeight.medium },
    failedWords: { ...typography.meta, color: colors.textMuted },
    again: { ...typography.meta, color: colors.accentPrimary, fontWeight: fontWeight.medium },
    pressed: { opacity: 0.6 },
    preview: { maxHeight: PREVIEW_HEIGHT, overflow: "hidden" },
    unsized: { width: "100%", height: 120, opacity: 0 },
    centred: { alignItems: "center" },
    page: { flex: 1, paddingHorizontal: space.lg },
    scroll: { paddingHorizontal: space.xl, paddingTop: space.sm },
    // Each item is a list of its own here, with a list's room around it: taken back between two of them.
    nextItem: { marginTop: -(space["2xs"] + space.sm) },
    cover: { borderRadius: radius.control },
    covered: { backgroundColor: colors.quoteTint },
  });
