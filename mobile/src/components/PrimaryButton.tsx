import { Pressable, StyleSheet, Text } from "react-native";

import { FocusRing, useFocusRing } from "./FocusRing";
import { useThemedStyles } from "../theme/ThemeProvider";
import { controlSize, radius, raisedControl, space, typography, type Theme, fontWeight } from "../theme/tokens";

interface PrimaryButtonProps {
  label: string;
  onPress: () => void;
  /**
   * `primary` is the raised fill: the accent in the BuildDog themes, the
   * inverse ink in Dark and Light. One per screen. `secondary` is a raised
   * control in the card's own colours, and `danger` is the same in danger ink.
   * `ghost` is a bare label for a tertiary action.
   */
  variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
  accessibilityLabel?: string;
}

export function PrimaryButton({
  label,
  onPress,
  variant = "primary",
  disabled = false,
  accessibilityLabel,
}: PrimaryButtonProps) {
  const { styles, labelStyles, pressedStyles } = useThemedStyles(createStyles);
  const { focused, focusProps } = useFocusRing();

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      {...focusProps}
      style={({ pressed }) => [
        styles.button,
        styles[variant],
        pressed && !disabled ? styles.pressed : null,
        pressed && !disabled ? pressedStyles[variant] : null,
        disabled ? styles.disabled : null,
      ]}
    >
      <Text style={[styles.label, labelStyles[variant]]}>{label}</Text>
      {focused && !disabled ? <FocusRing radius={radius.control} /> : null}
    </Pressable>
  );
}

const createStyles = (theme: Theme) => {
  const { colors, depth } = theme;
  return {
  styles: StyleSheet.create({
    button: {
      // The ring is an absolutely-positioned sibling, so the control must be its
      // positioning context.
      position: "relative",
      minHeight: controlSize.md,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.control,
      paddingHorizontal: space["2xl"],
      paddingVertical: space.md,
    },
    primary: {
      backgroundColor: colors.buttonBg,
      boxShadow: depth.primary,
    },
    secondary: raisedControl(theme),
    danger: raisedControl(theme),
    ghost: {
      backgroundColor: "transparent",
      paddingHorizontal: space.lg,
    },
    // A control that cannot be pressed does not catch the light.
    disabled: {
      opacity: 0.45,
      boxShadow: "none",
    },
    pressed: {
      transform: [{ scale: 0.97 }],
    },
    label: {
      ...typography.body,
      fontWeight: fontWeight.medium,
    },
  }),
  labelStyles: StyleSheet.create({
    primary: {
      color: colors.buttonInk,
    },
    secondary: {
      color: colors.textPrimary,
    },
    danger: {
      color: colors.toneError,
    },
    ghost: {
      color: colors.textMuted,
    },
  }),
  pressedStyles: StyleSheet.create({
    primary: {
      opacity: 0.9,
    },
    secondary: {
      backgroundColor: colors.controlFillPressed,
    },
    danger: {
      backgroundColor: colors.toneErrorSoft,
    },
    ghost: {
      backgroundColor: colors.bgHover,
    },
  }),
  };
};
