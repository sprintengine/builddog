import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { StudioArtifact } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import { formatTimestamp } from "../../components/formatTimestamp";
import { ArtifactGlyph, iconSize, PullRequestStateGlyph } from "../../components/glyphs";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, raisedCard, space, typography, withAlpha, type Theme } from "../../theme/tokens";
import type { PhonePillPullRequest } from "./chatPillsLogic";
import { pullRequestRepository } from "./projectOutputs";

// One thing to a card, in lists of what a chat or a project has: a tinted tile
// that says what kind it is, its name, and one quiet line under it.

const words = copy.phone.conversations.outputs;
const TILE = 40;

export function OutputCard({
  tile,
  tint,
  title,
  line,
  label,
  onPress,
}: {
  tile: ReactNode;
  /** The tile's wash, for a kind or a state that has a colour of its own. */
  tint?: string;
  title: string;
  line: ReactNode;
  /** What a screen reader says, when the title and the line are not all of it. */
  label?: string;
  onPress: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
    >
      <View style={[styles.tile, tint ? { backgroundColor: withAlpha(tint, 0.16) } : null]}>{tile}</View>
      <View style={styles.words}>
        <Text numberOfLines={2} style={styles.title}>
          {title}
        </Text>
        <Text numberOfLines={2} style={styles.line}>
          {line}
        </Text>
      </View>
    </Pressable>
  );
}

/** Something that an agent made and named: what it is, who made it where that is worth saying, and when. */
export function ArtifactOutput({
  artifact,
  from,
  onPress,
}: {
  artifact: StudioArtifact;
  from?: string | null;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const ink = { page: colors.pillPr, document: colors.pillTasks, diagram: colors.pillWorkflow, picture: colors.pillSkills }[artifact.format];
  const at = artifact.versions[0]?.at;
  return (
    <OutputCard
      line={[words.format[artifact.format], from, at ? formatTimestamp(new Date(at).toISOString()) : null].filter(Boolean).join(" · ")}
      onPress={onPress}
      tile={<ArtifactGlyph format={artifact.format} ink={ink} size={iconSize.md} />}
      tint={ink}
      title={artifact.title}
    />
  );
}

/** A pull request: its state in the state's colour, its number, and where it is. */
export function PullRequestOutput({ pullRequest, onPress }: { pullRequest: PhonePillPullRequest; onPress: () => void }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const { state, number, title, url } = pullRequest;
  const ink = { open: colors.toneGood, merged: colors.toneMerged, closed: colors.toneError }[state];
  const rest = [`#${number}`, pullRequestRepository(url)].filter(Boolean).join(" · ");
  return (
    <OutputCard
      label={`${title || `#${number}`}. ${words.state[state]} · ${rest}`}
      line={
        <>
          <Text style={[styles.state, { color: ink }]}>{words.state[state]}</Text>
          {` · ${rest}`}
        </>
      }
      onPress={onPress}
      tile={<PullRequestStateGlyph color={ink} size={iconSize.md} state={state} />}
      tint={ink}
      title={title || `#${number}`}
    />
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    card: {
      ...raisedCard(theme),
      flexDirection: "row",
      alignItems: "center",
      gap: space.lg,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      minHeight: TILE + 2 * space.lg,
    },
    pressed: { opacity: 0.7 },
    tile: {
      width: TILE,
      height: TILE,
      borderRadius: radius.control,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.bgWell,
    },
    words: { flex: 1, minWidth: 0, gap: space["3xs"] },
    title: { ...typography.body, color: colors.textPrimary, fontWeight: fontWeight.medium },
    line: { ...typography.meta, color: colors.textMuted },
    state: { fontWeight: fontWeight.medium },
  });
};
