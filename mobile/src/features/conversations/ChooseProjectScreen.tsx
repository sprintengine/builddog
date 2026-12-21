import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { Card, CardRow } from "../../components/Card";
import { DownloadIcon, FolderGlyph, iconSize, NoProjectGlyph, PlusIcon, RemoteMachineGlyph } from "../../components/glyphs";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SkeletonRows } from "../../components/Skeleton";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme, fontWeight } from "../../theme/tokens";
import type { DesktopWorkspace } from "../../api/tailnetWorkspaces";
import { loadProjectPicks, rememberProjectPick } from "../../storage/projectPicks";
import { useChats } from "./ChatsContext";
import { pickableProjects, projectNewChatStart, type ProjectPicks } from "./conversationListLogic";
import type { NewChatStart } from "./folderPickLogic";
import { copy } from "../../../../src/shared/copy";

export interface ProjectChoice {
  deviceId: string;
  desktopName: string;
  /** What the strip calls where the chat starts: the project's name, the folder's, or "No project". */
  projectName: string;
  start: NewChatStart;
}

/**
 * Step one of a new chat: the projects each desktop that may start one has
 * open, and under them the other places a chat can start there, as the
 * desktop's own picker offers them: a folder walked to on its disk, a
 * repository cloned onto it, a new project, or no project (`OtherPlaces`).
 *
 * Grouped under the desktop they are on, with the machine glyph as the heading
 * — and no heading at all when one desktop is paired, because a heading that
 * never varies is a word doing nothing. Project name only: no path, no caption.
 *
 * Choosing the project chooses the desktop. There is deliberately no earlier
 * screen for the machine: a person starting work is thinking about the project,
 * and the machine it happens to be open on follows from it.
 *
 * The projects used most come first, by the desktop's own count of new chats
 * (`pickableProjects`); a desktop that keeps none is ordered by this phone's
 * own picks, which are remembered here for that.
 */
export function ChooseProjectScreen({
  onBack,
  onChoose,
  onOpenFolder,
  onNewProject,
  onImportFromGit,
  scheduled = false,
}: {
  onBack: () => void;
  onChoose: (choice: ProjectChoice) => void;
  /** Walk a desktop's folders for one to start the chat in. */
  onOpenFolder: (desktop: { deviceId: string; desktopName: string }) => void;
  /** Make a new project on a desktop and start the chat in it. */
  onNewProject: (desktop: { deviceId: string; desktopName: string }) => void;
  /** Clone a repository onto a desktop and start the chat in the clone. */
  onImportFromGit: (desktop: { deviceId: string; desktopName: string }) => void;
  /**
   * New from the Scheduled list. A schedule runs in a project or a folder, so
   * no project is not offered.
   */
  scheduled?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();
  const { desktops, apiFor } = useChats();
  const [byDesktop, setByDesktop] = useState<Record<string, DesktopWorkspace[]>>({});
  const [state, setState] = useState<"loading" | "ready">("loading");
  const [picks, setPicks] = useState<ProjectPicks>({});

  useEffect(() => {
    let live = true;
    void loadProjectPicks().then((stored) => {
      if (live) setPicks(stored);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    void Promise.all(
      desktops
        .filter((desktop) => desktop.canStart)
        .map(async (desktop) => ({ desktop, result: await apiFor(desktop.deviceId)?.listWorkspaces() })),
    ).then((answers) => {
      if (!live) return;
      const next: Record<string, DesktopWorkspace[]> = {};
      for (const answer of answers) {
        if (answer.result?.ok) next[answer.desktop.deviceId] = answer.result.data ?? [];
      }
      setByDesktop(next);
      setState("ready");
    });
    return () => {
      live = false;
    };
  }, [apiFor, desktops]);

  const groups = desktops
    .filter((desktop) => desktop.canStart)
    .map((desktop) => ({
      desktop,
      projects: pickableProjects(byDesktop[desktop.deviceId] ?? [], picks[desktop.deviceId]),
    }))
    .filter(
      (group) =>
        group.projects.length > 0 ||
        group.desktop.startsIn.folder ||
        group.desktop.startsIn.newProject ||
        group.desktop.startsIn.gitClone ||
        (group.desktop.startsIn.noProject && !scheduled),
    );
  const oneDesktop = groups.length <= 1;

  return (
    <ScreenFrame backLabel={copy.phone.conversations.chooseProjectScreen.cancel} onBack={onBack} title={copy.phone.conversations.chooseProjectScreen.chooseProject}>
      <ScrollView contentContainerStyle={contentStyle}>
        {state === "loading" ? (
          <SkeletonRows label={copy.phone.conversations.chooseProjectScreen.readingTheDesktopsProjects} />
        ) : groups.length === 0 ? (
          <Card>
            <Text style={styles.notice}>{copy.phone.conversations.chooseProjectScreen.noProjectsOpenOnA}</Text>
          </Card>
        ) : (
          groups.map((group) => (
            <View key={group.desktop.deviceId} style={styles.group}>
              {oneDesktop ? null : (
                <View style={styles.groupHead}>
                  <RemoteMachineGlyph size={iconSize.sm} />
                  <Text accessibilityRole="header" style={styles.groupName}>
                    {group.desktop.name}
                  </Text>
                </View>
              )}
              {group.projects.length > 0 ? (
              <Card variant="list">
                {group.projects.map((project, index) => (
                  <CardRow
                    accessibilityLabel={copy.phone.conversations.chooseProjectScreen.on(project.projectName, group.desktop.name)}
                    chevron
                    first={index === 0}
                    key={project.key}
                    leading={<FolderGlyph size={iconSize.sm} />}
                    onPress={() => {
                      void rememberProjectPick(group.desktop.deviceId, project.key);
                      onChoose({
                        deviceId: group.desktop.deviceId,
                        desktopName: group.desktop.name,
                        projectName: project.projectName,
                        start: projectNewChatStart(project, group.desktop.startsIn.folder),
                      });
                    }}
                    title={project.projectName}
                  />
                ))}
              </Card>
              ) : null}
              <OtherPlaces
                desktop={{ deviceId: group.desktop.deviceId, desktopName: group.desktop.name }}
                onChoose={onChoose}
                onImportFromGit={onImportFromGit}
                onNewProject={onNewProject}
                onOpenFolder={onOpenFolder}
                startsIn={scheduled ? { ...group.desktop.startsIn, noProject: false } : group.desktop.startsIn}
              />
            </View>
          ))
        )}
      </ScrollView>
    </ScreenFrame>
  );
}

/**
 * The places on a desktop that are not one of its open projects, after them,
 * as the desktop's own picker has them: a folder found by walking its disk,
 * a repository cloned onto it, a new project, and no project at all. Each is offered only where this
 * pairing may start a chat there that way.
 */
function OtherPlaces({
  desktop,
  startsIn,
  onChoose,
  onOpenFolder,
  onNewProject,
  onImportFromGit,
}: {
  desktop: { deviceId: string; desktopName: string };
  startsIn: { noProject: boolean; folder: boolean; newProject: boolean; gitClone: boolean };
  onChoose: (choice: ProjectChoice) => void;
  onOpenFolder: (desktop: { deviceId: string; desktopName: string }) => void;
  onNewProject: (desktop: { deviceId: string; desktopName: string }) => void;
  onImportFromGit: (desktop: { deviceId: string; desktopName: string }) => void;
}) {
  const words = copy.phone.conversations.chooseProjectScreen;
  const rows = [
    startsIn.folder
      ? {
          key: "folder",
          title: words.openAFolder,
          label: words.openAFolderOn(desktop.desktopName),
          leading: <FolderGlyph size={iconSize.sm} tone="textSubtle" />,
          chevron: true,
          onPress: () => onOpenFolder(desktop),
        }
      : null,
    startsIn.gitClone
      ? {
          key: "git",
          title: words.importFromGit,
          label: words.importFromGitOn(desktop.desktopName),
          leading: <DownloadIcon size={iconSize.sm} tone="textSubtle" />,
          chevron: true,
          onPress: () => onImportFromGit(desktop),
        }
      : null,
    startsIn.newProject
      ? {
          key: "new",
          title: words.newProject,
          label: words.newProjectOn(desktop.desktopName),
          leading: <PlusIcon size={iconSize.sm} tone="textSubtle" />,
          chevron: true,
          onPress: () => onNewProject(desktop),
        }
      : null,
    startsIn.noProject
      ? {
          key: "none",
          title: words.noProject,
          label: words.noProjectOn(desktop.desktopName),
          leading: <NoProjectGlyph size={iconSize.sm} />,
          chevron: true,
          onPress: () => onChoose({ ...desktop, projectName: words.noProject, start: { kind: "none" } }),
        }
      : null,
  ].filter((row) => row !== null);
  if (rows.length === 0) return null;
  return (
    <Card variant="list">
      {rows.map((row, index) => (
        <CardRow
          accessibilityLabel={row.label}
          chevron={row.chevron}
          first={index === 0}
          key={row.key}
          leading={row.leading}
          onPress={row.onPress}
          title={row.title}
        />
      ))}
    </Card>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    group: {
      gap: space.sm,
    },
    groupHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      paddingHorizontal: space["2xs"],
      paddingTop: space.sm,
    },
    groupName: {
      ...typography.meta,
      fontWeight: fontWeight.medium,
      color: colors.textMuted,
    },
    notice: {
      ...typography.meta,
      color: colors.textMuted,
      paddingVertical: space.sm,
      textAlign: "center",
    },
  });
