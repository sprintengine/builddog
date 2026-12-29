import { useContext, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";

import type { ConversationSubagent } from "../../../../packages/conversation-protocol/src/public";
import type { StudioArtifact } from "../../../../packages/studio-protocol/src/public";
import { projectNow, type ProjectNow } from "../../../../src/shared/conversation/projectThreads";
import type { PhoneChatOffers } from "../../api/chatOffers";
import { createDesktopConversationsApi, type ConversationApi } from "../../api/desktopConversations";
import { holdCarriedWhileInFront, studioTargetOf, type DesktopTarget } from "../../api/desktopStudio";
import { ChatsContext } from "./ChatsContext";
import { createChatArtifacts, type ArtifactChat } from "./chatArtifacts";
import { mayFollowElsewhere, sessionElsewhere } from "./threadPlaces";
import { usePhonePlaces } from "./usePhonePlaces";

/** A thread on another machine, and how the phone reaches its server. */
type ChatElsewhere = ArtifactChat & { target: DesktopTarget };

const NOTHING: ReadonlyMap<string, readonly StudioArtifact[]> = new Map();

/**
 * What a project has going on, for its chat: its threads as its desktop says
 * them, by what the person has to do about each, and what the agent and its
 * threads made (the desktop's `useFollowProjectThreads`). What a thread on
 * another machine made is asked of that machine, where the phone reaches it.
 * `on` is false in every other chat, which then follows nothing.
 */
export function useProjectNow(input: {
  on: boolean;
  offers: Pick<PhoneChatOffers, "artifacts">;
  api: ConversationApi | null | undefined;
  deviceId: string;
  workspaceId: string;
  agentId: string;
  threads: readonly ConversationSubagent[];
  personAt: number | null;
}): ProjectNow | null {
  const { on, offers, api, deviceId, workspaceId, agentId, threads, personAt } = input;
  const served = on && offers.artifacts && api ? api.artifacts : null;
  const chats = JSON.stringify([
    [workspaceId, agentId],
    ...threads.flatMap((thread) => (thread.elsewhere ? [] : [[thread.workspaceId, thread.agentId]])),
  ]);
  const places = usePhonePlaces();
  const override = useContext(ChatsContext)?.conversationsApiOverride ?? null;
  const elsewhere = JSON.stringify(
    on
      ? threads.flatMap((thread): ChatElsewhere[] => {
          const session = sessionElsewhere(thread, places);
          if (!session || !mayFollowElsewhere(session, thread)) return [];
          const chat = { workspaceId: thread.elsewhere!.chatId, agentId: thread.agentId };
          return [{ deviceId: session.deviceId, target: studioTargetOf(session), ...chat }];
        })
      : [],
  );
  const [saved, setSaved] = useState(NOTHING);
  useEffect(() => setSaved(NOTHING), [served, deviceId, workspaceId, agentId]);
  // What was read stays while a new thread is followed too, or each one that starts would empty the list for a moment.
  useEffect(() => {
    if (!served) return;
    const stops = (JSON.parse(chats) as [string, string][]).map(([workspace, agent]) => {
      const made = createChatArtifacts(served, { deviceId, workspaceId: workspace, agentId: agent });
      return made.subscribe(() => {
        const list = made.list();
        if (list) setSaved((current) => new Map(current).set(agent, list));
      });
    });
    return () => {
      for (const stop of stops) stop();
    };
  }, [served, deviceId, chats]);
  useEffect(() => {
    const stops = (JSON.parse(elsewhere) as ChatElsewhere[]).flatMap(({ target, ...chat }) => {
      const release = holdCarriedWhileInFront(AppState, target);
      const made = createChatArtifacts((override ?? createDesktopConversationsApi(target)).artifacts, chat);
      const stop = made.subscribe(() => {
        const list = made.list();
        if (list) setSaved((current) => new Map(current).set(chat.agentId, list));
      });
      return [stop, release];
    });
    return () => {
      for (const stop of stops) stop();
    };
  }, [elsewhere, override]);
  return useMemo(
    () => (on ? projectNow({ agentId, threads, savedBy: (id) => saved.get(id), personAt }) : null),
    [on, agentId, threads, saved, personAt],
  );
}
