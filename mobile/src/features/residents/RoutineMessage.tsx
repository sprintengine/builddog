import { StyleSheet, Text, View } from "react-native";

import { iconSize, ScheduleIcon } from "../../components/glyphs";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, raisedCard, space, typography, type Theme } from "../../theme/tokens";

/**
 * What a routine sent to its agent, in the agent's chat. It stands in the
 * middle with the routine's title, so that it never reads as something that
 * the person wrote.
 */
export function RoutineMessage({ title, prompt }: { title: string; prompt: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessible style={styles.card}>
      <View style={styles.head}>
        <ScheduleIcon size={iconSize.sm} tone="textMuted" />
        <Text numberOfLines={2} style={styles.title}>
          {title}
        </Text>
      </View>
      <Text numberOfLines={2} style={styles.prompt}>
        {prompt}
      </Text>
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    card: {
      ...raisedCard(theme),
      alignSelf: "center",
      maxWidth: "84%",
      gap: space["3xs"],
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
      borderRadius: radius.shell,
    },
    head: { flexDirection: "row", alignItems: "center", gap: space.xs },
    title: { ...typography.body, flexShrink: 1, fontWeight: fontWeight.medium, color: theme.colors.textPrimary },
    prompt: { ...typography.meta, color: theme.colors.textMuted },
  });
