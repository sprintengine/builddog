import { useEffect, useState } from 'react'

// A connection to a machine drops for a second or two now and then (a WSL
// distribution's most of all), and the client reconnects by itself well
// inside that time. Telling the person each time made the app read as
// unreliable, and it locked the composer for nothing: a message sent during
// a blip waits in the client and goes out on the next connection. So a chat
// says nothing of a drop, and changes nothing about what the person can do,
// until the client has had time for a few attempts. The client's retries
// back off from half a second with full jitter (`environmentStudio.ts`), so
// four of them are done within about eight seconds.

/** How long a dropped connection goes unmentioned, while the client tries again by itself. */
export const CONNECTION_QUIET_MS = 10_000

/**
 * Whether `on` has held for `graceMs` without a break. It turns false at once
 * when `on` does, and the wait starts again the next time `on` turns true.
 */
export function useLasting(on: boolean, graceMs: number = CONNECTION_QUIET_MS): boolean {
  const [lasting, setLasting] = useState(false)
  useEffect(() => {
    if (!on) {
      setLasting(false)
      return
    }
    const timer = setTimeout(() => setLasting(true), graceMs)
    return () => clearTimeout(timer)
  }, [on, graceMs])
  return on && lasting
}
