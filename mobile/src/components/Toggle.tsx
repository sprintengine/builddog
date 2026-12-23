import { Pressable, StyleSheet, View } from "react-native";

import { FocusRing, useFocusRing } from "./FocusRing";
import { useThemedStyles } from "../theme/ThemeProvider";
import { hitTargetMin, radius, space, type Theme } from "../theme/tokens";

/**
 * The settings switch.
 *
 * `accessibilityRole="switch"` rather than a button, so the screen reader says
 * "on"/"off" instead of leaving the state to the caller's label — the visual
 * state here is carried by position and fill, neither of which VoiceOver reads.
 * Accent on, `bgSelected` off, with a raised knob that sits on the track.
 */
export function Toggle({
  value,
  onValueChange,
  label,
  hint,
  disabled = false,
}: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  label: string;
  /** What a screen reader adds to the label. */
  hint?: string;
  disabled?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const { focused, focusProps } = useFocusRing();

  return (
    <Pressable
      accessibilityHint={hint}
      accessibilityLabel={label}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      {...focusProps}
      style={styles.hit}
    >
      <View style={[styles.track, value ? styles.trackOn : null, disabled ? styles.disabled : null]}>
        <View style={[styles.knob, value ? styles.knobOn : null]} />
        {focused && !disabled ? <FocusRing radius={radius.chip} /> : null}
      </View>
    </Pressable>
  );
}

const createStyles = ({ colors, depth, isDark }: Theme) =>
  StyleSheet.create({
    hit: {
      minHeight: hitTargetMin,
      justifyContent: "center",
      paddingLeft: space.md,
    },
    track: {
      position: "relative",
      width: 50,
      height: 30,
      borderRadius: 15,
      justifyContent: "center",
      borderWidth: 1,
      borderColor: colors.cardRing,
      backgroundColor: colors.bgSelected,
    },
    trackOn: {
      borderColor: "transparent",
      backgroundColor: colors.accentFill,
    },
    knob: {
      position: "absolute",
      left: 2,
      width: 24,
      height: 24,
      borderRadius: 12,
      backgroundColor: isDark ? colors.textMuted : colors.controlFill,
      boxShadow: depth.thumb,
    },
    knobOn: {
      left: 22,
      backgroundColor: colors.textOnAccent,
    },
    disabled: {
      opacity: 0.45,
    },
  });
