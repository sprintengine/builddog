import React from 'react'

import { MACHINE_NAME_MAX_LENGTH, normalizeMachineName, type MachineRef } from '../../../../shared/machine-identity'
import { copy } from '../../../../shared/copy'
import { renameMachine, useMachineIdentity } from '../../hooks/useMachineIdentity'
import { isImeKey } from '../../utils/imeKey'
import { Input } from '../ui'

// The name a person gives another machine on this client, edited in place.
// Settings › Remote draws it as the row's own name, and the popover in
// Settings › Machines draws it as a field above the kind and the colour. Both
// behave the same: Enter or leaving the field saves, Escape puts back what was
// there, and an empty name gives the machine its own name back. There is no
// Save button, because a change applies at once.

export function MachineNameField({
  machine,
  ownName,
  resting,
  className,
}: {
  machine: MachineRef
  /** What the machine is called when the person gave it no name: its host name, or its label. */
  ownName: string
  /**
   * What the field holds while the machine has no chosen name. `own` holds the
   * machine's own name, for a field that stands where the name is read.
   * `empty` holds nothing and shows the machine's own name as its placeholder.
   */
  resting: 'own' | 'empty'
  className?: string
}): React.JSX.Element {
  const chosen = useMachineIdentity(machine)?.name ?? null
  const held = chosen ?? (resting === 'own' ? ownName : '')
  const [draft, setDraft] = React.useState(held)
  // Escape blurs the field, and that blur must not save what Escape threw away.
  const cancelled = React.useRef(false)
  React.useEffect(() => setDraft(held), [held])

  const save = (): void => {
    if (cancelled.current) {
      cancelled.current = false
      return
    }
    const typed = normalizeMachineName(draft)
    // The machine's own name typed back is no chosen name.
    const next = typed === ownName ? null : typed
    if (next !== chosen) renameMachine(machine, next ?? '')
    setDraft(next ?? (resting === 'own' ? ownName : ''))
  }

  return (
    <Input
      variant={resting === 'own' ? 'inline' : 'quiet'}
      size="sm"
      className={className}
      value={draft}
      maxLength={MACHINE_NAME_MAX_LENGTH}
      placeholder={ownName}
      aria-label={copy.remote.machineNameField.nameFor(ownName)}
      data-machine-name-field="true"
      spellCheck={false}
      autoComplete="off"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (isImeKey(event)) return
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        } else if (event.key === 'Escape') {
          // The field's own cancel: the popover or the page behind it stays open.
          event.preventDefault()
          event.stopPropagation()
          cancelled.current = true
          setDraft(held)
          event.currentTarget.blur()
        }
      }}
    />
  )
}
