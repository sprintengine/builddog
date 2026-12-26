import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { BottomSheet } from "../../components/BottomSheet";
import { CardRow } from "../../components/Card";
import { DownloadIcon, FolderGlyph, iconSize, PlusIcon } from "../../components/glyphs";
import { SheetOption } from "../../components/SheetOption";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { radius, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import { projectPlaces, type StartsIn } from "./projectChoiceLogic";
import { copy } from "../../../../src/shared/copy";

/** The desktop that a place is looked for on. */
export type PlaceDesktop = { deviceId: string; desktopName: string };

/** Where each button leads. Each is a screen of its own, and comes back to New on the place. */
export type ProjectPlaceRoutes = {
  /** Walk the desktop's folders for one to start the chat in. */
  onOpenFolder: (desktop: PlaceDesktop) => void;
  /** Clone a repository onto the desktop and start the chat in the clone. */
  onImportFromGit: (desktop: PlaceDesktop) => void;
  /** Make a new project on the desktop and start the chat in it. */
  onNewProject: (desktop: PlaceDesktop) => void;
};

const words = copy.phone.conversations.chooseProjectScreen;

type PlacesProps = { desktop: PlaceDesktop; startsIn: StartsIn } & ProjectPlaceRoutes;

/** The ways to bring another place in that this desktop takes, each with its words and where it leads. */
function placesOf({ desktop, startsIn, onOpenFolder, onImportFromGit, onNewProject }: PlacesProps) {
  const buttons = {
    folder: {
      label: words.openFolder,
      long: words.openAFolder,
      readAs: words.openAFolderOn(desktop.desktopName),
      icon: <FolderGlyph size={iconSize.sm} tone="textDefault" />,
      onPress: onOpenFolder,
    },
    git: {
      label: words.fromGit,
      long: words.importFromGit,
      readAs: words.importFromGitOn(desktop.desktopName),
      icon: <DownloadIcon size={iconSize.sm} tone="textDefault" />,
      onPress: onImportFromGit,
    },
    new: {
      label: words.new,
      long: words.newProject,
      readAs: words.newProjectOn(desktop.desktopName),
      icon: <PlusIcon size={iconSize.sm} tone="textDefault" />,
      onPress: onNewProject,
    },
  };
  return projectPlaces(startsIn).map((place) => ({ place, ...buttons[place] }));
}

/**
 * The same ways as one last row of a desktop's projects, which opens them: in
 * a list of several desktops, three buttons over each crowd out the projects.
 */
export function AddProjectRow({ first, ...props }: PlacesProps & { first: boolean }) {
  const [open, setOpen] = useState(false);
  const handoff = useSheetHandoff();
  const places = placesOf(props);
  if (places.length === 0) return null;
  const name = props.desktop.desktopName;
  return (
    <>
      <CardRow
        accessibilityLabel={words.addAProjectOn(name)}
        first={first}
        leading={<PlusIcon size={iconSize.sm} tone="textDefault" />}
        onPress={() => setOpen(true)}
        title={words.addAProject}
      />
      <BottomSheet onClose={() => setOpen(false)} onDismiss={handoff.onDismiss} title={words.addAProjectOn(name)} visible={open}>
        {places.map((each) => (
          <SheetOption
            icon={each.icon}
            key={each.place}
            label={each.long}
            onPress={() => {
              setOpen(false);
              handoff.after(() => each.onPress(props.desktop));
            }}
            readAs={each.readAs}
          />
        ))}
      </BottomSheet>
    </>
  );
}

/** Open folder, From Git and New, in one row over a desktop's projects. */
export function ProjectPlaceButtons(props: PlacesProps) {
  const styles = useThemedStyles(createStyles);
  const { desktop } = props;
  const places = placesOf(props);
  if (places.length === 0) return null;
  return (
    <View style={styles.row}>
      {places.map((button) => {
        return (
          <Pressable
            accessibilityLabel={button.readAs}
            accessibilityRole="button"
            key={button.place}
            onPress={() => button.onPress(desktop)}
            style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
          >
            {button.icon}
            <Text numberOfLines={1} style={styles.label}>
              {button.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      gap: space.sm,
    },
    button: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: space.xs,
      minHeight: 62,
      paddingHorizontal: space["2xs"],
      ...raisedControl(theme),
      borderRadius: radius.overlay,
    },
    pressed: {
      backgroundColor: theme.colors.controlFillPressed,
    },
    label: {
      ...typography.meta,
      color: theme.colors.textDefault,
    },
  });
