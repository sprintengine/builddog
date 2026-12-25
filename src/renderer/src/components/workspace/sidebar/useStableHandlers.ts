import { useLayoutEffect, useRef, useState } from 'react'

/**
 * A set of handlers whose identity, and whose every member's, never changes,
 * each running the latest one passed in: `useStableCallback` for the many
 * handlers a memoized row takes in one object. As there, not for anything
 * called during render.
 */
export function useStableHandlers<T extends Record<string, (...args: never[]) => unknown>>(handlers: T): T {
  const latest = useRef(handlers)
  useLayoutEffect(() => {
    latest.current = handlers
  })
  const [stable] = useState(
    () =>
      Object.fromEntries(
        Object.keys(handlers).map((name) => [name, (...args: never[]) => latest.current[name]!(...args)]),
      ) as T,
  )
  return stable
}
