import { memo, useMemo, useState, useSyncExternalStore } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";

import { SkeletonBlock } from "../../components/Skeleton";
import { useToast } from "../../components/Toast";
import { FileTypeGlyph } from "../../components/glyphs";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { iconSize, radius, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import { attachedFileType } from "./attachedFiles";
import { PictureViewer, useLoadedPicture, type PictureSource, type SentImages } from "./ConversationImage";
import {
  forgetSentPhoto,
  sentImageLabel,
  sentImageShows,
  sentPhotosVersion,
  sentPhotoUri,
  subscribeSentPhotos,
  type SentImage,
} from "./sentPhotos";
import type { ImageDimensions } from "../../../../src/shared/image-dimensions";
import { SENT_PICTURE, thumbnailSize, type ThumbnailBox } from "../../../../src/shared/thumbnail-size";
import { copy as appCopy } from "../../../../src/shared/copy";

// The pictures a person sent with a message, in their bubble above the words:
// each in its own proportions and as big as the desktop draws them (two side by
// side when there are several), and a tap to see one whole. Each comes from the phone's own copy when
// this phone sent it, else from the desktop where it serves them; a picture
// neither has is named instead (`sentPhotos.ts`).

/** One of several in a message, where two then stand side by side. */
const SENT_PICTURE_OF_SEVERAL: ThumbnailBox = { maxWidth: 130, maxHeight: 110, minSide: SENT_PICTURE.minSide };

// What each picture's size turned out to be. A transcript's rows mount and
// unmount as it scrolls, and one that comes back holds its room at once.
const knownSizes = new Map<string, ImageDimensions>();

export const SentPhotoSquares = memo(function SentPhotoSquares({
  images,
  sent,
}: {
  images: readonly SentImage[];
  sent: SentImages | null;
}) {
  const styles = useThemedStyles(createStyles);
  if (!images.length) return null;
  return (
    <View accessibilityLabel={images.length > 1 ? appCopy.phone.conversations.sentPhotoSquares.sentPictures : appCopy.phone.conversations.sentPhotoSquares.sentPicture} style={styles.squares}>
      {images.map((image, index) => (
        <SentPhotoSquare key={image.id} box={images.length > 1 ? SENT_PICTURE_OF_SEVERAL : SENT_PICTURE} image={image} label={sentImageLabel(image, index, images.length)} sent={sent} />
      ))}
    </View>
  );
});

function SentPhotoSquare({ box, image, label, sent }: { box: ThumbnailBox; image: SentImage; label: string; sent: SentImages | null }) {
  const styles = useThemedStyles(createStyles);
  const [failed, setFailed] = useState<ReadonlySet<"local" | "desktop">>(() => new Set());
  const [loaded, setLoaded] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [natural, setNatural] = useState(() => knownSizes.get(image.id) ?? null);
  const size = thumbnailSize(natural, box);
  // The phone's copies are restored after start; a square drawn before that
  // takes its photo up when they land.
  useSyncExternalStore(subscribeSentPhotos, sentPhotosVersion);
  const show = sentImageShows(image, { localUri: sentPhotoUri(image.id), served: !!sent, failed });
  const showKey = show.kind === "local" ? `local:${show.uri}` : show.kind === "desktop" ? `desktop:${show.ref}` : "named";
  // The desktop's copy, read into the phone's cache the first time it is drawn.
  const fromDesktop = useLoadedPicture(
    show.kind === "desktop" && sent ? `sent\n${show.ref}` : null,
    show.kind === "desktop" && sent ? () => sent.load(show.ref) : null,
  );
  const desktopUri = fromDesktop.uri;
  const source = useMemo<PictureSource | null>(
    () => (show.kind === "local" ? { uri: show.uri } : show.kind === "desktop" && desktopUri ? { uri: desktopUri } : null),
    // The source follows what the square shows, not the object that said so.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showKey, desktopUri],
  );
  if (show.kind === "desktop" && !source && !fromDesktop.problem)
    return <View accessibilityLabel={label} style={[styles.square, size]}><SkeletonBlock label={appCopy.phone.conversations.sentPhotoSquares.loadingImage} style={StyleSheet.absoluteFill} /></View>;
  if (!source) return <NamedPhoto label={label} />;
  return (
    <Pressable
      accessibilityHint={appCopy.phone.conversations.sentPhotoSquares.opensThePictureFullScreen}
      accessibilityLabel={label}
      accessibilityRole="imagebutton"
      accessibilityState={{ disabled: !loaded, busy: !loaded }}
      disabled={!loaded}
      onPress={() => setViewing(true)}
      style={({ pressed }) => [styles.square, size, pressed ? styles.pressed : null]}
    >
      <Image
        key={showKey}
        accessibilityIgnoresInvertColors
        accessibilityLabel={label}
        onError={() => {
          // The phone's copy is gone (its picker cache was cleared): the
          // desktop's is asked for instead. The desktop's would not load: the
          // picture is named.
          if (show.kind === "local") forgetSentPhoto(image.id);
          setLoaded(false);
          setFailed((previous) => new Set([...previous, show.kind === "local" ? "local" : "desktop"]));
        }}
        onLoad={(event) => {
          const { width, height } = event.nativeEvent.source;
          knownSizes.set(image.id, { width, height });
          setNatural({ width, height });
          setLoaded(true);
        }}
        resizeMode="cover"
        source={source}
        style={[StyleSheet.absoluteFill, loaded ? null : styles.hidden]}
      />
      {loaded ? null : <SkeletonBlock label={appCopy.phone.conversations.sentPhotoSquares.loadingImage} style={StyleSheet.absoluteFill} />}
      <PictureViewer label={label} onClose={() => setViewing(false)} source={source} visible={viewing} />
    </Pressable>
  );
}

/**
 * A picture the phone cannot show, in a small square: its
 * kind's page and its name, as the desktop draws a picture it no longer has.
 * A long press says the whole name.
 */
function NamedPhoto({ label }: { label: string }) {
  const styles = useThemedStyles(createStyles);
  const toast = useToast();
  const type = attachedFileType(label);
  const showName = () => toast.show(appCopy.phone.conversations.sentPhotoSquares.isOnTheDesktop(label));
  return (
    <Pressable
      accessibilityActions={[{ name: "longpress", label: appCopy.phone.conversations.sentPhotoSquares.showItsName }]}
      accessibilityLabel={appCopy.phone.conversations.sentPhotoSquares.onTheDesktop(label)}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "longpress") showName();
      }}
      onLongPress={showName}
      style={({ pressed }) => [styles.square, styles.namedSquare, styles.named, pressed ? styles.namedPressed : null]}
    >
      <FileTypeGlyph kind={type.kind} size={iconSize.md} />
      <Text ellipsizeMode="middle" numberOfLines={1} style={styles.name}>
        {label}
      </Text>
    </Pressable>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    // On the person's side, as their words are.
    squares: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "flex-end", gap: space.xs },
    namedSquare: { width: SENT_PICTURE.minSide, height: SENT_PICTURE.minSide },
    square: {
      maxWidth: "100%",
      ...raisedControl(theme),
      borderRadius: radius.control,
      overflow: "hidden",
    },
    pressed: { opacity: 0.8 },
    hidden: { opacity: 0 },
    named: { alignItems: "center", justifyContent: "center", gap: space["2xs"], paddingHorizontal: space["2xs"] },
    namedPressed: { backgroundColor: colors.controlFillPressed },
    name: { ...typography.micro, color: colors.textSubtle, maxWidth: "100%" },
  });
};
