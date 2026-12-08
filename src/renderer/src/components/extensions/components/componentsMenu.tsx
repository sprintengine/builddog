// A surface panel's Menu: the app's own menu (design-system/components/menu
// and menu-option), never a list of the panel's making.
//
// A Menu opens from the one Button or IconButton it holds. That button is drawn
// by its own view, which finds the menu's trigger props in MenuTriggerContext,
// so it looks exactly as it would anywhere else and only its press changes.
// Whether it is open is the window's, or the panel's when the Menu has `open`
// (a surface binds it to the viewer's own data): the change then shows at once
// and goes to the panel numbered, as a value control's edit does.
//
// A Menu with no button is the context menu of the BoardCard or ListItem that
// holds it. The card draws it (`useContextMenu`): a right-click, Shift+F10 or
// the context menu key opens it at the pointer or at the card. The menu is not
// a second control inside the card. It is reached through the card, which stays
// the one target.
//
// Choosing an item closes the menu and gives focus back to what opened it,
// once: the Popover's close hands it to the trigger, and the context menu's
// own cleanup hands it to the card.

import {
  createContext,
  useCallback,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react'

import type { ComponentChild, ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import { COMPONENT_MENU_TRIGGERS } from '../../../../../../packages/extension-sdk/src/components/catalog'
import { ContextMenu, MenuDivider, MenuItem, roveMenuFocus } from '../../ui/ContextMenu'
import { MENU_LIST_CLASS } from '../../ui/menuClasses'
import { Popover } from '../../ui/Popover'
import { componentGestureId, isComponentControlSettled, useGestureRef } from './componentGestures'
import { ComponentIcon } from './componentIcons'
import { callbackOf, editAckOf, useComponents } from './componentsContext'
import { useHostValue } from './componentValue'

type Props = { node: ComponentNode; path: string }

const isNode = (child: ComponentChild, type?: string): child is ComponentNode =>
  typeof child === 'object' && child.type !== 'Unsupported' && (type === undefined || child.type === type)

const triggerOf = (menu: ComponentNode): ComponentNode | undefined =>
  menu.children.find((child): child is ComponentNode => isNode(child) && COMPONENT_MENU_TRIGGERS.has(child.type))

const itemsOf = (menu: ComponentNode): ComponentNode[] =>
  menu.children.filter((child): child is ComponentNode => isNode(child, 'MenuItem'))

/** A BoardCard's or ListItem's context menu: a Menu it holds directly with no button to open it. */
export function contextMenuOf(node: ComponentNode): ComponentNode | null {
  // not-copy: 'Menu' is a component type name that code compares, not a word.
  return node.children.find((child): child is ComponentNode => isNode(child, 'Menu') && !triggerOf(child)) ?? null
}

/** A node's children without its context menu, for a card's footer. */
export function withoutContextMenu(node: ComponentNode): ComponentChild[] {
  const menu = contextMenuOf(node)
  return menu ? node.children.filter((child) => child !== menu) : node.children
}

/** What a menu's trigger button takes from the Menu around it. */
export type MenuTrigger = {
  ref: Ref<HTMLButtonElement>
  onClick: () => void
  disabled: boolean
  'aria-haspopup': 'menu'
  'aria-expanded': boolean
  'aria-controls': string | undefined
}

export const MenuTriggerContext = createContext<MenuTrigger | null>(null)

/** Two refs as one: the Popover's anchor and the stationary rule's measure. */
export function mergeRefs<T>(...refs: (Ref<T> | undefined)[]): (element: T | null) => void {
  return (element) => {
    for (const ref of refs) {
      if (typeof ref === 'function') ref(element)
      else if (ref) (ref as { current: T | null }).current = element
    }
  }
}

function MenuItemView({ node, onChosen }: { node: ComponentNode; onChosen: () => void }): JSX.Element {
  const view = useComponents()
  const callback = callbackOf(node.props.onSelect)
  const ref = useGestureRef(callback ? componentGestureId.callback(callback) : null)
  const icon = typeof node.props.icon === 'string' ? <ComponentIcon name={node.props.icon} /> : undefined
  // The wrapper is what the stationary rule measures: the row's own place.
  return (
    <div ref={ref} role="none">
      <MenuItem
        icon={icon}
        {...(node.props.tone === 'danger' ? { variant: 'danger' as const } : {})}
        disabled={node.props.disabled === true || !callback || view.inert}
        onKeyDown={(event) => roveMenuFocus(event, event.currentTarget.closest<HTMLElement>('[role="menu"]'))}
        onClick={() => {
          if (!callback || view.inert) return
          // Judged before the menu closes, while the item is still on screen, and granted just before the item's own
          // press: closing a menu that the panel holds sends its change first, which must not spend the grant.
          const stood = isComponentControlSettled(view.gestures, componentGestureId.callback(callback))
          onChosen()
          view.grantGesture(stood)
          view.send(callback, [])
        }}
      >
        {String(node.props.label ?? '')}
      </MenuItem>
    </div>
  )
}

function MenuItems({ menu, onChosen }: { menu: ComponentNode; onChosen: () => void }): ReactNode {
  return itemsOf(menu).map((item, index) => (
    <MenuItemView key={item.key ?? `#${index}`} node={item} onChosen={onChosen} />
  ))
}

const focusFirstItem = (surface: HTMLElement): void => {
  surface.querySelector<HTMLElement>('[data-menu-item="true"]:not([disabled])')?.focus()
}

/**
 * Whether a Menu with a button is open. The window keeps it, unless the panel
 * holds it (`open`, or `onOpenChange`): then each change shows at once and is
 * reported numbered, by the edit protocol, as a value control's edit is.
 */
function useMenuOpen(node: ComponentNode): { open: boolean; setOpen: (next: boolean) => void; held: boolean } {
  const view = useComponents()
  const onOpenChange = callbackOf(node.props.onOpenChange)
  const held = node.props.open !== undefined || onOpenChange !== undefined
  const [own, setOwn] = useState(false)
  const host = useHostValue<boolean>({
    value: typeof node.props.open === 'boolean' ? node.props.open : undefined,
    defaultValue: undefined,
    fallback: false,
    acked: editAckOf(node),
    callback: onOpenChange,
    send: (callback, next, edit) => view.send(callback, [next], edit),
  })
  if (!held) return { open: own, setOpen: setOwn, held }
  return {
    open: host.value,
    setOpen: (next) => {
      if (next !== host.value && !view.inert) host.change(next)
    },
    held,
  }
}

/** A Menu with its button: the button opens the app's menu under it. */
export function MenuView({ node, path }: Props): JSX.Element {
  const view = useComponents()
  const { open, setOpen, held } = useMenuOpen(node)
  const close = useRef<(restoreFocus?: boolean) => void>(() => setOpen(false))
  const trigger = triggerOf(node)
  const empty = itemsOf(node).length === 0
  // A menu that the window keeps, and that is open when the view turns inert
  // or its items run out, is closed, not hidden, so it does not open again by
  // itself later. One that the panel holds is only hidden: closing it would
  // write the panel's data while the window draws.
  if (!held && open && (view.inert || empty || !trigger)) setOpen(false)
  // With no button, the card that holds it draws it.
  if (!trigger) return <></>
  const label = String(node.props.label ?? '')
  return (
    <Popover
      open={open && !view.inert && !empty}
      onOpenChange={setOpen}
      ariaLabel={label}
      popupRole="menu"
      placement="bottom-start"
      surfaceClassName={`min-w-[200px] ${MENU_LIST_CLASS}`}
      onOpenAutoFocus={focusFirstItem}
      renderTrigger={({ ref, togglePopover, closePopover, triggerProps }) => {
        close.current = closePopover
        return (
          <MenuTriggerContext.Provider
            value={{
              ref,
              onClick: () => {
                if (!view.inert) togglePopover()
              },
              disabled: empty || view.inert,
              'aria-haspopup': 'menu',
              'aria-expanded': triggerProps['aria-expanded'],
              'aria-controls': triggerProps['aria-controls'],
            }}
          >
            {view.renderChildren([trigger], path)}
          </MenuTriggerContext.Provider>
        )
      }}
    >
      <MenuItems menu={node} onChosen={() => close.current(true)} />
    </Popover>
  )
}

/** The key shortcut that a card or row with a context menu names (`aria-keyshortcuts`). */
export const CONTEXT_MENU_SHORTCUT = 'Shift+F10'

/** What a card does to offer its context menu, and the menu while it is open. */
export type ContextMenuHandlers = {
  /** Whether the card offers a context menu at all. */
  offered: boolean
  onContextMenu?: (event: MouseEvent<HTMLElement>) => void
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void
  surface: ReactNode
}

/** An item that the window adds after the panel's own, such as a board card's moves. */
export type ContextMenuExtra = { key: string; label: string; choose: () => void }

/**
 * A BoardCard's or ListItem's context menu: opened by a right-click at the
 * pointer, or by Shift+F10 or the context menu key at the card's corner. It
 * holds the panel's own items, then the window's extra ones.
 */
export function useContextMenu(
  node: ComponentNode,
  disabled = false,
  extra: readonly ContextMenuExtra[] = [],
): ContextMenuHandlers {
  const view = useComponents()
  const menu = contextMenuOf(node)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const closeMenu = useCallback(() => setAt(null), [])
  const own = menu !== null && itemsOf(menu).length > 0
  const offered = !disabled && (own || extra.length > 0)
  // A menu that is open when the view turns inert, the card is disabled or the
  // items run out is closed, not hidden, so it does not open again by itself later.
  if (at && (view.inert || !offered)) setAt(null)
  if (!offered) return { offered: false, surface: null }
  const label = String(menu?.props.label ?? node.props.title ?? '')
  return {
    offered: true,
    onContextMenu: (event) => {
      if (view.inert) return
      event.preventDefault()
      setAt({ x: event.clientX, y: event.clientY })
    },
    onKeyDown: (event) => {
      if (view.inert) return
      if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return
      event.preventDefault()
      const box = event.currentTarget.getBoundingClientRect()
      setAt({ x: box.left, y: box.bottom })
    },
    surface:
      at && !view.inert ? (
        <ContextMenu x={at.x} y={at.y} ariaLabel={label} onClose={closeMenu} surfaceClassName="min-w-[200px]">
          {own && menu ? <MenuItems menu={menu} onChosen={closeMenu} /> : null}
          {own && extra.length > 0 ? <MenuDivider /> : null}
          {extra.map((item) => (
            <MenuItem
              key={item.key}
              onKeyDown={(event) => roveMenuFocus(event, event.currentTarget.closest<HTMLElement>('[role="menu"]'))}
              onClick={() => {
                closeMenu()
                item.choose()
              }}
            >
              {item.label}
            </MenuItem>
          ))}
        </ContextMenu>
      ) : null,
  }
}
