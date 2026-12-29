// What a press on another screen asks of a chat that is about to come on
// screen: to go to a place in it or to take a quote in its message box, from an
// extension's panel or door, or to take a comment on an artifact that its agent
// made. Each of those is a screen of its own on the phone, so the request waits
// here for the chat's screen, which takes it once it is in front. No
// react-native import, so `node --test` can pin it.

import type { VisualCitation } from "../../components/document/visualComments";
import type { LiveConversationKey } from "./liveConversation";

export type ChatRequest =
  /** Go to something in the chat, by the id that the activity service gives it. */
  | { kind: "item"; item: string }
  /** Put this text as a quote in the message box, beside what the person typed. */
  | { kind: "quote"; text: string }
  /** Put a place on an artifact as a quote in the message box, and ask for the person's words about it. */
  | { kind: "comment"; citation: VisualCitation };

/** A request that no chat took for this long is dropped: the chat could not be opened, and the press is forgotten. */
export const CHAT_REQUEST_MAX_AGE_MS = 60_000;

const keyOf = (chat: LiveConversationKey) => JSON.stringify([chat.deviceId, chat.workspaceId, chat.agentId]);
const waiting = new Map<string, { request: ChatRequest; at: number }>();

/** Leaves a request for a chat. A newer one takes the place of one that still waits. */
export function askOfChat(chat: LiveConversationKey, request: ChatRequest, now = Date.now()): void {
  waiting.set(keyOf(chat), { request, at: now });
}

/** The request that waits for a chat, handed over once. */
export function takeChatRequest(chat: LiveConversationKey, now = Date.now()): ChatRequest | null {
  const key = keyOf(chat);
  const held = waiting.get(key);
  waiting.delete(key);
  return held && now - held.at <= CHAT_REQUEST_MAX_AGE_MS ? held.request : null;
}
