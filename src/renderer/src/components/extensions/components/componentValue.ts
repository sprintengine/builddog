// The edit protocol for a surface panel's value controls: Studio owns what
// the person types, so a render never drops characters.
//
// Each edit goes to the panel with an increasing number, and each render tags
// the control (`$edit`) with the newest edit the panel had handled when it
// rendered. A render that has seen every edit is the panel's word, including
// a reset to the same value it showed before ('' after a submit); one that
// lags the person's typing is an echo, and leaves what is shown alone.
//
// The count belongs to one run of the panel: a fresh snapshot (the viewer
// subscribed again) has handled none of this window's edits, so the count
// starts over with it, and its first render is the panel's word.

import { useState } from 'react'

import { COMPONENT_EDIT_PROP } from '../../../../../../packages/extension-sdk/src/components/catalog'
import type { ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import { callbackOf, numberProp, useComponents } from './componentsContext'

type HostValueState<T> = {
  local: T
  /** The panel's `value` and the edit it had handled, as last rendered. */
  remote: T | undefined
  acked: number
  /** The newest edit sent for this control. */
  sent: number
  /** The run these counts belong to. */
  run: string
}

export function useHostValue<T>(
  node: ComponentNode,
  options: {
    value: T | undefined
    defaultValue?: T | undefined
    fallback: T
    /** The control's change callback prop; absent with a `value`, the control is read-only. */
    on: unknown
    /** What the callback is called with; absent, the value alone. */
    args?: (value: T) => unknown[]
  },
): { value: T; change: (next: T) => void; readOnly: boolean } {
  const { value } = options
  const callback = callbackOf(options.on)
  const acked = numberProp(node.props[COMPONENT_EDIT_PROP]) ?? 0
  const view = useComponents()
  const { run } = view
  const [state, setState] = useState<HostValueState<T>>(() => ({
    local: value ?? options.defaultValue ?? options.fallback,
    remote: value,
    acked,
    sent: 0,
    run,
  }))
  let current = state
  if (state.run !== run) {
    // A new run: nothing it rendered lags an edit of this window's, so a value it renders is its word.
    current = { local: value !== undefined ? value : state.local, remote: value, acked, sent: 0, run }
    setState(current)
  } else if (!Object.is(state.remote, value) || state.acked !== acked) {
    const caughtUp = acked >= state.sent
    current = { ...state, remote: value, acked, local: value !== undefined && caughtUp ? value : state.local }
    setState(current)
  }
  return {
    value: current.local,
    // A controlled value with no handler is the panel's to set: the person cannot edit it.
    readOnly: value !== undefined && callback === undefined,
    change: (next: T) => {
      const edit = current.sent + 1
      current = { ...current, local: next, sent: Math.max(current.sent, edit) }
      setState((previous) => ({ ...previous, local: next, sent: Math.max(previous.sent, edit) }))
      if (callback) view.send(callback, options.args?.(next) ?? [next], edit)
    },
  }
}
