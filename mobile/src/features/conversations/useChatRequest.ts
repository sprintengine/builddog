import { useIsFocused } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";

import { loadComposerDrafts } from "../../storage/composerDrafts";
import { nextPlaceStep, type ChatPlace } from "./chatPlaceLogic";
import { takeChatRequest, type ChatRequest } from "./chatRequests";
import type { LiveConversationKey } from "./liveConversation";
import type { usePhoneConversation } from "./usePhoneConversation";
import { copy } from "../../../../src/shared/copy";

/**
 * Carries out what a press in an extension's panel or door asked of this chat
 * (`chatRequests.ts`), once the chat is the screen in front: it goes to a
 * place, reading earlier pages first as Load earlier messages does, or puts a
 * quote in the message box. A place that the chat does not hold moves nothing,
 * and the chat says so.
 */
export function useChatRequest({
  target,
  chat,
  landed,
  takesQuotes,
  onPlace,
  onQuote,
}: {
  target: LiveConversationKey;
  chat: Pick<ReturnType<typeof usePhoneConversation>, "rows" | "lanes" | "page" | "state" | "loadEarlier" | "setNotice">;
  /** The transcript has come to rest where the chat opens. */
  landed: boolean;
  /** This phone may write in the chat. */
  takesQuotes: boolean;
  onPlace: (place: ChatPlace) => void;
  onQuote: (text: string) => void;
}) {
  const focused = useIsFocused();
  const [item, setItem] = useState<string | null>(null);
  const [quote, setQuote] = useState<Extract<ChatRequest, { kind: "quote" }> | null>(null);
  const [loading, setLoading] = useState(false);
  const from = useRef<number | null | undefined>(undefined);
  const latest = useRef({ onPlace, onQuote });
  latest.current = { onPlace, onQuote };
  const { deviceId, workspaceId, agentId } = target;
  useEffect(() => {
    if (!focused) return;
    const request = takeChatRequest({ deviceId, workspaceId, agentId });
    if (request?.kind === "item") {
      from.current = undefined;
      setItem(request.item);
    } else if (request) setQuote(request);
  }, [focused, deviceId, workspaceId, agentId]);

  const { rows, lanes, page, loadEarlier, setNotice } = chat;
  const live = chat.state === "live";
  useEffect(() => {
    if (item === null || !landed) return;
    const next = nextPlaceStep({ rows, lanes, page, live }, item, { loading, from: from.current });
    if (next.do === "wait") return;
    if (next.do === "load") {
      from.current = page.beforeCursor;
      setLoading(true);
      void loadEarlier().finally(() => setLoading(false));
      return;
    }
    setItem(null);
    if (next.do === "go") latest.current.onPlace(next.place);
    else if (next.do === "missing") setNotice(copy.phone.panels.chatItemNotHere);
  }, [item, landed, loading, rows, lanes, page, live, loadEarlier, setNotice]);

  // The box takes the quote after the draft that it was left with has been read back.
  useEffect(() => {
    if (quote === null || !landed || (!takesQuotes && !live)) return;
    let current = true;
    void loadComposerDrafts().then(() => {
      if (!current) return;
      setQuote(null);
      // A phone that may only read the chat has no message box, and the chat says that itself.
      if (!takesQuotes) return;
      latest.current.onQuote(quote.text);
    });
    return () => {
      current = false;
    };
  }, [quote, landed, takesQuotes, live]);
}
