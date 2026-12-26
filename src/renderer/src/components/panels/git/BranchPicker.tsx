import React, { useId, useMemo, useState } from 'react'

import { copy } from '../../../../../shared/copy'
import { useActiveRowInView } from '../../../hooks/useActiveRowInView'
import { isImeKey } from '../../../utils/imeKey'
import { ComposerPlusGlyph, EmptyState, Popover } from '../../ui'
import { ChevronDownGlyph } from '../../ui/CommonGlyphs'
import { MenuTick } from '../../ui/MenuTick'
import { Input } from '../../ui/Input'
import { MENU_LIST_CLASS, MENU_ROW_CLASS } from '../../ui/menuClasses'
import { TriggerButton } from '../../ui/TriggerButton'

// The Git pane's branch: which one is checked out, and the way to another. A
// repository collects hundreds, so the list is searched, and a name that no
// branch has is one press from being one.

const words = copy.panels.git.branchPicker

type Row = { kind: 'branch' | 'new'; name: string }

/**
 * The rows for what was typed: the branches that hold it, then the new branch
 * it would make. Enter takes the first one, so the branch of exactly that name
 * leads, then those that start with it. Within each, the newest work is first.
 */
export function branchRows(branches: readonly string[], typed: string): Row[] {
  // A branch name holds no spaces, so what was typed with some is looked for as the name it would get.
  const name = typed.trim().replace(/\s+/gu, '-')
  const wanted = name.toLowerCase()
  const distance = (branch: string) => {
    if (branch === name) return 0
    if (branch.toLowerCase() === wanted) return 1
    return branch.toLowerCase().startsWith(wanted) ? 2 : 3
  }
  const rows: Row[] = branches
    .filter((branch) => branch.toLowerCase().includes(wanted))
    .sort((a, b) => distance(a) - distance(b))
    .map((branch) => ({ kind: 'branch', name: branch }))
  if (name && !branches.includes(name)) rows.push({ kind: 'new', name })
  return rows
}

export function BranchPicker({
  branches,
  current,
  disabled,
  onSwitch,
  onCreate,
}: {
  /** Newest work first, as the server lists them. */
  branches: readonly string[]
  /** Null on a commit that no branch names. */
  current: string | null
  disabled: boolean
  onSwitch: (name: string) => void
  onCreate: (name: string) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [active, setActive] = useState(0)
  const listId = useId()
  const rows = useMemo(() => branchRows(branches, typed), [branches, typed])
  const optionId = (index: number) => `${listId}-${index}`
  const activeId = rows[active] ? optionId(active) : null
  const pointedAt = useActiveRowInView(activeId, () => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  })

  const show = (next: boolean) => {
    setTyped('')
    setActive(
      Math.max(
        0,
        branches.findIndex((name) => name === current),
      ),
    )
    setOpen(next)
  }
  const choose = (row: Row | undefined) => {
    if (!row) return
    setOpen(false)
    if (row.kind === 'new') onCreate(row.name)
    else if (row.name !== current) onSwitch(row.name)
  }
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (isImeKey(event)) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      if (rows.length > 0) setActive((active + step + rows.length) % rows.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(rows[active])
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={show}
      ariaLabel={words.currentBranch}
      popupRole="dialog"
      className="min-w-0 max-w-full"
      surfaceClassName="w-[max(var(--popover-trigger-width),260px)] max-w-[90vw] text-meta"
      onOpenAutoFocus={(surface) => {
        surface.querySelector('input')?.focus()
        if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
      }}
      renderTrigger={({ ref, togglePopover, triggerProps }) => (
        <TriggerButton
          {...triggerProps}
          ref={ref}
          disabled={disabled}
          onClick={togglePopover}
          aria-label={words.currentBranchIs(current)}
        >
          <span className="min-w-0 flex-1 truncate text-left" title={current ?? undefined}>
            {current ?? words.notOnABranch}
          </span>
          <ChevronDownGlyph className="size-icon-xs shrink-0 text-[color:var(--text-muted)]" />
        </TriggerButton>
      )}
    >
      <div className="p-1.5 pb-0.5">
        <Input
          size="xs"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={activeId ?? undefined}
          aria-label={words.findOrCreate}
          placeholder={words.findOrCreate}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label={words.branches}
        className={`max-h-[260px] overflow-y-auto ${MENU_LIST_CLASS}`}
      >
        {rows.map((row, index) => (
          <li
            key={`${row.kind}:${row.name}`}
            id={optionId(index)}
            role="option"
            aria-selected={row.kind === 'branch' && row.name === current}
            onMouseMove={() => {
              if (index === active) return
              pointedAt(optionId(index))
              setActive(index)
            }}
            // The search box keeps the focus.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(row)}
            className={`${MENU_ROW_CLASS} cursor-pointer ${
              index === active
                ? 'bg-[color:var(--bg-hover)] text-[color:var(--text-strong)]'
                : 'text-[color:var(--text-default)]'
            }`}
          >
            <span className="grid size-icon-xs shrink-0 place-items-center">
              {row.kind === 'new' ? (
                <ComposerPlusGlyph className="size-icon-xs" />
              ) : (
                <MenuTick on={row.name === current} />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate" title={row.name}>
              {row.kind === 'new' ? words.create(row.name) : row.name}
            </span>
          </li>
        ))}
      </ul>
      {rows.length === 0 ? <EmptyState density="menu" title={words.noBranches} /> : null}
    </Popover>
  )
}
