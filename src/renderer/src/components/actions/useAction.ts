import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'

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

/** The acts that run now under one owner: a component, or a scope that outlives it. */
type Running = { keys: Set<string>; listeners: Set<() => void>; version: number }
const newRunning = (): Running => ({ keys: new Set(), listeners: new Set(), version: 0 })
const scopes = new Map<string, Running>()

/**
 * The one way a control on a settings page changes something: the pressed
 * control is busy, a failure says why and puts the old value back, and success
 * is quiet because the page already shows it. Every settings call goes through
 * here, so none of them can fail in silence.
 *
 * With a `scope`, what runs is held by the window and not by the page. Work
 * that takes minutes, such as installing Docker, is still shown as running
 * when the person leaves the page and comes back.
 */
export function useAction(scope?: string): Actions {
  const [own] = useState(newRunning)
  let running = own
  if (scope !== undefined) {
    running = scopes.get(scope) ?? own
    scopes.set(scope, running)
  }
  const version = useSyncExternalStore(
    useCallback(
      (changed) => {
        running.listeners.add(changed)
        return () => running.listeners.delete(changed)
      },
      [running],
    ),
    () => running.version,
  )

  const run = useCallback(
    async function run<T>(request: ActionRequest<T>): Promise<boolean> {
      const { key, failed, act, apply, undo, done, onFailure } = request
      if (running.keys.has(key)) return false
      const mark = (on: boolean) => {
        if (on) running.keys.add(key)
        else running.keys.delete(key)
        running.version += 1
        for (const changed of running.listeners) changed()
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
    },
    [running],
  )

  return useMemo(
    () => ({ run, busy: (key) => (key === undefined ? running.keys.size > 0 : running.keys.has(key)) }),
    // `version` is what changes when an act starts or ends.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [run, running, version],
  )
}
