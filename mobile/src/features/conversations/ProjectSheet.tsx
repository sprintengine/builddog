import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { ConversationSubagent } from "../../../../packages/conversation-protocol/src/public";
import type { StudioProjectRoutine } from "../../../../packages/studio-protocol/src/public";
import {
  PROJECT_THREAD_GROUPS,
  projectThreadLine,
  type MadeInProject,
  type ProjectNow,
  type ProjectThreadGroup,
} from "../../../../src/shared/conversation/projectThreads";
import { copy } from "../../../../src/shared/copy";
import { folderNamesApart } from "../../../../src/shared/paths";
import { BottomSheet } from "../../components/BottomSheet";
import { ArtifactGlyph, ChevronIcon, CliLogo, iconSize, PullRequestStateGlyph } from "../../components/glyphs";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { hitTargetMin, space, typography, type Theme } from "../../theme/tokens";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import type { PhoneProject } from "../projects/phoneProjects";
import { ProjectRoutineRows, ProjectRoutineSheets } from "../projects/ProjectRoutines";
import { cliForChatProvider } from "./launchLogic";
import type { PhonePillPullRequest } from "./chatPillsLogic";

// A project's threads, its routines and what was made, over its chat: the desktop's card
// beside a project's chat (`ProjectDetails.tsx`), as a sheet. The threads are
// grouped by what the person has to do about them, and the ones that are done
// are counted until they are asked for.

const words = copy.projects.threads;

export function ProjectSheet({
  visible,
  project,
  now,
  onClose,
  onOpenThread,
  onOpenArtifact,
  onOpenPullRequest,
}: {
  visible: boolean;
  project: PhoneProject;
  now: ProjectNow;
  onClose: () => void;
  onOpenThread?: (thread: ConversationSubagent) => void;
  onOpenArtifact?: (made: MadeInProject) => void;
  onOpenPullRequest: (pullRequest: PhonePillPullRequest) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const [doneOpen, setDoneOpen] = useState(false);
  const [routine, setRoutine] = useState<StudioProjectRoutine | null>(null);
  const handoff = useSheetHandoff();
  const leaving =
    <T,>(go: ((it: T) => void) | undefined) =>
    (it: T) => {
      onClose();
      go?.(it);
    };
  const openThread = leaving(onOpenThread);
  const openArtifact = leaving(onOpenArtifact);
  const openPullRequest = leaving(onOpenPullRequest);
  const rows = (group: ProjectThreadGroup) =>
    now.groups[group].map((thread) => (
      <ThreadRow
        key={thread.agentId}
        thread={thread}
        waits={group === "waiting"}
        line={projectThreadLine(thread, now.shownOf(thread))}
        made={now.artifacts.filter((each) => each.agentId === thread.agentId)}
        onOpen={openThread}
        onOpenArtifact={openArtifact}
        onOpenPullRequest={openPullRequest}
      />
    ));
  return (
    <>
      <BottomSheet visible={visible} onClose={onClose} onDismiss={handoff.onDismiss} title={project.name}>
        {project.repositories.length ? (
          <Text numberOfLines={2} style={[styles.line, styles.repositories]}>
            {folderNamesApart(project.repositories).join(", ")}
          </Text>
        ) : null}
        {now.threads.length === 0 ? <Text style={styles.line}>{words.none}</Text> : null}
        {PROJECT_THREAD_GROUPS.map((group) => {
          const count = now.groups[group].length;
          if (count === 0) return null;
          if (group !== "done")
            return (
              <View key={group} style={styles.group}>
                <Text accessibilityRole="header" style={styles.heading}>
                  {words.groups[group]}
                </Text>
                {rows(group)}
              </View>
            );
          return (
            <View key={group} style={styles.group}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: doneOpen }}
                hitSlop={space.sm}
                onPress={() => setDoneOpen(!doneOpen)}
                style={({ pressed }) => [styles.fold, pressed ? styles.pressed : null]}
              >
                <Text style={styles.heading}>{words.doneCount(count)}</Text>
                <ChevronIcon direction={doneOpen ? "down" : "right"} size={iconSize.xs} tone="textSubtle" />
              </Pressable>
              {doneOpen ? rows(group) : null}
            </View>
          );
        })}
        <ProjectRoutineRows
          project={project}
          onPick={(picked) => {
            onClose();
            handoff.after(() => setRoutine(picked));
          }}
        />
        {now.artifacts.length > 0 ? (
          <View style={styles.group}>
            <Text accessibilityRole="header" style={styles.heading}>
              {copy.panels.agentChat.artifacts.artifacts}
            </Text>
            {now.artifacts.map((made) => (
              <Pressable
                key={`${made.agentId}:${made.artifact.id}`}
                accessibilityRole="button"
                onPress={() => openArtifact(made)}
                style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
              >
                <ArtifactGlyph format={made.artifact.format} size={iconSize.md} />
                <View style={styles.words}>
                  <Text numberOfLines={1} style={styles.name}>
                    {made.artifact.title}
                  </Text>
                  {made.thread ? (
                    <Text numberOfLines={1} style={styles.line}>
                      {words.madeBy(made.thread)}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            ))}
          </View>
        ) : null}
      </BottomSheet>
      <ProjectRoutineSheets project={project} picked={routine} onClose={() => setRoutine(null)} />
    </>
  );
}

function ThreadRow({
  thread,
  waits,
  line,
  made,
  onOpen,
  onOpenArtifact,
  onOpenPullRequest,
}: {
  thread: ConversationSubagent;
  waits: boolean;
  line: string;
  made: readonly MadeInProject[];
  onOpen: (thread: ConversationSubagent) => void;
  onOpenArtifact: (made: MadeInProject) => void;
  onOpenPullRequest: (pullRequest: PhonePillPullRequest) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const under = [
    ...(thread.pullRequests ?? []).map((pullRequest) => ({
      key: pullRequest.url,
      label: pullRequest.title || `#${pullRequest.number}`,
      glyph: <PullRequestStateGlyph state={pullRequest.state} size={iconSize.sm} color={colors.pillPr} />,
      open: () => onOpenPullRequest(pullRequest),
    })),
    ...made.map((each) => ({
      key: each.artifact.id,
      label: each.artifact.title,
      glyph: <ArtifactGlyph format={each.artifact.format} size={iconSize.sm} />,
      open: () => onOpenArtifact(each),
    })),
  ];
  return (
    <View>
      <Pressable
        accessibilityLabel={`${words.openThread(thread.title)}. ${line}`}
        accessibilityRole="button"
        onPress={() => onOpen(thread)}
        style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      >
        <CliLogo cli={cliForChatProvider(thread.providerId)} size={iconSize.md} />
        <View style={styles.words}>
          <Text numberOfLines={1} style={styles.name}>
            {thread.title}
          </Text>
          <Text numberOfLines={2} style={[styles.line, waits ? styles.waits : null]}>
            {line}
          </Text>
        </View>
      </Pressable>
      {under.map((each) => (
        <Pressable
          key={each.key}
          accessibilityRole="button"
          onPress={each.open}
          style={({ pressed }) => [styles.under, pressed ? styles.pressed : null]}
        >
          {each.glyph}
          <Text numberOfLines={1} style={[styles.line, styles.words]}>
            {each.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    repositories: { paddingBottom: space.md },
    group: { gap: space["2xs"], paddingBottom: space.md },
    heading: { ...typography.meta, color: colors.textSubtle },
    fold: { flexDirection: "row", alignItems: "center", gap: space.xs, alignSelf: "flex-start" },
    row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: hitTargetMin, paddingVertical: space["2xs"] },
    under: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      minHeight: hitTargetMin,
      // Under the thread's words, past its logo.
      paddingLeft: iconSize.md + space.md,
    },
    pressed: { opacity: 0.6 },
    words: { flex: 1, minWidth: 0 },
    name: { ...typography.body, color: colors.textPrimary },
    line: { ...typography.meta, color: colors.textMuted },
    waits: { color: colors.toneWarn },
  });
