import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import type { StudioArtifact } from "../../../../packages/studio-protocol/src/public";
import type { ArtifactRead } from "../../api/artifacts";
import type { PhoneChatOffers } from "../../api/chatOffers";
import type { ConversationApi } from "../../api/desktopConversations";
import { createChatArtifacts, type ArtifactChat, type ChatArtifacts } from "./chatArtifacts";

/**
 * What a chat's agent made and named, or null where the chat's desktop does
 * not send it to this pairing: the call that saved it is then its step. One
 * for the chat's whole screen, which its cards and its page share.
 */
export function useChatArtifacts(
  offers: Pick<PhoneChatOffers, "artifacts">,
  api: ConversationApi | null | undefined,
  chat: ArtifactChat,
): ChatArtifacts | null {
  const served = offers.artifacts;
  const { deviceId, workspaceId, agentId } = chat;
  return useMemo(
    () => (served && api ? createChatArtifacts(api.artifacts, { deviceId, workspaceId, agentId }) : null),
    [served, api, deviceId, workspaceId, agentId],
  );
}

const NOTHING = () => () => undefined;
const none = () => null;

/** The chat's artifacts, followed while the caller is mounted; null until its desktop has said. */
export function useArtifactList(artifacts: ChatArtifacts | null): readonly StudioArtifact[] | null {
  return useSyncExternalStore(artifacts?.subscribe ?? NOTHING, artifacts?.list ?? none, artifacts?.list ?? none);
}

/** One version's content; null while it is read. `again` asks once more after a failure. */
export function useArtifactVersion(
  artifacts: ChatArtifacts,
  artifactId: string,
  version: number,
): { read: ArtifactRead | null; again: () => void } {
  const wanted = `${artifactId}@${version}`;
  const [answer, setAnswer] = useState<{ wanted: string; from: ChatArtifacts; read: ArtifactRead } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void artifacts.read(artifactId, version).then((read) => {
      if (current) setAnswer({ wanted, from: artifacts, read });
    });
    return () => {
      current = false;
    };
  }, [artifacts, artifactId, version, wanted, attempt]);
  const again = useCallback(() => {
    setAnswer(null);
    setAttempt((count) => count + 1);
  }, []);
  const read = answer?.wanted === wanted && answer.from === artifacts ? answer.read : artifacts.held(artifactId, version);
  return { read, again };
}
