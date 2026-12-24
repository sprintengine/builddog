import type { JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { shownResidentDesktops, useResidentDesktops, type ResidentDesktop } from '../../studio/residents'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { EmptyState, PrimaryButton } from '../ui'
import { GlobalSurfaceShell } from '../workspace/globalSurface/GlobalSurfaceShell'
import { ResidentMaker } from './ResidentMaker'
import { ResidentsList } from './ResidentsList'
import { ResidentView } from './ResidentView'
import { goToResidentsPlace, useResidentsPlace, type ResidentsPlace } from './residentsPlace'

const words = copy.residents

/** What the page shows for a place: what was picked while it is still there, else the first agent, else making one. */
export function residentsPlaceToShow(
  place: ResidentsPlace | null,
  desktops: readonly ResidentDesktop[],
): ResidentsPlace | null {
  if (place) {
    const desktop = desktops.find((each) => each.target.route === place.route)
    if (desktop && (place.kind === 'new' || desktop.snapshot.residents.some((each) => each.id === place.id)))
      return place
  }
  for (const { target, snapshot } of desktops) {
    const first = snapshot.residents[0]
    if (first) return { kind: 'resident', route: target.route, id: first.id }
  }
  return desktops[0] ? { kind: 'new', route: desktops[0].target.route } : null
}

// The person's long-lived agents (docs/design/long-lived-agents.md): the list
// in the column beside the rail, and what was picked from it in the main area.
export default function ResidentsPage({ onPick }: { onPick: () => void }): JSX.Element {
  const desktops = shownResidentDesktops(useResidentDesktops())
  const place = residentsPlaceToShow(useResidentsPlace(), desktops)
  return (
    <GlobalSurfaceShell
      ariaLabel={words.dogBots}
      ground="clear"
      rail={<ResidentsList desktops={desktops} place={place} onPick={onPick} />}
    >
      {place ? <Shown place={place} desktops={desktops} /> : <TurnedOff />}
    </GlobalSurfaceShell>
  )
}

function Shown({
  place,
  desktops,
}: {
  place: ResidentsPlace
  desktops: readonly ResidentDesktop[]
}): JSX.Element | null {
  const desktop = desktops.find((each) => each.target.route === place.route)
  if (!desktop) return null
  const { route } = desktop.target
  const open = (id: string): void => goToResidentsPlace({ kind: 'resident', route, id })
  if (place.kind === 'new')
    return <ResidentMaker key={`new:${route}`} desktop={desktop.target} onDone={(made) => open(made.id)} />
  const resident = desktop.snapshot.residents.find((each) => each.id === place.id)
  // One that was just made is on the list a moment later.
  if (!resident) return null
  if (place.kind === 'edit')
    return (
      <ResidentMaker
        key={`edit:${route}:${resident.id}`}
        desktop={desktop.target}
        resident={resident}
        onDone={() => open(resident.id)}
        onCancel={() => open(resident.id)}
      />
    )
  return (
    <ResidentView
      key={`${route}:${resident.id}`}
      desktop={desktop}
      resident={resident}
      onEdit={() => goToResidentsPlace({ kind: 'edit', route, id: resident.id })}
    />
  )
}

/** Agents were turned off while the page was open, or a restart brought it back. */
function TurnedOff(): JSX.Element {
  const openSettings = useWorkspaceStore((state) => state.openSettingsOverlay)
  return (
    <div className="flex h-full items-center justify-center bg-[color:var(--bg-surface)]">
      <EmptyState
        title={words.offTitle}
        action={
          <PrimaryButton onClick={() => openSettings({ initialTab: 'residents' })}>{words.openSettings}</PrimaryButton>
        }
      />
    </div>
  )
}
