import { useCallback, useEffect, useRef, useState } from 'react'

import { UNSUPPORTED_ON_THIS_CLIENT } from '../../web/unsupported'
import { plainError, type PlainError } from '../../utils/plainError'

export type Read<T> = {
  /** Undefined until the first answer. What was read stays when a later read fails. */
  value: T | undefined
  /** Why the last read failed; null while it works. */
  error: PlainError | null
  reading: boolean
  /** Ask again. */
  retry: () => void
  /** Hold an answer that came some other way: a write's, or a pushed one. */
  set: (value: T) => void
}

/**
 * State that something else holds: main, a server, another machine. A read that
 * fails is a state of the row, with its reason and a way to ask again. It used
 * to be nothing at all, and the row with it, so a setting that could not be
 * read looked like one the app does not have. `read` keeps one identity, and
 * `value` stays undefined with no `error` on a client that has nothing to read.
 */
export function useRead<T>(read: (() => Promise<T>) | undefined): Read<T> {
  const [value, setValue] = useState<T>()
  const [error, setError] = useState<PlainError | null>(null)
  const [reading, setReading] = useState(read !== undefined)
  // The newest answer wins, whether a read brought it or `set` did.
  const turn = useRef(0)

  const retry = useCallback(() => {
    if (!read) return
    const mine = ++turn.current
    setReading(true)
    read().then(
      (next) => {
        if (mine !== turn.current) return
        setValue(() => next)
        setError(null)
        setReading(false)
      },
      (failure: unknown) => {
        if (mine !== turn.current) return
        // A browser tab has no such setting, which is an answer and not a failure: the row is left out.
        const absent = failure instanceof Error && failure.name === UNSUPPORTED_ON_THIS_CLIENT
        setError(absent ? null : plainError(failure))
        setReading(false)
      },
    )
  }, [read])
  const set = useCallback((next: T) => {
    turn.current += 1
    setValue(() => next)
    setError(null)
    setReading(false)
  }, [])

  useEffect(() => {
    retry()
    return () => {
      turn.current += 1
    }
  }, [retry])
  return { value, error, reading, retry, set }
}
