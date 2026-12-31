import React, { createContext, useCallback, useContext, useEffect, useState, type JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { plainError, type PlainError } from '../../utils/plainError'
import { orThrow, reportFailure } from '../../utils/reportFailure'

import type {
  StudioCatalogueEntryView,
  StudioCatalogueImage,
  StudioCatalogueListing,
  StudioCatalogueView,
  StudioExtensionInstallSource,
} from '../../../../../packages/studio-protocol/src/public'
import { extensionCatalogueApi, type ExtensionCatalogueApi } from '../../studio/extensionCatalogue'
import {
  AccessCareList,
  AccessChips,
  Badge,
  GhostButton,
  InlineNotice,
  OutlineButton,
  PrimaryButton,
  Heading,
  LoadingLine,
} from '../ui'
import { ExtensionIcon } from '../ui/ExtensionIcon'
import { ConnectorRow } from '../panels/ConnectorsPanel/ConnectorRow'
import { accessItems } from './extensionsModel'
import { contributionWords, installState, tierWords, type ShownListing } from './extensionCatalogueModel'

// Settings → Extensions, the catalogues' part of it: the rows that the one
// list of extensions shows for what the catalogues offer (official,
// community, and each one the person added), below what is installed; and one
// extension's page, with its cover, screenshots, description, what it asks
// for, what it adds and where its source is. The label beside each name comes
// from the catalogue's address, never from the extension's own words.
//
// A listing is the row that the Extensions page draws for an extension, a
// plugin and a skill (`ConnectorRow` in the list card), so the catalogue reads
// as the same product. Its Install button installs from the list, and
// pressing the rest of the row opens the extension's page. Either way the
// install is pinned to the release that the catalogue shows, and one that
// asks for access opens its review before it runs. Nothing installs unasked.

/** Whose catalogues the page reads: the window's own Studio's, or the machine's that the page shows. */
export const ExtensionCatalogueApiContext = createContext<ExtensionCatalogueApi>(extensionCatalogueApi)

/** One catalogue image, read through the Studio and held to its digest. */
function CatalogueImage({
  catalogue,
  image,
  className,
}: {
  catalogue: string
  image: StudioCatalogueImage
  className?: string
}): JSX.Element | null {
  const api = useContext(ExtensionCatalogueApiContext)
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void api.image(catalogue, image.path, image.sha256).then(
      (url) => {
        if (live) setSrc(url)
      },
      // A picture that cannot be read is left out; what it is of stands beside it in words.
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [api, catalogue, image.path, image.sha256])
  if (!src) return null
  return <img src={src} alt={image.alt} className={className} />
}

function ListingMark({
  catalogue,
  listing,
  size,
}: {
  catalogue: string
  listing: StudioCatalogueListing
  size: number
}) {
  return listing.icon ? (
    <CatalogueImage
      catalogue={catalogue}
      image={listing.icon}
      className="size-full shrink-0 rounded-[var(--radius-md)] object-cover"
    />
  ) : (
    <ExtensionIcon name={listing.name} size={size} />
  )
}

/** What a listing offers here: its own state, unless the machine's managed policy refuses what its button would do. */
function offeredState(listing: StudioCatalogueListing, refusal: string | null): ReturnType<typeof installState> {
  const state = installState(listing)
  return refusal && (state.kind === 'install' || state.kind === 'update') ? { kind: 'blocked', words: refusal } : state
}

/** Why the managed policy of the machine shown refuses a listing, in words; null when it may be installed. */
export type ListingRefusal = (catalogue: string, listing: StudioCatalogueListing) => string | null

/** The marks' size in a row: the Extensions page's. */
const ROW_ICON_SIZE = 30

/** An install from a catalogue: the release that it lists now, all of it, so a catalogue that lists anything else is refused. */
export type CatalogueInstallSource = Extract<StudioExtensionInstallSource, { catalogue: string }>

function installSourceOf(catalogue: string, entry: StudioCatalogueEntryView): CatalogueInstallSource {
  return {
    catalogue,
    id: entry.id,
    version: entry.version,
    commit: entry.commit,
    contentHash: entry.contentHash,
    source: entry.source,
    ownerId: entry.ownerId ?? null,
  }
}

function ListingRow({
  catalogue,
  listing,
  busy,
  refusal,
  onOpen,
  onInstall,
  onUpdate,
}: {
  catalogue: string
  listing: StudioCatalogueListing
  busy: boolean
  refusal: string | null
  onOpen: () => void
  onInstall: (() => void) | null
  onUpdate: (() => void) | null
}): JSX.Element {
  const state = offeredState(listing, refusal)
  const words =
    state.kind === 'installed'
      ? copy.settings.extensionCatalogueBrowse.installed
      : state.kind === 'elsewhere'
        ? copy.settings.extensionCatalogueBrowse.installedFromElsewhere
        : state.kind === 'blocked'
          ? state.words
          : null
  const action =
    state.kind === 'install' && onInstall ? (
      <OutlineButton
        busy={busy}
        onClick={onInstall}
        aria-label={copy.settings.extensionCatalogueBrowse.installNamed(listing.name)}
      >
        {copy.settings.extensionCatalogueBrowse.install}
      </OutlineButton>
    ) : state.kind === 'update' && onUpdate ? (
      <OutlineButton busy={busy} onClick={onUpdate}>
        {copy.settings.extensionCatalogueBrowse.updateTo(state.version)}
      </OutlineButton>
    ) : words ? (
      <span className="text-meta text-[color:var(--text-subtle)]">{words}</span>
    ) : null
  return (
    <li className="min-w-0">
      <ConnectorRow
        surface="card"
        icon={
          <span className="block overflow-hidden" style={{ width: ROW_ICON_SIZE, height: ROW_ICON_SIZE }}>
            <ListingMark catalogue={catalogue} listing={listing} size={ROW_ICON_SIZE} />
          </span>
        }
        name={listing.name}
        meta={`${listing.label} · v${listing.version}`}
        summary={listing.description}
        onOpen={onOpen}
        actions={action}
      />
    </li>
  )
}

/**
 * The catalogues that could not be read, as one notice above the list: which,
 * why, and Try again. A line for each repeated one reason, in the words of the
 * network stack, among the extensions.
 */
export function CatalogueTroubles({
  catalogues,
  readError,
  reading,
  onRetry,
}: {
  catalogues: readonly StudioCatalogueView[]
  /** Why the list of catalogues itself could not be read. */
  readError: PlainError | null
  reading: boolean
  onRetry: () => void
}): JSX.Element | null {
  const words = copy.settings.extensionCatalogueBrowse
  const broken = catalogues.filter((catalogue) => catalogue.error && !catalogue.unread)
  if (broken.length === 0 && !readError) return null
  const reasons = [...(readError ? [readError] : []), ...broken.map((catalogue) => plainError(catalogue.error))]
  const kept = broken.some((catalogue) => catalogue.entries.length > 0)
  const detail = [readError?.detail, ...broken.map((catalogue) => `${catalogue.name}: ${catalogue.error}`)].filter(
    Boolean,
  )
  return (
    <InlineNotice
      tone="warn"
      title={broken.length === 1 && !readError ? words.couldNotLoad(broken[0]!.name) : words.couldNotLoadTheCatalogues}
      hint={`${[...new Set(reasons.map((reason) => reason.text))].join(' ')}${kept ? ` ${words.lastSavedList}` : ''}`}
      detail={detail.join('\n')}
      action={
        <OutlineButton size="xs" busy={reading} onClick={onRetry}>
          {reading ? copy.actions.checking : copy.actions.tryAgain}
        </OutlineButton>
      }
    />
  )
}

/**
 * The catalogues' rows in the Extensions list: each listing with its Install
 * button, and a line when a release could not be read. The page draws them in
 * the same card as what is installed, below it.
 */
export function CatalogueListingRows({
  listings,
  onOpen,
  busyId,
  refusalOf,
  onInstall,
  onUpdate,
}: {
  listings: readonly ShownListing[]
  onOpen: (catalogue: string, id: string) => void
  /** The extension whose install or update is under way, whose row shows it. */
  busyId: string | null
  refusalOf: ListingRefusal
  /** Starts the install; the row stays busy until what it returns has settled. */
  onInstall: ((from: CatalogueInstallSource) => void | Promise<void>) | null
  onUpdate: ((id: string, version: string) => void) | null
}): JSX.Element {
  const api = useContext(ExtensionCatalogueApiContext)
  // The row pressed, while its release is read and installed.
  const [pressed, setPressed] = useState<string | null>(null)
  // The row shows a release; the install is pinned to the release that the
  // catalogue lists when Install is pressed. Should those differ, the
  // extension's page opens instead, so the person sees what is offered now.
  const install = async (catalogue: string, listing: StudioCatalogueListing) => {
    if (!onInstall) return
    setPressed(listing.id)
    try {
      const { entry } = orThrow(await api.entry(catalogue, listing.id)) as { entry: StudioCatalogueEntryView }
      if (entry.version !== listing.version) {
        onOpen(catalogue, listing.id)
        return
      }
      await onInstall(installSourceOf(catalogue, entry))
    } catch (error) {
      reportFailure(copy.settings.extensionCatalogueBrowse.couldNotInstall(listing.name), error)
    } finally {
      setPressed(null)
    }
  }

  return (
    <>
      {listings.map(({ catalogue, listing }) => (
        <ListingRow
          key={`${catalogue}:${listing.id}`}
          catalogue={catalogue}
          listing={listing}
          busy={pressed === listing.id || busyId === listing.id}
          refusal={refusalOf(catalogue, listing)}
          onOpen={() => onOpen(catalogue, listing.id)}
          onInstall={onInstall ? () => void install(catalogue, listing) : null}
          onUpdate={onUpdate ? () => onUpdate(listing.id, listing.version) : null}
        />
      ))}
    </>
  )
}

/** One extension's page: everything to decide on before pressing Install. */
export function ExtensionCataloguePage({
  catalogue,
  id,
  busy,
  refusalOf,
  onBack,
  onInstall,
  onUpdate,
}: {
  catalogue: string
  id: string
  busy: boolean
  refusalOf: ListingRefusal
  onBack: () => void
  /** Install the release this page shows: all of it, so a catalogue that lists anything else now is refused. */
  onInstall: ((from: CatalogueInstallSource) => void) | null
  onUpdate: ((id: string, version: string) => void) | null
}): JSX.Element {
  const [entry, setEntry] = useState<StudioCatalogueEntryView | null>(null)
  const [failure, setFailure] = useState<PlainError | null>(null)
  const api = useContext(ExtensionCatalogueApiContext)
  const load = useCallback(async () => {
    try {
      const answer = await api.entry(catalogue, id)
      if (!answer.ok) throw new Error(answer.message)
      setEntry(answer.entry)
      setFailure(null)
    } catch (error) {
      setFailure(plainError(error))
    }
  }, [api, catalogue, id])
  // Read again when it opens, and once an install or update on it settles.
  useEffect(() => setEntry(null), [catalogue, id])
  useEffect(() => {
    if (!busy) void load()
  }, [busy, load])

  const back = (
    <GhostButton size="xs" onClick={onBack}>
      {copy.settings.extensionCatalogueBrowse.backToAllExtensions}
    </GhostButton>
  )
  if (failure)
    return (
      <div className="space-y-3">
        {back}
        <InlineNotice
          tone="error"
          title={copy.settings.extensionCatalogueBrowse.couldNotLoadItsPage}
          hint={failure.text}
          detail={failure.detail}
          action={
            <OutlineButton
              size="xs"
              onClick={() => {
                setFailure(null)
                void load()
              }}
            >
              {copy.actions.tryAgain}
            </OutlineButton>
          }
        />
      </div>
    )
  if (!entry)
    return (
      <div className="space-y-3">
        {back}
        <LoadingLine place="bare" label={copy.settings.extensionCatalogueBrowse.readingItsPage} />
      </div>
    )

  const state = offeredState(entry, refusalOf(catalogue, entry))
  const access = accessItems(entry.permissions)
  const source = `${entry.source.url}${entry.source.path ? ` (${entry.source.path})` : ''} at ${entry.commit.slice(0, 12)}`
  return (
    <article className="space-y-5" aria-label={entry.name}>
      {back}
      {entry.images?.cover ? (
        <CatalogueImage
          catalogue={catalogue}
          image={entry.images.cover}
          className="aspect-[16/10] w-full rounded-[var(--radius-lg)] object-cover"
        />
      ) : null}
      <header className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3">
        <span className="size-10 overflow-hidden">
          <ListingMark catalogue={catalogue} listing={entry} size={40} />
        </span>
        <div className="min-w-0">
          <Heading step="page">{entry.name}</Heading>
          <div className="flex flex-wrap items-center gap-1.5 text-meta text-[color:var(--text-muted)]">
            <Badge tone={entry.catalogue === 'official' ? 'accent' : 'neutral'}>{entry.label}</Badge>
            <span>
              {entry.id} · v{entry.version}
              {entry.license ? ` · ${entry.license}` : ''}
            </span>
          </div>
        </div>
        <div>
          {state.kind === 'install' && onInstall ? (
            <PrimaryButton busy={busy} onClick={() => onInstall(installSourceOf(catalogue, entry))}>
              {copy.settings.extensionCatalogueBrowse.install}
            </PrimaryButton>
          ) : state.kind === 'update' && onUpdate ? (
            <PrimaryButton busy={busy} onClick={() => onUpdate(entry.id, state.version)}>
              {copy.settings.extensionCatalogueBrowse.updateTo(state.version)}
            </PrimaryButton>
          ) : state.kind === 'installed' ? (
            <span className="text-meta text-[color:var(--text-subtle)]">
              {copy.settings.extensionCatalogueBrowse.installed}
            </span>
          ) : state.kind === 'blocked' ? (
            <span className="text-meta text-[color:var(--text-subtle)]">{state.words}</span>
          ) : null}
        </div>
      </header>

      {entry.killed ? (
        <InlineNotice
          noAction="nothing-helps"
          tone="error"
          title={copy.settings.extensionCatalogueBrowse.blockedVersion}
        >
          {entry.killed.reason}
          {entry.killed.advisoryUrl ? ` (${entry.killed.advisoryUrl})` : ''}
        </InlineNotice>
      ) : null}
      {state.kind === 'elsewhere' && entry.installedFrom ? (
        <InlineNotice tone="warn">
          {copy.settings.extensionCatalogueBrowse.installedElsewhere(entry.installedFrom.label, entry.catalogueName)}
        </InlineNotice>
      ) : null}
      {entry.alsoListedBy.length > 0 ? (
        <p className="text-meta text-[color:var(--text-muted)]">
          {copy.settings.extensionCatalogueBrowse.alsoListedBy(
            entry.alsoListedBy.map((other) => other.name).join(', '),
          )}
        </p>
      ) : null}

      {entry.description ? (
        <p className="whitespace-pre-line text-body text-[color:var(--text-default)]">{entry.description}</p>
      ) : null}

      {entry.images?.screenshots && entry.images.screenshots.length > 0 ? (
        <div className="grid grid-cols-2 gap-2">
          {entry.images.screenshots.map((image) => (
            <CatalogueImage
              key={image.sha256}
              catalogue={catalogue}
              image={image}
              className="w-full rounded-[var(--radius-md)] object-cover"
            />
          ))}
        </div>
      ) : null}

      <section className="space-y-2" aria-label={copy.settings.extensionCatalogueBrowse.whatItAsksFor}>
        <Heading step="section" level={4}>
          {copy.settings.extensionCatalogueBrowse.whatItAsksFor}
        </Heading>
        <p className="text-meta text-[color:var(--text-muted)]">{tierWords(entry.tier)}</p>
        {access.care.length > 0 ? (
          <AccessCareList items={access.care} ariaLabel={copy.settings.extensionCatalogueBrowse.permissionsToReview} />
        ) : null}
        {access.standard.length > 0 ? (
          <AccessChips items={access.standard} ariaLabel={copy.settings.extensionCatalogueBrowse.otherAccess} />
        ) : null}
        {entry.permissions.length === 0 ? (
          <p className="text-meta text-[color:var(--text-muted)]">
            {copy.settings.extensionCatalogueBrowse.noPermissions}
          </p>
        ) : null}
      </section>

      <section className="space-y-2" aria-label={copy.settings.extensionCatalogueBrowse.whatItAdds}>
        <Heading step="section" level={4}>
          {copy.settings.extensionCatalogueBrowse.whatItAdds}
        </Heading>
        {entry.contributes.length === 0 ? (
          <p className="text-meta text-[color:var(--text-muted)]">
            {copy.settings.extensionCatalogueBrowse.addsNothing}
          </p>
        ) : (
          <ul className="space-y-0.5 text-meta text-[color:var(--text-default)]">
            {entry.contributes.map((item) => (
              <li key={`${item.kind}:${item.name}`}>
                {contributionWords(item.kind)}: <span className="font-mono">{item.name}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-1" aria-label={copy.settings.extensionCatalogueBrowse.source}>
        <Heading step="section" level={4}>
          {copy.settings.extensionCatalogueBrowse.source}
        </Heading>
        <p className="break-all font-mono text-meta text-[color:var(--text-muted)]">{source}</p>
        {entry.repository ? (
          <p className="break-all text-meta text-[color:var(--text-muted)]">{entry.repository}</p>
        ) : null}
        {entry.homepage ? <p className="break-all text-meta text-[color:var(--text-muted)]">{entry.homepage}</p> : null}
      </section>

      {entry.changelog ? (
        <section className="space-y-1" aria-label={copy.settings.extensionCatalogueBrowse.whatChanged}>
          <Heading step="section" level={4}>
            {copy.settings.extensionCatalogueBrowse.whatChangedIn(entry.version)}
          </Heading>
          <p className="whitespace-pre-line text-meta text-[color:var(--text-default)]">{entry.changelog}</p>
        </section>
      ) : null}
      {entry.releases.length > 1 ? (
        <p className="text-meta text-[color:var(--text-subtle)]">
          {copy.settings.extensionCatalogueBrowse.releasesListed(
            entry.releases.map((release) => release.version).join(', '),
          )}
        </p>
      ) : null}
    </article>
  )
}
