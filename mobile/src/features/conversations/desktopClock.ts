import { createContext, createElement, useContext, type ReactElement, type ReactNode } from "react";
import type { LiveConversation } from "./liveConversation";

// Whose clock a chat's running times count on. The desktop stamps when a turn
// or an agent started, and its clock may be minutes from the phone's: a turn
// that began a moment ago there read "0s" for minutes here, or "4m" at once.
// So a counter under a chat counts on that desktop's clock: the phone's own
// "now" and how far the desktop is ahead, read afresh at each tick.

type DesktopClock = () => number;

const DesktopClockContext = createContext<DesktopClock>(() => 0);

/** A chat's screen: the running times in it count on its desktop's clock. */
export function ChatDesktopClock({
  chat,
  children,
}: {
  chat: Pick<LiveConversation, "clockOffset"> | null;
  children: ReactNode;
}): ReactElement {
  return createElement(DesktopClockContext.Provider, { value: chat?.clockOffset ?? noOffset }, children);
}
const noOffset: DesktopClock = () => 0;

/** How far this chat's desktop's clock is ahead of the phone's, in ms, asked at each draw. */
export function useDesktopClock(): DesktopClock {
  return useContext(DesktopClockContext);
}
