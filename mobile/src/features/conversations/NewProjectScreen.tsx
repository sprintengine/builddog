import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { Card, CardRow } from "../../components/Card";
import { FormField, FormInput } from "../../components/FormField";
import { FolderGlyph, iconSize } from "../../components/glyphs";
import { PrimaryButton } from "../../components/PrimaryButton";
import { useToast } from "../../components/Toast";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { monoFontFamily } from "../../theme/fonts";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { useChats } from "./ChatsContext";
import { copy } from "../../../../src/shared/copy";

const words = copy.phone.conversations.newProjectScreen;

/**
 * A new project on a desktop, made from the phone as the desktop's own New
 * project makes one: a folder with the name typed here, inside the folder
 * shown under it, with a git repository and a first commit in it. The folder
 * starts as the one the desktop puts new projects in (its Documents, else
 * its home folder), and tapping it walks the desktop's folders from its home
 * folder to put it somewhere else.
 *
 * It is never published from here. Publishing makes a repository on the
 * person's account, which the desktop asks about twice, and a chat in the
 * new project can do it later.
 *
 * Once it is made, New opens on it, so the next thing is the chat's first
 * message.
 */
export function NewProjectScreen({
  deviceId,
  parentDir,
  onBack,
  onChooseParent,
  onCreated,
}: {
  deviceId: string;
  /** The folder it goes in, once one was chosen; absent, the desktop's own default. */
  parentDir?: string;
  onBack: () => void;
  /** Walk the desktop's folders for another one to put it in. */
  onChooseParent: () => void;
  /** It was made, at this full path on the desktop. */
  onCreated: (project: { path: string; name: string }) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();
  const { apiFor, desktops } = useChats();
  const api = apiFor(deviceId);
  const toast = useToast();
  const desktopName = desktops.find((desktop) => desktop.deviceId === deviceId)?.name;
  const [name, setName] = useState("");
  const [defaultParent, setDefaultParent] = useState<string | null>(null);
  const [state, setState] = useState<{ status: "editing" } | { status: "creating" } | { status: "error"; message: string }>({
    status: "editing",
  });
  // Set from the first tap until the answer comes back: two taps in one frame would make it twice.
  const creating = useRef(false);

  useEffect(() => {
    if (parentDir || !api) return;
    let live = true;
    void api.readDefaultProjectParent().then((answer) => {
      if (!live) return;
      if (answer.ok && answer.data) setDefaultParent(answer.data);
      else setState({ status: "error", message: words.theDesktopDidNotSay });
    });
    return () => {
      live = false;
    };
  }, [api, parentDir]);

  const parent = parentDir ?? defaultParent;
  const trimmed = name.trim();
  const canCreate = !!api && !!parent && trimmed.length > 0 && state.status !== "creating";

  const create = async () => {
    if (!canCreate || creating.current) return;
    creating.current = true;
    setState({ status: "creating" });
    try {
      const made = await api.createProject(parent, trimmed);
      if (!made.ok || !made.data) {
        setState({ status: "error", message: made.message ?? copy.phone.api.tailnetWorkspaces.theDesktopDidNotAnswer });
        return;
      }
      setState({ status: "editing" });
      // The folder is made either way; a step after it that did not happen is said, and the chat goes ahead.
      if (made.data.warning) toast.show(made.data.warning, "warn");
      else toast.show(words.made(trimmed), "success");
      onCreated({ path: made.data.path, name: trimmed });
    } finally {
      creating.current = false;
    }
  };

  return (
    <ScreenFrame backLabel={words.cancel} onBack={onBack} title={words.newProject}
      subtitle={desktopName ? <Text numberOfLines={1} style={styles.sub}>{words.onDesktop(desktopName)}</Text> : undefined}
    >
      <ScrollView contentContainerStyle={contentStyle} keyboardShouldPersistTaps="handled">
        <FormField error={parent && state.status === "error" ? state.message : null} label={words.name}>
          <FormInput
            accessibilityLabel={words.name}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            onChangeText={(text) => {
              setName(text);
              // With no folder to make it in, Create stays off, and the message says why.
              if (parent && state.status === "error") setState({ status: "editing" });
            }}
            onSubmitEditing={() => void create()}
            placeholder={words.projectName}
            editable={state.status !== "creating"}
            returnKeyType="done"
            value={name}
          />
        </FormField>
        <FormField error={!parent && state.status === "error" ? state.message : null} label={words.folder}>
          <Card variant="list">
            <CardRow
              accessibilityHint={words.chooseWhereItGoes}
              accessibilityLabel={parent ? words.where(parent) : words.chooseAFolder}
              chevron
              first
              leading={<FolderGlyph size={iconSize.sm} tone="textMuted" />}
              onPress={onChooseParent}
              title={
                parent ? (
                  <Text ellipsizeMode="head" numberOfLines={1} style={styles.path}>
                    {parent}
                  </Text>
                ) : state.status === "error" ? (
                  words.chooseAFolder
                ) : (
                  words.findingTheFolder
                )
              }
            />
          </Card>
        </FormField>
        <View style={styles.actions}>
          <PrimaryButton
            busy={state.status === "creating"}
            disabled={!canCreate}
            label={state.status === "creating" ? words.creating : words.create}
            onPress={() => void create()}
          />
        </View>
      </ScrollView>
    </ScreenFrame>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    sub: { ...typography.meta, color: colors.textMuted },
    path: {
      ...typography.meta,
      fontFamily: monoFontFamily,
      color: colors.textPrimary,
    },
    actions: {
      paddingTop: space.sm,
    },
  });
