import { StyleSheet, View } from "react-native";

import { useTheme } from "../theme/ThemeProvider";
import { radius, space } from "../theme/tokens";

/**
 * How a body of work splits across its stages, as one bar: done, in review, in
 * progress and what remains, always in that order, each as wide as its count.
 * The desktop's StackedProgress is the same bar. It is only drawn: whatever
 * holds it says the counts in words.
 */
export function StackedBar({
  done,
  inReview = 0,
  inProgress = 0,
  remaining = 0,
}: {
  done: number;
  inReview?: number;
  inProgress?: number;
  remaining?: number;
}) {
  const { colors } = useTheme();
  const parts = [
    { key: "done", value: done, color: colors.toneGood },
    { key: "review", value: inReview, color: colors.toneWarn },
    { key: "progress", value: inProgress, color: colors.toneInfo },
    { key: "remaining", value: remaining, color: colors.borderDefault },
  ].filter((part) => part.value > 0);
  return (
    <View style={[styles.bar, parts.length === 0 ? { backgroundColor: colors.borderSubtle } : null]}>
      {parts.map((part) => (
        <View key={part.key} style={[styles.part, { flexGrow: part.value, backgroundColor: part.color }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderRadius: radius.chip, flexDirection: "row", gap: space["3xs"], height: 4, overflow: "hidden" },
  part: { borderRadius: radius.chip, flexBasis: 0 },
});
