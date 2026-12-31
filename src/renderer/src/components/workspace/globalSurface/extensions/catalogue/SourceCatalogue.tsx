// What the Plugins and Skills catalogues do the same way: which tab is open,
// reading the source under it, following a deep link, syncing, and saying what
// the last action did. `useSourceCatalogue` holds that state, and
// `SourceCatalogueView` draws the page around whatever each view lists.

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type JSX,
} from 'react'

import type { ScanResult, SkillSource } from '../../../../../../../shared/skills'
import { copy } from '../../../../../../../shared/copy'
import { GhostButton, InlineNotice, MenuNotice, RetryButton, SkeletonRows } from '../../../../ui'
import { confirmAction, type ConfirmedAct } from '../../../../actions/confirmAction'
import { sourceDisplayName, summarizeSyncRun, type SkillScanLoad } from '../skills/skillsSurfaceModel'
import type { SkillSourcesState } from '../skills/useSkillSources'
import { CatalogueHead, CatalogueSurface, type CatalogueAddMenu, type CatalogueSection } from './CatalogueSurface'
import { resolveCatalogueLanding, type CatalogueLanding } from './catalogueLanding'
import { crossSourceStateLine, isCrossSourceQuery, unreadSourcesLine, type CrossSourceSearch } from './catalogueSearch'
import {
  catalogueMonogram,
  catalogueTabLabel,
  deriveCatalogueTabs,
  resolveCatalogueTab,
  INSTALLED_TAB_ID,
  type CatalogueCount,
  type CatalogueKind,
} from './catalogueTabs'
import { RecommendedSources } from './RecommendedSources'
import { SourceAvatar } from './SourceAvatar'
import { SourceStatusLine } from './SourceStatusLine'
import { sourceStatus, type SourceStatusInput } from './sourceStatus'
import { SourceTabActions, useSourceSync, type SourceSync } from './SourceTabActions'
import { openGitHubSettings } from './useGitHubToken'
import { useSkillSourcesPolicy } from '../../../../../studio/skillSourcesPolicy'
import { plainReason } from '../../../../../utils/reportFailure'
import { extensionsFailed } from '../../../../extensions/extensionsFailed'

const words = copy.workspace.globalSurface.extensions.catalogue.sourceCatalogue

/** The source's mark before a section heading, when the sections are sources. */
const SECTION_AVATAR_SIZE = 22

/** The Installed tab's source id: no source at all. */
export const NO_SOURCE = ''

/** What the pager and a deep link's notice call one of the things a view lists. */
const NOUN: Record<CatalogueKind, string> = { plugins: 'plugin', skills: 'skill' }

/** What the page hands whichever view is open. */
export type SourceCatalogueProps = {
  sources: SkillSourcesState
  workspaceRoot: string | null
  activeTabId: string | null
  onSelectTab: (tabId: string) => void
  query: string
  onQueryChange: (value: string) => void
  /**
   * A deep link's plugin or skill to open once its source's scan is in hand
   * (catalogueLanding.ts). The page holds it; the view resolves it and calls
   * `onLanded` when it has, landed or missed.
   */
  landing?: CatalogueLanding | null
  onLanded?: () => void
  add: CatalogueAddMenu
  /** A recommended source was added: list it, with its scan, and open its tab. */
  onSourceAdded: (source: SkillSource, scan: ScanResult) => void
  /** A source that could not be added — stated where the person is looking. */
  addNotice: string | null
  onDismissAddNotice: () => void
}

/** What the last action did, on the source it happened on ({@link NO_SOURCE} for the Installed tab). */
export type SourceReport = {
  sourceId: string
  tone: 'info' | 'warn' | 'error'
  text: string
  /** The control that was pressed. A failure is drawn beside that control while it shows, else at the head of the list. */
  key?: string | null
  /** Do it again. */
  again?: () => void
}

/** What an action answers with: what to say it did, or why it did not (`say` puts the plain reason in a sentence). */
export type SourceActionResult =
  { ok: true; text: string; tone?: 'info' | 'warn' } | { ok: false; message: string; say?: (reason: string) => string }

/** Each source's count for its tab, honest about one that is still loading or failed. */
export function countSources(
  { sources, scans }: Pick<SkillSourcesState, 'sources' | 'scans'>,
  countOf: (source: SkillSource, scan: ScanResult) => number,
): Record<string, CatalogueCount> {
  return Object.fromEntries(
    sources.map((source): [string, CatalogueCount] => {
      const load = scans[source.id] ?? { status: 'loading' }
      return [source.id, load.status === 'ready' ? { status: 'ready', count: countOf(source, load.scan) } : load]
    }),
  )
}

export type SourceCatalogue = {
  page: SourceCatalogueProps
  noun: string
  tabs: ReturnType<typeof deriveCatalogueTabs>
  tabId: string
  activeSource: SkillSource | null
  activeScan: SkillScanLoad | undefined
  /** The open tab's scan, once it is in hand. */
  scan: ScanResult | null
  searching: boolean
  /**
   * Every source and every ready scan by id: a row names its source, and what
   * it opens or installs is looked up from the row's source rather than the
   * tab's, because a search lists every source at once.
   */
  sourceById: ReadonlyMap<string, SkillSource>
  readyScan: (sourceId: string) => ScanResult | null
  report: SourceReport | null
  setReport: (report: SourceReport | null) => void
  /** The action running now, by the key it was started with. */
  busy: string | null
  /** Runs one action and reports it on its source. Says whether it worked. */
  act: (sourceId: string, busyKey: string | null, action: () => Promise<SourceActionResult>) => Promise<boolean>
  /** Asks, takes something away on a yes, and says that it is gone. A failure stays in the question, with Try again. */
  remove: (
    sourceId: string,
    question: Pick<ConfirmedAct, 'title' | 'body' | 'failed'>,
    action: () => Promise<SourceActionResult>,
  ) => Promise<boolean>
  sync: SourceSync
  landingNotice: string | null
  dismissLandingNotice: () => void
}

export function useSourceCatalogue(
  page: SourceCatalogueProps,
  view: {
    kind: CatalogueKind
    installedCount: number | null
    counts: Readonly<Record<string, CatalogueCount>>
    updateCounts?: Readonly<Record<string, number>>
    /** Whether a scan holds the item a deep link names. */
    has: (scan: ScanResult, itemId: string) => boolean
    onOpen: (sourceId: string, itemId: string) => void
  },
): SourceCatalogue {
  const { sources, landing, onLanded, onSelectTab, workspaceRoot } = page
  const { has, onOpen } = view
  const noun = NOUN[view.kind]
  const [report, setReport] = useState<SourceReport | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // A deep link that could not be honoured in full, said once where the
  // person landed instead.
  const [landingNotice, setLandingNotice] = useState<string | null>(null)

  const tabs = deriveCatalogueTabs({ ...view, sources: sources.sources })
  const tabId = resolveCatalogueTab(tabs, page.activeTabId)
  const activeSource = tabs.find((tab) => tab.id === tabId)?.source ?? null
  const sourceById = useMemo(() => new Map(sources.sources.map((source) => [source.id, source])), [sources.sources])
  const readyScan = useCallback(
    (sourceId: string): ScanResult | null => {
      const load = sources.scans[sourceId]
      return load?.status === 'ready' ? load.scan : null
    },
    [sources.scans],
  )

  // The tab being looked at is the one whose source is read. A repository that
  // has never been scanned is a network read, so it waits for this rather than
  // firing on mount for every source in the list (useSkillSources).
  const ensureScan = sources.ensureScan
  useEffect(() => {
    if (activeSource) ensureScan(activeSource.id)
  }, [activeSource, ensureScan])

  // A deep link's item: opened the moment its source's scan is in hand, which
  // may be now, or after the read the tab selection just started. What cannot
  // be opened is said under the head, and the person stays on the source's tab
  // (or the view) rather than a blank (catalogueLanding.ts).
  useEffect(() => {
    if (!landing) return
    const outcome = resolveCatalogueLanding({
      landing,
      sourcesLoad: sources.sourcesLoad,
      sources: sources.sources,
      scans: sources.scans,
      noun,
      has,
    })
    if (outcome.status === 'waiting') return
    if (outcome.status === 'landed') {
      if (outcome.source.id !== tabId) onSelectTab(outcome.source.id)
      if (outcome.itemId) onOpen(outcome.source.id, outcome.itemId)
      // A link that landed retires the notice an earlier one left: it named
      // what could not be opened THEN, and standing over what just opened it
      // would read as a warning about this one (review, 2026-09-10).
      setLandingNotice(null)
    } else {
      setLandingNotice(outcome.notice)
    }
    onLanded?.()
  }, [landing, onLanded, onSelectTab, onOpen, has, noun, sources.scans, sources.sources, sources.sourcesLoad, tabId])

  // One Sync for the head's button and the status line's Try again.
  const sync = useSourceSync({
    workspaceRoot,
    onSynced: (source, result) => {
      sources.applySync(source, result.scan)
      sources.refreshInstalled()
      setReport({
        sourceId: source.id,
        tone: result.failures.length > 0 ? 'warn' : 'info',
        text: summarizeSyncRun(result),
      })
    },
    onSyncFailed: (source, text) => setReport({ sourceId: source.id, tone: 'error', text }),
  })

  const refreshInstalled = sources.refreshInstalled
  const act = useCallback<SourceCatalogue['act']>(
    async (sourceId, busyKey, action) => {
      setBusy(busyKey)
      setReport(null)
      const pressed = { sourceId, key: busyKey, again: () => void act(sourceId, busyKey, action) }
      try {
        const result = await action()
        setReport(
          result.ok
            ? { sourceId, tone: result.tone ?? 'info', text: result.text }
            : {
                ...pressed,
                tone: 'error',
                text: (result.say ?? String)(plainReason(extensionsFailed.couldNotReadSource, result.message)),
              },
        )
        return result.ok
      } catch (error) {
        setReport({ ...pressed, tone: 'error', text: plainReason(extensionsFailed.couldNotReadSource, error) })
        return false
      } finally {
        setBusy(null)
        refreshInstalled()
      }
    },
    [refreshInstalled],
  )

  const remove = useCallback<SourceCatalogue['remove']>(
    (sourceId, question, action) =>
      confirmAction({
        ...question,
        confirmLabel: words.remove,
        pendingLabel: words.removing,
        act: async () => {
          try {
            const result = await action()
            if (result.ok) setReport({ sourceId, tone: result.tone ?? 'info', text: result.text })
            return result
          } finally {
            refreshInstalled()
          }
        },
      }),
    [refreshInstalled],
  )

  return {
    page,
    noun,
    tabs,
    tabId,
    activeSource,
    activeScan: activeSource ? sources.scans[activeSource.id] : undefined,
    scan: activeSource ? readyScan(activeSource.id) : null,
    // A query reads every source at once (catalogueSearch.ts); an empty box is
    // the tab.
    searching: isCrossSourceQuery(page.query),
    sourceById,
    readyScan,
    report,
    setReport,
    busy,
    act,
    remove,
    sync,
    landingNotice,
    dismissLandingNotice: () => setLandingNotice(null),
  }
}

/** Tells the view that a failure is drawn beside the control that was pressed (+1), or no longer is (-1). */
const DrawnBesideContext = createContext<(change: 1 | -1) => void>(() => undefined)

export function SourceCatalogueView<T>({
  catalogue,
  title,
  crossSearch,
  sections,
  statusScan,
  tokenConfigured,
  installed,
  installedStateLine,
  ownBody,
  notices,
  tabAfterRemove,
  onLeaveTab,
  renderRow,
  rowKey,
  detail,
}: {
  catalogue: SourceCatalogue
  /** The view's name: "Plugins", "Skills". */
  title: string
  /** What the query found across every source, or null when there is no query. */
  crossSearch: CrossSourceSearch<T> | null
  /** The open tab's groups. */
  sections: readonly CatalogueSection<T>[]
  /** What of the open tab's scan the status line speaks about. */
  statusScan: SourceStatusInput['scan']
  tokenConfigured: boolean | null
  /** What the Installed tab holds. */
  installed: React.ReactNode
  installedStateLine?: string
  /** Stands in for the open tab's own loading and error states. */
  ownBody?: React.ReactNode
  notices?: React.ReactNode
  /** Where removing the open source leaves the person. */
  tabAfterRemove: string
  /** A tab was picked: whatever a row opened belongs to the one before. */
  onLeaveTab: () => void
  renderRow: (item: T) => React.ReactNode
  rowKey: (item: T) => string
  detail: React.ReactNode
}): JSX.Element {
  const { page, tabId, activeSource, activeScan, searching, report, setReport, sync } = catalogue
  const { sources, onSelectTab } = page
  const policy = useSkillSourcesPolicy()
  const refused = !searching && activeSource !== null && policy.refuses(activeSource.id)
  // The control that failed may be gone, such as a plugin's dialog that was
  // closed while it installed. The list says it then.
  const [drawnBeside, setDrawnBeside] = useState(0)
  const countDrawn = useCallback((change: 1 | -1) => setDrawnBeside((count) => count + change), [])

  // A report belongs to the source it happened on, or to none for a removal on
  // the Installed tab. Under a search the rows of every source are on screen,
  // so every source's report is too.
  const shown = report && (searching || report.sourceId === (activeSource?.id ?? NO_SOURCE)) ? report : null
  const status = sourceStatus({
    outcome: shown && shown.tone !== 'error' ? { text: shown.text, tone: shown.tone } : null,
    scan: searching ? null : statusScan,
    tokenConfigured,
    transport: sources.transport,
    gitInstalled: sources.gitInstalled,
  })
  const unreadLine = crossSearch ? unreadSourcesLine(crossSearch.unread) : null

  const head = crossSearch ? (
    <CatalogueHead name={words.allSources} stateLine={crossSourceStateLine(crossSearch)} />
  ) : tabId === INSTALLED_TAB_ID ? (
    <CatalogueHead name={words.installed} stateLine={installedStateLine} />
  ) : activeSource ? (
    <CatalogueHead
      monogram={<SourceAvatar source={activeSource} monogram={catalogueMonogram(activeSource)} />}
      name={catalogueTabLabel(activeSource)}
      // Where it comes from, and nothing else: the repository, or the folder
      // on this machine. What it holds is on the tab and the section headings;
      // what happened to it last is a notice below.
      stateLine={activeSource.path || sourceDisplayName(activeSource)}
      actions={
        <SourceTabActions
          source={activeSource}
          sync={sync}
          // The manual update check reports where a sync does: one place the
          // source says what just happened to it.
          onCheckReport={(source, text) => setReport({ sourceId: source.id, tone: 'info', text })}
          onFailed={(source, text) => setReport({ sourceId: source.id, tone: 'error', text })}
          onRemoved={() => {
            sources.refreshSources()
            onSelectTab(tabAfterRemove)
          }}
        />
      }
    />
  ) : null

  const body = ((): React.ReactNode => {
    if (sources.sourcesLoad.status === 'error') {
      return (
        <InlineNotice
          tone="error"
          title={words.couldntReadYourSources}
          hint={words.nothingChanged}
          detail={sources.sourcesLoad.message}
          action={<GhostButton onClick={sources.refreshSources}>{words.tryAgain}</GhostButton>}
        />
      )
    }
    // Under a search the sections ARE the body, whatever tab is selected; the
    // only state that is not a list is the source list itself still loading.
    if (searching) {
      return sources.sourcesLoad.status === 'loading' ? <CatalogueLoadingLine label={words.loadingSources} /> : null
    }
    if (tabId === INSTALLED_TAB_ID) {
      return (
        <div className="space-y-6">
          {installed}
          {/* Where somebody stands when they have run out of things to
              install: under what they have, the places to get more. */}
          <RecommendedSources existingSources={sources.sources} onAdded={page.onSourceAdded} />
        </div>
      )
    }
    if (!activeSource) return <CatalogueLoadingLine label={words.loadingSources} />
    if (ownBody !== undefined) return ownBody
    if (refused) return null
    const label = catalogueTabLabel(activeSource)
    if (!activeScan || activeScan.status === 'loading') return <CatalogueLoadingLine label={words.reading(label)} />
    if (activeScan.status === 'error') {
      return (
        <InlineNotice
          tone="error"
          title={words.couldntRead(label)}
          hint={words.cantBeListed(title.toLowerCase())}
          detail={activeScan.message}
          action={<GhostButton onClick={() => sources.refreshScan(activeSource.id)}>{words.tryAgain}</GhostButton>}
        />
      )
    }
    return null
  })()

  return (
    <DrawnBesideContext.Provider value={countDrawn}>
      <CatalogueSurface<T>
        title={title}
        tabs={catalogue.tabs}
        activeTabId={tabId}
        onSelectTab={(next) => {
          onLeaveTab()
          onSelectTab(next)
        }}
        query={page.query}
        onQueryChange={page.onQueryChange}
        add={page.add}
        head={head}
        notices={
          <>
            {catalogue.landingNotice ? (
              <InlineNotice
                tone="warn"
                action={<GhostButton onClick={catalogue.dismissLandingNotice}>{words.dismiss}</GhostButton>}
              >
                {catalogue.landingNotice}
              </InlineNotice>
            ) : null}
            {shown?.tone === 'error' && drawnBeside === 0 ? (
              <InlineNotice
                tone="error"
                title={words.thatDidNotComplete}
                hint={shown.text}
                action={
                  shown.again ? (
                    <RetryButton onClick={shown.again} />
                  ) : (
                    <GhostButton onClick={() => setReport(null)}>{words.dismiss}</GhostButton>
                  )
                }
              />
            ) : null}
            {/* What the last action on this source did, and whether its listing
              is short of the repository: one line under the head. */}
            <SourceStatusLine
              status={status}
              syncing={activeSource !== null && sync.syncingId === activeSource.id}
              onRetry={() => {
                if (activeSource) void sync.run(activeSource)
              }}
              onOpenGitHubSettings={openGitHubSettings}
            />
            {/* A search that did not cover every source says which it left out
              and why, rather than reading as a complete answer. */}
            {unreadLine ? <InlineNotice tone="warn">{unreadLine}</InlineNotice> : null}
            {refused && policy.words ? <InlineNotice tone="warn">{policy.words}</InlineNotice> : null}
            {page.addNotice ? (
              <InlineNotice
                tone="error"
                title={words.thatSourceWasNotAdded}
                hint={page.addNotice}
                action={<GhostButton onClick={page.onDismissAddNotice}>{words.dismiss}</GhostButton>}
              />
            ) : null}
            {notices}
          </>
        }
        body={body}
        sections={
          crossSearch
            ? crossSearch.sections.map(({ source, ...section }) => ({
                ...section,
                leading: source ? (
                  <SourceAvatar source={source} monogram={catalogueMonogram(source)} size={SECTION_AVATAR_SIZE} />
                ) : undefined,
              }))
            : sections
        }
        renderRow={renderRow}
        rowKey={rowKey}
        noun={catalogue.noun}
        detail={detail}
      />
    </DrawnBesideContext.Provider>
  )
}

/** Why the control above it did not do what was asked, with Try again. Null when the last failure was another control's. */
export function PressedFailure({
  report,
  sourceId,
  pressed,
  className,
}: {
  report: SourceReport | null
  sourceId: string
  /** The key that the control started its action with. */
  pressed: string
  className?: string
}): JSX.Element | null {
  const mine = report?.tone === 'error' && report.sourceId === sourceId && report.key === pressed
  const countDrawn = useContext(DrawnBesideContext)
  useLayoutEffect(() => {
    if (!mine) return
    countDrawn(1)
    return () => countDrawn(-1)
  }, [mine, countDrawn])
  if (!mine) return null
  return (
    <MenuNotice onRetry={report.again} className={className}>
      {report.text}
    </MenuNotice>
  )
}

export function CatalogueLoadingLine({ label }: { label: string }): JSX.Element {
  return <SkeletonRows label={label} count={6} twoLine leading className="-mx-4" />
}
