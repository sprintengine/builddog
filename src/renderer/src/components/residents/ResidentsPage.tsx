import { useEffect, useState, type JSX } from 'react'

import { copy } from '../../../../shared/copy'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import {
  shownResidentDesktops,
  useResidentDesktops,
  useResidentHome,
  type ResidentDesktop,
  type ResidentHome,
} from '../../studio/residents'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { EmptyState, LoadingOverlay, PrimaryButton } from '../ui'
import { GlobalSurfaceShell } from '../workspace/globalSurface/GlobalSurfaceShell'
import { NoComputerPage, useComputerCheck } from './ComputerCheck'
import { ResidentMaker } from './ResidentMaker'
import { noNewOneWords, ResidentsList } from './ResidentsList'
import { ResidentView } from './ResidentView'
import { goToResidentsPlace, useResidentsPlace, type ResidentsPlace } from './residentsPlace'

const words = copy.residents

/** What the page shows for a place: what was picked while it is still there, else the first agent, else making one. */
export function residentsPlaceToShow(
  place: ResidentsPlace | null,
  desktops: readonly ResidentDesktop[],
): ResidentsPlace {
  if (place?.kind === 'new') return place
  if (place) {
    const desktop = desktops.find((each) => each.target.route === place.route)
    if (desktop?.snapshot.residents.some((each) => each.id === place.id)) return place
  }
  for (const { target, snapshot } of desktops) {
    const first = snapshot.residents[0]
    if (first) return { kind: 'resident', route: target.route, id: first.id }
  }
  return { kind: 'new' }
}

/** The desktop where new ones are made comes first, so that its agents lead the one list. */
function residentDesktopsInOrder(desktops: readonly ResidentDesktop[], home: ResidentHome): readonly ResidentDesktop[] {
  const isHome = (desktop: ResidentDesktop): boolean => desktop.target.route === home.target?.route
  return [...desktops.filter(isHome), ...desktops.filter((desktop) => !isHome(desktop))]
}

// The person's long-lived agents (docs/design/long-lived-agents.md): the list
// in the column beside the rail, and what was picked from it in the main area.
export default function ResidentsPage({ onPick }: { onPick: () => void }): JSX.Element {
  const home = useResidentHome()
  const desktops = residentDesktopsInOrder(shownResidentDesktops(useResidentDesktops()), home)
  const place = residentsPlaceToShow(useResidentsPlace(), desktops)
  return (
    <GlobalSurfaceShell
      ariaLabel={words.dogBots}
      ground="clear"
      rail={<ResidentsList desktops={desktops} home={home} place={place} onPick={onPick} />}
    >
      {place.kind === 'new' ? <NewOne home={home} /> : <Shown place={place} desktops={desktops} />}
    </GlobalSurfaceShell>
  )
}

function Shown({
  place,
  desktops,
}: {
  place: Exclude<ResidentsPlace, { kind: 'new' }>
  desktops: readonly ResidentDesktop[]
}): JSX.Element | null {
  const desktop = desktops.find((each) => each.target.route === place.route)
  if (!desktop) return null
  const { route } = desktop.target
  const open = (id: string): void => goToResidentsPlace({ kind: 'resident', route, id })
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

/** Making one on the home machine, or why that can't be done now. */
function NewOne({ home }: { home: ResidentHome }): JSX.Element | null {
  // Once the maker is open it stays while its desktop is still the home machine, so that a connection that
  // drops does not throw away what was typed. Another home machine that is ready takes over the open maker.
  const [opened, setOpened] = useState<EnvironmentTarget | null>(null)
  // Which desktop is the home machine is asked again after a drop, and until it is known nothing has moved.
  const unknown = home.state === 'asking' && !home.target
  const kept = opened && (unknown || home.target?.route === opened.route) ? opened : null
  const desktop = home.state === 'ready' ? home.target : kept
  // A maker that is open is never taken away by a later answer about Docker.
  if (desktop && !opened)
    return <BeforeMaker key={desktop.route} desktop={desktop} name={home.name} onClear={() => setOpened(desktop)} />
  if (desktop && desktop.route !== opened?.route) setOpened(desktop)
  if (desktop)
    return (
      <ResidentMaker
        desktop={desktop}
        onDone={(made) => goToResidentsPlace({ kind: 'resident', route: desktop.route, id: made.id })}
      />
    )
  return home.state === 'asking' ? null : <NoNewOne home={home} />
}

/** Asked before anything is designed: whether a dog bot could run there. */
function BeforeMaker({
  desktop,
  name,
  onClear,
}: {
  desktop: EnvironmentTarget
  name: string | null
  onClear: () => void
}): JSX.Element {
  const check = useComputerCheck(desktop)
  const { value: problem, reading } = check
  const clear = !reading && !problem
  useEffect(() => {
    if (clear) onClear()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the answer is in
  }, [clear])
  if (problem) return <NoComputerPage desktop={desktop} name={name} check={{ ...check, value: problem }} />
  return <LoadingOverlay label={words.checkingDocker} />
}

function NoNewOne({ home }: { home: ResidentHome }): JSX.Element {
  const openSettings = useWorkspaceStore((state) => state.openSettingsOverlay)
  return (
    <div className="flex h-full items-center justify-center bg-[color:var(--bg-surface)]">
      <EmptyState
        title={noNewOneWords(home)}
        action={
          home.state === 'off' ? (
            <PrimaryButton onClick={() => openSettings({ initialTab: 'residents' })}>
              {words.openSettings}
            </PrimaryButton>
          ) : undefined
        }
      />
    </div>
  )
}
