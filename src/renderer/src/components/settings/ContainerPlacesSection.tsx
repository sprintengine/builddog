import React from 'react'

import { unownedChatContainers, type DockerStatus, type RepoCache } from '../../../../shared/containers'
import type { SshEnvironmentSummary } from '../../../../shared/ssh-environments'
import {
  ContainerGlyph,
  OutlineButton,
  ProviderRow,
  ProviderStateId,
  Tooltip,
  useConfirmDialog,
  WorkingMark,
} from '../ui'
import { deleteContainer, type ContainerApi } from './ContainerMachinesSection'
import { containerPlaces, forgetPlaceAnswer, placeKey, type FreshPlace } from '../workspace/agentComposer/ContainerMenu'
import { placeLine, placeOffer, placeState } from './containerPlaces'
import { SettingCard, SettingsSectionTitle } from './SettingsAtoms'
import { formatBytes } from './worktreesSettingsModel'
import { copy } from '../../../../shared/copy'

// Settings ▸ Machines ▸ Containers (docs/design/container-chats.md): each
// place, this computer or a connected SSH machine, in one row. Its line says
// whether it can make containers, and its one action is the next thing that
// BuildDog can honestly help with (`containerPlaces.ts`). Where Docker
// answers, the line also says how much the place's repository cache holds,
// and Clear cache empties it. After the places
// come the chat containers that no chat owns, each with Delete.

export type ContainerPlacesApi = Pick<
  Window['api'],
  | 'containerDockerStatus'
  | 'containerStartDocker'
  | 'containerInstallDocker'
  | 'containerRepoCache'
  | 'containerClearRepoCache'
  | 'openExternal'
> &
  ContainerApi

const words = copy.settings.containerPlaces

/** A place's name as a row starts with it: "This Mac", or the SSH machine's own. */
function placeName(place: FreshPlace): string {
  return place.place.kind === 'local' ? place.where.replace(/^this/u, 'This') : place.where
}

export function ContainerPlacesSection({
  api,
  machines,
  after,
}: {
  api: ContainerPlacesApi
  machines: readonly SshEnvironmentSummary[]
  /** What follows the card in the same section: the setting for where new chats start. */
  after?: React.ReactNode
}): React.JSX.Element {
  const places = React.useMemo(() => containerPlaces(machines), [machines])
  const unowned = React.useMemo(() => unownedChatContainers(machines), [machines])
  // No place and nothing to delete: only the setting for new chats, which hides itself when it has nothing to offer.
  if (places.length === 0 && unowned.length === 0) return <>{after}</>
  return (
    <section className="space-y-2">
      <SettingsSectionTitle>{words.containers}</SettingsSectionTitle>
      <SettingCard as="ul" ariaLabel={words.containers}>
        {places.map((place) => (
          <PlaceRow key={placeKey(place.place)} api={api} place={place} />
        ))}
        {unowned.map((machine) => (
          <UnownedRow key={machine.id} api={api} machine={machine} />
        ))}
      </SettingCard>
      {after}
    </section>
  )
}

/**
 * A chat container that no chat owns: made for a chat when BuildDog quit or
 * crashed. Listed to be deleted, after what would be lost is said, never
 * swept: a crash after its chat started also leaves it with no owner.
 */
function UnownedRow({ api, machine }: { api: ContainerPlacesApi; machine: SshEnvironmentSummary }) {
  const { confirm: askFirst } = useConfirmDialog()
  const [deleting, setDeleting] = React.useState(false)
  const [problem, setProblem] = React.useState<string | null>(null)
  const remove = async () => {
    setDeleting(true)
    setProblem(null)
    try {
      const outcome = await deleteContainer(machine, api, askFirst)
      if (outcome.message) setProblem(outcome.message)
    } finally {
      setDeleting(false)
    }
  }
  return (
    <ProviderRow
      as="li"
      surface="card"
      icon={
        <span aria-hidden="true" className="inline-flex text-[color:var(--text-muted)]">
          <ContainerGlyph className="size-icon-lg" />
        </span>
      }
      recessed
      name={machine.label}
      stateLine={
        <span data-container-unowned={machine.id}>
          {words.noChatOwnsIt}
          {problem ? <span className="block text-[color:var(--tone-warn)]">{problem}</span> : null}
        </span>
      }
      actions={
        deleting ? (
          <WorkingMark label={copy.settings.containerMachinesSection.lookingForUnpushedWork} />
        ) : (
          <OutlineButton size="xs" aria-label={words.deleteIt(machine.label)} onClick={() => void remove()}>
            {words.delete}
          </OutlineButton>
        )
      }
    />
  )
}

function PlaceRow({ api, place }: { api: ContainerPlacesApi; place: FreshPlace }): React.JSX.Element {
  const [status, setStatus] = React.useState<DockerStatus | null>(null)
  const [busy, setBusy] = React.useState<'starting' | 'installing' | 'clearing' | null>(null)
  // The place's repository cache, asked once Docker answers there.
  const [cache, setCache] = React.useState<RepoCache | null>(null)
  const [cacheAsked, setCacheAsked] = React.useState(0)
  // Why Install or Clear cache did not work, in words.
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

  const ready = status?.state === 'ready'
  React.useEffect(() => {
    if (!ready) {
      setCache(null)
      return
    }
    let cancelled = false
    void api
      .containerRepoCache(place.place)
      .then((next) => {
        if (!cancelled) setCache(next)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, key, ready, cacheAsked])

  // Clear waits for any clone that is using the cache; it can take a while.
  const clear = async () => {
    setBusy('clearing')
    setProblem(null)
    try {
      const cleared = await api.containerClearRepoCache(place.place)
      if (!cleared.ok) setProblem(cleared.message)
    } finally {
      setBusy(null)
      setCacheAsked((count) => count + 1)
    }
  }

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
      // What went wrong is said on the row: Install's when Docker is still missing, Start's when it is still not running.
      if (kind === 'installing' ? next.state === 'missing' : next.state !== 'ready') setProblem(next.words)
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
  ) : cache && cache.mirrors > 0 ? (
    <>
      {placeLine(status)}
      {words.cacheHolds(formatBytes(cache.bytes), cache.mirrors)}
    </>
  ) : (
    placeLine(status)
  )
  const action = busy ? (
    <WorkingMark
      label={
        busy === 'starting' ? words.startingColima : busy === 'installing' ? words.installingColima : words.clearing
      }
    />
  ) : ready && cache && cache.mirrors > 0 ? (
    <OutlineButton size="xs" aria-label={words.clearCacheOn(place.where)} onClick={() => void clear()}>
      {words.clearCache}
    </OutlineButton>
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
