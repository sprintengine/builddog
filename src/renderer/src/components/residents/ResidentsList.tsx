import { useState, type JSX, type ReactNode } from 'react'

import type { Resident } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { residentsApi, type ResidentDesktop } from '../../studio/residents'
import { showToast } from '../../store/toastStore'
import { DogFigure } from '../dog/DogFigure'
import { ContextMenu, IconButton, MenuItem, RowButton, Tooltip, useConfirmDialog } from '../ui'
import { ComposerPlusGlyph } from '../ui/ComposerGlyphs'
import { ResidentFigure, residentClip } from './ResidentFigure'
import { goToResidentsPlace, type ResidentsPlace } from './residentsPlace'

const words = copy.residents
const FACE = 36

/** The one line under a name: what it needs of the person first, else the start of its last message. */
export function residentLine(resident: Pick<Resident, 'state' | 'needs' | 'lastLine'>): string {
  if (resident.state === 'needs-you') return resident.needs ? words.needsYou(resident.needs) : words.needsYouPlain
  if (resident.state === 'failed') return words.stopped
  return resident.lastLine ?? words.notStarted
}

// The column beside the rail: Dog first while he is on, then this desktop's
// agents, then each paired desktop's under its name. A face does what its agent
// does, and one that needs the person says so in its line.
export function ResidentsList({
  desktops,
  dog,
  place,
  onPick,
}: {
  desktops: readonly ResidentDesktop[]
  /** Whether Dog is on. */
  dog: boolean
  place: ResidentsPlace | null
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
      showToast({
        tone: 'error',
        title: words.couldNotDelete(resident.name),
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const own = desktops.find((desktop) => desktop.name === null)
  const paired = desktops.filter((desktop) => desktop.name !== null)
  const rows = (desktop: ResidentDesktop): ReactNode =>
    desktop.snapshot.residents.map((resident) => {
      const route = desktop.target.route
      const selected =
        (place?.kind === 'resident' || place?.kind === 'edit') && place.route === route && place.id === resident.id
      return (
        <ListRow
          key={resident.id}
          name={resident.name}
          line={residentLine(resident)}
          strong={resident.unread || resident.state === 'needs-you'}
          selected={selected}
          onClick={() => go({ kind: 'resident', route, id: resident.id })}
          onMenu={(x, y) => setMenu({ x, y, desktop, resident })}
          face={<ResidentFigure look={resident.look} clip={residentClip(resident.state)} size={FACE} />}
        />
      )
    })

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 pb-3 pt-1">
      <div className="flex flex-col gap-0.5">
        {own ? (
          <RowButton
            selected={place?.kind === 'new' && place.route === own.target.route}
            onClick={() => go({ kind: 'new', route: own.target.route })}
            className="mb-1 flex items-center gap-3"
          >
            <span className="flex w-9 shrink-0 justify-center">
              <ComposerPlusGlyph className="icon-md" />
            </span>
            <span className="text-body">{words.newAgent}</span>
          </RowButton>
        ) : null}
        {dog ? (
          <ListRow
            name={copy.dog.dogSidebarButton.dog}
            selected={place?.kind === 'dog'}
            onClick={() => go({ kind: 'dog' })}
            face={<DogFigure clip="waiting-for-input" size={FACE} />}
          />
        ) : null}
        {own ? rows(own) : null}
      </div>
      {paired.map((desktop) => (
        <section key={desktop.target.route} aria-label={desktop.name ?? undefined} className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2 pl-2">
            <h3 className="min-w-0 flex-1 truncate text-meta text-[color:var(--text-muted)]">{desktop.name}</h3>
            <Tooltip content={words.newAgentOn(desktop.name ?? '')} placement="bottom">
              <IconButton
                aria-label={words.newAgentOn(desktop.name ?? '')}
                onClick={() => go({ kind: 'new', route: desktop.target.route })}
              >
                <ComposerPlusGlyph className="icon-sm" />
              </IconButton>
            </Tooltip>
          </div>
          {rows(desktop)}
        </section>
      ))}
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
  line,
  strong = false,
  selected,
  onClick,
  onMenu,
  face,
}: {
  name: string
  line?: string
  /** There is something here that the person has not seen or has to do. */
  strong?: boolean
  selected: boolean
  onClick: () => void
  onMenu?: (x: number, y: number) => void
  face: ReactNode
}): JSX.Element {
  return (
    <RowButton
      selected={selected}
      onClick={onClick}
      {...(onMenu
        ? {
            onContextMenu: (event: React.MouseEvent<HTMLButtonElement>) => {
              event.preventDefault()
              // From the keyboard the menu key gives no point, so it opens on the row.
              const box = event.currentTarget.getBoundingClientRect()
              onMenu(event.clientX || box.left + FACE, event.clientY || box.bottom)
            },
          }
        : {})}
      className="flex items-center gap-3"
    >
      {face}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-semibold text-[color:var(--text-strong)]">{name}</span>
        {line ? (
          <span
            className={`block truncate text-meta ${strong ? 'text-[color:var(--text-strong)]' : 'text-[color:var(--text-muted)]'}`}
          >
            {line}
          </span>
        ) : null}
      </span>
    </RowButton>
  )
}
