import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { copy } from '../../../../../shared/copy'

/**
 * A send pressed while something is still on its way into the message: a
 * picture being read, a file being sent up, a long paste being saved. It waits,
 * and goes the way it was pressed once everything is in; sent at once, the
 * message left without the picture, which then landed in the emptied box.
 *
 * Anything that could not be added calls the send off, because the message is
 * no longer the one that the person sent: `refused` says so with the reason.
 */
export type AttachmentHold<Action> = {
  /** A send waits. */
  waiting: boolean
  /** Something is still on its way in. */
  busy: boolean
  /** Counts `work` as on its way in until it settles. It reports its own failure through `refused`. */
  track<T>(work: Promise<T>): Promise<T>
  /** Whether the send must wait. It is then kept, and made once everything is in. */
  holds(action: Action): boolean
  /** The reason something was not added, in words, calling off a send that waited for it. */
  refused(reason: string): string
  /** Lets the waiting send go. Whether there was one. */
  cancel(): boolean
}

export function useAttachmentHold<Action>(send: (action: Action) => void): AttachmentHold<Action> {
  const [state, setState] = useState({ busy: false, waiting: false })
  const out = useRef(0)
  const held = useRef<{ action: Action } | null>(null)
  const sendRef = useRef(send)
  sendRef.current = send

  const publish = useCallback(() => {
    const next = { busy: out.current > 0, waiting: held.current !== null }
    setState((last) => (last.busy === next.busy && last.waiting === next.waiting ? last : next))
  }, [])

  // Made from an effect, so that it reads the draft with everything in it.
  useEffect(() => {
    if (state.busy || !state.waiting || out.current > 0) return
    const waited = held.current
    held.current = null
    publish()
    if (waited) sendRef.current(waited.action)
  }, [state, publish])

  return useMemo(
    () => ({
      ...state,
      track: (work) => {
        out.current += 1
        publish()
        return work.finally(() => {
          out.current -= 1
          publish()
        })
      },
      holds: (action) => {
        if (out.current === 0) return false
        held.current = { action }
        publish()
        return true
      },
      refused: (reason) => {
        if (held.current === null) return reason
        held.current = null
        publish()
        return copy.panels.agentChat.attachmentHold.notSent(reason)
      },
      cancel: () => {
        if (held.current === null) return false
        held.current = null
        publish()
        return true
      },
    }),
    [state, publish],
  )
}
