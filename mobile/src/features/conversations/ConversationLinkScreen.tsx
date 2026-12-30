import { useEffect, useState } from "react";
import { AppState, Text } from "react-native";
import { createDesktopConversationsApi } from "../../api/desktopConversations";
import { holdCarriedWhileInFront, studioTargetOf } from "../../api/desktopStudio";
import { PrimaryButton } from "../../components/PrimaryButton";
import { Screen } from "../../components/Screen";
import { SkeletonRows } from "../../components/Skeleton";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { useTheme } from "../../theme/ThemeProvider";
import { findPressedChat, type ArtifactOwner } from "./chatArtifacts";
import { chatSessionOf } from "./containerChats";
import type { ConversationLink } from "./conversationLogic";
import type { SubagentChatParent } from "./subagentLogic";
import { ConversationScreen } from "./ConversationScreen";
import { copy } from "../../../../src/shared/copy";

export function ConversationLinkScreen({
  target,
  onBack,
  onOpenParent,
  ...navigation
}: Omit<Parameters<typeof ConversationScreen>[0], "deviceId" | "thread" | "parent" | "onOpenParent"> & {
  target: ConversationLink;
  /** Goes to the chat that a sub-agent works for. */
  onOpenParent: (parent: SubagentChatParent) => void;
}) {
  const { sessions } = useSessionData();
  const theme = useTheme();
  // A fork made in a container chat is in the same container, so it is found
  // and opened there, and the container is held while its chats are read. A
  // fork made on one of the desktop's machines is found on that machine.
  const session = chatSessionOf(sessions, target.deviceId);
  // The pairing's address, token and grant, not the session object: that is
  // rebuilt whenever anything about the pairing is re-read (its declaration
  // on every foreground), and finding the chat again each time unmounted the
  // open chat, its socket and its draft with it.
  const enabled = !!session && session.status !== "revoked";
  const baseUrl = session?.baseUrl;
  const deviceToken = session?.deviceToken;
  const container = session?.container;
  const machine = session?.machine;
  const [found, setFound] = useState<ArtifactOwner | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let disposed = false;
    setFound(null);
    setError("");
    if (!enabled || !baseUrl || !deviceToken) {
      setError(copy.phone.conversations.conversationLinkScreen.pairThisDesktopAgainTo);
      return;
    }
    const studio = studioTargetOf({ baseUrl, deviceToken, container, machine });
    const api = createDesktopConversationsApi(studio);
    const release = container || machine ? holdCarriedWhileInFront(AppState, studio) : undefined;
    void findPressedChat(api, { workspaceId: target.workspaceId, agentId: target.agentId })
      .then((chat) => {
        if (disposed) return;
        if (chat) setFound(chat);
        else setError(copy.phone.conversations.conversationLinkScreen.thisConversationIsNoLonger);
      })
      .catch((failure: unknown) => {
        // The desktop's own words where it refused (a pairing that may not
        // read its chats, a Studio to update); otherwise it did not answer.
        const refused = failure instanceof Error && "code" in failure && failure.code !== "unavailable";
        if (!disposed)
          setError(refused ? failure.message : copy.phone.conversations.conversationLinkScreen.desktopUnavailableConnectToYour);
      });
    return () => {
      disposed = true;
      release?.();
    };
  }, [enabled, baseUrl, deviceToken, container, machine, target.workspaceId, target.agentId, attempt]);
  // Keyed by the chat, so a different chat always gets a screen of its own
  // and never shows what the last one drew.
  if (found) {
    const { thread, parent } = found;
    return (
      <ConversationScreen
        key={JSON.stringify([target.deviceId, target.workspaceId, target.agentId])}
        deviceId={target.deviceId}
        thread={thread}
        onBack={onBack}
        parent={parent}
        onOpenParent={parent ? () => onOpenParent(parent) : undefined}
        {...navigation}
      />
    );
  }
  return (
    <Screen title={copy.phone.conversations.conversationLinkScreen.conversation} onBack={onBack}>
      {error ? (
        <>
          <Text accessibilityRole="alert" style={{ color: theme.colors.textPrimary }}>
            {error}
          </Text>
          <PrimaryButton label={copy.phone.conversations.conversationLinkScreen.tryAgain} onPress={() => setAttempt((value) => value + 1)} />
        </>
      ) : (
        <SkeletonRows label={copy.phone.conversations.conversationLinkScreen.openingConversation} />
      )}
    </Screen>
  );
}
