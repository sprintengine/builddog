import type { ConversationHighlightColor } from "../../../../packages/conversation-protocol/src/public";

// The swatch colours a chat's highlight wears, one per theme. Each light slot
// is a darkened same-hue counterpart of the dark one, so every swatch holds the
// 4.5:1 small-text floor on its theme's surface.
export const conversationHighlightHexByTheme: Record<"light" | "dark", Record<ConversationHighlightColor, string>> = {
  dark: {
    red: "#ff5a5f",
    orange: "#ff8c42",
    amber: "#ffbf2f",
    green: "#30d158",
    blue: "#5c7cff",
    purple: "#a78bfa",
    pink: "#ff7eb3",
  },
  light: {
    red: "#b02430",
    orange: "#8a4210",
    amber: "#755408",
    green: "#1d6b34",
    blue: "#3c50c8",
    purple: "#6742c4",
    pink: "#a62c62",
  },
};
