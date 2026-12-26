import { useState, type JSX, type ReactNode } from 'react'

import type { Resident } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { ownDesktopName, residentsApi, type ResidentDesktop, type ResidentHome } from '../../studio/residents'
import { ContextMenu, MenuDivider, MenuItem, RowButton, useConfirmDialog } from '../ui'
import { ComposerPlusGlyph } from '../ui/ComposerGlyphs'
import { residentProblem } from './ResidentBrowser'
import { ResidentFigure, residentClip } from './ResidentFigure'
import { goToResidentsPlace, type ResidentsPlace } from './residentsPlace'

const words = copy.residents
const FACE = 36

/** The one line under a name: what it needs of the person first, else the start of its last message. */
export function residentLine(
  resident: Pick<Resident, 'state' | 'needs' | 'lastLine'>,
  /** The computer that they share did not start, which is why it stopped. */
  computerFailed = false,
): string {
  if (resident.state === 'needs-you') return resident.needs ? words.needsYou(resident.needs) : words.needsYouPlain
  if (resident.state === 'failed') return computerFailed ? words.cannotRunNow : words.stopped
  return resident.lastLine ?? words.notStarted
}

/** Why a new one can't be made now, where it can't. */
export function noNewOneWords({ name, state, why }: ResidentHome): string | null {
  switch (state) {
    case 'off':
      return name ? words.offOn(name) : words.offTitle
    case 'policy':
      return name ? words.notAllowedOn(name) : words.notAllowed
    case 'away':
      return why ?? words.homeAway(name ?? '')
    case 'old':
      return words.homeTooOld(name ?? '')
    default:
      return null
  }
}

// The column beside the rail: every agent in one list, whichever desktop keeps it. A face does what its agent does, and
// one that needs the person says so in its line. One that does not live where new ones are made names its computer.
export function ResidentsList({
  desktops,
  home,
  place,
  onPick,
}: {
  desktops: readonly ResidentDesktop[]
  /** Where a new one is made. */
  home: ResidentHome
  place: ResidentsPlace
  /** Something was picked, so a narrow window shows it. */
  onPick: () => void
}): JSX.Element {
  const [menu, setMenu] = useState<{ x: number; y: number; desktop: ResidentDesktop; resident: Resident } | null>(null)
  const dialog = useConfirmDialog()
  const go = (next: ResidentsPlace): void => {
    goToResidentsPlace(next)
    onPick()
  }

  const remove = async (desktop: ResidentDesktop, resident: Resident): Promise<void> => {
    const sure = await dialog.confirm({
      title: words.deleteTitle(resident.name),
      body: words.deleteBody(resident.name),
      confirmLabel: words.delete,
      tone: 'danger',
    })
    if (!sure) return
    try {
      await residentsApi.remove(desktop.target, resident.id)
    } catch (error) {
      residentProblem(words.couldNotDelete(resident.name), error)
    }
  }

  // While nothing can be made there is no button for it, and the list says why. With no agents the page says it.
  const makes = home.state === 'ready' || home.state === 'off'
  const why = makes || desktops.every((desktop) => desktop.snapshot.residents.length === 0) ? null : noNewOneWords(home)
  const rows = (desktop: ResidentDesktop): ReactNode =>
    desktop.snapshot.residents.map((resident) => {
      const route = desktop.target.route
      const selected = place.kind !== 'new' && place.route === route && place.id === resident.id
      return (
        <ListRow
          key={`${route}:${resident.id}`}
          name={resident.name}
          computer={route === home.target?.route ? undefined : (desktop.name ?? ownDesktopName() ?? words.thisComputer)}
          line={residentLine(resident, desktop.snapshot.computer.problem !== null)}
          strong={resident.unread || resident.state === 'needs-you'}
          selected={selected}
          onClick={() => go({ kind: 'resident', route, id: resident.id })}
          onMenu={(x, y) => setMenu({ x, y, desktop, resident })}
          face={<ResidentFigure look={resident.look} clip={residentClip(resident.state)} size={FACE} />}
        />
      )
    })

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3 pt-1">
      {makes ? (
        <RowButton
          selected={place.kind === 'new'}
          onClick={() => go({ kind: 'new' })}
          className="mb-1 flex items-center gap-3"
        >
          <span className="flex w-9 shrink-0 justify-center">
            <ComposerPlusGlyph className="icon-md" />
          </span>
          <span className="text-body">{words.newDogBot}</span>
        </RowButton>
      ) : null}
      {why ? <p className="mb-1 px-2 text-meta text-[color:var(--text-muted)]">{why}</p> : null}
      {desktops.map(rows)}
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          ariaLabel={words.actionsFor(menu.resident.name)}
          onClose={() => setMenu(null)}
        >
          <MenuItem
            onClick={() => {
              setMenu(null)
              go({ kind: 'edit', route: menu.desktop.target.route, id: menu.resident.id })
            }}
          >
            {words.edit}
          </MenuItem>
          <MenuItem
            onClick={() => {
              setMenu(null)
              go({ kind: 'resident', route: menu.desktop.target.route, id: menu.resident.id, routines: true })
            }}
          >
            {words.routines}
          </MenuItem>
          <MenuDivider />
          <MenuItem
            variant="danger"
            onClick={() => {
              setMenu(null)
              void remove(menu.desktop, menu.resident)
            }}
          >
            {words.delete}
          </MenuItem>
        </ContextMenu>
      ) : null}
    </div>
  )
}

function ListRow({
  name,
  computer,
  line,
  strong,
  selected,
  onClick,
  onMenu,
  face,
}: {
  name: string
  /** The computer that it lives on, where that is not the one that new ones are made on. */
  computer?: string
  line: string
  /** There is something here that the person has not seen or has to do. */
  strong: boolean
  selected: boolean
  onClick: () => void
  onMenu: (x: number, y: number) => void
  face: ReactNode
}): JSX.Element {
  return (
    <RowButton
      selected={selected}
      onClick={onClick}
      onContextMenu={(event) => {
        event.preventDefault()
        // From the keyboard the menu key gives no point, so it opens on the row.
        const box = event.currentTarget.getBoundingClientRect()
        onMenu(event.clientX || box.left + FACE, event.clientY || box.bottom)
      }}
      className="flex items-center gap-3"
    >
      {face}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 truncate text-body font-semibold text-[color:var(--text-strong)]">{name}</span>
          {computer ? (
            <span className="min-w-0 truncate text-meta text-[color:var(--text-muted)]">{computer}</span>
          ) : null}
        </span>
        <span
          className={`block truncate text-meta ${strong ? 'text-[color:var(--text-strong)]' : 'text-[color:var(--text-muted)]'}`}
        >
          {line}
        </span>
      </span>
    </RowButton>
  )
}
