import { createContext, useContext } from "react";

import type { visualCitation } from "../../../../src/shared/visual-pick";
import type { DictationDesktop } from "../../features/dictation/useMachineDictation";

/** What a comment on a visual carries, before the chat gives it its number and the person their words. */
export type VisualCitation = ReturnType<typeof visualCitation>;

/** A comment as it is written: what it is on, its words, and the one in the draft that it takes the place of. */
export type WrittenComment = { citation: VisualCitation; comment: string; instead?: string };

/** How something that was asked of the chat went: done, or why not, in words for the person. */
export type CommentOutcome = { ok: true } | { ok: false; message: string };

/**
 * Where the comments on a chat's mock-ups, diagrams, pictures and artifacts
 * go. The person writes one over the visual that it is on (`Commenting.tsx`),
 * and it is then sent into the chat at once or kept in the chat's draft, where
 * it is a quote and goes with their next message. Null where there is no draft
 * to put one in: outside a chat, or in one that this phone may only read.
 */
export type VisualComments = {
  /** What the chat is called. */
  name: string;
  /** The machine that writes out what is dictated, where one does. */
  desktop: DictationDesktop | null;
  /** The chat's draft as it stands, which holds the comments that wait. */
  draft: { subscribe(listener: () => void): () => void; read(): string };
  /** The number that a new comment takes, which its pin shows as it is written. */
  nextNumber(): number;
  keep(written: WrittenComment): Promise<CommentOutcome>;
  send(written: WrittenComment): Promise<CommentOutcome>;
  /** Sends comments that wait in the draft, and leaves the rest of it there. */
  sendKept(tokens: readonly string[]): Promise<CommentOutcome>;
  /** Takes a comment out of the draft. */
  drop(token: string): void;
};

export const VisualCommentsContext = createContext<VisualComments | null>(null);

/** The turn whose row a visual or a picture is drawn in, which a comment on it goes back to. */
export const VisualTurnContext = createContext<string | null>(null);

export function useVisualComments(): { chat: VisualComments | null; turnId: string | null } {
  return { chat: useContext(VisualCommentsContext), turnId: useContext(VisualTurnContext) };
}
