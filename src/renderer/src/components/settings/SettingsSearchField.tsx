import React, { type JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { InboxSearchInput } from '../ui'
import { isImeKey } from '../../utils/imeKey'

// The search at the head of the Settings sections. While it holds words, the
// sections that hold nothing found drop back and the page lights the settings
// that were (SettingsPanel, settingsSearch.ts). With focus still in the field,
// the arrow keys step through the sections that hold something, and Enter goes
// on to the setting that was found.
export function SettingsSearchField({
  query,
  onQueryChange,
  onStep,
  onOpen,
  fieldRef,
}: {
  query: string
  onQueryChange: (next: string) => void
  /** Move to the next (1) or the previous (-1) section that holds something found. */
  onStep: (direction: 1 | -1) => void
  /** Leave the field for the first found setting on the page. */
  onOpen: () => void
  /** The box around the field, for the page to put focus back in it. */
  fieldRef: React.Ref<HTMLDivElement>
}): JSX.Element {
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (isImeKey(event) || query.trim() === '') return
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return
    event.preventDefault()
    if (event.key === 'Enter') onOpen()
    else onStep(event.key === 'ArrowUp' ? -1 : 1)
  }
  return (
    <div ref={fieldRef} className="shrink-0 px-1 pt-2" onKeyDown={onKeyDown}>
      {/* The field's focus edge is neutral ink, not the accent ring (owner,
          2026-12-09): the field is where the search starts, and nothing about
          the search is said in colour. */}
      <div className="flex [--focus-ring-offset:-1px] [--focus-ring:1px_solid_var(--text-muted)]">
        <InboxSearchInput
          value={query}
          onChange={onQueryChange}
          ariaLabel={copy.settings.settingsSearch.searchSettings}
          placeholder={copy.settings.settingsSearch.search}
        />
      </div>
    </div>
  )
}
