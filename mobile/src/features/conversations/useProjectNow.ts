import { useEffect, useMemo, useState } from "react";

import type { ConversationSubagent } from "../../../../packages/conversation-protocol/src/public";
import type { StudioArtifact } from "../../../../packages/studio-protocol/src/public";
import { projectNow, type ProjectNow } from "../../../../src/shared/conversation/projectThreads";
import type { PhoneChatOffers } from "../../api/chatOffers";
import type { ConversationApi } from "../../api/desktopConversations";
import { createChatArtifacts } from "./chatArtifacts";

const NOTHING: ReadonlyMap<string, readonly StudioArtifact[]> = new Map();

/**
 * What a project has going on, for its chat: its threads as its desktop says
 * them, by what the person has to do about each, and what the agent and its
 * threads made (the desktop's `useFollowProjectThreads`). `on` is false in
 * every other chat, which then follows nothing.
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
    ...threads.map((thread) => [thread.workspaceId, thread.agentId]),
  ]);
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
  return useMemo(
    () => (on ? projectNow({ agentId, threads, savedBy: (id) => saved.get(id), personAt }) : null),
    [on, agentId, threads, saved, personAt],
  );
}
