import { useEffect, useState } from "react";
import { AppState, Text } from "react-native";
import { createDesktopConversationsApi, type ConversationThread } from "../../api/desktopConversations";
import { holdContainerWhileInFront } from "../../api/desktopStudio";
import { PrimaryButton } from "../../components/PrimaryButton";
import { Screen } from "../../components/Screen";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { useTheme } from "../../theme/ThemeProvider";
import { chatSessionOf } from "./containerChats";
import type { ConversationLink } from "./conversationLogic";
import { ConversationScreen } from "./ConversationScreen";
import { copy } from "../../../../src/shared/copy";

export function ConversationLinkScreen({
  target,
  onBack,
  onPairAgain,
  ...navigation
}: Pick<
  Parameters<typeof ConversationScreen>[0],
  | "onOpenAgents"
  | "onOpenAgent"
  | "onOpenSubagent"
  | "onOpenPlan"
  | "onOpenChanges"
  | "onOpenEditorShown"
  | "onOpenChat"
  | "onOpenPanel"
> & {
  target: ConversationLink;
  onBack: () => void;
  onPairAgain?: () => void;
}) {
  const { sessions } = useSessionData();
  const theme = useTheme();
  // A fork made in a container chat is in the same container, so it is found
  // and opened there, and the container is held while its chats are read.
  const session = chatSessionOf(sessions, target.deviceId);
  // The pairing's address, token and grant, not the session object: that is
  // rebuilt whenever anything about the pairing is re-read (its declaration
  // on every foreground), and finding the chat again each time unmounted the
  // open chat, its socket and its draft with it.
  const enabled = !!session && session.status !== "revoked";
  const baseUrl = session?.baseUrl;
  const deviceToken = session?.deviceToken;
  const container = session?.container;
  const [thread, setThread] = useState<ConversationThread | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let disposed = false;
    setThread(null);
    setError("");
    if (!enabled || !baseUrl || !deviceToken) {
      setError(copy.phone.conversations.conversationLinkScreen.pairThisDesktopAgainTo);
      return;
    }
    const api = createDesktopConversationsApi({ baseUrl, deviceToken, container });
    const release = container ? holdContainerWhileInFront(AppState, { baseUrl, deviceToken, container }) : undefined;
    void api
      .list()
      .then((threads) => {
        if (disposed) return;
        const found = threads.find(
          (candidate) =>
            candidate.workspaceId === target.workspaceId && candidate.agentId === target.agentId,
        );
        if (found) setThread(found);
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
  }, [enabled, baseUrl, deviceToken, container, target.workspaceId, target.agentId, attempt]);
  // Keyed by the chat, so a different chat always gets a screen of its own
  // and never shows what the last one drew.
  if (thread)
    return (
      <ConversationScreen
        key={JSON.stringify([target.deviceId, target.workspaceId, target.agentId])}
        deviceId={target.deviceId}
        thread={thread}
        onBack={onBack}
        onPairAgain={onPairAgain}
        {...navigation}
      />
    );
  return (
    <Screen title={copy.phone.conversations.conversationLinkScreen.conversation} onBack={onBack}>
      <Text
        accessibilityRole={error ? "alert" : undefined}
        style={{ color: theme.colors.textPrimary }}
      >
        {error || copy.phone.conversations.conversationLinkScreen.openingConversation}
      </Text>
      {error ? (
        <PrimaryButton label={copy.phone.conversations.conversationLinkScreen.tryAgain} onPress={() => setAttempt((value) => value + 1)} />
      ) : null}
    </Screen>
  );
}
