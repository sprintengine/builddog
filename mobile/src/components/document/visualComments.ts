import { createContext, useContext } from "react";

import type { visualCitation } from "../../../../src/shared/visual-pick";

/** What a comment on a visual carries, before the chat gives it its number and the person their words. */
export type VisualCitation = ReturnType<typeof visualCitation>;

/**
 * How a visual or a picture opened full screen is commented on. A tap there
 * closes the viewer and hands the place that was tapped to the chat, which
 * puts it in the draft as a quote and opens the quote's sheet for the words.
 * Null where there is no draft to put one in: outside a chat, or in one that
 * this phone may only read.
 */
export type VisualComments = {
  comment: (citation: VisualCitation) => void;
  /** iOS: told once the viewer has gone, for the sheet that opens after it (`useSheetHandoff`). */
  onDismiss: () => void;
};

export const VisualCommentsContext = createContext<VisualComments | null>(null);

/** The turn whose row a visual or a picture is drawn in, which a comment on it goes back to. */
export const VisualTurnContext = createContext<string | null>(null);

export function useVisualComments(): { chat: VisualComments | null; turnId: string | null } {
  return { chat: useContext(VisualCommentsContext), turnId: useContext(VisualTurnContext) };
}
