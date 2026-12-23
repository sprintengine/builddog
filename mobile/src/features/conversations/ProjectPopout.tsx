import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { FolderGlyph, iconSize, NoProjectGlyph } from "../../components/glyphs";
import { Popout, PopoutSwitch } from "../../components/Popout";
import { SheetOption } from "../../components/SheetOption";
import { SkeletonRows } from "../../components/Skeleton";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { DesktopGlyph } from "./ChatMarkViews";
import type { NewChatStart } from "./folderPickLogic";
import { currentProjectKey, projectRows } from "./projectChoiceLogic";
import { ProjectPlaceButtons, type PlaceDesktop, type ProjectPlaceRoutes } from "./ProjectPlaceButtons";
import { useProjectChoices, type ProjectChoice } from "./useProjectChoices";
import { copy } from "../../../../src/shared/copy";

const WIDTH = 304;
const words = copy.phone.conversations.chooseProjectScreen;

/**
 * What New's project pill opens: a desktop's projects, with the one that New
 * is on ticked, under the ways to bring in another place. The switch at the
 * top, there when more than one desktop can start a chat, changes whose
 * projects are listed. New moves only once a place is chosen.
 */
export function ProjectPopout({
  anchor,
  onClose,
  current,
  scheduled,
  onChoose,
  onOpenFolder,
  onImportFromGit,
  onNewProject,
}: {
  anchor: Parameters<typeof Popout>[0]["anchor"];
  onClose: () => void;
  /** Where New is now. */
  current: { deviceId: string; start: NewChatStart; movedTo?: string };
  /** A schedule runs in a project or a folder, so No project is not offered. */
  scheduled: boolean;
  onChoose: (choice: ProjectChoice) => void;
} & ProjectPlaceRoutes) {
  const styles = useThemedStyles(createStyles);
  const { groups, choose } = useProjectChoices();
  const [shown, setShown] = useState(current.deviceId);
  const group = groups.find((entry) => entry.desktop.deviceId === shown) ?? groups[0];
  if (!group)
    return (
      <Popout anchor={anchor} label={words.chooseProject} onClose={onClose} width={WIDTH}>
        <Text style={styles.note}>{words.noProjectsOpenOnA}</Text>
      </Popout>
    );
  const { desktop } = group;
  const place: PlaceDesktop = { deviceId: desktop.deviceId, desktopName: desktop.name };
  const leaving = (open: (desktop: PlaceDesktop) => void) => () => {
    onClose();
    open(place);
  };
  const rows = projectRows({
    projects: group.projects,
    startsIn: desktop.startsIn,
    scheduled,
    current:
      desktop.deviceId === current.deviceId ? currentProjectKey(group.workspaces, current.start, current.movedTo) : null,
  });
  const pick = (choice: ProjectChoice) => {
    onClose();
    onChoose(choice);
  };
  const several = groups.length > 1;
  const { folder, gitClone, newProject } = desktop.startsIn;
  return (
    <Popout
      anchor={anchor}
      head={
        several || folder || gitClone || newProject ? (
          <>
            {several ? (
              <PopoutSwitch
                label={words.desktop}
                onChange={setShown}
                options={groups.map((entry) => ({
                  value: entry.desktop.deviceId,
                  label: entry.desktop.name,
                  icon: <DesktopGlyph desktop={entry.desktop} />,
                }))}
                value={desktop.deviceId}
              />
            ) : null}
            <ProjectPlaceButtons
              desktop={place}
              onImportFromGit={leaving(onImportFromGit)}
              onNewProject={leaving(onNewProject)}
              onOpenFolder={leaving(onOpenFolder)}
              startsIn={desktop.startsIn}
            />
          </>
        ) : null
      }
      label={words.chooseProject}
      onClose={onClose}
      page={desktop.deviceId}
      width={WIDTH}
    >
      {group.state === "reading" ? (
        <View style={styles.reading}>
          <SkeletonRows count={3} label={words.readingTheDesktopsProjects} />
        </View>
      ) : group.state === "failed" ? (
        <Text style={styles.note}>{copy.phone.conversations.newChatScreen.didnTAnswerIsTailscale(desktop.name)}</Text>
      ) : rows.length === 0 ? (
        <Text style={styles.note}>{words.noProjectsOpenOn(desktop.name)}</Text>
      ) : null}
      {rows.map((row) =>
        row.kind === "project" ? (
          <SheetOption
            icon={<FolderGlyph size={iconSize.sm} />}
            key={row.key}
            label={row.project.projectName}
            labelLines={1}
            onPress={() => pick(choose(desktop, row.project))}
            readAs={words.on(row.project.projectName, desktop.name)}
            selected={row.selected}
          />
        ) : (
          <SheetOption
            icon={<NoProjectGlyph size={iconSize.sm} />}
            key={row.key}
            label={words.noProject}
            onPress={() => pick({ ...place, projectName: words.noProject, start: { kind: "none" } })}
            readAs={words.noProjectOn(desktop.name)}
            selected={row.selected}
          />
        ),
      )}
    </Popout>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    reading: {
      padding: space.sm,
    },
    note: {
      ...typography.meta,
      color: colors.textMuted,
      padding: space.lg,
    },
  });
