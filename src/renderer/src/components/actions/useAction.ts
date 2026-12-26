import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { orThrow, reportFailure } from '../../utils/reportFailure'

export type ActionRequest<T> = {
  /** Which control was pressed. It is busy until the answer, and a second press meanwhile does nothing. */
  key: string
  /** What to say when it fails: "Couldn't turn on Keep awake". */
  failed: string
  /** The call. An answer of `ok: false` counts as a failure, like a throw. */
  act: () => Promise<T>
  /** Show the new value at once, before the answer. */
  apply?: () => void
  /** Put the old value back when it fails. */
  undo?: () => void
  /** What to do with the answer. */
  done?: (answer: T) => void
  /** Where the failure is said, when a row says it itself. A toast with Try again otherwise. */
  onFailure?: (error: unknown) => void
}

export type Actions = {
  /** Do it. Answers whether it worked, and never throws. */
  run: <T>(request: ActionRequest<T>) => Promise<boolean>
  /** Whether that control is waiting for an answer; with no key, whether any is. */
  busy: (key?: string) => boolean
}

/**
 * The one way a control on a settings page changes something: the pressed
 * control is busy, a failure says why and puts the old value back, and success
 * is quiet because the page already shows it. Every settings call goes through
 * here, so none of them can fail in silence.
 */
export function useAction(): Actions {
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const running = useRef(new Set<string>())
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const run = useCallback(async function run<T>(request: ActionRequest<T>): Promise<boolean> {
    const { key, failed, act, apply, undo, done, onFailure } = request
    if (running.current.has(key)) return false
    const mark = (on: boolean) => {
      if (on) running.current.add(key)
      else running.current.delete(key)
      if (mounted.current) setPending(new Set(running.current))
    }
    mark(true)
    try {
      apply?.()
      const answer = orThrow(await act())
      done?.(answer)
      return true
    } catch (error) {
      undo?.()
      if (onFailure) onFailure(error)
      else reportFailure(failed, error, () => void run(request))
      return false
    } finally {
      mark(false)
    }
  }, [])

  return useMemo(
    () => ({ run, busy: (key) => (key === undefined ? pending.size > 0 : pending.has(key)) }),
    [run, pending],
  )
}
