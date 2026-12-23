import { Pressable, StyleSheet, Text, View } from "react-native";

import { DownloadIcon, FolderGlyph, iconSize, PlusIcon } from "../../components/glyphs";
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

/** Open folder, From Git and New, in one row over a desktop's projects. */
export function ProjectPlaceButtons({
  desktop,
  startsIn,
  onOpenFolder,
  onImportFromGit,
  onNewProject,
}: { desktop: PlaceDesktop; startsIn: StartsIn } & ProjectPlaceRoutes) {
  const styles = useThemedStyles(createStyles);
  const buttons = {
    folder: {
      label: words.openFolder,
      readAs: words.openAFolderOn(desktop.desktopName),
      icon: <FolderGlyph size={iconSize.sm} tone="textDefault" />,
      onPress: onOpenFolder,
    },
    git: {
      label: words.fromGit,
      readAs: words.importFromGitOn(desktop.desktopName),
      icon: <DownloadIcon size={iconSize.sm} tone="textDefault" />,
      onPress: onImportFromGit,
    },
    new: {
      label: words.new,
      readAs: words.newProjectOn(desktop.desktopName),
      icon: <PlusIcon size={iconSize.sm} tone="textDefault" />,
      onPress: onNewProject,
    },
  };
  const places = projectPlaces(startsIn);
  if (places.length === 0) return null;
  return (
    <View style={styles.row}>
      {places.map((place) => {
        const button = buttons[place];
        return (
          <Pressable
            accessibilityLabel={button.readAs}
            accessibilityRole="button"
            key={place}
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
