import React, { useRef, useState, type JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { ChevronDownIcon } from '../AppIcons'
import { GhostButton, MenuItem, OutlineButton, Popover, SettingCard, roveMenuFocus } from '../ui'
import { MENU_LIST_CLASS } from '../ui/menuClasses'
import { SettingsRow, SettingsSectionTitle } from './SettingsAtoms'

// Settings → Remote access: who has access to this computer. A paired device,
// a program that signed in over the tailnet, an app paired on this computer
// and an MCP client with a token are four ways in and one question, so they are
// one list: each row says what it is, what it may do, and takes its access
// away. One Add menu starts any of them.

const words = copy.settings.accessList

/** One kind of access, as the page puts it in the list. */
export type AccessSource = {
  /** Its rows: `<li>`s, each with a key. */
  rows: JSX.Element[]
  add: AccessAdd[]
  /** Dialogs, and what went wrong with this kind alone. */
  beside?: React.ReactNode
}

export type AccessAdd = {
  id: string
  label: string
  icon: JSX.Element
  onSelect: () => void
  /** Why it cannot be added now. */
  held?: string
}

export function AccessList({
  title = words.whoHasAccess,
  sources,
  children,
}: {
  title?: string
  sources: AccessSource[]
  /** Between the heading and the list: a pairing that is under way. */
  children?: React.ReactNode
}) {
  const rows = sources.flatMap((source) => source.rows)
  const add = sources.flatMap((source) => source.add)
  return (
    <section className="space-y-2">
      <SettingsSectionTitle
        count={rows.length || undefined}
        action={add.length > 0 ? <AddMenu items={add} /> : undefined}
      >
        {title}
      </SettingsSectionTitle>
      {children}
      {rows.length > 0 ? (
        <SettingCard as="ul" ariaLabel={title}>
          {rows}
        </SettingCard>
      ) : (
        <SettingCard>
          <SettingsRow label={words.onlyYou} help={add.length > 0 ? words.whatAddDoes : undefined}>
            {null}
          </SettingsRow>
        </SettingCard>
      )}
      {sources.map((source, index) => (
        <React.Fragment key={index}>{source.beside}</React.Fragment>
      ))}
    </section>
  )
}

function AddMenu({ items }: { items: AccessAdd[] }) {
  const [open, setOpen] = useState(false)
  const surface = useRef<HTMLElement | null>(null)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      ariaLabel={words.addAccess}
      popupRole="menu"
      placement="bottom-end"
      surfaceClassName={`min-w-[240px] ${MENU_LIST_CLASS}`}
      onOpenAutoFocus={(node) => {
        surface.current = node
        node.querySelector<HTMLElement>('[data-menu-item="true"]:not(:disabled)')?.focus()
      }}
      renderTrigger={({ ref, togglePopover, triggerProps }) => (
        <OutlineButton ref={ref} {...triggerProps} size="sm" onClick={togglePopover}>
          {words.add}
          <ChevronDownIcon className="icon-xs shrink-0" />
        </OutlineButton>
      )}
    >
      {items.map((item) => (
        <MenuItem
          key={item.id}
          icon={item.icon}
          disabled={item.held !== undefined}
          hint={item.held}
          onClick={() => {
            setOpen(false)
            item.onSelect()
          }}
          onKeyDown={(event) => roveMenuFocus(event, surface.current)}
        >
          {item.label}
        </MenuItem>
      ))}
    </Popover>
  )
}

/** One that is let in: its name, what it may do, then what it is and when it was last here. */
export function AccessRow({
  glyph,
  name,
  may,
  facts,
  actions,
  children,
  ...data
}: {
  glyph: JSX.Element
  name: string
  /** What it may do here, in a sentence. */
  may: string
  facts: React.ReactNode[]
  actions: React.ReactNode
  /** Settings of its own, under the row. */
  children?: React.ReactNode
} & { [data: `data-${string}`]: string }) {
  const shown = facts.filter(Boolean)
  return (
    <li className="px-4 py-3" {...data}>
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="flex shrink-0 self-start pt-0.5 text-[color:var(--text-strong)]">
          {glyph}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-body font-medium text-[color:var(--text-strong)]">{name}</span>
          <span className="text-meta text-[color:var(--text-default)]">{may}</span>
          <div className="flex flex-wrap items-baseline gap-x-1.5 text-meta text-[color:var(--text-muted)]">
            {shown.map((fact, index) => (
              <React.Fragment key={index}>
                {index > 0 ? (
                  <span aria-hidden="true" className="text-[color:var(--text-subtle)]">
                    ·
                  </span>
                ) : null}
                <span>{fact}</span>
              </React.Fragment>
            ))}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
      </div>
      {children ? <div className="mt-2 pl-8">{children}</div> : null}
    </li>
  )
}

/** The same button on every row, spoken with whose access it takes. */
export function RemoveAccessButton({
  name,
  disabled,
  onClick,
}: {
  name: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <GhostButton
      size="xs"
      tone="danger"
      disabled={disabled}
      onClick={onClick}
      aria-label={copy.actions.removeAccessOf(name)}
    >
      {copy.actions.revoke}
    </GhostButton>
  )
}
