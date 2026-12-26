import React, { useState } from 'react'

import { copy } from '../../../../shared/copy'
import { UnreadableRow } from '../actions/StateRows'
import { useAction } from '../actions/useAction'
import { useRead } from '../actions/useRead'
import { SettingToggle } from './SettingsAtoms'

export type MainOwnedSetting<T> = {
  /** Undefined until main has answered, or when it could not. */
  value: T | undefined
  pending: boolean
  change: (next: T) => void
  /** The row to draw in the setting's place when it could not be read, with Try again. */
  unreadable: React.JSX.Element | null
}

/**
 * A setting whose value main owns, because main is what acts on it with no
 * window to ask (the quit question, the keep-awake blocker). It is read from
 * main when the page opens, and every write answers with what main now holds.
 * Undefined until main has answered; a client with nothing of the kind, such
 * as a browser tab, has no `read` or answers null.
 */
export function useMainOwnedSetting<T>(
  label: string,
  read: (() => Promise<T>) | undefined,
  write: (next: T) => Promise<T>,
): MainOwnedSetting<T> {
  // Which call reads a setting never changes while its row is up.
  const [readOnce] = useState(() => read)
  const held = useRead<T>(readOnce)
  const action = useAction()
  const { value, set } = held
  const change = (next: T) =>
    void action.run({
      key: 'change',
      failed: copy.settings.mainOwnedSettingToggle.couldNotSave(label),
      act: () => write(next),
      apply: () => set(next),
      undo: () => set(value as T),
      done: set,
    })
  return {
    value,
    pending: action.busy(),
    change,
    unreadable:
      held.error && value === undefined ? (
        <UnreadableRow label={label} error={held.error} reading={held.reading} onRetry={held.retry} />
      ) : null,
  }
}

/** A switch whose value main owns. A client that has none shows nothing. */
export function MainOwnedSettingToggle({
  label,
  description,
  read,
  write,
}: {
  label: string
  description?: string
  read: (() => Promise<boolean | null>) | undefined
  write: (enabled: boolean) => Promise<boolean | null>
}) {
  const { value, pending, change, unreadable } = useMainOwnedSetting<boolean | null>(label, read, (next) =>
    write(next === true),
  )
  if (value == null) return unreadable
  return <SettingToggle label={label} description={description} enabled={value} disabled={pending} onChange={change} />
}
