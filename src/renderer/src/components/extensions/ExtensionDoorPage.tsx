import React, { useState, type JSX, type ReactNode } from 'react'

import { copy } from '../../../../shared/copy'
import { extensionSurfaceId } from '../../../../shared/modules/extension-ids'
import { doorNavProgressTotal } from '../../../../../packages/extension-sdk/src/door-nav'
import type { JoinedDoorNavItem } from '../../../../../packages/surface-reader/src/door-nav-join'
import { ChevronLeftIcon, NewChatIcon } from '../AppIcons'
import { ContextMenu, MenuItem } from '../ui/ContextMenu'
import { RowButton } from '../ui/RowButton'
import { StackedProgress } from '../ui/StackedProgress'
import { GlobalSurfaceShell } from '../workspace/globalSurface/GlobalSurfaceShell'
import { useSidebarHidden } from '../workspace/globalSurface/contextRail'
import { useSurfaceBackNav } from '../workspace/globalSurface/surfaceBackNav'
import { chooseDoorNavMenu, pressDoorNavCreate, pressDoorNavRow, useDoorNav } from '../../modules/door-nav'
import { ExtensionSurfaceMount } from './ExtensionSurfaceMount'

// A door that lists its own navigation in the sidebar (`"sidebar": true`),
// the way Settings lists its pages there (SettingsPanel's `door` chrome). The
// page is the door's frame. Its list is handed to the shell as the door's
// rail, which the window lifts into the sidebar's column for as long as the
// door is open (contextRail.tsx), so the door uses the one mechanism that
// Settings does. The rail is declared at once, before the frame has loaded,
// with the list that the door set last (door-nav.ts).
//
// The list: a row back to the chats, as Settings has; the door's "New …" row;
// then its rows, grouped by their sections in the order that each section
// first appears. A row's menu is its right-click menu. In a door that the
// window joins from several machines, a row of a machine that is away is drawn
// dimmed and takes no press.

export function ExtensionDoorPage({
  extensionKey,
  doorId,
  title,
  surfaceId = extensionSurfaceId(extensionKey, doorId),
  children,
  onRail = false,
}: {
  extensionKey: string
  doorId: string
  title: string
  /** The id that this window keeps the door's list by; absent, the one that it gives its own doors. */
  surfaceId?: string
  /** The door itself, for a door that another server runs (machine-doors.tsx); absent, this window's own. */
  children?: ReactNode
  /** The door has a glyph on the app rail (its `railIcon`), which shows its list in the pop-out. */
  onRail?: boolean
}): JSX.Element {
  const { nav } = useDoorNav(surfaceId)
  const selectedLabel = nav?.items.find((item) => item.id === nav.selected)?.label
  // With the sidebar hidden the list goes with it, rather than standing beside
  // the page, when the door's rail glyph can show the list in its pop-out
  // instead. A door with no glyph on the rail has nowhere else to show it, so
  // its list still stands beside the page.
  const listHidden = useSidebarHidden() && onRail
  return (
    <GlobalSurfaceShell
      ariaLabel={title}
      bar={{ title, ...(selectedLabel ? { crumb: selectedLabel } : {}) }}
      {...(listHidden ? {} : { rail: <DoorNavRail surfaceId={surfaceId} title={title} /> })}
    >
      {children ?? <ExtensionSurfaceMount extensionKey={extensionKey} point="doors" id={doorId} />}
    </GlobalSurfaceShell>
  )
}

/**
 * A door with no list of its own: its page, under the bar that says which
 * extension the page is from, with the way back.
 */
export function PlainDoorPage({
  extensionName,
  title,
  children,
}: {
  extensionName: string
  title: string
  children: ReactNode
}): JSX.Element {
  const back = useSurfaceBackNav()
  return (
    <GlobalSurfaceShell
      ariaLabel={title}
      bar={extensionName === title ? { title } : { title: extensionName, crumb: title }}
      onBack={back.onBack}
      canGoBack={back.canGoBack}
    >
      {children}
    </GlobalSurfaceShell>
  )
}

/**
 * A row's words: its label, over its progress when it counts anything (the
 * share that is done at the end of the line, and the bar under it), or else
 * over its quieter second line.
 */
function DoorNavRowText({ item }: { item: JoinedDoorNavItem }): JSX.Element {
  const { progress } = item
  const total = progress ? doorNavProgressTotal(progress) : 0
  if (!progress || total === 0)
    return (
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{item.label}</span>
        {item.detail ? <span className="truncate text-meta text-[color:var(--text-subtle)]">{item.detail}</span> : null}
      </span>
    )
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1.5 py-1">
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        <span
          aria-hidden="true"
          className="shrink-0 text-meta font-normal tabular-nums text-[color:var(--text-subtle)]"
        >
          {`${progress.done}/${total}`}
        </span>
      </span>
      <StackedProgress
        label={item.label}
        counts={{
          done: progress.done,
          review: progress.inReview,
          progress: progress.inProgress,
          remaining: progress.remaining,
        }}
      />
    </span>
  )
}

type Section = { name: string | null; items: JoinedDoorNavItem[] }

/** The rows in their sections, each section where its first row stands, rows without one first. */
export function doorNavSections(items: readonly JoinedDoorNavItem[]): Section[] {
  const sections: Section[] = []
  const byName = new Map<string | null, Section>()
  for (const item of items) {
    const name = item.section ?? null
    let section = byName.get(name)
    if (!section) {
      section = { name, items: [] }
      byName.set(name, section)
      if (name === null) sections.unshift(section)
      else sections.push(section)
    }
    section.items.push(item)
  }
  return sections
}

export function DoorNavRail({
  surfaceId,
  title,
  onUse,
}: {
  surfaceId: string
  title: string
  /**
   * The list in the rail's pop-out (sidebarHoverReveal.tsx), not in the open
   * door: there is no row back to the chats, and using the list opens the door,
   * which hears what was pressed once its page has loaded (door-nav.ts).
   */
  onUse?: () => void
}): JSX.Element {
  const { nav } = useDoorNav(surfaceId)
  const back = useSurfaceBackNav()
  const [menu, setMenu] = useState<{ item: JoinedDoorNavItem; x: number; y: number } | null>(null)
  const sections = doorNavSections(nav?.items ?? [])
  const use = (press: () => void) => {
    press()
    onUse?.()
  }
  return (
    <>
      {onUse ? null : (
        <div className="shrink-0 px-1 pt-2">
          <RowButton density="nav" onClick={back.onBack} className="text-body leading-5">
            <ChevronLeftIcon className="icon-sm shrink-0 text-[color:var(--text-muted)]" />
            <span className="min-w-0 truncate">{copy.extensions.extensionDoorPage.chats}</span>
          </RowButton>
        </div>
      )}
      {nav?.create ? (
        <div className={`shrink-0 px-1 ${onUse ? 'pt-2' : 'pt-1'}`}>
          <RowButton
            density="nav"
            onClick={() => use(() => pressDoorNavCreate(surfaceId))}
            className="text-body leading-5"
          >
            <NewChatIcon className="icon-sm shrink-0 text-[color:var(--text-muted)]" />
            <span className="min-w-0 truncate">{nav.create.label}</span>
          </RowButton>
        </div>
      ) : null}
      <nav aria-label={title} className="min-h-0 flex-1 overflow-y-auto px-1 py-2">
        {sections.map((section) => (
          <div key={section.name ?? ''} className="mt-3 first:mt-0">
            {section.name ? (
              <div className="truncate px-2 pb-1 text-meta font-medium text-[color:var(--text-subtle)]">
                {section.name}
              </div>
            ) : null}
            <ul className="flex flex-col gap-0.5">
              {section.items.map((item) => (
                <li key={item.id}>
                  <RowButton
                    density="nav"
                    selected={nav?.selected === item.id}
                    disabled={item.away === true}
                    onClick={() => use(() => pressDoorNavRow(surfaceId, item.id))}
                    onContextMenu={
                      item.menu && item.menu.length > 0 && item.away !== true
                        ? (event: React.MouseEvent) => {
                            event.preventDefault()
                            setMenu({ item, x: event.clientX, y: event.clientY })
                          }
                        : undefined
                    }
                    data-door-nav-row={item.id}
                    className="text-body leading-5"
                  >
                    {/* The rail's icon slot, kept empty, so the labels stand on the
                        line that the Chats row and the chat list put theirs. */}
                    <span aria-hidden="true" className="size-icon-sm shrink-0" />
                    <DoorNavRowText item={item} />
                  </RowButton>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} ariaLabel={menu.item.label} onClose={() => setMenu(null)}>
          {(menu.item.menu ?? []).map((action) => (
            <MenuItem
              key={action.id}
              {...(action.danger ? { variant: 'danger' as const } : {})}
              onClick={() => {
                setMenu(null)
                use(() => chooseDoorNavMenu(surfaceId, menu.item.id, action.id))
              }}
            >
              {action.label}
            </MenuItem>
          ))}
        </ContextMenu>
      ) : null}
    </>
  )
}

/**
 * A door's list in the rail's pop-out, for a door that has set one: the rows
 * that the door shows in the sidebar while it is open, on the sidebar card's
 * ground and at the sidebar's width. `onUse` opens the door.
 */
export function DoorNavPeek({
  surfaceId,
  title,
  width,
  onUse,
}: {
  surfaceId: string
  title: string
  width: number
  onUse: () => void
}): JSX.Element {
  return (
    // The same two layers as the chats in the pop-out (WorkspaceSidebar): the
    // column draws the theme's lines and the card inside it is the sidebar's
    // card, so a door's list stands on the same ground as the chats do.
    <div className="side-lines flex min-h-0 flex-col" style={{ width }}>
      <div
        aria-label={title}
        role="region"
        className="sidebar-card side-lines flex min-h-0 flex-1 flex-col overflow-hidden bg-[color:var(--bg-surface)]"
      >
        <DoorNavRail surfaceId={surfaceId} title={title} onUse={onUse} />
      </div>
    </div>
  )
}
