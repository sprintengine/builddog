// The tray tucked behind the composer's top edge: everything the chat has to
// say about the next message — what the agent is waiting on, what failed, what
// the cache will cost, what is queued — in a single surface tucked behind the
// composer. Active warnings and errors share a single warning area at the top
// of the tray, with a dropdown control to switch between them instead of
// stacking separate banners.
//
// The tray sits under the composer — the composer follows it in the DOM, so it
// paints over it without a z-index of its own — and runs its bottom
// edge behind the composer's top, so it reads as something that slid out from
// under the field rather than a card parked above it. It collapses away when
// no row has anything to say: every row renders nothing when idle, and an
// empty tray is not drawn. Its top corners are `radius.composer-companion`, so
// the tray reads as part of the composer's set rather than a ramp card above a
// 22px box; its bottom corners are hidden under the composer.
//
// It minimises to one line (owner, 2026-12-03): how many rows it holds and the
// most urgent of them, ended by the round minimise button pointing up. It never
// opens again by itself; a request the agent waits on (`pinned`) stays in full
// either way, since hiding a permission behind a line adds a click to every
// answer. Every row registers what it says, so the one line can say it.

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { CheckIcon, ChevronDownIcon } from '../../AppIcons'
import { CloseIconButton, GhostButton, LifecycleGlyph, MinimiseButton, RowButton } from '../../ui'
import { MarkdownAlertGlyph } from '../../ui/MarkdownAlertGlyph'
import { copy } from '../../../../../shared/copy'

export type ComposerTrayTone = 'warn' | 'error' | 'neutral'
export type ComposerTrayAlertTone = Exclude<ComposerTrayTone, 'neutral'>

export type TrayNoticeEntry = {
  id: string
  tone: ComposerTrayAlertTone
  glyph?: React.ReactNode
  actions?: React.ReactNode
  onDismiss?: () => void
  role?: string
  ariaLabel?: string
  summary?: string
  children: React.ReactNode
}

/** What a row says, for the minimised tray's one line. */
export type TrayRowSummary = { id: string; tone: ComposerTrayTone; summary: string }

type TrayNoticeStore = {
  upsert: (entry: TrayNoticeEntry) => void
  remove: (id: string) => void
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => readonly TrayNoticeEntry[]
  upsertRow: (row: TrayRowSummary) => void
  removeRow: (id: string) => void
  getRows: () => readonly TrayRowSummary[]
}

const ComposerTrayNoticeContext = createContext<TrayNoticeStore | null>(null)

function sameEntry(a: TrayNoticeEntry, b: TrayNoticeEntry): boolean {
  return (
    a.tone === b.tone &&
    Object.is(a.glyph, b.glyph) &&
    Object.is(a.actions, b.actions) &&
    Object.is(a.onDismiss, b.onDismiss) &&
    a.role === b.role &&
    a.ariaLabel === b.ariaLabel &&
    a.summary === b.summary &&
    Object.is(a.children, b.children)
  )
}

function createTrayNoticeStore(): TrayNoticeStore {
  const entries = new Map<string, TrayNoticeEntry>()
  const rows = new Map<string, TrayRowSummary>()
  const listeners = new Set<() => void>()
  let snapshot: readonly TrayNoticeEntry[] = []
  let rowSnapshot: readonly TrayRowSummary[] = []

  const emit = () => {
    snapshot = Array.from(entries.values())
    for (const listener of listeners) listener()
  }
  const emitRows = () => {
    rowSnapshot = Array.from(rows.values())
    for (const listener of listeners) listener()
  }

  return {
    upsert(entry) {
      const existing = entries.get(entry.id)
      if (existing && sameEntry(existing, entry)) return
      entries.set(entry.id, entry)
      emit()
    },
    remove(id) {
      if (!entries.has(id)) return
      entries.delete(id)
      emit()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot() {
      return snapshot
    },
    upsertRow(row) {
      const existing = rows.get(row.id)
      if (existing && existing.tone === row.tone && existing.summary === row.summary) return
      rows.set(row.id, row)
      emitRows()
    },
    removeRow(id) {
      if (!rows.delete(id)) return
      emitRows()
    },
    getRows() {
      return rowSnapshot
    },
  }
}

const TONE_RANK: Record<ComposerTrayTone, number> = { error: 0, warn: 1, neutral: 2 }

/** The row the minimised tray names: an error before a warning before the rest, else the first. */
export function mostUrgentTrayRow(rows: readonly TrayRowSummary[]): TrayRowSummary | null {
  let best: TrayRowSummary | null = null
  for (const row of rows) if (!best || TONE_RANK[row.tone] < TONE_RANK[best.tone]) best = row
  return best
}

/**
 * Orders active warnings/errors with errors first, preserving registration
 * order within each tone so the most urgent notice surfaces by default.
 */
export function orderTrayNotices<T extends { tone: ComposerTrayAlertTone }>(entries: readonly T[]): T[] {
  const errors: T[] = []
  const warnings: T[] = []
  for (const entry of entries) {
    if (entry.tone === 'error') errors.push(entry)
    else warnings.push(entry)
  }
  return [...errors, ...warnings]
}

/**
 * Picks which warning/error is shown in the single warning area:
 * - On initial mount (nothing seen yet), shows the first ordered notice (errors first).
 * - A newly arrived error always surfaces immediately.
 * - A newly arrived warning surfaces when no error is currently active.
 * - Otherwise the user's current choice stays active while still present.
 * - When the shown notice resolves or is dismissed, falls back to the first
 *   remaining notice.
 */
export function resolveActiveTrayNoticeId<T extends { id: string; tone: ComposerTrayAlertTone }>(
  ordered: readonly T[],
  selectedId: string | null,
  seenIds: ReadonlySet<string>,
): string | null {
  if (ordered.length === 0) return null
  const current = selectedId ? ordered.find((entry) => entry.id === selectedId) : undefined
  if (seenIds.size > 0) {
    const arrivedError = ordered.find((entry) => entry.tone === 'error' && !seenIds.has(entry.id))
    if (arrivedError) return arrivedError.id
    if (current?.tone !== 'error') {
      const arrivedWarning = ordered.find((entry) => entry.tone === 'warn' && !seenIds.has(entry.id))
      if (arrivedWarning) return arrivedWarning.id
    }
  }
  if (current) return current.id
  return ordered[0].id
}

function sameIdSet(a: ReadonlySet<string>, entries: readonly { id: string }[]): boolean {
  if (a.size !== entries.length) return false
  for (const entry of entries) {
    if (!a.has(entry.id)) return false
  }
  return true
}

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractPlainText).join('')
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children)
  }
  return ''
}

export function ComposerTray({
  children,
  pinned,
  minimise,
}: {
  children: React.ReactNode
  /** Shown in full even while the tray is minimised: what the agent is waiting on the person for. */
  pinned?: React.ReactNode
  /** Offered where the tray can shrink to one line; absent, it never does. */
  minimise?: { minimised: boolean; onChange: (minimised: boolean) => void }
}) {
  const store = useMemo(() => createTrayNoticeStore(), [])
  const minimised = minimise?.minimised === true
  return (
    <ComposerTrayNoticeContext.Provider value={store}>
      <div
        data-composer-tray=""
        data-tray-minimised={minimised ? '' : undefined}
        // The rows and the pinned requests sit in wrappers that take no box of
        // their own (`contents`); the hairline between rows, and hiding the
        // tray while neither holds one, are `.composer-tray`'s in index.css.
        className="composer-tray relative mx-3 -mb-2.5 overflow-hidden rounded-t-[var(--sem-radius-composer-companion)] border border-b-0 border-[color:var(--border-default)] bg-[color:var(--bg-surface)] pb-2.5"
      >
        {minimise ? <ComposerTrayMinimised store={store} minimise={minimise} /> : null}
        <div
          data-tray-rows=""
          // The first row leaves room for the minimise button over its end. The
          // room is the row's own padding, so the row's tint runs under the
          // button: on the warning area's wrapper it left an untinted block
          // there, and the button sat on a different colour from its row.
          className={
            minimised
              ? 'hidden'
              : `contents ${minimise ? '[&>[data-tray-tone]:first-child]:pr-8 [&>[data-tray-warning-area]:first-child>[data-tray-tone]]:pr-8' : ''}`
          }
        >
          <ComposerTrayNoticeSlot store={store} />
          {children}
        </div>
        {pinned ? (
          <div data-tray-pinned="" className="contents">
            {pinned}
          </div>
        ) : null}
      </div>
    </ComposerTrayNoticeContext.Provider>
  )
}

/**
 * The tray's minimise control while it is open, and its one line while it is
 * minimised: how many rows it holds and the most urgent of them, ended by the
 * same button pointing up. Nothing while no row has anything to say.
 */
const ComposerTrayMinimised = React.memo(function ComposerTrayMinimised({
  store,
  minimise,
}: {
  store: TrayNoticeStore
  minimise: { minimised: boolean; onChange: (minimised: boolean) => void }
}) {
  const rows = useSyncExternalStore(store.subscribe, store.getRows, store.getRows)
  const urgent = mostUrgentTrayRow(rows)
  if (!urgent) return null
  if (!minimise.minimised)
    return (
      <MinimiseButton
        data-tray-minimise=""
        label={copy.panels.agentChat.composerTray.minimise}
        onClick={() => minimise.onChange(true)}
        className="!absolute right-1 top-1"
      />
    )
  return (
    <div data-tray-minimised-line="">
      <ComposerTrayRowView
        tone={urgent.tone}
        role="status"
        actions={
          <MinimiseButton
            direction="up"
            label={copy.panels.agentChat.composerTray.show}
            onClick={() => minimise.onChange(false)}
          />
        }
      >
        <span className="block truncate">
          {rows.length > 1 ? (
            <>
              <span className="font-medium">{copy.panels.agentChat.composerTray.thingsNeedYou(rows.length)}</span>{' '}
            </>
          ) : null}
          {urgent.summary}
        </span>
      </ComposerTrayRowView>
    </div>
  )
})

// A faint wash of the tone, not a slab of it: the glyph carries the tone, and
// a row stays readable stacked beside rows of another.
const TINT: Record<ComposerTrayTone, string | undefined> = {
  // not-copy: A CSS value, which the browser reads and no person does.
  warn: 'color-mix(in srgb, var(--tone-warn) 7%, transparent)',
  // not-copy: A CSS colour value, which the browser reads and no person does.
  error: 'color-mix(in srgb, var(--tone-error) 7%, transparent)',
  neutral: undefined,
}

function toneGlyph(tone: ComposerTrayTone) {
  if (tone === 'neutral')
    return <MarkdownAlertGlyph kind="note" className="icon-sm shrink-0 text-[color:var(--text-subtle)]" />
  return <LifecycleGlyph state={tone === 'error' ? 'failed' : 'needs_input'} live={false} />
}

function ComposerTrayRowView({
  tone = 'neutral',
  glyph,
  actions,
  switcher,
  onDismiss,
  role,
  ariaLabel,
  children,
}: {
  tone?: ComposerTrayTone
  glyph?: React.ReactNode
  actions?: React.ReactNode
  switcher?: React.ReactNode
  onDismiss?: () => void
  role?: string
  ariaLabel?: string
  children: React.ReactNode
}) {
  return (
    <div
      role={role ?? (tone === 'error' ? 'alert' : 'status')}
      aria-label={ariaLabel}
      data-tray-tone={tone}
      className="flex items-start gap-2 py-1 pl-3 pr-1.5"
      style={{ backgroundColor: TINT[tone] }}
    >
      <span aria-hidden="true" className="flex h-6 shrink-0 items-center">
        {glyph ?? toneGlyph(tone)}
      </span>
      <div className="min-w-0 flex-1 py-0.5 text-body leading-5 text-[color:var(--text-strong)]">{children}</div>
      {actions || switcher || onDismiss ? (
        <div className="flex shrink-0 items-center gap-0.5">
          {actions}
          {switcher}
          {onDismiss ? (
            <CloseIconButton size="xs" aria-label={copy.panels.agentChat.composerTray.dismiss} onClick={onDismiss} />
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

const ComposerTrayNoticeSlot = React.memo(function ComposerTrayNoticeSlot({ store }: { store: TrayNoticeStore }) {
  const entries = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const ordered = useMemo(() => orderTrayNotices(entries), [entries])
  const [selection, setSelection] = useState<{
    selectedId: string | null
    seenIds: ReadonlySet<string>
  }>(() => ({ selectedId: null, seenIds: new Set() }))
  const [open, setOpen] = useState(false)
  const [focusOnOpen, setFocusOnOpen] = useState<'active' | 'first' | 'last' | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const optionRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const listId = useId()

  const activeId = resolveActiveTrayNoticeId(ordered, selection.selectedId, selection.seenIds)
  const activeIndex = activeId ? ordered.findIndex((entry) => entry.id === activeId) : -1
  const active = activeIndex >= 0 ? ordered[activeIndex] : null
  const hasMultiple = ordered.length > 1
  const dropdownOpen = open && hasMultiple

  useLayoutEffect(() => {
    if (selection.selectedId === activeId && sameIdSet(selection.seenIds, ordered)) return
    setSelection({
      selectedId: activeId,
      seenIds: new Set(ordered.map((entry) => entry.id)),
    })
  }, [activeId, ordered, selection.selectedId, selection.seenIds])

  useEffect(() => {
    if (open && !hasMultiple) setOpen(false)
  }, [open, hasMultiple])

  useEffect(() => {
    if (!dropdownOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [dropdownOpen])

  useEffect(() => {
    if (!dropdownOpen || !focusOnOpen) return
    const targetEntry =
      focusOnOpen === 'first' ? ordered[0] : focusOnOpen === 'last' ? ordered[ordered.length - 1] : active
    if (targetEntry) optionRefs.current.get(targetEntry.id)?.focus()
    setFocusOnOpen(null)
  }, [dropdownOpen, focusOnOpen, ordered, active])

  const selectNotice = useCallback((id: string) => {
    setSelection((current) => ({ ...current, selectedId: id }))
    setOpen(false)
    toggleRef.current?.focus()
  }, [])

  const onToggleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setFocusOnOpen('active')
        setOpen(true)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setFocusOnOpen('last')
        setOpen(true)
      } else if (event.key === 'Escape' && dropdownOpen) {
        event.preventDefault()
        setOpen(false)
      }
    },
    [dropdownOpen],
  )

  const onListKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        toggleRef.current?.focus()
        return
      }
      // not-copy: KeyboardEvent key values that code compares, which no person reads.
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || ordered.length === 0) return
      event.preventDefault()
      const focusedIndex = ordered.findIndex((entry) => optionRefs.current.get(entry.id) === document.activeElement)
      const base = focusedIndex >= 0 ? focusedIndex : Math.max(0, activeIndex)
      let nextIndex = base
      if (event.key === 'ArrowDown') nextIndex = (base + 1) % ordered.length
      else if (event.key === 'ArrowUp') nextIndex = (base - 1 + ordered.length) % ordered.length
      else if (event.key === 'Home') nextIndex = 0
      else if (event.key === 'End') nextIndex = ordered.length - 1
      optionRefs.current.get(ordered[nextIndex].id)?.focus()
    },
    [ordered, activeIndex],
  )

  if (!active) return null

  const switcher = hasMultiple ? (
    <GhostButton
      ref={toggleRef}
      size="xs"
      tone="subtle"
      aria-expanded={dropdownOpen}
      aria-haspopup="listbox"
      aria-controls={dropdownOpen ? listId : undefined}
      aria-label={copy.panels.agentChat.composerTray.switchNotice(activeIndex + 1, ordered.length)}
      data-tray-warning-switcher=""
      onClick={() => setOpen((current) => !current)}
      onKeyDown={onToggleKeyDown}
    >
      <span className="tabular-nums">
        {activeIndex + 1}/{ordered.length}
      </span>
      <ChevronDownIcon className={`icon-xs shrink-0 transition-transform ${dropdownOpen ? 'rotate-180' : ''}`} />
    </GhostButton>
  ) : undefined

  return (
    <div ref={containerRef} data-tray-warning-area="">
      <ComposerTrayRowView
        tone={active.tone}
        glyph={active.glyph}
        actions={active.actions}
        switcher={switcher}
        onDismiss={active.onDismiss}
        role={active.role}
        ariaLabel={active.ariaLabel}
      >
        {active.children}
      </ComposerTrayRowView>
      {dropdownOpen ? (
        <div
          id={listId}
          role="listbox"
          aria-label={copy.panels.agentChat.composerTray.activeNotices}
          className="max-h-48 overflow-y-auto bg-[color:var(--bg-surface)] py-1"
          onKeyDown={onListKeyDown}
        >
          {ordered.map((entry) => {
            const selected = entry.id === active.id
            return (
              <RowButton
                key={entry.id}
                ref={(node) => {
                  if (node) optionRefs.current.set(entry.id, node)
                  else optionRefs.current.delete(entry.id)
                }}
                density="bleed"
                role="option"
                aria-selected={selected}
                selected={selected}
                tabIndex={selected ? 0 : -1}
                data-tray-warning-option={entry.tone}
                onClick={() => selectNotice(entry.id)}
              >
                <span aria-hidden="true" className="flex h-5 shrink-0 items-center">
                  {entry.glyph ?? toneGlyph(entry.tone)}
                </span>
                <span className="min-w-0 flex-1 text-meta leading-5">
                  {entry.summary ?? extractPlainText(entry.children)}
                </span>
                <CheckIcon
                  className={`icon-xs shrink-0 text-[color:var(--text-subtle)] ${selected ? '' : 'invisible'}`}
                />
              </RowButton>
            )
          })}
        </div>
      ) : null}
    </div>
  )
})

/**
 * One notice in the tray: its glyph, its sentence (wrapping when long — the
 * sentence is the notice, never shortened), and its actions on the right,
 * with an optional × after them. Warning and error notices inside a
 * `ComposerTray` (other than `role="group"` message rows) share the tray's
 * single warning area instead of stacking as separate banners.
 */
export function ComposerTrayRow({
  tone = 'neutral',
  glyph,
  actions,
  onDismiss,
  role,
  ariaLabel,
  summary,
  children,
}: {
  tone?: ComposerTrayTone
  /** Replaces the tone's glyph; decorative, since the sentence names the state. */
  glyph?: React.ReactNode
  actions?: React.ReactNode
  onDismiss?: () => void
  /** Defaults to `alert` for an error and `status` otherwise. */
  role?: string
  ariaLabel?: string
  /** Plain-text label for the warning-area switcher when children include interactive controls. */
  summary?: string
  children: React.ReactNode
}) {
  const store = useContext(ComposerTrayNoticeContext)
  const id = useId()
  const alertTone: ComposerTrayAlertTone | null = store !== null && tone !== 'neutral' && role !== 'group' ? tone : null
  const said = summary ?? extractPlainText(children)

  // Every row says what it says, for the minimised tray's one line.
  useLayoutEffect(() => {
    store?.upsertRow({ id, tone, summary: said })
  }, [store, id, tone, said])
  useLayoutEffect(() => {
    if (!store) return
    return () => store.removeRow(id)
  }, [store, id])

  useLayoutEffect(() => {
    if (!alertTone || !store) return
    store.upsert({ id, tone: alertTone, glyph, actions, onDismiss, role, ariaLabel, summary, children })
  })

  useLayoutEffect(() => {
    if (!alertTone || !store) return
    return () => store.remove(id)
  }, [alertTone, store, id])

  if (alertTone) return null

  return (
    <ComposerTrayRowView
      tone={tone}
      glyph={glyph}
      actions={actions}
      onDismiss={onDismiss}
      role={role}
      ariaLabel={ariaLabel}
    >
      {children}
    </ComposerTrayRowView>
  )
}
