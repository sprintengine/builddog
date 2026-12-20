import React from 'react'

import { FilterMenu, Tooltip, type FilterMenuGroup } from '../ui'
import type { DiffSourceScopes } from './diffSource'
import { copy } from '../../../../shared/copy'

// What the diff compares: what is not committed yet, the whole branch, or one
// commit, and later a chat's turns. One filter glyph at the end of the search
// over the files, or in the band when the files are hidden. It marks itself
// active when it is off the scope that the viewer opened on, so a person who
// moved it can see that they did.

/** The source's scopes as the filter's groups: each group a set of values, with a flyout among them. */
export function scopeFilterGroups(scopes: DiffSourceScopes): FilterMenuGroup[] {
  return scopes.groups.map((group) => ({
    label: group.label,
    labelHidden: true,
    value: scopes.selected,
    defaultValue: scopes.initial,
    onChange: scopes.select,
    items: group.items.map((item) =>
      'kind' in item
        ? {
            kind: 'flyout' as const,
            value: item.id,
            label: item.label,
            ariaLabel: item.label,
            items: item.scopes.map((scope) => ({
              value: scope.id,
              label: scope.label,
              ...(scope.hint ? { hint: scope.hint } : {}),
            })),
          }
        : { value: item.id, label: item.label, ...(item.hint ? { hint: item.hint } : {}) },
    ),
  }))
}

export function DiffScopeFilter({ scopes }: { scopes: DiffSourceScopes }) {
  return <FilterMenu ariaLabel={copy.auxWindows.diffScopeFilter.whatToCompare} groups={scopeFilterGroups(scopes)} />
}

/**
 * Whose changes these are, when the checkout cannot say they are this chat's
 * alone: a mark beside the filter, the sentence in its tooltip.
 */
export function DiffScopeNote({ note }: { note: string }) {
  return (
    <Tooltip content={note} placement="bottom">
      <span
        role="img"
        aria-label={note}
        tabIndex={0}
        className="inline-flex size-control-xs shrink-0 items-center justify-center rounded-sm text-[color:var(--text-muted)] hover:text-[color:var(--text-default)] focus-visible:focus-ring"
      >
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="icon-xs">
          <path d="M8 1.5 15 14H1L8 1.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M8 6.5v3M8 11.6v.01" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </span>
    </Tooltip>
  )
}
