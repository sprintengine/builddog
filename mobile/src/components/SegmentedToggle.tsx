import { Pressable, StyleSheet, Text, View } from "react-native";

import { useThemedStyles } from "../theme/ThemeProvider";
import { radius, space, typography, type Theme, fontWeight } from "../theme/tokens";

export interface SegmentOption<TValue extends string> {
  value: TValue;
  label: string;
}

/**
 * The segmented control: a soft well with the chosen segment raised on it. The
 * lift and the stronger ink mark the choice, so it never reads by colour alone.
 */
export function SegmentedToggle<TValue extends string>({
  options,
  value,
  onChange,
  compact = false,
}: {
  options: readonly SegmentOption<TValue>[];
  value: TValue;
  onChange: (next: TValue) => void;
  /** As tall as the small controls it stands in a row with, and as wide as its words. */
  compact?: boolean;
}) {
  const styles = useThemedStyles(createStyles);

  return (
    <View style={[styles.group, compact ? styles.compact : null]}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            accessibilityLabel={option.label}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            hitSlop={compact ? { top: space.sm, bottom: space.sm } : undefined}
            key={option.value}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [
              styles.segment,
              compact ? styles.compactSegment : null,
              selected ? styles.segmentOn : null,
              pressed && !selected ? styles.segmentPressed : null,
            ]}
          >
            <Text numberOfLines={1} style={[styles.label, compact ? styles.compactLabel : null, selected ? styles.labelOn : null]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = ({ colors, depth }: Theme) =>
  StyleSheet.create({
    group: {
      flexDirection: "row",
      height: 48,
      padding: space["3xs"],
      borderRadius: radius.chip,
      backgroundColor: colors.bgWell,
    },
    segment: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.chip,
    },
    compact: { height: 34 },
    compactSegment: { flexGrow: 0, flexShrink: 0, flexBasis: "auto", paddingHorizontal: space.lg },
    // The group is as wide as its words, and a word that may shrink there shrinks to nothing on Android.
    compactLabel: { fontSize: typography.meta.fontSize, flexShrink: 0 },
    segmentOn: {
      backgroundColor: colors.thumbFill,
      boxShadow: depth.thumb,
    },
    segmentPressed: {
      backgroundColor: colors.bgHover,
    },
    // A tab at rest is muted and the chosen one is the strongest ink at medium
    // weight, as the desktop's navigation rows are and the phone's other tabs
    // (the schedule sheet's) already were.
    label: {
      ...typography.body,
      fontWeight: fontWeight.medium,
      color: colors.textMuted,
      flexShrink: 1,
    },
    labelOn: {
      color: colors.textPrimary,
    },
  });
