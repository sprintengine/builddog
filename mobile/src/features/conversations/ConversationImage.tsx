import { useEffect, useMemo, useRef, useState } from "react";
import { Image, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  toolPictureKey,
  type ConversationApi,
  type ConversationImageProblem,
  type ConversationPicture as LoadedPictureFile,
} from "../../api/desktopConversations";
import type { PhoneChatOffers } from "../../api/chatOffers";
import { IconButton } from "../../components/IconButton";
import { SkeletonBlock } from "../../components/Skeleton";
import { CloseIcon, iconSize } from "../../components/glyphs";
import { KeyboardRoom, useFootInset } from "../../components/KeyboardRoom";
import { CommentPins, useCommenting, type CommentPin } from "../../components/document/Commenting";
import { useReducedMotion } from "../../components/motion";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { raisedCard, space, typography, type Theme } from "../../theme/tokens";
import { fitPicture, type ToolPicture } from "./conversationImageLogic";
import { visualKey } from "../../../../src/shared/chat-quotes";
import { visualCitation, visualSpot } from "../../../../src/shared/visual-pick";
import { useVisualComments } from "../../components/document/visualComments";
import { notePictureAt } from "./pictureAddresses";
import { drawnSize, type Size } from "./pictureZoom";
import { ZoomablePicture } from "./ZoomablePicture";
import { copy as appCopy } from "../../../../src/shared/copy";

// A chat's pictures as the transcript draws them: read once from the paired
// desktop into a file in the phone's cache (`conversation.picture`), sized to
// their own proportions, and opened full screen on a tap.

/** What React Native's `<Image source>` takes: a file in the phone's cache, or the phone's own copy. */
export type PictureSource = { uri: string };

/** One chat's pictures, by the tool call that made or read each. */
export type ChatImages = { load(toolUseId: string, image?: number): Promise<LoadedPictureFile> };

/**
 * The chat's pictures, or null when there are none to read: its desktop's
 * Studio does not serve them to this pairing (`stepPictures`), or there is no
 * desktop to ask. Null draws no picture and no placeholder.
 */
export function useChatImages(
  offers: Pick<PhoneChatOffers, "stepPictures">,
  api: ConversationApi | null | undefined,
  key: { workspaceId: string; agentId: string },
): ChatImages | null {
  const served = offers.stepPictures;
  const { workspaceId, agentId } = key;
  return useMemo(
    () =>
      served && api
        ? {
            load: (toolUseId, image) =>
              api.picture({ workspaceId, agentId, toolUseId, ...(image === undefined ? {} : { image }) }),
          }
        : null,
    [served, api, workspaceId, agentId],
  );
}

/** One chat's sent pictures on the desktop, by the `ref` each message recorded. */
export type SentImages = { load(ref: string): Promise<LoadedPictureFile> };

/**
 * The pictures the person sent in this chat, as the desktop serves them, or
 * null when it does not (`sentPictures`): the phone then draws its own copies
 * of what it sent, and names the rest.
 */
export function useSentImages(
  offers: Pick<PhoneChatOffers, "sentPictures">,
  api: ConversationApi | null | undefined,
  key: { workspaceId: string; agentId: string },
): SentImages | null {
  const served = offers.sentPictures;
  const { workspaceId, agentId } = key;
  return useMemo(
    () => (served && api ? { load: (attachment) => api.picture({ workspaceId, agentId, attachment }) } : null),
    [served, api, workspaceId, agentId],
  );
}

/** The one quiet line a picture that did not load leaves in its place. */
function conversationImageProblemText(problem: ConversationImageProblem): string {
  switch (problem) {
    case "gone":
      return appCopy.phone.conversations.conversationImage.thisImageIsNoLonger;
    case "too_large":
      return appCopy.phone.conversations.conversationImage.thisImageIsTooLarge;
    default:
      return appCopy.phone.conversations.conversationImage.thisImageCouldNotBe;
  }
}

// A transcript's rows mount and unmount as it scrolls. Where a picture is on
// the phone, what its size turned out to be, and a refusal that will not
// change outlive the row: the picture comes back at its size without a jump
// or a second read, and a picture the desktop no longer has is not asked for
// again. A failure that might pass (no answer) is held by the row alone, so
// it is tried again the next time the row is drawn.
const knownFiles = new Map<string, string>();
const knownSizes = new Map<string, { width: number; height: number }>();
const knownProblems = new Map<string, ConversationImageProblem>();

/**
 * One picture's file, read when the row first draws it: the file's address
 * once it is on the phone, or why it is not. `key` names the picture; a new
 * key reads again.
 */
export function useLoadedPicture(
  key: string | null,
  load: (() => Promise<LoadedPictureFile>) | null,
): { uri: string | null; problem: ConversationImageProblem | null } {
  const known = () => ({
    key,
    uri: key ? (knownFiles.get(key) ?? null) : null,
    problem: key ? (knownProblems.get(key) ?? null) : null,
  });
  const [state, setState] = useState(known);
  const current = state.key === key ? state : known();
  useEffect(() => {
    if (!key || !load || current.uri || current.problem) return;
    let live = true;
    void load().then((read) => {
      if (read.ok) {
        knownFiles.set(key, read.uri);
        notePictureAt(read.uri);
      }
      else if (read.problem !== "unavailable") knownProblems.set(key, read.problem);
      if (live)
        setState({ key, uri: read.ok ? read.uri : null, problem: read.ok ? null : read.problem });
    });
    return () => {
      live = false;
    };
    // `load` follows the picture's key; a new function for the same picture reads nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, current.uri, current.problem]);
  return { uri: current.uri, problem: current.problem };
}

const MAX_HEIGHT = 320;
/** The bounds of a small picture, one of a row under a run of steps. */
const SMALL = { maxWidth: 120, maxHeight: 64 };
const PLACEHOLDER_HEIGHT = 180;

/**
 * One picture in the transcript: a pulse while it loads, then the picture at
 * its own proportions (as wide as the column, no taller than a third of a
 * phone), its caption under it, and a tap to see it whole. A picture that
 * cannot load leaves one quiet line saying why.
 */
export function ConversationPicture({
  images,
  toolUseId,
  image,
  picture,
  small,
}: {
  images: ChatImages;
  toolUseId: string;
  /** Which of the pictures that the step returned beside its words. */
  image?: number;
  picture: Pick<ToolPicture, "label" | "caption">;
  small?: boolean;
}) {
  return (
    <LoadedPicture id={toolPictureKey(toolUseId, image)} load={() => images.load(toolUseId, image)} picture={picture} small={small} />
  );
}

/** The same, for a picture that anything else names: `id` tells it apart, and `load` answers where it is. */
export function LoadedPicture({
  id: key,
  load,
  picture,
  small = false,
}: {
  id: string;
  load: () => Promise<LoadedPictureFile>;
  picture: Pick<ToolPicture, "label" | "caption">;
  /** One of a row: one that cannot load draws nothing, since its step says why. */
  small?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const loaded = useLoadedPicture(key, load);
  const source = useMemo<PictureSource | null>(() => (loaded.uri ? { uri: loaded.uri } : null), [loaded.uri]);
  const [natural, setNatural] = useState(() => knownSizes.get(key) ?? null);
  const [broken, setBroken] = useState(false);
  const [width, setWidth] = useState(0);
  const [viewing, setViewing] = useState(false);
  const problem = loaded.problem ?? (broken ? "unavailable" : null);
  if (problem && small) return null;
  if (problem)
    return (
      <Text accessibilityRole="text" style={styles.problem}>
        {conversationImageProblemText(problem)}
      </Text>
    );
  const size = small ? natural && fitPicture(natural, SMALL) : natural && width ? fitPicture(natural, { maxWidth: width, maxHeight: MAX_HEIGHT }) : null;
  return (
    <View style={small ? null : styles.figure} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <Pressable
        accessibilityHint={appCopy.phone.conversations.conversationImage.opensThePictureFullScreen}
        accessibilityLabel={picture.label}
        accessibilityRole="imagebutton"
        accessibilityState={{ disabled: !natural, busy: !natural }}
        disabled={!natural}
        onPress={() => setViewing(true)}
        style={({ pressed }) => [styles.frame, size ?? (small ? styles.smallPlaceholder : styles.placeholder), pressed ? styles.pressed : null]}
      >
        {source ? (
        <Image
          accessibilityIgnoresInvertColors
          accessibilityLabel={picture.label}
          // The file on the phone would not open: said, and read again next time.
          onError={() => setBroken(true)}
          onLoad={(event) => {
            const { width: naturalWidth, height: naturalHeight } = event.nativeEvent.source;
            const next = { width: naturalWidth, height: naturalHeight };
            knownSizes.set(key, next);
            if (!natural || natural.width !== next.width || natural.height !== next.height) setNatural(next);
          }}
          resizeMode="contain"
          source={source}
          style={[StyleSheet.absoluteFill, natural ? null : styles.hidden]}
        />
        ) : null}
        {natural ? null : <SkeletonBlock label={appCopy.phone.conversations.conversationImage.loadingImage} style={StyleSheet.absoluteFill} />}
      </Pressable>
      {picture.caption ? (
        <Text numberOfLines={3} style={styles.caption}>
          {picture.caption}
        </Text>
      ) : null}
      {source ? (
        <PictureViewer
          caption={picture.caption}
          label={picture.label}
          onClose={() => setViewing(false)}
          source={source}
          visible={viewing}
        />
      ) : null}
    </View>
  );
}

/** The picture on its own, over everything: the whole of it, its caption, and a way back. */
export function PictureViewer({
  visible,
  source,
  label,
  caption,
  onClose,
}: {
  visible: boolean;
  source: PictureSource;
  label: string;
  caption?: string;
  onClose: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const footInset = useFootInset();
  const { chat, turnId } = useVisualComments();
  useEffect(() => {
    if (visible) notePictureAt(source.uri);
  }, [visible, source.uri]);
  const commenting = useCommenting({
    chat,
    contentKey: visualKey(source.uri),
    cite: (at) => visualCitation({ content: source.uri, name: label, kind: "picture", turnId }, at),
  });
  const close = () => {
    commenting.stop();
    onClose();
  };
  const words = appCopy.phone.conversations.conversationImage;
  return (
    <Modal
      animationType={reducedMotion ? "none" : "fade"}
      onRequestClose={() => {
        if (!commenting.back()) close();
      }}
      transparent
      visible={visible}
    >
      <KeyboardRoom ownWindow style={styles.viewerRoom}>
      <View
        accessibilityViewIsModal
        style={[
          styles.viewer,
          {
            paddingTop: insets.top,
            paddingBottom: footInset + (commenting.foot ? 0 : space.lg),
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <View style={styles.viewerBar}>
          {commenting.button}
          <IconButton icon={<CloseIcon size={iconSize.md} tone="textPrimary" />} label={words.closePicture} onPress={close} />
        </View>
        <PictureStage
          commenting={commenting.on}
          label={label}
          onPin={commenting.openPin}
          onSpot={(spot) => commenting.place({ spot, pick: null })}
          pins={commenting.pins}
          source={source}
        />
        {caption && !commenting.foot ? (
          <ScrollView style={styles.viewerCaption}>
            <Text selectable style={styles.viewerCaptionText}>
              {caption}
            </Text>
          </ScrollView>
        ) : null}
        {commenting.foot}
      </View>
      </KeyboardRoom>
    </Modal>
  );
}

/**
 * A picture with a screen's room to itself. A pinch looks closer: an iPhone's
 * scroll view does that itself, and Android's does not. While the person is
 * commenting, a tap on it picks the place instead.
 */
export function PictureStage({
  source,
  label,
  commenting,
  onSpot,
  pins,
  onPin,
}: {
  source: PictureSource;
  label: string;
  commenting: boolean;
  onSpot: (spot: { x: number; y: number }) => void;
  /** The comments that are on it: drawn while the picture stands whole, which it does while commenting or while one is written. */
  pins: readonly CommentPin[];
  onPin: (n: number) => void;
}) {
  const styles = useThemedStyles(createStyles);
  if (commenting) return <PictureToComment label={label} onPin={onPin} onSpot={onSpot} pins={pins} source={source} />;
  if (Platform.OS !== "ios") return <ZoomablePicture label={label} source={source} />;
  return (
    <ScrollView
      centerContent
      contentContainerStyle={styles.viewerPicture}
      maximumZoomScale={5}
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
      style={styles.viewerPicture}
    >
      <Image
        accessibilityIgnoresInvertColors
        accessibilityLabel={label}
        accessible
        resizeMode="contain"
        source={source}
        style={styles.viewerImage}
      />
    </ScrollView>
  );
}

/** The whole picture, waiting for a tap on the place to comment on. A tap beside it is not one. */
function PictureToComment({
  source,
  label,
  onSpot,
  pins,
  onPin,
}: {
  source: PictureSource;
  label: string;
  onSpot: (spot: { x: number; y: number }) => void;
  pins: readonly CommentPin[];
  onPin: (n: number) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const frame = useRef<View>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const [room, setRoom] = useState<Size | null>(null);
  const drawn = natural && room ? drawnSize(natural, room) : null;
  return (
    <View onLayout={({ nativeEvent: { layout } }) => setRoom({ width: layout.width, height: layout.height })} style={styles.viewerPicture}>
    <Pressable
      ref={frame}
      accessibilityLabel={label}
      accessibilityHint={appCopy.phone.conversations.conversationImage.tapToComment}
      accessibilityRole="imagebutton"
      onPress={(event) => {
        const { pageX, pageY } = event.nativeEvent;
        frame.current?.measure((_x, _y, width, height, left, top) => {
          if (!natural) return;
          const drawn = drawnSize(natural, { width, height });
          const at = { x: pageX - left - (width - drawn.width) / 2, y: pageY - top - (height - drawn.height) / 2 };
          if (at.x >= 0 && at.y >= 0 && at.x <= drawn.width && at.y <= drawn.height) onSpot(visualSpot(at, drawn));
        });
      }}
      style={styles.viewerPicture}
    >
      <Image
        accessibilityIgnoresInvertColors
        accessibilityLabel={label}
        onLoad={(event) => {
          const { width, height } = event.nativeEvent.source;
          setNatural({ width, height });
        }}
        resizeMode="contain"
        source={source}
        style={styles.viewerImage}
      />
    </Pressable>
      {drawn && room ? (
        <View
          pointerEvents="box-none"
          style={{ position: "absolute", left: (room.width - drawn.width) / 2, top: (room.height - drawn.height) / 2, ...drawn }}
        >
          <CommentPins onOpen={onPin} pins={pins} />
        </View>
      ) : null}
    </View>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    figure: { alignSelf: "stretch", alignItems: "flex-start", gap: space.xs, paddingVertical: space.xs },
    frame: {
      ...raisedCard(theme),
      overflow: "hidden",
    },
    placeholder: { width: "100%", height: PLACEHOLDER_HEIGHT },
    smallPlaceholder: { width: 85, height: SMALL.maxHeight },
    pressed: { opacity: 0.8 },
    hidden: { opacity: 0 },
    caption: { ...typography.meta, color: colors.textSubtle },
    problem: { ...typography.meta, color: colors.textSubtle, paddingVertical: space.xs },
    viewer: { flex: 1, backgroundColor: colors.bgApp },
    viewerRoom: { flex: 1, backgroundColor: colors.bgApp },
    viewerBar: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", paddingHorizontal: space.sm },
    viewerPicture: { flex: 1 },
    viewerImage: { flex: 1, width: "100%" },
    viewerCaption: { flexGrow: 0, maxHeight: 120, paddingHorizontal: space["2xl"], paddingTop: space.md },
    viewerCaptionText: { ...typography.body, color: colors.textDefault },
  });
};
