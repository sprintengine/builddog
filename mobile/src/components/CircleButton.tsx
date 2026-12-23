import { type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { FocusRing, useFocusRing } from "./FocusRing";
import { useThemedStyles } from "../theme/ThemeProvider";
import { floatingControl, hitTargetMin, radius, raisedControl, space, type Theme } from "../theme/tokens";

interface CircleButtonProps {
  /** Accessible name. The glyph is decorative, so this is the only name. */
  label: string;
  icon: ReactNode;
  onPress: () => void;
  disabled?: boolean;
  /**
   * `raised` is the default: a 40pt disc lifted off its ground by a hairline,
   * a lit edge and a small drop. `floating` has a deeper drop, for a button
   * over content that scrolls under it. `quiet` drops the disc for a bare
   * glyph. `primary` is New chat's button: the primary fill, one per screen.
   */
  variant?: "raised" | "floating" | "quiet" | "primary";
  /** Held open while a popover this button owns is showing. */
  active?: boolean;
  /** A red dot at the top-right — the bell with something waiting behind it. */
  badge?: boolean;
  /**
   * Edged in the accent: the one control in the bar asking to be
   * pressed (an app update waiting), like the desktop rail's lit update glyph.
   * The glyph passed in wears `accentPrimary` ink; the disc is never filled with it.
   */
  lit?: boolean;
  /** 40 for the top bar, 60 for the floating compose button. */
  size?: number;
}

/**
 * The circular icon button, the phone's one round control: every top bar's back
 * button and actions, and the button that starts a chat. `IconButton` stays
 * for a bare glyph inside a surface, such as a sheet's close.
 */
export function CircleButton({
  label,
  icon,
  onPress,
  disabled = false,
  variant = "raised",
  active = false,
  badge = false,
  lit = false,
  size = 40,
}: CircleButtonProps) {
  const styles = useThemedStyles(createStyles);
  const { focused, focusProps } = useFocusRing();
  // The drawn disc may be 40pt, but nothing interactive goes under the touch
  // floor: the Pressable pads out around the disc instead of shrinking to it.
  const pad = Math.max(0, (hitTargetMin - size) / 2);

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled, expanded: active }}
      disabled={disabled}
      onPress={onPress}
      {...focusProps}
      style={{ padding: pad }}
    >
      {({ pressed }) => (
        <View
          style={[
            styles.disc,
            { width: size, height: size, borderRadius: size / 2 },
            variant === "quiet" ? styles.quiet : null,
            variant === "floating" ? styles.floating : null,
            variant === "primary" ? styles.primary : null,
            active ? styles.active : null,
            lit ? styles.lit : null,
            pressed && !disabled ? styles.pressed : null,
            pressed && !disabled && variant !== "primary" ? styles.pressedFill : null,
            disabled ? styles.disabled : null,
          ]}
        >
          {icon}
          {badge ? <View style={styles.badge} /> : null}
          {focused && !disabled ? <FocusRing radius={radius.chip} /> : null}
        </View>
      )}
    </Pressable>
  );
}

const createStyles = (theme: Theme) => {
  const { colors, depth } = theme;
  return StyleSheet.create({
    disc: {
      position: "relative",
      alignItems: "center",
      justifyContent: "center",
      ...raisedControl(theme),
    },
    floating: floatingControl(theme),
    quiet: {
      backgroundColor: "transparent",
      borderColor: "transparent",
      boxShadow: "none",
    },
    primary: {
      backgroundColor: colors.buttonBg,
      borderWidth: 0,
      boxShadow: `${depth.primary}, ${depth.float}`,
    },
    // The button stays lit while what it opened is showing.
    active: {
      backgroundColor: colors.bgSelected,
    },
    // The one press every control shares.
    pressed: {
      transform: [{ scale: 0.95 }],
    },
    pressedFill: {
      backgroundColor: colors.controlFillPressed,
    },
    lit: {
      borderColor: colors.accentPrimary,
    },
    disabled: {
      opacity: 0.4,
    },
    // Ringed in the disc's fill so the dot reads as sitting on top of the glyph
    // rather than as part of it.
    badge: {
      position: "absolute",
      top: space.sm,
      right: space.sm,
      width: 8,
      height: 8,
      borderRadius: 4,
      borderWidth: 2,
      borderColor: colors.controlFill,
      backgroundColor: colors.toneError,
    },
  });
};
