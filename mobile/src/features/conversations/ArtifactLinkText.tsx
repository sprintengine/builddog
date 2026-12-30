import { NavigationContext } from "@react-navigation/native";
import { useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { StyleSheet, Text, type StyleProp, type TextStyle } from "react-native";

import type { ArtifactLink } from "../../../../packages/studio-protocol/src/chat-link";
import { copy } from "../../../../src/shared/copy";
import { createDesktopConversationsApi } from "../../api/desktopConversations";
import { holdCarriedForRead, studioTargetOf } from "../../api/desktopStudio";
import { ArtifactGlyph, iconSize } from "../../components/glyphs";
import { useToast } from "../../components/Toast";
import { SessionDataContext } from "../../navigation/SessionDataProvider";
import { useTheme } from "../../theme/ThemeProvider";
import { ChatsContext } from "./ChatsContext";
import { artifactLinkTarget, knownArtifacts, noteArtifacts, onKnownArtifacts, type ArtifactTarget } from "./chatArtifacts";
import { ChatAroundContext } from "./chatAround";
import { artifactGlanceLine } from "./chatGlance";
import { chatSessionOf } from "./containerChats";
import { chatRowTitle } from "./conversationListLogic";
import { showLinkPreview } from "./linkedChats";

const words = copy.panels.agentChat.artifacts;
/** How long a chat that only a link names has to say what its artifacts are called. */
const NAME_WAIT_MS = 20_000;

/**
 * A link to an artifact, in a reply, as the desktop draws it: the mark of what
 * it is, then its words, or its title now for a link that has none. A press
 * opens it full screen over the chat, whichever chat and machine it is from.
 * Held, it says which version it is at, when that was saved and whose it is.
 */
export function ArtifactLinkText({
  link,
  label,
  style,
}: {
  link: ArtifactLink;
  /** Empty for a link that stands bare. */
  label: ReactNode;
  style: StyleProp<TextStyle>;
}) {
  const { colors } = useTheme();
  const toast = useToast();
  // Null where a reply is drawn outside the app's screens.
  const navigation = useContext(NavigationContext) as { push?: (name: string, params: object) => void } | undefined;
  const chats = useContext(ChatsContext);
  const session = useContext(SessionDataContext);
  const target = artifactLinkTarget(
    link,
    {
      rows: chats?.chats ?? [],
      sessions: session?.sessions ?? [],
      shared: session?.sharedPlaces ?? null,
    },
    useContext(ChatAroundContext),
  );
  const list = useNamedArtifacts(target);
  const artifact = list?.find((each) => each.id === link.artifactId);
  const open = () => {
    if (!target) {
      toast.show({ title: words.machineAway, tone: "warn" });
      return;
    }
    // not-copy: this is a route name that the navigator matches, and no person reads it.
    navigation?.push?.("Artifact", {
      ...target,
      ...(artifact ? { title: artifact.title, format: artifact.format } : {}),
    });
  };
  // Whose chat it is, as the phone lists it.
  const rows = chats?.chats.filter((row) => row.deviceId === target?.deviceId && row.thread.workspaceId === link.chatId) ?? [];
  const chat = rows[0] ? rows[0].workspaceTitle?.trim() || chatRowTitle(rows[0]).title : null;
  const title = artifact?.title ?? words.artifact;
  // Nothing is known yet of one whose chat has not answered.
  const line = list ? artifactGlanceLine(artifact, chat) : copy.panels.agentChat.linkPreview.chatAway;
  return (
    <Text accessibilityRole="link" onLongPress={() => showLinkPreview(title, line, open)} onPress={open}>
      <ArtifactGlyph format={artifact?.format ?? null} ink={String(StyleSheet.flatten(style)?.color ?? colors.textPrimary)} size={iconSize.xs} />
      {"\u00a0"}
      <Text style={style}>{label || artifact?.title || words.artifact}</Text>
    </Text>
  );
}

/**
 * What the linked chat's artifacts are called, for the link's mark and title.
 * A chat that is open has said already. Another is asked once, and not at all
 * when it lives in a chat container: a link that is only looked at must not
 * start one.
 */
function useNamedArtifacts(target: ArtifactTarget | null) {
  const { deviceId, workspaceId, agentId } = target ?? {};
  const read = () => (deviceId && workspaceId && agentId ? knownArtifacts({ deviceId, workspaceId, agentId }) : null);
  const list = useSyncExternalStore(onKnownArtifacts, read, read);
  const sessions = useContext(SessionDataContext)?.sessions;
  const override = useContext(ChatsContext)?.conversationsApiOverride;
  const session = deviceId ? chatSessionOf(sessions ?? [], deviceId) : undefined;
  const { baseUrl, deviceToken, container, machine } = session ?? {};
  const asks = list === null && !container;
  useEffect(() => {
    if (!asks || !deviceId || !workspaceId || !agentId || !baseUrl || !deviceToken) return;
    const studio = studioTargetOf({ baseUrl, deviceToken, machine });
    const release = holdCarriedForRead(studio);
    const stop = (override ?? createDesktopConversationsApi(studio)).artifacts.follow({ workspaceId, agentId }, (artifacts) =>
      noteArtifacts({ deviceId, workspaceId, agentId }, artifacts),
    );
    const end = () => {
      clearTimeout(timer);
      stop();
      release();
    };
    const timer = setTimeout(end, NAME_WAIT_MS);
    return end;
  }, [asks, deviceId, workspaceId, agentId, baseUrl, deviceToken, machine, override]);
  return list;
}
