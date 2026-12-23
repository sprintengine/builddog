import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { FolderGlyph, iconSize, NoProjectGlyph } from "../../components/glyphs";
import { Popout, PopoutBack } from "../../components/Popout";
import { SheetOption } from "../../components/SheetOption";
import { SkeletonRows } from "../../components/Skeleton";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { DesktopGlyph } from "./ChatMarkViews";
import type { NewChatStart } from "./folderPickLogic";
import { currentProjectKey, projectRows } from "./projectChoiceLogic";
import { ProjectPlaceButtons, type PlaceDesktop, type ProjectPlaceRoutes } from "./ProjectPlaceButtons";
import { useNewChatDesktops, useProjectChoices, type ProjectChoice } from "./useProjectChoices";
import { copy } from "../../../../src/shared/copy";

const WIDTH = 304;
const words = copy.phone.conversations.chooseProjectScreen;

/**
 * What New's project pill opens: the projects of the desktop that New is on,
 * with its own ticked, under the ways to bring in another place. With more
 * than one desktop, the top names the one that is shown and goes back to the
 * list of them, which leads to the projects of any other. New moves only once
 * a place is chosen.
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
  current: { deviceId: string; start: NewChatStart };
  /** A schedule runs in a project or a folder, so No project is not offered. */
  scheduled: boolean;
  onChoose: (choice: ProjectChoice) => void;
} & ProjectPlaceRoutes) {
  const styles = useThemedStyles(createStyles);
  const { groups, choose } = useProjectChoices();
  const listed = useNewChatDesktops();
  const [shown, setShown] = useState(current.deviceId);
  // Whether the list of desktops is shown; null until the person has gone to it.
  const [listing, setListing] = useState<boolean | null>(null);
  const at = { anchor, label: words.chooseProject, onClose, width: WIDTH };
  const group = groups.find((entry) => entry.desktop.deviceId === shown) ?? groups[0];
  if (!group)
    return (
      <Popout {...at}>
        <Text style={styles.note}>{words.noProjectsOpenOnA}</Text>
      </Popout>
    );
  const { desktop } = group;
  const several = listed.length > 1;

  if (listing && several)
    return (
      <Popout {...at} page="desktops">
        {listed.map((entry) => (
          <SheetOption
            aside={entry.offline ? words.offline : undefined}
            current={entry.desktop.deviceId === current.deviceId}
            disabled={!entry.desktop.canStart}
            icon={<DesktopGlyph desktop={entry.desktop} size={iconSize.sm} />}
            key={entry.desktop.deviceId}
            label={entry.desktop.name}
            labelLines={1}
            muted={entry.offline}
            onPress={() => {
              setShown(entry.desktop.deviceId);
              setListing(false);
            }}
            opens={!entry.offline}
            readAs={entry.offline ? `${entry.desktop.name}, ${words.offline}` : undefined}
            sub={entry.trouble ?? undefined}
          />
        ))}
      </Popout>
    );

  const place: PlaceDesktop = { deviceId: desktop.deviceId, desktopName: desktop.name };
  const leaving = (open: (desktop: PlaceDesktop) => void) => () => {
    onClose();
    open(place);
  };
  const rows = projectRows({
    projects: group.projects,
    startsIn: desktop.startsIn,
    scheduled,
    current: desktop.deviceId === current.deviceId ? currentProjectKey(group.workspaces, current.start) : null,
  });
  const pick = (choice: ProjectChoice) => {
    onClose();
    onChoose(choice);
  };
  const back = several ? () => setListing(true) : undefined;
  const { folder, gitClone, newProject } = desktop.startsIn;
  return (
    <Popout
      {...at}
      depth={1}
      head={
        back || folder || gitClone || newProject ? (
          <>
            {back ? (
              <PopoutBack
                icon={<DesktopGlyph desktop={desktop} size={iconSize.sm} />}
                label={desktop.name}
                onPress={back}
                readAs={words.changeDesktop(desktop.name)}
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
      // The system back undoes a step that was taken, so on the page that the pop-out opened on it closes it.
      onBack={listing === null ? undefined : back}
      page={desktop.deviceId}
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
