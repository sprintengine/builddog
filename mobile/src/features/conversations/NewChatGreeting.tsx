import { useState } from "react";
import { Keyboard, Pressable, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { MobileSession } from "../../api/types";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, space, type Theme } from "../../theme/tokens";
import { ChatDog } from "../dog/ChatDog";
import { DogGlyph } from "../dog/DogFigure";
import { useDogOn } from "../dog/useDogOn";
import { copy } from "../../../../src/shared/copy";

const HOUND_SIZE = 72;
const LINE_HEIGHT = 38;
/** The back button's row, which the greeting keeps clear of. */
const BAR = 48;

/**
 * What New chat says over its box, centred in the room above it as on the
 * desktop: the brand's hound, or Dog himself where the desktop runs him, and
 * one line. When the keyboard leaves little room the hound goes first and then
 * the line. Tapping here puts the keyboard away.
 */
export function NewChatGreeting({ session }: { session: MobileSession | null }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const dogOn = useDogOn(session);
  const [height, setHeight] = useState(0);
  const top = insets.top + BAR;
  const room = height - top;
  const line = room >= LINE_HEIGHT + space.xl;
  const hound = room >= LINE_HEIGHT + HOUND_SIZE + space["4xl"] * 2;
  return (
    <Pressable
      accessible={false}
      onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
      onPress={Keyboard.dismiss}
      style={[styles.room, { paddingTop: top }]}
    >
      {hound ? (
        dogOn ? (
          <ChatDog activeTurn={false} awaitingApproval={false} entries={[]} size={HOUND_SIZE} />
        ) : (
          <DogGlyph color={colors.textPrimary} size={HOUND_SIZE} />
        )
      ) : null}
      {line ? (
        <Text accessibilityRole="header" adjustsFontSizeToFit numberOfLines={1} style={styles.line}>
          {copy.workspace.agentComposer.newAgentPanel.whatShouldWeBuild}
        </Text>
      ) : null}
    </Pressable>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    room: {
      flex: 1,
      minHeight: 0,
      alignItems: "center",
      justifyContent: "center",
      gap: space.lg,
      paddingHorizontal: space["3xl"],
      overflow: "hidden",
    },
    line: {
      color: colors.textPrimary,
      fontSize: 32,
      fontWeight: fontWeight.emphasis,
      lineHeight: LINE_HEIGHT,
      letterSpacing: -0.9,
      textAlign: "center",
    },
  });
