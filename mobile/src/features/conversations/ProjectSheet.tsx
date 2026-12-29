import { useState, type ReactNode } from "react";
import { Dimensions, Pressable, StyleSheet, Text, View } from "react-native";

import type { ConversationSubagent, ConversationWirePullRequest } from "../../../../packages/conversation-protocol/src/public";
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
import { ChevronIcon, CliLogo, iconSize } from "../../components/glyphs";
import { SegmentedToggle } from "../../components/SegmentedToggle";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import type { PhoneProject } from "../projects/phoneProjects";
import { ProjectRoutineRows, ProjectRoutineSheets } from "../projects/ProjectRoutines";
import { cliForChatProvider } from "./launchLogic";
import type { PhonePillPullRequest } from "./chatPillsLogic";
import { ArtifactOutput, OutputCard, PullRequestOutput } from "./OutputCard";
import { projectPullRequests } from "./projectOutputs";

// A project's threads, what they made and their pull requests, over its chat,
// one list at a time, each thing a card (owner ruling 2026-12-29: simple, and
// easy to read). The threads are grouped by what the person has to do about
// them, and the ones that are done are counted until they are asked for. The
// project's routines stand under its threads.

const words = copy.projects.threads;
const tabWords = copy.phone.conversations.outputs.tabs;

export type ProjectTab = "threads" | "artifacts" | "pullRequests";

export function ProjectSheet({
  visible,
  project,
  now,
  own,
  tab,
  onTab,
  onClose,
  onOpenThread,
  onOpenArtifact,
  onOpenPullRequest,
}: {
  visible: boolean;
  project: PhoneProject;
  now: ProjectNow;
  /** The pull requests that the project's own agent opened. */
  own: readonly ConversationWirePullRequest[];
  tab: ProjectTab;
  onTab: (tab: ProjectTab) => void;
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
    now.groups[group].map((thread) => {
      const line = projectThreadLine(thread, now.shownOf(thread));
      return (
        <OutputCard
          key={thread.agentId}
          label={`${words.openThread(thread.title)}. ${line}`}
          line={<Text style={group === "waiting" ? styles.waits : null}>{line}</Text>}
          onPress={() => openThread(thread)}
          tile={<CliLogo cli={cliForChatProvider(thread.providerId)} size={iconSize.md} />}
          title={thread.title}
        />
      );
    });

  const threads = () => (
    <>
      {project.repositories.length ? (
        <Text numberOfLines={2} style={styles.line}>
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
    </>
  );
  const artifacts = () =>
    now.artifacts.length ? (
      now.artifacts.map((made) => (
        <ArtifactOutput
          artifact={made.artifact}
          from={made.thread ? words.madeBy(made.thread) : null}
          key={`${made.agentId}:${made.artifact.id}`}
          onPress={() => openArtifact(made)}
        />
      ))
    ) : (
      <Text style={styles.line}>{tabWords.noArtifacts}</Text>
    );
  const pullRequests = () => {
    const listed = projectPullRequests(now, own);
    if (!listed.length) return <Text style={styles.line}>{tabWords.noPullRequests}</Text>;
    return listed.map(({ pullRequest }) => (
      <PullRequestOutput key={pullRequest.url} onPress={() => openPullRequest(pullRequest)} pullRequest={pullRequest} />
    ));
  };
  const lists: Record<ProjectTab, () => ReactNode> = { threads, artifacts, pullRequests };
  return (
    <>
      <BottomSheet visible={visible} onClose={onClose} onDismiss={handoff.onDismiss} title={project.name}>
        <SegmentedToggle
          onChange={onTab}
          options={[
            { value: "threads", label: words.threads },
            { value: "artifacts", label: tabWords.artifacts },
            { value: "pullRequests", label: tabWords.pullRequests },
          ]}
          value={tab}
        />
        <View style={styles.list}>{lists[tab]()}</View>
      </BottomSheet>
      <ProjectRoutineSheets project={project} picked={routine} onClose={() => setRoutine(null)} />
    </>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    // As tall for a short list as for a long one, so the tabs stay under the thumb.
    list: { gap: space.md, paddingTop: space.xl, minHeight: Dimensions.get("window").height * 0.5 },
    group: { gap: space.sm, paddingBottom: space.sm },
    heading: { ...typography.meta, color: colors.textSubtle },
    fold: { flexDirection: "row", alignItems: "center", gap: space.xs, alignSelf: "flex-start" },
    pressed: { opacity: 0.6 },
    line: { ...typography.meta, color: colors.textMuted },
    waits: { color: colors.toneWarn },
  });
