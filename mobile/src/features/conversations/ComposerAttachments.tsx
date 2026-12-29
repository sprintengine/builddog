import { useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";

import { CloseIcon, FileTypeGlyph, iconSize } from "../../components/glyphs";
import { StatusShape } from "../../components/glyphs/StatusShape";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, raisedControl, space, touchSlop, typography, type Theme } from "../../theme/tokens";
import { attachedFileType, middleTruncateFileName } from "./attachedFiles";
import type { ImageDimensions } from "../../../../src/shared/image-dimensions";
import { STAGED_PICTURE, thumbnailSize } from "../../../../src/shared/thumbnail-size";
import { copy } from "../../../../src/shared/copy";

const REMOVE_SIZE = 22;

export type ComposerAttachment = {
  key: string;
  name: string;
  /** A picture's file on this phone. */
  uri?: string;
  file?: boolean;
  /** 0 to 1 while it is on its way to the desktop. */
  done?: number;
  /** Why it did not get there. */
  failed?: string;
  onRetry?: () => void;
  onRemove: () => void;
};

/**
 * The pictures and files that the next message carries, inside the box above
 * its controls: a picture as a thumbnail, or by its name where there is none
 * here, and a file by its kind's glyph and its name. One on its way says how
 * far it has got, and one that did not get there says why, with another try.
 */
export function ComposerAttachments({ attachments, locked }: { attachments: readonly ComposerAttachment[]; locked: boolean }) {
  const styles = useThemedStyles(createStyles);
  const words = copy.phone.conversations.chatComposer;
  if (!attachments.length) return null;
  const said = (each: ComposerAttachment) => {
    const name = each.file ? words.file(each.name) : each.name;
    return each.failed !== undefined
      ? words.notAddedLabel(name)
      : each.done !== undefined
        ? words.adding(name, percent(each.done))
        : name;
  };
  const cross = (each: ComposerAttachment, onPicture: boolean) => (
    <Pressable
      accessibilityLabel={words.remove(each.name)}
      accessibilityRole="button"
      disabled={locked}
      hitSlop={touchSlop(REMOVE_SIZE, REMOVE_SIZE)}
      onPress={each.onRemove}
      style={({ pressed }) => [onPicture ? styles.thumbRemove : styles.tagRemove, pressed ? styles.pressed : null]}
    >
      <CloseIcon size={iconSize.xs - 2} tone={onPicture ? "textDefault" : "textMuted"} />
    </Pressable>
  );
  return (
    <>
      <View style={styles.tags}>
        {attachments.map((each) =>
          each.uri ? (
            <View key={each.key} style={styles.thumb}>
              <StagedPicture label={said(each)} uri={each.uri} />
              {each.failed !== undefined ? (
                <View pointerEvents="none" style={styles.thumbOver}>
                  <StatusShape size={iconSize.md} tone="danger" />
                </View>
              ) : each.done !== undefined ? (
                <View pointerEvents="none" style={styles.thumbOver}>
                  <Text style={styles.percent}>{percent(each.done)}</Text>
                </View>
              ) : null}
              {cross(each, true)}
            </View>
          ) : (
            <View key={each.key} style={styles.tag}>
              {each.failed !== undefined ? (
                <StatusShape size={iconSize.xs} tone="danger" />
              ) : each.file ? (
                <FileTypeGlyph kind={attachedFileType(each.name).kind} size={iconSize.xs} />
              ) : null}
              <Text accessibilityLabel={said(each)} numberOfLines={1} style={styles.tagText}>
                {each.file ? middleTruncateFileName(each.name) : each.name}
              </Text>
              {each.done !== undefined && each.failed === undefined ? (
                <Text accessibilityElementsHidden importantForAccessibility="no" style={styles.tagPercent}>
                  {percent(each.done)}
                </Text>
              ) : null}
              {cross(each, false)}
            </View>
          ),
        )}
      </View>
      {attachments.map((each) =>
        each.failed === undefined ? null : (
          <View key={`${each.key}-why`} accessibilityLiveRegion="polite" style={styles.why}>
            <Text style={styles.whyText}>{words.notAdded(middleTruncateFileName(each.name), each.failed)}</Text>
            {each.onRetry ? (
              <Pressable
                accessibilityLabel={words.retryNamed(each.name)}
                accessibilityRole="button"
                disabled={locked}
                hitSlop={space.md}
                onPress={each.onRetry}
                style={({ pressed }) => (pressed ? styles.retryPressed : null)}
              >
                <Text style={styles.retry}>{words.retry}</Text>
              </Pressable>
            ) : null}
          </View>
        ),
      )}
    </>
  );
}

/** A picture waiting to be sent, in its own proportions, smaller than it is once sent so that the words keep the room. */
function StagedPicture({ label, uri }: { label: string; uri: string }) {
  const [natural, setNatural] = useState<ImageDimensions | null>(null);
  return (
    <Image
      accessible
      accessibilityLabel={label}
      onLoad={({ nativeEvent: { source } }) => setNatural({ width: source.width, height: source.height })}
      resizeMode="cover"
      source={{ uri }}
      style={thumbnailSize(natural, STAGED_PICTURE)}
    />
  );
}

const percent = (done: number) => `${Math.round(done * 100)}%`;

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    tags: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", gap: space.xs, paddingHorizontal: space.lg },
    tag: {
      flexDirection: "row",
      alignItems: "center",
      gap: space["2xs"],
      height: 28,
      maxWidth: 240,
      paddingLeft: space.sm,
      paddingRight: space["3xs"],
      ...raisedControl(theme),
      borderRadius: radius.control,
    },
    tagText: { ...typography.meta, color: colors.textDefault, flexShrink: 1 },
    tagPercent: { ...typography.meta, color: colors.textMuted, fontVariant: ["tabular-nums"] },
    thumb: {
      ...raisedControl(theme),
      borderRadius: radius.control,
      overflow: "hidden",
    },
    // The picture stays in sight behind how far it has got, on the box's own
    // ground so that the words read over a light photo and a dark one alike.
    thumbOver: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "flex-end", paddingBottom: space["2xs"] },
    percent: {
      ...typography.micro,
      fontWeight: fontWeight.medium,
      fontVariant: ["tabular-nums"],
      color: colors.textPrimary,
      paddingHorizontal: space["2xs"],
      borderRadius: radius.control,
      overflow: "hidden",
      backgroundColor: colors.composerSurface,
    },
    // The cross sits on the picture's corner, on a disc of the box's own
    // ground so it reads over a light photo and a dark one alike.
    thumbRemove: {
      position: "absolute",
      top: space["3xs"],
      right: space["3xs"],
      width: REMOVE_SIZE,
      height: REMOVE_SIZE,
      borderRadius: REMOVE_SIZE / 2,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.composerSurface,
    },
    tagRemove: {
      width: REMOVE_SIZE,
      height: REMOVE_SIZE,
      borderRadius: radius.control,
      alignItems: "center",
      justifyContent: "center",
    },
    pressed: { backgroundColor: colors.controlFillPressed },
    why: { flexDirection: "row", alignItems: "flex-start", gap: space.md, paddingHorizontal: space.lg },
    whyText: { ...typography.meta, color: colors.toneError, flex: 1 },
    retry: { ...typography.meta, fontWeight: fontWeight.medium, color: colors.textPrimary },
    retryPressed: { opacity: 0.6 },
  });
};
