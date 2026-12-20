import React, { useCallback, useRef, useState, type JSX } from 'react'

import { FilterGlyph } from './CommonGlyphs'
import { MenuFlyoutItem, MenuItem } from './ContextMenu'
import { Popover } from './Popover'
import type { SelectItem } from './Select'
import { MENU_DIVIDER_CLASS, MENU_GROUP_LABEL_CLASS, MENU_ITEM_CLASS, MENU_LIST_CLASS } from './menuClasses'
import { FOCUS_RING_CLASS } from './tokens'
import { copy } from '../../../../shared/copy'

// The shared filter/sort affordance: axis controls collapse behind a single
// glyph (progressive disclosure) so search stays the only at-rest control in a
// panel toolbar. Because hiding the controls would also hide that a filter is
// applied, the trigger marks itself active — accent tint (no dot: the app draws none) and an
// accessible name that says so — whenever any axis is off its default.
//
// The surface is a `menu` of `group`s. A group is one value out of several
// (`menuitemradio` options, the checked one the group's tab stop), or a set of
// things that each show or hide on their own (`menuitemcheckbox` options, such
// as the catalogues on Settings › Extensions). A one-value group may hold a
// flyout among its options: a row that opens its own list of values (one
// commit out of a branch's), ticked while the group's value is one of them.
// Arrow/Home/End rove across the whole list — the same keyboard contract as
// OverflowMenu — and ArrowRight opens a flyout. Picking an option
// does not close the menu, so several axes can be set in one visit; Escape /
// outside-click close and restore focus to the glyph.

export type FilterMenuGroup = FilterMenuRadioGroup | FilterMenuCheckGroup

type FilterMenuGroupBase = {
  label: string
  /**
   * The group's options say what they are without a heading over them (an
   * "Installed" option, a list of catalogue names). The label still names the
   * group to a screen reader, and a rule separates it from the group above.
   */
  labelHidden?: boolean
}

/** One value of a group, with a quiet hint at the row's end, such as a time or a short hash. */
export type FilterMenuOption = SelectItem<string> & { hint?: string }

/** A row that opens its own list of the group's values. */
export type FilterMenuFlyout = {
  kind: 'flyout'
  /** Names the row among the group's options; it is never the group's value. */
  value: string
  label: string
  /** The accessible name of the list that it opens. */
  ariaLabel: string
  items: ReadonlyArray<FilterMenuOption>
}

export type FilterMenuRadioGroup = FilterMenuGroupBase & {
  kind?: 'radio'
  items: ReadonlyArray<FilterMenuOption | FilterMenuFlyout>
  value: string
  // The "no filter applied" baseline the active marker is measured against.
  // Absent for a group that is a saved choice rather than a filter (how the
  // chat rail groups its chats): no value of it is "off the baseline", so it
  // never marks the glyph active.
  defaultValue?: string
  onChange: (value: string) => void
}

export type FilterMenuCheckGroup = FilterMenuGroupBase & {
  kind: 'checks'
  /** Each option, whether it is ticked, and whether it is ticked when nothing is filtered. */
  items: ReadonlyArray<{ value: string; label: string; checked: boolean; defaultChecked: boolean }>
  onToggle: (value: string) => void
}

/** Whether a group is off its baseline, so the glyph says that the list is filtered. */
function groupActive(group: FilterMenuGroup): boolean {
  if (group.kind === 'checks') return group.items.some((item) => item.checked !== item.defaultChecked)
  return group.defaultValue !== undefined && group.value !== group.defaultValue
}

type FilterMenuProps = {
  ariaLabel: string
  groups: ReadonlyArray<FilterMenuGroup>
  className?: string
  // `sm`, the default, is a panel toolbar's glyph. `md` is the icon button's
  // `md` step, for a trigger that stands in a row of `md` icon buttons (the
  // chat rail's, beside New chat) and has to read as one of them.
  size?: 'sm' | 'md'
}

const TRIGGER_BOX = { sm: 'h-6 w-6', md: 'size-control-sm' } as const

// The rows that the arrow keys rove across: the options, and the rows that
// open a flyout. A flyout's own options are its surface's to rove, not these.
const OPTION_SELECTOR = '[data-filter-option="true"], [aria-haspopup="menu"]'

function optionsOf(surface: HTMLElement): HTMLButtonElement[] {
  return Array.from(surface.querySelectorAll<HTMLButtonElement>(OPTION_SELECTOR)).filter(
    (node) => node.closest('[role="menu"]') === surface,
  )
}

function isFlyout(item: FilterMenuOption | FilterMenuFlyout): item is FilterMenuFlyout {
  return 'kind' in item && item.kind === 'flyout'
}

export function FilterMenu({ ariaLabel, groups, className, size = 'sm' }: FilterMenuProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const surfaceRef = useRef<HTMLElement | null>(null)

  // On open, land focus on the first checked option (or the row of the flyout
  // that holds it, or the first option) so the menu is immediately
  // keyboard-operable from its current state.
  const focusSelected = useCallback((surface: HTMLElement) => {
    surfaceRef.current = surface
    const checked =
      surface.querySelector<HTMLButtonElement>('[data-filter-option="true"][data-selected="true"]') ??
      surface.querySelector<HTMLButtonElement>('[data-selected-flyout="true"] [aria-haspopup="menu"]')
    const target = checked ?? optionsOf(surface)[0]
    target?.focus()
  }, [])

  const focusByOffset = (current: HTMLElement, offset: 1 | -1) => {
    const surface = surfaceRef.current
    if (!surface) return
    const nodes = optionsOf(surface)
    const idx = nodes.indexOf(current as HTMLButtonElement)
    if (idx < 0 || nodes.length === 0) return
    nodes[(idx + offset + nodes.length) % nodes.length]?.focus()
  }

  const onOptionKey = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusByOffset(event.currentTarget, 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusByOffset(event.currentTarget, -1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      if (surfaceRef.current) optionsOf(surfaceRef.current)[0]?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      const nodes = surfaceRef.current ? optionsOf(surfaceRef.current) : []
      nodes[nodes.length - 1]?.focus()
    }
  }

  const active = groups.some(groupActive)

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      ariaLabel={ariaLabel}
      popupRole="menu"
      placement="bottom-end"
      className={className}
      surfaceClassName={`min-w-[12rem] ${MENU_LIST_CLASS}`}
      onOpenAutoFocus={focusSelected}
      renderTrigger={({ ref, togglePopover, triggerProps, open: opened }) => (
        <button
          ref={ref}
          type="button"
          aria-haspopup="menu"
          aria-expanded={triggerProps['aria-expanded']}
          aria-controls={triggerProps['aria-controls']}
          aria-label={active ? copy.ui.filterMenu.filtersActive(ariaLabel) : ariaLabel}
          onClick={togglePopover}
          className={[
            'interactive relative inline-flex items-center justify-center rounded-sm',
            TRIGGER_BOX[size],
            FOCUS_RING_CLASS,
            opened || active
              ? 'text-[color:var(--accent-primary)]'
              : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-strong)]',
            opened ? 'bg-[color:var(--bg-hover)]' : 'hover:bg-[color:var(--bg-hover)]',
          ].join(' ')}
        >
          <FilterGlyph className="icon-sm" />
        </button>
      )}
    >
      {groups.map((group, index) =>
        group.kind === 'checks' ? (
          <FilterChecks key={group.label} group={group} onOptionKey={onOptionKey} divider={index > 0} />
        ) : (
          <FilterGroup
            key={group.label}
            label={group.label}
            labelHidden={group.labelHidden === true}
            items={group.items}
            current={group.value}
            onSelect={group.onChange}
            onOptionKey={onOptionKey}
            divider={index > 0}
          />
        ),
      )}
    </Popover>
  )
}

/** Where a group starts: its heading, or a rule when it has none. */
function GroupStart({ label, labelHidden, divider }: { label: string; labelHidden: boolean; divider: boolean }) {
  if (labelHidden) return divider ? <div role="separator" className={MENU_DIVIDER_CLASS} /> : null
  return <p className={`${MENU_GROUP_LABEL_CLASS} pb-0.5`}>{label}</p>
}

function FilterGroup({
  label,
  labelHidden,
  items,
  current,
  onSelect,
  onOptionKey,
  divider,
}: {
  label: string
  labelHidden: boolean
  items: ReadonlyArray<FilterMenuOption | FilterMenuFlyout>
  current: string
  onSelect: (value: string) => void
  onOptionKey: (event: React.KeyboardEvent<HTMLButtonElement>) => void
  divider?: boolean
}): JSX.Element {
  return (
    <div
      role="group"
      aria-label={label}
      // Space between groups, not a rule: each group already opens on its own
      // heading, and the menu spec makes a heading the ALTERNATIVE to a
      // separator — a rule above a label says the same boundary twice.
      className={`py-1 ${divider && !labelHidden ? 'mt-1.5' : ''}`}
    >
      <GroupStart label={label} labelHidden={labelHidden} divider={divider === true} />
      {items.map((item) => {
        if (isFlyout(item)) {
          const holds = item.items.some((option) => option.value === current)
          return (
            <div key={item.value} role="none" data-selected-flyout={holds || undefined}>
              <MenuFlyoutItem
                label={item.label}
                ariaLabel={item.ariaLabel}
                icon={<OptionTick ticked={holds} />}
                onItemKeyDown={onOptionKey}
                surfaceClassName="min-w-[14rem]"
              >
                {item.items.map((option) => (
                  <MenuItem
                    key={option.value}
                    checked={option.value === current}
                    selection="one-of"
                    icon={<OptionTick ticked={option.value === current} />}
                    hint={option.hint}
                    disabled={option.disabled}
                    onClick={() => onSelect(option.value)}
                  >
                    {option.label}
                  </MenuItem>
                ))}
              </MenuFlyoutItem>
            </div>
          )
        }
        const selected = item.value === current
        return (
          <button
            key={item.value}
            type="button"
            role="menuitemradio"
            aria-checked={selected}
            data-filter-option="true"
            data-selected={selected || undefined}
            // The checked option is the group's tab stop (radiogroup roving);
            // Arrow/Home/End move within the surface, Enter/Space select.
            tabIndex={selected ? 0 : -1}
            onKeyDown={onOptionKey}
            onClick={() => onSelect(item.value)}
            className={[
              MENU_ITEM_CLASS,
              selected
                ? 'text-[color:var(--text-strong)]'
                : 'text-[color:var(--text-default)] hover:text-[color:var(--text-strong)]',
            ].join(' ')}
          >
            <OptionTick ticked={selected} />
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.hint ? (
              <span className="shrink-0 text-micro text-[color:var(--text-disabled)] font-mono">{item.hint}</span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

function FilterChecks({
  group,
  onOptionKey,
  divider,
}: {
  group: FilterMenuCheckGroup
  onOptionKey: (event: React.KeyboardEvent<HTMLButtonElement>) => void
  divider: boolean
}): JSX.Element {
  const labelHidden = group.labelHidden === true
  return (
    <div role="group" aria-label={group.label} className={`py-1 ${divider && !labelHidden ? 'mt-1.5' : ''}`}>
      <GroupStart label={group.label} labelHidden={labelHidden} divider={divider} />
      {group.items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="menuitemcheckbox"
          aria-checked={item.checked}
          data-filter-option="true"
          // Each box is its own choice, so none is the group's tab stop:
          // Arrow/Home/End move within the surface, Enter/Space tick or untick.
          tabIndex={-1}
          onKeyDown={onOptionKey}
          onClick={() => group.onToggle(item.value)}
          className={[
            MENU_ITEM_CLASS,
            item.checked
              ? 'text-[color:var(--text-strong)]'
              : 'text-[color:var(--text-default)] hover:text-[color:var(--text-strong)]',
          ].join(' ')}
        >
          <OptionTick ticked={item.checked} />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
        </button>
      ))}
    </div>
  )
}

/** The tick beside a chosen option, and the same space beside one that is not. */
function OptionTick({ ticked }: { ticked: boolean }): JSX.Element {
  return (
    <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[color:var(--accent-primary)]">
      {ticked ? <CheckGlyph /> : null}
    </span>
  )
}

function CheckGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
