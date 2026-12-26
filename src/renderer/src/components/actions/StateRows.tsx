import React from 'react'

import { copy } from '../../../../shared/copy'
import type { PlainError } from '../../utils/plainError'
import { OutlineButton, SettingRow, Spinner } from '../ui'

// The two rows for a setting that cannot be used yet. Both keep the setting's
// place and its name, and both hold the way on: a row that vanished, or that
// said only "Needs Tailscale", left the person to work out the rest.

const words = copy.actions

/** A setting whose state could not be read: its own name, why, and Try again. Render it in a `SettingCard`. */
export function UnreadableRow({
  label,
  error,
  reading = false,
  onRetry,
}: {
  label: React.ReactNode
  error: PlainError
  reading?: boolean
  onRetry: () => void
}): React.JSX.Element {
  return (
    <SettingRow
      label={label}
      help={
        <span role="alert" title={error.detail}>
          {words.couldNotRead} {error.text}
        </span>
      }
    >
      <OutlineButton onClick={onRetry} disabled={reading} busy={reading}>
        {reading ? words.checking : words.tryAgain}
      </OutlineButton>
    </SettingRow>
  )
}

/**
 * Something that a feature needs and this machine lacks: what it is, a button
 * that gets it, and Check again for when it is there.
 */
export function RequirementRow({
  label,
  help,
  get,
  onCheck,
  checking = false,
}: {
  /** What is missing, said as a fact: "Tailscale isn’t installed". */
  label: React.ReactNode
  /** What it is for, in one sentence. */
  help: React.ReactNode
  /** The way to get it: a page to open, a sign-in to start. */
  get?: { label: string; onPress: () => void; busy?: boolean }
  onCheck?: () => void
  checking?: boolean
}): React.JSX.Element {
  return (
    <SettingRow label={label} help={help}>
      {onCheck ? (
        <OutlineButton onClick={onCheck} disabled={checking} busy={checking}>
          {checking ? words.checking : words.checkAgain}
        </OutlineButton>
      ) : null}
      {get ? (
        <OutlineButton onClick={get.onPress} disabled={get.busy} busy={get.busy}>
          {get.label}
        </OutlineButton>
      ) : null}
    </SettingRow>
  )
}

/** What a page or a dialog waits for, in words that end in "…". */
export function WaitingLine({ label }: { label: string }): React.JSX.Element {
  return (
    <div role="status" className="flex min-w-0 items-center gap-2 text-body text-[color:var(--text-muted)]">
      <Spinner />
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    </div>
  )
}
