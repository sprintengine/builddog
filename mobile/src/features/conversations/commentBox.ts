import type { CommentOutcome, VisualComments } from "../../components/document/visualComments";
import { CONVERSATION_MAX_IMAGES } from "../../../../packages/conversation-protocol/src/public";
import { nextQuoteNumber } from "../../../../src/shared/chat-quotes";
import { errorMessage } from "../../../../src/shared/errors";
import { copy } from "../../../../src/shared/copy";
import type { ConversationApi } from "../../api/desktopConversations";
import { changeComposerDraft, loadComposerDrafts, peekComposerDraft, subscribeComposerDrafts } from "../../storage/composerDrafts";
import type { DictationDesktop } from "../dictation/useMachineDictation";
import { commentToken, withComment, withoutComments } from "./commentLogic";
import { draftKey } from "./composerDrafts";
import { uploadMarkedPictures } from "./markedPictures";
import type { LiveConversationKey } from "./liveConversation";
import { messageForDesktop, quoteRefusalText } from "./quoteLogic";
import { sendToClosedChat, type SendAs } from "./usePhoneConversation";

// Where a comment on something in a chat goes, whichever screen it was written
// on: the chat's own, or an artifact's with the chat under it or not open at
// all. A chat whose screen is open sends it itself, in turn with what else it
// is sending; one that is not is handed to what sends a closed chat's messages.

/** A chat's screen while it is open: its way to send, and what the chat already says, whose quotes keep their numbers. */
type OpenChat = { send: (message: string, uploadIds: string[], as?: SendAs) => Promise<void>; said: () => readonly string[] };
const openChats = new Map<string, OpenChat[]>();

export function holdOpenChat(chat: LiveConversationKey, screen: OpenChat): () => void {
  const key = draftKey(chat);
  openChats.set(key, [...(openChats.get(key) ?? []), screen]);
  return () => {
    const left = (openChats.get(key) ?? []).filter((each) => each !== screen);
    if (left.length) openChats.set(key, left);
    else openChats.delete(key);
  };
}

/** Sends a message into a chat from outside its own box: through its screen while one is open, or by itself. */
export function sendIntoChat(
  chat: LiveConversationKey,
  api: ConversationApi,
  message: string,
  uploadIds: string[],
  as?: SendAs,
): Promise<void> {
  const screen = openChats.get(draftKey(chat))?.at(-1);
  return screen ? screen.send(message, uploadIds, as) : sendToClosedChat(chat, api, message, uploadIds, as);
}

/** An artifact can be opened before any chat was, and nothing else has read the drafts by then. */
function followDrafts(listener: () => void): () => void {
  void loadComposerDrafts();
  return subscribeComposerDrafts(listener);
}

export function chatCommentBox(input: {
  chat: LiveConversationKey;
  name: string;
  desktop: DictationDesktop | null;
  api: ConversationApi | null;
  /** The chat's desktop reads a quote's own form (`conversation-quote-tokens`). */
  quoteTokens: boolean;
  /** Whether the chat's agent takes pictures: a comment on one then goes with a marked copy of it. */
  takesPictures: () => boolean | Promise<boolean>;
}): VisualComments {
  const { chat, name, desktop, api, quoteTokens, takesPictures } = input;
  const key = draftKey(chat);
  const draft = () => peekComposerDraft(key) ?? "";
  const open = () => openChats.get(key)?.at(-1);
  const tooLong: CommentOutcome = { ok: false, message: quoteRefusalText("too_long") };
  const deliver = async (tokens: readonly string[]): Promise<CommentOutcome> => {
    const message = messageForDesktop(tokens.join("\n"), quoteTokens);
    try {
      const pictures = api && quoteTokens && (await takesPictures());
      const uploadIds = pictures ? await uploadMarkedPictures(message, api, chat, CONVERSATION_MAX_IMAGES) : [];
      const screen = open();
      if (api) await sendIntoChat(chat, api, message, uploadIds);
      else if (screen) await screen.send(message, uploadIds);
      else return { ok: false, message: copy.panels.agentChat.artifacts.machineAway };
      return { ok: true };
    } catch (error) {
      return { ok: false, message: errorMessage(error) };
    }
  };
  const drop = (tokens: readonly string[]) => changeComposerDraft(key, (text) => withoutComments(text, tokens));
  return {
    name,
    desktop,
    draft: { subscribe: followDrafts, read: draft },
    nextNumber: () => nextQuoteNumber([draft(), ...(open()?.said() ?? [])]),
    async keep(written) {
      await loadComposerDrafts();
      const token = commentToken(written, draft(), open()?.said());
      if (!token) return tooLong;
      if (withComment(draft(), token, written.instead) === null) return { ok: false, message: copy.phone.panels.quoteTooLong };
      await changeComposerDraft(key, (text) => withComment(text, token, written.instead) ?? text);
      return { ok: true };
    },
    async send(written) {
      await loadComposerDrafts();
      const token = commentToken(written, draft(), open()?.said());
      if (!token) return tooLong;
      const sent = await deliver([token]);
      if (sent.ok && written.instead) await drop([written.instead]);
      return sent;
    },
    async sendKept(tokens) {
      const sent = await deliver(tokens);
      if (sent.ok) await drop(tokens);
      return sent;
    },
    drop: (token) => void drop([token]),
  };
}
