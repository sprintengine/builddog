import { ScrollView, StyleSheet, Text, View } from "react-native";

import { Card, CardRow } from "../../components/Card";
import { FolderGlyph, iconSize, NoProjectGlyph, RemoteMachineGlyph } from "../../components/glyphs";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SkeletonRows } from "../../components/Skeleton";
import { StateBlock } from "../../components/StateBlock";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme, fontWeight } from "../../theme/tokens";
import { projectPlaces, projectRows } from "./projectChoiceLogic";
import { AddProjectRow, ProjectPlaceButtons, type ProjectPlaceRoutes } from "./ProjectPlaceButtons";
import { useProjectChoices, type ProjectChoice } from "./useProjectChoices";
import { copy } from "../../../../src/shared/copy";

const words = copy.phone.conversations.chooseProjectScreen;

/**
 * The first step of a new chat when there is no New to open on: this phone has
 * remembered no project yet, or the chat is a schedule from the Scheduled list.
 * One desktop has the ways to bring in another place (`ProjectPlaceButtons`)
 * and, under them, its open projects and No project. With several, each has its
 * projects first and those ways behind one last row (`AddProjectRow`).
 * New's own project pill shows the same list in a pop-out (`ProjectPopout`).
 *
 * The projects are grouped under the desktop that they are on, with the machine
 * glyph as the heading. There is no heading when one desktop is paired, because
 * a heading that never varies is a word doing nothing. Choosing the project
 * chooses the desktop: a person starting work thinks about the project, and the
 * machine that it is open on follows from it.
 */
export function ChooseProjectScreen({
  onBack,
  onChoose,
  scheduled = false,
  ...routes
}: {
  onBack: () => void;
  onChoose: (choice: ProjectChoice) => void;
  /**
   * New from the Scheduled list. A schedule runs in a project or a folder, so
   * no project is not offered.
   */
  scheduled?: boolean;
} & ProjectPlaceRoutes) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();
  const { groups: read, choose } = useProjectChoices();
  const groups = read
    .map((group) => ({
      ...group,
      rows: projectRows({ projects: group.projects, startsIn: group.desktop.startsIn, scheduled }),
    }))
    .filter((group) => group.rows.length > 0 || projectPlaces(group.desktop.startsIn).length > 0);
  const several = groups.length > 1;
  const placesOn = (desktop: (typeof groups)[number]["desktop"]) => ({
    desktop: { deviceId: desktop.deviceId, desktopName: desktop.name },
    startsIn: desktop.startsIn,
    ...routes,
  });

  return (
    <ScreenFrame backLabel={words.cancel} onBack={onBack} title={words.chooseProject}>
      <ScrollView contentContainerStyle={contentStyle}>
        {read.some((group) => group.state === "reading") ? (
          <SkeletonRows label={words.readingTheDesktopsProjects} />
        ) : groups.length === 0 ? (
          <StateBlock body={words.noProjectsOpenOnA} icon={<FolderGlyph size={iconSize.md} tone="textMuted" />} title={words.noProjectsTitle} />
        ) : (
          groups.map(({ desktop, rows }) => (
            <View key={desktop.deviceId} style={styles.group}>
              {!several ? null : (
                <View style={styles.groupHead}>
                  <RemoteMachineGlyph size={iconSize.sm} />
                  <Text accessibilityRole="header" style={styles.groupName}>
                    {desktop.name}
                  </Text>
                </View>
              )}
              {several ? null : <ProjectPlaceButtons {...placesOn(desktop)} />}
              {several || rows.length > 0 ? (
                <Card variant="list">
                  {rows.map((row, index) =>
                    row.kind === "project" ? (
                      <CardRow
                        accessibilityLabel={words.on(row.project.projectName, desktop.name)}
                        chevron
                        first={index === 0}
                        key={row.key}
                        leading={<FolderGlyph size={iconSize.sm} />}
                        onPress={() => onChoose(choose(desktop, row.project))}
                        title={row.project.projectName}
                      />
                    ) : (
                      <CardRow
                        accessibilityLabel={words.noProjectOn(desktop.name)}
                        chevron
                        first={index === 0}
                        key={row.key}
                        leading={<NoProjectGlyph size={iconSize.sm} />}
                        onPress={() =>
                          onChoose({
                            deviceId: desktop.deviceId,
                            desktopName: desktop.name,
                            projectName: words.noProject,
                            start: { kind: "none" },
                          })
                        }
                        title={words.noProject}
                      />
                    ),
                  )}
                  {several ? <AddProjectRow {...placesOn(desktop)} first={rows.length === 0} /> : null}
                </Card>
              ) : null}
            </View>
          ))
        )}
      </ScrollView>
    </ScreenFrame>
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
  });
