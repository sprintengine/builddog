import { memo, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { savedArtifactOf, type RowTool } from "../../../../packages/conversation-timeline/src/public";
import type { StudioArtifact } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import { useVisualComments } from "../../components/document/visualComments";
import { ArtifactGlyph, ExpandIcon, iconSize } from "../../components/glyphs";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, hitTargetMin, raisedCard, space, typography, type Theme } from "../../theme/tokens";
import { ArtifactFailed, ArtifactPreview, ArtifactWait } from "./ArtifactBody";
import type { ArtifactTarget, ChatArtifacts } from "./chatArtifacts";
import { useArtifactList, useArtifactVersion } from "./useChatArtifacts";

// What the chat's agent made and named (`artifact.save`), where it saved it:
// its name, its version, and what it looks like, as the desktop draws it. The
// whole card opens it. An older save keeps its line and drops its preview once
// there is a newer version, so a page that was worked on ten times is drawn
// once.

const words = copy.panels.agentChat.artifacts;

/** Opens an artifact full screen, with what the opener knows of it and of the chat that owns it. */
export type OpenArtifact = (
  target: Pick<ArtifactTarget, "artifactId" | "version" | "turnId" | "title" | "format" | "owner" | "under"> &
    // Only for one that a subagent of the open chat made, with its machine where that is another.
    Partial<Pick<ArtifactTarget, "deviceId" | "workspaceId" | "agentId">>,
) => void;

export const ArtifactCard = memo(function ArtifactCard({
  tool,
  artifacts,
  onOpen,
  fallback,
}: {
  tool: RowTool;
  artifacts: ChatArtifacts;
  onOpen: OpenArtifact;
  /** Drawn instead of one that the chat's desktop no longer keeps. */
  fallback: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const saved = savedArtifactOf(tool);
  const list = useArtifactList(artifacts);
  const { turnId } = useVisualComments();
  const artifact = saved ? list?.find((each) => each.id === saved.artifactId) : undefined;
  if (!saved || (list && !artifact)) return <>{fallback}</>;
  const { artifactId, title, version } = saved;
  const newest = artifact?.versions[0]?.version === version;
  return (
    <Pressable
      accessibilityLabel={words.open(title, version)}
      accessibilityRole="button"
      onPress={() =>
        onOpen({ artifactId, version, title, ...(turnId ? { turnId } : {}), ...(artifact ? { format: artifact.format } : {}) })
      }
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
    >
      <View style={styles.head}>
        <ArtifactGlyph format={artifact?.format ?? null} size={iconSize.sm} />
        <Text numberOfLines={1} style={styles.title}>
          {title}
        </Text>
        <Text style={styles.version}>{words.version(version)}</Text>
        <ExpandIcon size={iconSize.xs} tone="textMuted" />
      </View>
      {artifact && newest ? <Preview artifact={artifact} artifacts={artifacts} version={version} /> : null}
    </Pressable>
  );
});

function Preview({ artifact, artifacts, version }: { artifact: StudioArtifact; artifacts: ChatArtifacts; version: number }) {
  const styles = useThemedStyles(createStyles);
  const { read } = useArtifactVersion(artifacts, artifact.id, version);
  return (
    <View style={styles.preview}>
      {!read ? (
        <ArtifactWait />
      ) : read.ok ? (
        <ArtifactPreview content={read} format={artifact.format} title={artifact.title} />
      ) : (
        // Opening it asks again, so the card offers nothing of its own to press.
        <ArtifactFailed message={read.gone ? words.gone : read.message} />
      )}
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    card: { marginVertical: space.xs, ...raisedCard(theme), overflow: "hidden" },
    pressed: { opacity: 0.8 },
    head: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: hitTargetMin, paddingHorizontal: space.lg },
    title: { ...typography.body, fontSize: 14, fontWeight: fontWeight.medium, color: theme.colors.textPrimary, flex: 1, minWidth: 0 },
    version: { ...typography.meta, color: theme.colors.textMuted },
    preview: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  });
