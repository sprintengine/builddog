import { Linking, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from "react-native";

import {
  iconSize,
  MachineGlyph,
  PullRequestStateGlyph,
  RemoteMachineGlyph,
} from "../../components/glyphs";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { radius, space, touchSlop, typography, type Theme } from "../../theme/tokens";
import {
  desktopMachineMark,
  pullRequestMarkLabel,
  pullRequestUrl,
  type MachineMarkView,
  type PullRequestMarkView,
} from "./chatMarks";

/** A machine's glyph in its colour, then its name in the caller's text ink. */
export function MachineMarkLabel({
  mark,
  textStyle,
  size = iconSize.xs,
}: {
  mark: MachineMarkView;
  textStyle: StyleProp<TextStyle>;
  size?: number;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.markLabel}>
      <MachineGlyph colour={mark.colour} kind={mark.kind} size={size} />
      <Text numberOfLines={1} style={textStyle}>
        {mark.label}
      </Text>
    </View>
  );
}

/**
 * A paired desktop's glyph where the phone chooses between desktops: its own
 * mark when its identity sent one, else the Beam in muted ink.
 */
export function DesktopGlyph({
  desktop,
  size = iconSize.xs,
}: {
  desktop: { deviceId: string; name: string; machineMark?: { kind: string; color: string } | null };
  size?: number;
}) {
  const mark = desktopMachineMark(desktop);
  return mark ? (
    <MachineGlyph colour={mark.colour} kind={mark.kind} size={size} />
  ) : (
    <RemoteMachineGlyph size={size} />
  );
}

/**
 * Opens a pull request in the browser: the address the desktop listed, checked
 * again here, so nothing but a web page is ever handed to the system.
 */
export function openPullRequest(mark: Pick<PullRequestMarkView, "url">): void {
  const url = pullRequestUrl(mark.url);
  if (!url) return;
  void Linking.openURL(url).catch(() => {
    /* No browser to hand it to; the row stays as it was. */
  });
}

/** The mark's drawn height: one line of meta text. */
const PR_MARK_HEIGHT = typography.meta.lineHeight;

/**
 * A chat's pull request: its state's drawing in the state's tone and its
 * number, opening the pull request in the browser. Its own tap target inside
 * a row that is one too, padded out to the touch floor. A screen reader does
 * not reach it inside a list row, which speaks as one element; the row offers
 * the same action (`accessibilityActions`).
 */
export function PullRequestMarkButton({ mark, onOpen }: { mark: PullRequestMarkView; onOpen?: () => void }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityLabel={pullRequestMarkLabel(mark, onOpen ? "here" : "browser")}
      accessibilityRole={onOpen ? "button" : "link"}
      hitSlop={touchSlop(PR_MARK_HEIGHT)}
      onPress={onOpen ?? (() => openPullRequest(mark))}
      style={({ pressed }) => [styles.pr, pressed ? styles.pressed : null]}
    >
      <PullRequestStateGlyph color={colors[mark.tone]} size={iconSize.xs} state={mark.state} />
      <Text style={styles.prText}>{mark.text}</Text>
    </Pressable>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    markLabel: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      flexShrink: 1,
      minWidth: 0,
    },
    pr: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: PR_MARK_HEIGHT,
      gap: space["2xs"],
      flexShrink: 0,
      paddingHorizontal: space["2xs"],
      borderRadius: radius.control,
    },
    pressed: {
      backgroundColor: colors.bgHover,
    },
    prText: {
      ...typography.meta,
      color: colors.textMuted,
      fontVariant: ["tabular-nums"],
    },
  });
