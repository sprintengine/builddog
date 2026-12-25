import { type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useThemedStyles } from "../theme/ThemeProvider";
import { radius, space, typography, type Theme } from "../theme/tokens";

/**
 * The chip: a glyph and a short name in a rounded 22pt slab.
 *
 * It is what replaced bare words on a row (words give way to glyphs): a project,
 * a desktop and a branch each carry the studio's own mark rather than a label
 * saying which kind of thing they are, so three facts fit on one line of a
 * 390pt row where three labelled phrases did not.
 *
 * Type is `micro` — the smallest step on the ramp — because the row's title is
 * the priority and the chips are its footnote. The design called for 11.5pt;
 * the ramp's 11 is the step, and half a point is below the rendering floor.
 */
export function Chip({ icon, label }: { icon?: ReactNode; label: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessibilityLabel={label} accessibilityRole="text" style={styles.chip}>
      {icon}
      <Text numberOfLines={1} style={styles.label}>
        {label}
      </Text>
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: space["2xs"],
      height: 22,
      paddingLeft: space.xs,
      paddingRight: space.xs,
      borderRadius: radius.control,
      borderWidth: 1,
      borderColor: colors.cardRing,
      backgroundColor: colors.controlFill,
      flexShrink: 1,
      minWidth: 0,
    },
    label: {
      ...typography.micro,
      color: colors.textDefault,
      flexShrink: 1,
    },
  });
