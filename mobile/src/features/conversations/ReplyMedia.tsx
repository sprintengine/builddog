import * as LegacyFileSystem from "expo-file-system/legacy";
import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import type { ConversationApi } from "../../api/desktopConversations";
import { IconButton } from "../../components/IconButton";
import { CloseIcon, PlayIcon, iconSize } from "../../components/glyphs";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { hitTargetMin, radius, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import type { ChatMedia } from "../../../../src/shared/links/imageSource";
import { mediaPage } from "./replyFileLogic";

/**
 * A video or a sound that a reply names, by its file's name until the person
 * taps it. Only then is it read from the chat's machine, and it plays over
 * everything, in the phone's own player on a page that the app writes.
 */
export function ReplyMedia({ media, alt, api }: { media: ChatMedia; alt: string; api: ConversationApi }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const words = copy.phone.conversations.replyMedia;
  const name = alt || media.path.split(/[\\/]/u).at(-1)!;
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [page, setPage] = useState<string | null>(null);
  const close = () => setPage(null);

  const play = async () => {
    setLoading(true);
    setProblem(null);
    try {
      const read = await api.linkedMedia(media.path);
      if (read.ok) {
        const uri = `${read.uri}.html`;
        await LegacyFileSystem.writeAsStringAsync(uri, mediaPage(media.kind, read.uri.slice(read.uri.lastIndexOf("/") + 1), colors.bgApp));
        setPage(uri);
      } else setProblem(read.problem === "gone" ? words.gone : read.problem === "too_large" ? words.tooLarge : words.couldNotPlay);
    } catch {
      setProblem(words.couldNotPlay);
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.block}>
      <Pressable
        accessibilityLabel={words.play(name)}
        accessibilityRole="button"
        accessibilityState={{ busy: loading, disabled: loading }}
        disabled={loading}
        onPress={() => void play()}
        style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      >
        {loading ? <ActivityIndicator color={colors.textMuted} size="small" /> : <PlayIcon size={iconSize.md} />}
        <Text numberOfLines={1} style={styles.name}>
          {name}
        </Text>
      </Pressable>
      {problem ? <Text style={styles.problem}>{problem}</Text> : null}
      {page ? (
        <Modal animationType="fade" onRequestClose={close} visible>
          <View accessibilityViewIsModal style={[styles.player, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
            <View style={styles.bar}>
              <IconButton icon={<CloseIcon size={iconSize.md} tone="textPrimary" />} label={words.close} onPress={close} />
            </View>
            <WebView
              allowFileAccess
              allowFileAccessFromFileURLs={false}
              allowUniversalAccessFromFileURLs={false}
              allowingReadAccessToURL={page.slice(0, page.lastIndexOf("/") + 1)}
              allowsInlineMediaPlayback
              allowsLinkPreview={false}
              domStorageEnabled={false}
              geolocationEnabled={false}
              javaScriptEnabled={false}
              mediaCapturePermissionGrantType="deny"
              mediaPlaybackRequiresUserAction={false}
              mixedContentMode="never"
              onShouldStartLoadWithRequest={(request) => request.url === page}
              originWhitelist={["*"]}
              setSupportMultipleWindows={false}
              source={{ uri: page }}
              style={styles.page}
            />
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    block: { alignSelf: "stretch", alignItems: "flex-start", gap: space.xs, paddingVertical: space.xs },
    row: {
      ...raisedControl(theme),
      borderRadius: radius.control,
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      minHeight: hitTargetMin,
      maxWidth: "100%",
      paddingHorizontal: space.md,
    },
    pressed: { opacity: 0.8 },
    name: { ...typography.body, color: colors.textDefault, flexShrink: 1 },
    problem: { ...typography.meta, color: colors.textSubtle },
    player: { flex: 1, backgroundColor: colors.bgApp },
    bar: { flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: space.sm },
    page: { flex: 1, backgroundColor: colors.bgApp },
  });
};
