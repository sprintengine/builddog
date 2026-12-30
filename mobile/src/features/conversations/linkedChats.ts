import { useContext, useEffect, useSyncExternalStore } from "react";
import { Alert } from "react-native";

import { copy } from "../../../../src/shared/copy";
import { createDesktopConversationsApi, type ChatGlanceRead, type ConversationApi } from "../../api/desktopConversations";
import { holdCarriedForRead, studioTargetOf } from "../../api/desktopStudio";
import { SessionDataContext } from "../../navigation/SessionDataProvider";
import { ChatsContext } from "./ChatsContext";
import { deviceIdOfEnvironment, findArtifactOwner, type ArtifactOwner } from "./chatArtifacts";
import { knownGlance, noteGlance, onKnownGlances } from "./chatGlance";
import { chatSessionOf } from "./containerChats";
import { chatCliMark, chatRowTitle, resolveChatLink } from "./conversationListLogic";
import type { ChatLink } from "./conversationLogic";

// What the phone knows of the chat that a link names, and how it asks that
// chat's own machine about it.

/** How long a chat's machine has to say how the chat is doing, before a held link says that it did not. */
const GLANCE_WAIT_MS = 5_000;

/** Runs an ask on the machine that a chat is on, over a connection that is let go of after it; null for one with no pairing. */
function useAskOfMachine() {
  const sessions = useContext(SessionDataContext)?.sessions;
  const override = useContext(ChatsContext)?.conversationsApiOverride;
  return (deviceId: string) => {
    const session = chatSessionOf(sessions ?? [], deviceId);
    if (!session?.baseUrl || !session.deviceToken) return null;
    const studio = studioTargetOf({
      baseUrl: session.baseUrl,
      deviceToken: session.deviceToken,
      container: session.container,
      machine: session.machine,
    });
    return {
      /** A chat in a container of its own, which a link that is only looked at must not start. */
      container: Boolean(session.container),
      ask: <T>(work: (api: ConversationApi) => Promise<T>): Promise<T> => {
        const release = holdCarriedForRead(studio);
        return work(override ?? createDesktopConversationsApi(studio)).finally(release);
      },
    };
  };
}

/** The chat that a link names, as the phone lists it: its machine, its title, and the harness of the agent it names. */
export function useLinkedChat(link: ChatLink) {
  const chats = useContext(ChatsContext)?.chats ?? [];
  const session = useContext(SessionDataContext);
  const askOf = useAskOfMachine();
  const found = resolveChatLink(link, chats);
  const row = found.kind === "one" ? found.row : null;
  const deviceId =
    row?.deviceId ??
    (link.environmentId
      ? deviceIdOfEnvironment(link.environmentId, {
          rows: chats,
          sessions: session?.sessions ?? [],
          shared: session?.sharedPlaces ?? null,
        })
      : null);
  const chat = deviceId ? { deviceId, workspaceId: link.chatId, agentId: link.agentId } : null;
  const read = () => (chat ? knownGlance(chat) : null);
  const glance = useSyncExternalStore(onKnownGlances, read, read);
  // The list has the chat's own agents. A sub-agent is in none, so its machine is asked, once, for its name and logo.
  const listed = link.under ? null : row;
  const machine = deviceId ? askOf(deviceId) : null;
  const ask = async (): Promise<ChatGlanceRead> => {
    if (!chat || !machine || machine.container) return { ok: false, gone: false };
    const late = new Promise<ChatGlanceRead>((resolve) => setTimeout(() => resolve({ ok: false, gone: false }), GLANCE_WAIT_MS));
    const { workspaceId, agentId } = chat;
    const answer = await Promise.race([machine.ask((api) => api.glance({ workspaceId, ...(agentId ? { agentId } : {}) })), late]);
    if (answer.ok) noteGlance(chat, answer.glance);
    return answer;
  };
  const asks = Boolean(link.under) && glance === null && machine !== null && !machine.container;
  const address = JSON.stringify([deviceId, link.chatId, link.agentId]);
  useEffect(() => {
    if (asks) void ask().catch(() => undefined);
    // Once for each chat that nothing is known of, not each time a list is read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asks, address]);
  const thread = listed?.thread ?? (glance ? { providerId: glance.providerId } : null);
  const mark = thread ? chatCliMark(thread) : null;
  return {
    title: listed ? listed.workspaceTitle?.trim() || chatRowTitle(listed).title : (glance?.title ?? null),
    cli: mark && mark.kind !== "chat" ? mark.cli : null,
    ask,
  };
}

/** What holding a link shows, as a web link's hold says where it goes: a title, a line, and the way in. */
export function showLinkPreview(title: string, line: string, open: () => void): void {
  const words = copy.phone.components.document.markdownDocument;
  Alert.alert(title, line, [
    { text: words.cancel, style: "cancel" },
    { text: words.open, onPress: open },
  ]);
}

/** Finds the sub-agent that a link names, from the chat's own agent down; null when any of them is gone. */
export function useLinkedSubagent() {
  const askOf = useAskOfMachine();
  return async (
    deviceId: string,
    target: { workspaceId: string; agentId: string; under: string[] },
  ): Promise<ArtifactOwner | null> =>
    (await askOf(deviceId)
      ?.ask((api) => findArtifactOwner(api, target))
      .catch(() => null)) ?? null;
}
