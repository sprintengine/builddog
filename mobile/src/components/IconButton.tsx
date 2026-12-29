import { type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { FocusRing, useFocusRing } from "./FocusRing";
import { useThemedStyles } from "../theme/ThemeProvider";
import { hitTargetMin, radius, type Theme } from "../theme/tokens";

interface IconButtonProps {
  /** Accessible name. The glyph itself is decorative here, so this is the only name. */
  label: string;
  /** A glyph from `src/components/glyphs/`. Never a Unicode character. */
  icon: ReactNode;
  onPress: () => void;
  /** For a button that turns something on: whether it is on. */
  selected?: boolean;
}

/**
 * The app's one icon button, with the 44 pt touch target that the hand-drawn
 * copies it replaced did not meet.
 */
export function IconButton({ label, icon, onPress, selected }: IconButtonProps) {
  const styles = useThemedStyles(createStyles);
  const { focused, focusProps } = useFocusRing();

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      {...(selected === undefined ? {} : { accessibilityState: { selected } })}
      onPress={onPress}
      {...focusProps}
      style={({ pressed }) => [
        styles.button,
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={styles.glyph}>{icon}</View>
      {focused ? <FocusRing radius={radius.control} /> : null}
    </Pressable>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    button: {
      // Positioning context for the focus ring, which is an absolutely-positioned
      // sibling so it costs no layout.
      position: "relative",
      width: hitTargetMin,
      height: hitTargetMin,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.control,
    },
    pressed: {
      backgroundColor: theme.colors.bgHover,
    },
    glyph: {
      alignItems: "center",
      justifyContent: "center",
    },
  });
