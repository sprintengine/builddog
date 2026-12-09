import React, { type JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { InboxSearchInput } from '../ui'
import { isImeKey } from '../../utils/imeKey'

// The search at the head of the Settings sections. While it holds words, the
// sections that hold nothing found drop back and the page lights the settings
// that were (SettingsPanel, settingsSearch.ts). With focus still in the field,
// the arrow keys and Enter step through the sections that hold something.
export function SettingsSearchField({
  query,
  onQueryChange,
  onStep,
  nothingFound,
}: {
  query: string
  onQueryChange: (next: string) => void
  /** Move to the next (1) or the previous (-1) section that holds something found. */
  onStep: (direction: 1 | -1) => void
  nothingFound: boolean
}): JSX.Element {
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (isImeKey(event) || query.trim() === '') return
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return
    event.preventDefault()
    onStep(event.key === 'ArrowUp' ? -1 : 1)
  }
  return (
    <div className="shrink-0 px-1 pt-2" onKeyDown={onKeyDown}>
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
      {nothingFound ? (
        <p role="status" className="px-2 pt-2 text-meta text-[color:var(--text-muted)]">
          {copy.settings.settingsSearch.noSettingsFound}
        </p>
      ) : null}
    </div>
  )
}
