import React, { useCallback, useRef, useState } from 'react'
import { Popover } from './Popover'
import { MenuDivider, MenuItem, menuItemsOf, MenuSwatchRow, MenuFlyoutItem, roveMenuFocus } from './ContextMenu'
import { KebabGlyph } from './KebabGlyph'
import { Tooltip } from './Tooltip'
import { MENU_GROUP_LABEL_CLASS, MENU_LIST_CLASS } from './menuClasses'
import { FOCUS_RING_CLASS } from './tokens'
import { TruncatedText } from './TruncatedText'
import type { HighlightColor } from '../../../../shared/workspace'

export type OverflowMenuItem =
  | {
      kind?: 'item'
      id: string
      label: string
      onSelect: () => void
      disabled?: boolean
      /** Tone for destructive or warning items. Defaults to neutral. */
      destructive?: boolean
      /** Visible keyboard shortcut hint (e.g. `⌘ K`). Display only. */
      shortcut?: string
      /** A quiet note in the same place, such as the time a choice ends at. */
      hint?: string
      /** Optional leading icon. */
      icon?: React.ReactNode
    }
  | { kind: 'separator'; id: string }
  | {
      // A group heading — the alternative to a separator, never an addition to
      // one (design-system/components/menu → Divider). Used when a menu holds
      // more than one labelled group, e.g. module-contributed actions split
      // by category.
      kind: 'heading'
      id: string
      label: string
    }
  | {
      // A color-swatch row (the shared MenuSwatchRow), for menus that also carry
      // an identity/highlight colour. Same swatches, clear control, and a11y as the right-click
      // menu, wired into this menu's arrow-key nav.
      kind: 'swatch'
      id: string
      label?: string
      value: HighlightColor | null
      onPick: (color: HighlightColor) => void
      onClear: () => void
    }
  | {
      // A flyout submenu (the shared MenuFlyoutItem), for menus that carry a
      // nested set of choices. `render(close)` returns the flyout's MenuItem
      // children; each choice calls its setter then `close()` to dismiss the
      // whole overflow menu, matching how a flat item calls setOpen(false).
      kind: 'flyout'
      id: string
      label: string
      ariaLabel: string
      icon?: React.ReactNode
      disabled?: boolean
      surfaceClassName?: string
      /** Open-state notifications, e.g. to lazily refresh flyout content
       *  (mirrors MenuFlyoutItem's own prop). */
      onOpenChange?: (open: boolean) => void
      render: (close: () => void) => React.ReactNode
    }

type OverflowMenuProps = {
  /** Required accessible name (e.g. "Automation overflow"). */
  ariaLabel: string
  items: OverflowMenuItem[]
  /** Optional render for the trigger button; defaults to a kebab icon. */
  trigger?: (open: () => void, opened: boolean) => React.ReactNode
  /** Hover/focus tooltip for the default kebab trigger (e.g. "More actions"). */
  triggerTooltip?: string
  /**
   * The trigger as a kit control of the caller's own — a pill, an icon button
   * at a size of its own — instead of content inside the menu's 24px kebab
   * button. `trigger` draws INSIDE that button, so anything that is itself a
   * button nested one in the other and inherited the kebab's box. Spread
   * `props` onto the control: they carry the ref, the click and the menu's
   * ARIA wiring.
   */
  renderTriggerControl?: (props: OverflowMenuTriggerProps, opened: boolean) => React.ReactNode
  /** Horizontal alignment for the menu surface. */
  align?: 'start' | 'end'
}

type OverflowMenuTriggerProps = {
  ref: React.Ref<HTMLButtonElement>
  onClick: () => void
  'aria-haspopup': 'menu'
  'aria-expanded': boolean | undefined
  'aria-controls': string | undefined
  'aria-label': string
}

// The shared mark, at a step on the icon ramp. This used to be a private
// 14-grid drawing here and a second 16-grid one in the Git panel's group band —
// the same three dots at two pitches, one of them off the ramp.
const KEBAB = <KebabGlyph />

export function OverflowMenu({
  ariaLabel,
  items,
  trigger,
  triggerTooltip,
  renderTriggerControl,
  align = 'end',
}: OverflowMenuProps) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLElement | null>(null)

  const focusFirstItem = useCallback((surface: HTMLElement) => {
    menuRef.current = surface
    menuItemsOf(surface)[0]?.focus()
  }, [])

  const onItemKey = (event: React.KeyboardEvent<HTMLButtonElement>) => roveMenuFocus(event, menuRef.current)

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      ariaLabel={ariaLabel}
      popupRole="menu"
      placement={align === 'end' ? 'bottom-end' : 'bottom-start'}
      // The shared list layer. `Popover` draws the chrome; this adds the menu's
      // own padding and type floor, so the kebab and the right-click menu are
      // the same surface reached two ways. Only the width floor is this host's.
      surfaceClassName={`min-w-[200px] ${MENU_LIST_CLASS}`}
      onOpenAutoFocus={focusFirstItem}
      renderTrigger={({ ref, openPopover, open: opened, togglePopover, triggerProps }) => {
        if (renderTriggerControl) {
          return renderTriggerControl(
            {
              ref: ref as React.Ref<HTMLButtonElement>,
              onClick: togglePopover,
              'aria-haspopup': 'menu',
              'aria-expanded': triggerProps['aria-expanded'] as boolean | undefined,
              'aria-controls': triggerProps['aria-controls'] as string | undefined,
              'aria-label': ariaLabel,
            },
            opened,
          )
        }
        const button = (
          <button
            ref={ref}
            type="button"
            aria-haspopup="menu"
            aria-expanded={triggerProps['aria-expanded']}
            aria-controls={triggerProps['aria-controls']}
            aria-label={ariaLabel}
            onClick={togglePopover}
            className={[
              'interactive inline-flex h-6 w-6 items-center justify-center rounded-sm',
              'text-[color:var(--text-muted)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-strong)]',
              opened ? 'bg-[color:var(--bg-hover)] text-[color:var(--text-strong)]' : '',
              FOCUS_RING_CLASS,
            ].join(' ')}
          >
            {trigger ? trigger(openPopover, opened) : KEBAB}
          </button>
        )
        // A tooltip only makes sense on the default kebab; a custom trigger owns
        // its own affordance. Suppressed while the menu is open so it doesn't
        // linger over the surface.
        return triggerTooltip && !trigger && !opened ? (
          <Tooltip content={triggerTooltip} wrapperClassName="inline-flex">
            {button}
          </Tooltip>
        ) : (
          button
        )
      }}
    >
      {items.map((item) => {
        if (item.kind === 'separator') {
          return <MenuDivider key={item.id} />
        }
        if (item.kind === 'heading') {
          return (
            <div key={item.id} className={`${MENU_GROUP_LABEL_CLASS} pb-1 pt-1.5`}>
              {item.label}
            </div>
          )
        }
        if (item.kind === 'swatch') {
          return (
            <MenuSwatchRow
              key={item.id}
              label={item.label}
              value={item.value}
              onPick={item.onPick}
              onClear={item.onClear}
              onItemKeyDown={onItemKey}
            />
          )
        }
        if (item.kind === 'flyout') {
          return (
            <MenuFlyoutItem
              key={item.id}
              label={item.label}
              ariaLabel={item.ariaLabel}
              icon={item.icon}
              disabled={item.disabled}
              // No size pin. The flyout draws the shared menu surface, which
              // carries the type size — a host that re-pins it is rebuilding
              // the divergence the class pair exists to prevent.
              surfaceClassName={item.surfaceClassName}
              onItemKeyDown={onItemKey}
              onOpenChange={item.onOpenChange}
            >
              {item.render(() => setOpen(false))}
            </MenuFlyoutItem>
          )
        }
        return (
          <MenuItem
            key={item.id}
            icon={item.icon ? <span className="shrink-0">{item.icon}</span> : null}
            shortcut={item.shortcut}
            hint={item.hint}
            variant={item.destructive ? 'danger' : undefined}
            disabled={item.disabled}
            onKeyDown={onItemKey}
            onClick={() => {
              item.onSelect()
              setOpen(false)
            }}
          >
            <TruncatedText as="span" text={item.label} className="block" />
          </MenuItem>
        )
      })}
    </Popover>
  )
}
