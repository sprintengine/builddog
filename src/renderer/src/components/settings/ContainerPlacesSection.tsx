import React from 'react'

import { placeLine, unownedChatContainers, type DockerStatus, type RepoCache } from '../../../../shared/containers'
import type { SshEnvironmentSummary } from '../../../../shared/ssh-environments'
import {
  ContainerGlyph,
  CopyGlyphButton,
  OutlineButton,
  ProviderRow,
  ProviderStateId,
  Tooltip,
  WorkingMark,
} from '../ui'
import { deleteContainer, type ContainerApi } from './ContainerMachinesSection'
import { containerPlaces, forgetPlaceAnswer, placeKey, type FreshPlace } from '../workspace/agentComposer/ContainerMenu'
import { placeOffer, placeState } from './containerPlaces'
import { SettingCard, SettingsSectionTitle } from './SettingsAtoms'
import { formatBytes } from './worktreesSettingsModel'
import { copy } from '../../../../shared/copy'
import { plainError } from '../../utils/plainError'
import { useAction } from '../actions/useAction'
import { useInstallsRefusal } from '../../studio/installsPolicy'

// Settings ▸ Machines ▸ Containers (docs/design/container-chats.md): each
// place, this computer or a connected SSH machine, in one row. Its line says
// whether it can make containers, and its one action is the next thing that
// BuildDog can honestly help with (`containerPlaces.ts`). Where Docker
// answers, the line also says how much the place's repository cache holds,
// and Clear cache empties it. Sign in to GitHub signs every container there
// in, even where no container is yet. After the places come the chat containers that no chat owns, each with Delete.

export type ContainerPlacesApi = Pick<
  Window['api'],
  | 'containerDockerStatus'
  | 'containerStartDocker'
  | 'containerInstallDocker'
  | 'containerRepoCache'
  | 'containerClearRepoCache'
  | 'containerGitHubSignedIn'
  | 'containerSignInGitHub'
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
  asked = 0,
  after,
}: {
  api: ContainerPlacesApi
  machines: readonly SshEnvironmentSummary[]
  /** Counts the page's Refresh, which asks each place again. */
  asked?: number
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
          <PlaceRow key={placeKey(place.place)} api={api} place={place} asked={asked} />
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
 * crashed, or one whose chat was deleted on another device. Listed to be
 * deleted, after what would be lost is said, never swept: a crash after its
 * chat started also leaves it with no owner.
 */
function UnownedRow({ api, machine }: { api: ContainerPlacesApi; machine: SshEnvironmentSummary }) {
  const action = useAction()
  const deleting = action.busy('delete')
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
      stateLine={<span data-container-unowned={machine.id}>{words.noChatOwnsIt}</span>}
      actions={
        <OutlineButton
          size="xs"
          aria-label={words.deleteIt(machine.label)}
          busy={deleting}
          onClick={() =>
            void action.run({
              key: 'delete',
              failed: copy.settings.containerMachinesSection.couldNotDelete(machine.label),
              act: () => deleteContainer(machine, api),
            })
          }
        >
          {deleting ? copy.settings.containerMachinesSection.lookingForUnpushedWork : words.delete}
        </OutlineButton>
      }
    />
  )
}

type PlaceAct = 'starting' | 'installing' | 'clearing' | 'signing-in'

function PlaceRow({
  api,
  place,
  asked,
}: {
  api: ContainerPlacesApi
  place: FreshPlace
  asked: number
}): React.JSX.Element {
  const [status, setStatus] = React.useState<DockerStatus | null>(null)
  // The place's repository cache, asked once Docker answers there.
  const [cache, setCache] = React.useState<RepoCache | null>(null)
  // Whether the place's containers are signed in to GitHub; null until known, or when it could not be read.
  const [gitHub, setGitHub] = React.useState<boolean | null>(null)
  const [checking, setChecking] = React.useState(false)
  const key = placeKey(place.place)
  // Held by the window: installing Docker takes minutes, and leaving Settings does not stop it.
  const action = useAction(`docker:${key}`)
  const working = action.busy()
  const turn = React.useRef(0)
  const ask = React.useCallback(() => {
    const mine = ++turn.current
    setChecking(true)
    void api
      .containerDockerStatus(place.place)
      .catch((error: unknown): DockerStatus => ({
        state: 'unreachable',
        words: plainError(error).text,
        imageReady: false,
        canStart: null,
      }))
      .then((next) => {
        if (mine !== turn.current) return
        setChecking(false)
        setStatus(next)
        // New chat asks again too, rather than trust what it heard before.
        if (next.state === 'ready') forgetPlaceAnswer(api, place.place)
      })
    // The place is read by its key: a new object for the same place asks nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, key])
  // Asked as the row shows, on the page's Refresh, and when work on it ends, whichever page started it.
  React.useEffect(() => {
    if (!working) ask()
    return () => {
      turn.current += 1
    }
  }, [ask, asked, working])

  const ready = status?.state === 'ready'
  // Someone who starts Docker by hand comes back to this window to go on, and finds it noticed.
  const lookOnReturn = status !== null && !ready && !working
  React.useEffect(() => {
    if (!lookOnReturn) return
    window.addEventListener('focus', ask)
    return () => window.removeEventListener('focus', ask)
  }, [lookOnReturn, ask])

  React.useEffect(() => {
    if (!ready || working) return
    let cancelled = false
    void api
      .containerRepoCache(place.place)
      .then((next) => {
        if (!cancelled) setCache(next)
      })
      .catch(() => undefined)
    void api
      .containerGitHubSignedIn(place.place)
      .then((next) => {
        if (!cancelled) setGitHub(next)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, key, ready, working])

  const run = (kind: PlaceAct, failed: string, act: () => Promise<unknown>) =>
    void action.run({ key: kind, failed, act })
  // A container is made for it, so this takes as long as making one; GitHub's own dialog comes up on the way.
  const signIn = () => run('signing-in', words.couldNotSignIn, () => api.containerSignInGitHub(place.place))
  // Clear waits for any clone that is using the cache; it can take a while.
  const clear = () => run('clearing', words.couldNotClear, () => api.containerClearRepoCache(place.place))
  const start = () =>
    run('starting', words.couldNotStart, async () => {
      const next = await api.containerStartDocker(place.place)
      if (next.state !== 'ready') throw new Error(next.words)
    })
  const install = () =>
    run('installing', words.couldNotInstall, async () => {
      const next = await api.containerInstallDocker(place.place)
      if (next.state === 'missing') throw new Error(next.words)
    })

  const installsRefused = useInstallsRefusal()
  const possible = status ? placeOffer(status, place.place.kind === 'local') : null
  const refused = possible?.kind === 'install' ? installsRefused : null
  const offer = refused ? null : possible
  const line = action.busy('installing') ? (
    words.installingColimaNow
  ) : !status ? (
    words.asking
  ) : offer?.kind === 'command' ? (
    <>
      {placeLine(status)}
      {words.installItWith(<ProviderStateId key="command">{offer.command}</ProviderStateId>)}
    </>
  ) : (
    <>
      {placeLine(status)}
      {refused ? ` ${refused}` : null}
      {cache && cache.mirrors > 0 ? words.cacheHolds(formatBytes(cache.bytes), cache.mirrors) : null}
      {ready && gitHub ? words.signedInToGitHub : null}
    </>
  )
  const button = (kind: PlaceAct, label: string, doing: string, onClick: () => void, ariaLabel?: string) => (
    <OutlineButton
      size="xs"
      {...(ariaLabel ? { 'aria-label': ariaLabel } : {})}
      busy={action.busy(kind)}
      disabled={working}
      onClick={onClick}
    >
      {action.busy(kind) ? doing : label}
    </OutlineButton>
  )
  const desktop = status?.canStart === 'docker-desktop'
  const actions = action.busy('installing') ? (
    button('installing', words.installColima, words.installing, install)
  ) : ready ? (
    <>
      {gitHub
        ? null
        : button('signing-in', words.signInToGitHub, words.signingIn, signIn, words.signInToGitHubOn(place.where))}
      {cache && cache.mirrors > 0
        ? button('clearing', words.clearCache, words.clearing, clear, words.clearCacheOn(place.where))
        : null}
    </>
  ) : status ? (
    <>
      {offer?.kind === 'command' ? <CopyGlyphButton text={offer.command} label={words.copyTheCommand} /> : null}
      {offer?.kind === 'start' ? null : (
        <OutlineButton size="xs" busy={checking} disabled={checking || working} onClick={ask}>
          {checking ? copy.actions.checking : copy.actions.checkAgain}
        </OutlineButton>
      )}
      {offer?.kind === 'start'
        ? button('starting', desktop ? words.startDockerDesktop : words.startColima, words.starting, start)
        : null}
      {offer?.kind === 'install' ? (
        <Tooltip content={words.installColimaTip} multiline>
          {button('installing', words.installColima, words.installing, install)}
        </Tooltip>
      ) : null}
      {offer?.kind === 'link' ? (
        <OutlineButton size="xs" onClick={() => void api.openExternal(offer.url)}>
          {words.getDocker}
        </OutlineButton>
      ) : null}
    </>
  ) : null
  return (
    <ProviderRow
      as="li"
      surface="card"
      icon={
        !status || working ? (
          <WorkingMark label={working ? words.workingOnIt(place.where) : words.asking} className="size-icon-lg" />
        ) : (
          <span aria-hidden="true" className="inline-flex text-[color:var(--text-muted)]">
            <ContainerGlyph className="size-icon-lg" />
          </span>
        )
      }
      recessed={status !== null && placeState(status) !== 'ready'}
      name={placeName(place)}
      stateLine={<span data-container-place={key}>{line}</span>}
      actions={actions ? <span className="flex flex-wrap items-center justify-end gap-2">{actions}</span> : undefined}
    />
  )
}
