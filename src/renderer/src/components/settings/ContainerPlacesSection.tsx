import React from 'react'

import type { ContainerHost, DockerStatus } from '../../../../shared/containers'
import type { SshEnvironmentSummary } from '../../../../shared/ssh-environments'
import { ContainerGlyph, OutlineButton, ProviderRow, ProviderStateId, Tooltip, WorkingMark } from '../ui'
import { containerPlaces, forgetPlaceAnswer, placeKey, type FreshPlace } from '../workspace/agentComposer/ContainerMenu'
import { placeLine, placeOffer, placeState } from './containerPlaces'
import { SettingCard } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

// Settings ▸ Machines ▸ Containers (docs/design/container-chats.md): each
// place, this computer or a connected SSH machine, in one row. Its line says
// whether it can make containers, and its one action is the next thing that
// BuildDog can honestly help with (`containerPlaces.ts`).

export type ContainerPlacesApi = Pick<
  Window['api'],
  'containerDockerStatus' | 'containerStartDocker' | 'containerInstallDocker' | 'openExternal'
>

const words = copy.settings.containerPlaces

/** A place's name as a row starts with it: "This Mac", or the SSH machine's own. */
function placeName(place: FreshPlace): string {
  return place.place.kind === 'local' ? place.where.replace(/^this/u, 'This') : place.where
}

export function ContainerPlacesSection({
  api,
  machines,
  children,
}: {
  api: ContainerPlacesApi
  machines: readonly SshEnvironmentSummary[]
  /** What follows the places in the same card: rows that belong to a place, such as its unowned containers. */
  children?: (place: ContainerHost) => React.ReactNode
}): React.JSX.Element | null {
  const places = React.useMemo(() => containerPlaces(machines), [machines])
  if (places.length === 0) return null
  return (
    <SettingCard as="ul" ariaLabel={words.containers}>
      {places.map((place) => (
        <React.Fragment key={placeKey(place.place)}>
          <PlaceRow api={api} place={place} />
          {children?.(place.place)}
        </React.Fragment>
      ))}
    </SettingCard>
  )
}

function PlaceRow({ api, place }: { api: ContainerPlacesApi; place: FreshPlace }): React.JSX.Element {
  const [status, setStatus] = React.useState<DockerStatus | null>(null)
  const [busy, setBusy] = React.useState<'starting' | 'installing' | null>(null)
  // Why Install did not work, in Homebrew's own words.
  const [problem, setProblem] = React.useState<string | null>(null)
  const key = placeKey(place.place)
  React.useEffect(() => {
    let cancelled = false
    setStatus(null)
    void api
      .containerDockerStatus(place.place)
      .then((next) => {
        if (!cancelled) setStatus(next)
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setStatus({
            state: 'unreachable',
            words: error instanceof Error ? error.message : String(error),
            imageReady: false,
            canStart: null,
          })
      })
    return () => {
      cancelled = true
    }
    // The place is read by its key: a new object for the same place asks nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, key])

  const act = async (kind: 'starting' | 'installing') => {
    setBusy(kind)
    setProblem(null)
    try {
      const next =
        kind === 'starting'
          ? await api.containerStartDocker(place.place)
          : await api.containerInstallDocker(place.place)
      // New chat asks again, rather than trust what it heard before.
      forgetPlaceAnswer(api, place.place)
      setStatus(next)
      if (kind === 'installing' && next.state === 'missing') setProblem(next.words)
    } finally {
      setBusy(null)
    }
  }

  const offer = status ? placeOffer(status, place.place.kind === 'local') : null
  const line = !status ? (
    words.asking
  ) : offer?.kind === 'command' ? (
    <>
      {placeLine(status)}
      {words.installItWith(<ProviderStateId key="command">{offer.command}</ProviderStateId>)}
    </>
  ) : (
    placeLine(status)
  )
  const action = busy ? (
    <WorkingMark label={busy === 'starting' ? words.startingColima : words.installingColima} />
  ) : offer?.kind === 'start' ? (
    <OutlineButton size="xs" onClick={() => void act('starting')}>
      {words.startColima}
    </OutlineButton>
  ) : offer?.kind === 'install' ? (
    <Tooltip content={words.installColimaTip} multiline>
      <OutlineButton size="xs" onClick={() => void act('installing')}>
        {words.installColima}
      </OutlineButton>
    </Tooltip>
  ) : offer?.kind === 'link' ? (
    <OutlineButton size="xs" onClick={() => void api.openExternal(offer.url)}>
      {words.getDocker}
    </OutlineButton>
  ) : null
  return (
    <ProviderRow
      as="li"
      surface="card"
      icon={
        !status ? (
          <WorkingMark label={words.asking} className="size-icon-lg" />
        ) : (
          <span aria-hidden="true" className="inline-flex text-[color:var(--text-muted)]">
            <ContainerGlyph className="size-icon-lg" />
          </span>
        )
      }
      recessed={status !== null && placeState(status) !== 'ready'}
      name={placeName(place)}
      stateLine={
        <span data-container-place={key}>
          {line}
          {problem ? <span className="block text-[color:var(--tone-warn)]">{problem}</span> : null}
        </span>
      }
      actions={action}
    />
  )
}
