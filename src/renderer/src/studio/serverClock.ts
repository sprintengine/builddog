import { createContext, createElement, useContext, useMemo, type ReactElement, type ReactNode } from 'react'

import { environmentClockOffset, WINDOW_STUDIO_ROUTE } from './environmentStudio'
import { windowClockOffset } from './windowStudioClient'

// Whose clock a running time counts on. A chat's times are stamped by the
// machine that runs it, whose clock may be minutes from this computer's: a turn
// that began a moment ago there read "0s" for minutes here, or "4m" at once. So
// a counter under a chat, or under a chat's row, counts on that machine's clock:
// its own "now" and how far that machine is ahead, read afresh at each tick.
// Outside one, it counts on the clock of the window's own Studio, which is this
// computer's in a desktop window and another machine's in a web tab.

/** How far ahead of this computer the clock is that times here were stamped by, in ms. */
export type ServerClock = () => number

const windowClock: ServerClock = () => (typeof window === 'undefined' || !window.api ? 0 : windowClockOffset())
const noOffset: ServerClock = () => 0

const ServerClockContext = createContext<ServerClock>(windowClock)

/** The clock of a server that no route names (an embed's own client). */
export const ServerClockProvider = ServerClockContext.Provider

/** Times stamped by the machine that a route reaches; null for the window's own Studio. */
export function RouteClock({ route, children }: { route: string | null; children?: ReactNode }): ReactElement {
  const clock = useMemo<ServerClock>(
    () => (route === null || route === WINDOW_STUDIO_ROUTE ? windowClock : () => environmentClockOffset(route)),
    [route],
  )
  return createElement(ServerClockContext.Provider, { value: clock }, children)
}

/** Times that this computer stamped itself: a recording here, a message not yet handed to its machine. */
export function ThisComputersClock({ children }: { children?: ReactNode }): ReactElement {
  return createElement(ServerClockContext.Provider, { value: noOffset }, children)
}

export function useServerClock(): ServerClock {
  return useContext(ServerClockContext)
}
