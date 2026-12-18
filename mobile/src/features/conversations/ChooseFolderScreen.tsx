import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { Card, CardRow } from "../../components/Card";
import { FolderGlyph, iconSize } from "../../components/glyphs";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useListContentStyle, useScreenBottomInset } from "../../components/Screen";
import { SkeletonRows } from "../../components/Skeleton";
import type { DesktopFolders } from "../../api/tailnetWorkspaces";
import { monoFontFamily } from "../../theme/fonts";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { useChats } from "./ChatsContext";
import { childFolderPath, folderName, shownFolders } from "./folderPickLogic";
import { copy } from "../../../../src/shared/copy";

const words = copy.phone.conversations.chooseFolderScreen;

/**
 * One folder on a desktop, and the folders inside it: the phone's way of
 * walking the desktop's disk, where the desktop's own New chat walks it from
 * a typed path. A touch screen has no Tab to take a folder, so each folder is
 * a row that opens the next screen, and Back goes up the way the person came.
 *
 * It starts at the desktop's home folder (`~`), which the desktop says the
 * full path of. A repository wears the folder in the ink a project's rows
 * do, and any other folder wears it fainter. Folders whose names start with
 * a dot are left out, because on a phone they are a long list of tool caches
 * to scroll past.
 *
 * The button at the foot takes the folder in view: to start a chat in it, or
 * as the folder that a new project goes in.
 */
export function ChooseFolderScreen({
  deviceId,
  path,
  purpose,
  onBack,
  onOpen,
  onChoose,
}: {
  deviceId: string;
  /** The folder to show, by its full path on the desktop, or `~` for its home folder. */
  path: string;
  /** What the button at the foot does with the folder in view. */
  purpose: "start" | "parent";
  onBack: () => void;
  /** Show a folder inside this one. */
  onOpen: (folder: { path: string; repository: boolean }) => void;
  /** Take the folder in view, by its full path. */
  onChoose: (path: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();
  const bottomInset = useScreenBottomInset();
  const { apiFor } = useChats();
  const api = apiFor(deviceId);
  const [listing, setListing] = useState<
    { state: "loading" } | { state: "listed"; folders: DesktopFolders } | { state: "failed"; message: string }
  >({ state: "loading" });

  useEffect(() => {
    let live = true;
    setListing({ state: "loading" });
    if (!api) return;
    void api.listFolders(path).then((answer) => {
      if (!live) return;
      setListing(
        answer.ok && answer.data
          ? { state: "listed", folders: answer.data }
          : { state: "failed", message: answer.message ?? copy.phone.api.tailnetWorkspaces.theDesktopDidNotAnswer },
      );
    });
    return () => {
      live = false;
    };
  }, [api, path]);

  const fullPath = listing.state === "listed" ? listing.folders.path : null;
  const title = path === "~" ? words.home : folderName(path);
  const folders = listing.state === "listed" ? shownFolders(listing.folders.folders) : [];

  return (
    <ScreenFrame
      backLabel={words.back}
      onBack={onBack}
      subtitle={
        fullPath ? (
          <Text ellipsizeMode="head" numberOfLines={1} style={styles.path}>
            {fullPath}
          </Text>
        ) : undefined
      }
      title={title}
    >
      <ScrollView contentContainerStyle={contentStyle} keyboardShouldPersistTaps="handled">
        {listing.state === "loading" ? (
          <SkeletonRows label={words.readingTheFolders} />
        ) : listing.state === "failed" ? (
          <Card>
            <Text style={styles.notice}>{listing.message}</Text>
          </Card>
        ) : folders.length === 0 ? (
          <Card>
            <Text style={styles.notice}>{words.noFoldersInHere}</Text>
          </Card>
        ) : (
          <Card variant="list">
            {folders.map((folder, index) => (
              <CardRow
                accessibilityLabel={folder.repository ? words.repository(folder.name) : folder.name}
                chevron
                first={index === 0}
                key={folder.name}
                leading={<FolderGlyph size={iconSize.sm} tone={folder.repository ? "textMuted" : "textDisabled"} />}
                onPress={() => onOpen({ path: childFolderPath(fullPath!, folder.name), repository: folder.repository })}
                title={folder.name}
              />
            ))}
          </Card>
        )}
      </ScrollView>
      {fullPath ? (
        <View style={[styles.foot, { paddingBottom: bottomInset + space.md }]}>
          <PrimaryButton
            label={purpose === "start" ? words.startAChatHere : words.makeTheProjectHere}
            onPress={() => onChoose(fullPath)}
          />
        </View>
      ) : null}
    </ScreenFrame>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    path: {
      ...typography.meta,
      fontFamily: monoFontFamily,
      color: colors.textSubtle,
    },
    notice: {
      ...typography.meta,
      color: colors.textMuted,
      paddingVertical: space.sm,
      textAlign: "center",
    },
    foot: {
      paddingHorizontal: space.lg,
      paddingTop: space.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderSubtle,
      backgroundColor: colors.bgApp,
    },
  });
