import { useEffect, useState, type JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { askDogChat } from '../../studio/dogChat'
import { shownResidentDesktops, useResidentDesktops, type ResidentDesktop } from '../../studio/residents'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { DogFigure } from '../dog/DogFigure'
import { useDogOffered } from '../dog/DogSidebarButton'
import { EmptyState, OutlineButton, PrimaryButton, Spinner } from '../ui'
import { GlobalSurfaceShell } from '../workspace/globalSurface/GlobalSurfaceShell'
import { residentProblem } from './ResidentBrowser'
import { ResidentGround } from './ResidentGround'
import { ResidentMaker } from './ResidentMaker'
import { ResidentsList } from './ResidentsList'
import { ResidentChatPane, ResidentView } from './ResidentView'
import { ResidentChatContext } from './residentChat'
import { goToResidentsPlace, useResidentsPlace, type ResidentsPlace } from './residentsPlace'

const words = copy.residents
/** Dog keeps no painting of his own, so his chat stands on the first one here. */
const DOG_PAINTING = 'dusk'
const DOG_CHAT = { face: null, foot: null }

/** What the page shows for a place: what was picked while it is still there, else the first agent, else making one. */
export function residentsPlaceToShow(
  place: ResidentsPlace | null,
  desktops: readonly ResidentDesktop[],
  dog: boolean,
): ResidentsPlace | null {
  if (place) {
    if (place.kind === 'dog') {
      if (dog) return place
    } else {
      const desktop = desktops.find((each) => each.target.route === place.route)
      if (desktop && (place.kind === 'new' || desktop.snapshot.residents.some((each) => each.id === place.id)))
        return place
    }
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
  const dog = useDogOffered()
  const place = residentsPlaceToShow(useResidentsPlace(), desktops, dog)
  return (
    <GlobalSurfaceShell
      ariaLabel={words.agents}
      ground="clear"
      rail={<ResidentsList desktops={desktops} dog={dog} place={place} onPick={onPick} />}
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
  if (place.kind === 'dog') return <DogPane />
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

/** Dog's own chat, which the window's BuildDog keeps, shown here as the agents' are. */
function DogPane(): JSX.Element {
  const [chat, setChat] = useState<{ workspaceId: string; agentId: string } | null>(null)
  const [failed, setFailed] = useState(false)
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    let live = true
    setFailed(false)
    askDogChat().then(
      (answer) => live && setChat(answer),
      (error: unknown) => {
        if (!live) return
        setFailed(true)
        residentProblem(copy.dog.dogSidebarButton.dogsChatDidNotOpen, error)
      },
    )
    return () => {
      live = false
    }
  }, [asked])
  // His chat's record reaches the window a moment after it is first made.
  const kept = useWorkspaceStore((state) => state.workspaces.some((each) => each.id === chat?.workspaceId))
  return (
    <ResidentGround painting={DOG_PAINTING}>
      <header className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-1">
        <span className="resident-plate flex h-control-md items-center gap-2 px-3 text-body font-semibold text-[color:var(--text-strong)]">
          <DogFigure clip="waiting-for-input" size={26} />
          {copy.dog.dogSidebarButton.dog}
        </span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col">
        {chat && kept ? (
          <ResidentChatContext.Provider value={DOG_CHAT}>
            <ResidentChatPane environment={null} chatId={chat.workspaceId} agentId={chat.agentId} />
          </ResidentChatContext.Provider>
        ) : failed ? (
          <OutlineButton size="md" className="m-auto" onClick={() => setAsked((count) => count + 1)}>
            {words.tryAgain}
          </OutlineButton>
        ) : (
          <Spinner className="icon-md m-auto" />
        )}
      </div>
    </ResidentGround>
  )
}
