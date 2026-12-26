import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { ChevronIcon, iconSize } from "../../components/glyphs";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { raisedControl, space, touchSlop, typography, withAlpha, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import {
  USER_MESSAGE_FOLD_LINES,
  USER_MESSAGE_FOLD_MIN_HIDDEN_LINES,
  userMessageFoldHeight,
} from "../../../../src/shared/user-message-fold";

// The messages opened with "Show full message", by their words, so one stays
// open when its row scrolls away and back, and when the desktop's record of it
// takes the place of the phone's own.
const opened = new Set<string>();

/**
 * A long message that the person sent, folded to its first lines as the
 * desktop folds it, with the way to the rest under them.
 */
export function SentWordsFold({ words, lineHeight, children }: { words: string; lineHeight: number; children: ReactNode }) {
  const theme = useTheme();
  const styles = useThemedStyles(createStyles);
  const line = lineHeight * useWindowDimensions().fontScale;
  const [height, setHeight] = useState<number | null>(null);
  const [open, setOpen] = useState(() => opened.has(words));
  const folded = height === null ? null : userMessageFoldHeight(height, line);
  // Until it has been measured it takes at most the tallest height that never
  // folds, so a wall of text is not drawn whole for a moment.
  const cap = open ? undefined : height === null ? line * (USER_MESSAGE_FOLD_LINES + USER_MESSAGE_FOLD_MIN_HIDDEN_LINES) : (folded ?? undefined);
  const ground = raisedControl(theme).backgroundColor;
  const label = open ? copy.panels.agentChat.userMessageFold.showLess : copy.panels.agentChat.userMessageFold.showFullMessage;
  return (
    <View style={styles.fold}>
      <View style={[styles.clip, { maxHeight: cap }]}>
        <View onLayout={(event) => setHeight(event.nativeEvent.layout.height)} style={styles.whole}>
          {children}
        </View>
        {folded !== null && !open ? (
          <View
            pointerEvents="none"
            style={[styles.fade, { height: line * 2, experimental_backgroundImage: `linear-gradient(${withAlpha(ground, 0)}, ${ground})` }]}
          />
        ) : null}
      </View>
      {folded !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          hitSlop={touchSlop(CONTROL_HEIGHT, CONTROL_HEIGHT)}
          onPress={() => {
            if (open) opened.delete(words);
            else opened.add(words);
            setOpen(!open);
          }}
          style={({ pressed }) => [styles.control, pressed ? styles.pressed : null]}
        >
          <Text style={styles.label}>{label}</Text>
          <ChevronIcon direction={open ? "down" : "right"} size={iconSize.xs} tone="textSubtle" />
        </Pressable>
      ) : null}
    </View>
  );
}

const CONTROL_HEIGHT = 24;

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    fold: { gap: space.xs },
    clip: { overflow: "hidden" },
    // Its own height whatever room the clip leaves it: that height is what is measured.
    whole: { flexShrink: 0 },
    fade: { position: "absolute", left: 0, right: 0, bottom: 0 },
    control: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: space.xs, minHeight: CONTROL_HEIGHT },
    label: { ...typography.meta, color: colors.textSubtle },
    pressed: { opacity: 0.6 },
  });
