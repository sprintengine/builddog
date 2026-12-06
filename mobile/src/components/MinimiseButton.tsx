import { Pressable, StyleSheet } from "react-native";

import { ChevronIcon, iconSize } from "./glyphs";
import { useThemedStyles } from "../theme/ThemeProvider";
import { radius, space, type Theme } from "../theme/tokens";

/** The button's size: the height of a chat pill, so it sits level with them. */
export const MINIMISE_BUTTON_SIZE = 32;

/**
 * The phone's one minimise control, as the desktop has one (`ui/ChatPill.tsx`):
 * round, a hairline, a chevron. Down hides or minimises (the pills, the tray);
 * up opens the minimised tray. The pills and the tray each drew their own, at
 * two sizes with two borders, until they shared this. Where it floats over
 * the conversation, as at the end of the pills, it is `filled` with the
 * conversation's paper, so that the messages under it do not show through.
 */
export function MinimiseButton({
  direction = "down",
  filled = false,
  label,
  onPress,
}: {
  direction?: "up" | "down";
  filled?: boolean;
  label: string;
  onPress: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      hitSlop={space.sm}
      onPress={onPress}
      style={({ pressed }) => [styles.button, filled ? styles.filled : null, pressed ? styles.pressed : null]}
    >
      <ChevronIcon direction={direction} size={iconSize.xs} tone="textMuted" />
    </Pressable>
  );
}

function createStyles({ colors }: Theme) {
  return StyleSheet.create({
    button: {
      width: MINIMISE_BUTTON_SIZE,
      height: MINIMISE_BUTTON_SIZE,
      borderRadius: radius.chip,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: colors.borderDefault,
      alignItems: "center",
      justifyContent: "center",
    },
    filled: { backgroundColor: colors.agentSurface },
    pressed: { backgroundColor: colors.bgHover },
  });
}
