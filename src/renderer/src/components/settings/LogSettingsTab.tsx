import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'

import type { AppNotification } from '../../../../shared/workspace'
import { useNotificationStore } from '../../store/notificationStore'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { getRendererHost, selectModuleEnabled } from '../../modules'
import { clientSupports } from '../../clientCapabilities'
import { clockFormatter, formatTimeOfDay } from '../../utils/clockFormat'
import { copyToClipboardWithToast } from '../../utils/copyToClipboardWithToast'
import {
  filterLogEntries,
  logCopyAllText,
  logCounts,
  logEntryCopyText,
  logEntryWhere,
  logLevelName,
  logSourceName,
  onLogEntryRequested,
  takeRequestedLogEntry,
  type LogFilter,
} from '../../utils/logEntries'
import { resolveNotificationActions, type ResolvedNotificationAction } from '../../utils/notificationActions'
import { confirmAction } from '../actions/confirmAction'
import { useAction } from '../actions/useAction'
import {
  CopyGlyphButton,
  EmptyState,
  GhostButton,
  OverflowMenu,
  RowButton,
  SegmentedControl,
  type OverflowMenuItem,
} from '../ui'
import { Disclosure } from '../ui/Disclosure'
import { SettingCard, SettingsSectionTitle } from './SettingsAtoms'
import { settingsPagePartId } from './settingsSections'
import { copy } from '../../../../shared/copy'

// Settings ▸ Advanced ▸ Log: what went wrong, newest first. It was a page of
// its own until Settings was regrouped (owner, 2026-12-13), and an old link to
// the Log page lands on this part of Advanced. It replaced the bell (owner,
// 2026-11-30): the errors and warnings the window keeps are listed here, a
// failure says so in a toast with Open the log, and the bell and its badge are
// gone. The page reads the same entries the bell did (store/notificationStore),
// so nothing that was filed before the change is lost.
//
// Each row is the time, the level as a word in its tone, the part of the app it
// came from, and what happened, with the chat it happened in under it. Clicking
// a row opens it: the details, Copy, and whatever the entry can open (its chat,
// an extension's page, Copy message for a first message that never reached its
// agent). The newest row starts open, and arriving from a toast's Open the log
// opens the failure that sent you instead.

// The level's word in its tone: the word carries it, the colour repeats it.
function levelInk(level: AppNotification['level']): string {
  if (level === 'error') return 'text-[color:var(--tone-error)]'
  if (level === 'warning') return 'text-[color:var(--tone-warn)]'
  return 'text-[color:var(--text-muted)]'
}

function isToday(date: Date, now: Date): boolean {
  return (
    date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
  )
}

/** "14:02" today, "3 Dec 14:02" before. */
export function logTimeLabel(timestamp: string, now: Date = new Date()): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const time = formatTimeOfDay(date, { hour: '2-digit', minute: '2-digit' })
  if (isToday(date, now)) return time
  return `${clockFormatter({ day: 'numeric', month: 'short' }).format(date)} ${time}`
}

/**
 * The actions a log row offers beyond Copy, resolved as the bell resolved them:
 * an owning module's provider first, else Open the chat while the chat exists.
 * Opening a chat leaves Settings for it.
 */
function useLogEntryActions(onLeave: () => void): (entry: AppNotification) => ResolvedNotificationAction[] {
  const moduleEnablement = useWorkspaceStore((s) => s.appSettings.modules)
  const setActiveWorkspace = useWorkspaceStore((s) => s.setActiveWorkspace)
  const workspaces = useWorkspaceStore((s) => s.workspaces)
  return useCallback(
    (entry: AppNotification) =>
      resolveNotificationActions({
        notification: entry,
        providers: getRendererHost().getNotificationActionProviders((moduleId) =>
          selectModuleEnabled(moduleEnablement, moduleId),
        ),
        revealWorkspace: (id) => {
          setActiveWorkspace(id)
          onLeave()
        },
        workspaceExists: (id) => workspaces.some((workspace) => workspace.id === id),
        openModuleSurface: (moduleId, target) => getRendererHost().moduleSurfaceTargetOpener(moduleId, target),
      }),
    [moduleEnablement, setActiveWorkspace, workspaces, onLeave],
  )
}

export function LogSection({ onLeave }: { onLeave: () => void }): JSX.Element {
  const entries = useNotificationStore((s) => s.notifications)
  const clearAll = useNotificationStore((s) => s.clearAll)
  const resolveActions = useLogEntryActions(onLeave)
  const { run } = useAction()
  // A toast's Open the log names the failure that sent the person here. The
  // page opens on it, and a press while the page is already up moves it there.
  const [requested, setRequested] = useState(() => ({ id: takeRequestedLogEntry(), visit: 0 }))
  useEffect(
    () =>
      onLogEntryRequested(() => {
        const id = takeRequestedLogEntry()
        if (id) setRequested((current) => ({ id, visit: current.visit + 1 }))
      }),
    [],
  )
  return (
    // A new request starts the view over, so the row it names is the open one
    // and the filter shows it.
    <LogSettingsView
      key={requested.visit}
      initialOpenId={requested.id ?? undefined}
      entries={entries}
      onClear={() =>
        void confirmAction({
          title: copy.settings.logSettingsTab.clearTitle,
          body: copy.settings.logSettingsTab.clearBody(entries.length),
          confirmLabel: copy.settings.logSettingsTab.clearConfirm,
          pendingLabel: copy.settings.logSettingsTab.clearing,
          failed: copy.settings.logSettingsTab.couldNotClear,
          act: async () => clearAll(),
        })
      }
      // The log folder is on the machine the desktop app runs on; a browser
      // tab has none to open, and a button that refuses is worse than none.
      onOpenLogFolder={
        clientSupports('reveal-in-folder')
          ? () =>
              void run({
                key: 'folder',
                failed: copy.settings.logSettingsTab.couldNotOpenLogFolder,
                act: () => window.api.openDiagnosticsLogsFolder(),
              })
          : undefined
      }
      resolveActions={resolveActions}
    />
  )
}

/** The page itself, with its data and verbs passed in, so a test can render it whole. */
export function LogSettingsView({
  entries,
  initialOpenId,
  onClear,
  onOpenLogFolder,
  resolveActions,
  now,
}: {
  entries: readonly AppNotification[]
  /** The row to open first; the newest when absent or gone. */
  initialOpenId?: string
  onClear: () => void
  onOpenLogFolder?: () => void
  resolveActions: (entry: AppNotification) => ResolvedNotificationAction[]
  now?: Date
}): JSX.Element {
  const [filter, setFilter] = useState<LogFilter>('all')
  // Null means "the newest", so the first row is open on arrival and stays
  // the open one as a newer failure lands on top; a row the person opened or
  // closed is theirs to keep.
  const [openId, setOpenId] = useState<string | null | undefined>(() =>
    initialOpenId && entries.some((entry) => entry.id === initialOpenId) ? initialOpenId : undefined,
  )
  const counts = useMemo(() => logCounts(entries), [entries])
  const shown = useMemo(() => filterLogEntries(entries, filter), [entries, filter])
  const effectiveOpenId = openId === undefined ? (shown[0]?.id ?? null) : openId
  const words = copy.settings.logSettingsTab

  const menuItems: OverflowMenuItem[] = [
    ...(onOpenLogFolder ? [{ id: 'open-folder', label: words.openLogFolder, onSelect: onOpenLogFolder }] : []),
    ...(entries.length > 0 ? [{ id: 'clear', label: words.clear, onSelect: onClear, destructive: true }] : []),
  ]

  return (
    <section id={settingsPagePartId('log')} aria-labelledby="settings-log-title" className="space-y-3">
      <SettingsSectionTitle
        id="settings-log-title"
        action={
          shown.length > 0 || menuItems.length > 0 ? (
            <span className="flex items-center gap-1.5">
              {shown.length > 0 ? (
                <CopyGlyphButton size="sm" label={words.copyAll} text={() => logCopyAllText(shown)} />
              ) : null}
              {menuItems.length > 0 ? (
                <OverflowMenu ariaLabel={words.moreLogActions} triggerTooltip={words.more} items={menuItems} />
              ) : null}
            </span>
          ) : undefined
        }
      >
        {words.log}
      </SettingsSectionTitle>
      {entries.length === 0 ? (
        <EmptyState density="list" title={words.nothingHasGoneWrong} />
      ) : (
        <>
          <SegmentedControl<LogFilter>
            ariaLabel={words.show}
            size="sm"
            value={filter}
            onChange={setFilter}
            items={[
              { value: 'all', label: words.allCount(counts.all) },
              { value: 'error', label: words.errorsCount(counts.error) },
              { value: 'warning', label: words.warningsCount(counts.warning) },
            ]}
          />
          {shown.length === 0 ? (
            <EmptyState density="list" title={filter === 'error' ? words.noErrors : words.noWarnings} />
          ) : (
            <SettingCard as="ul" ariaLabel={words.log}>
              {shown.map((entry) => (
                <LogRow
                  key={entry.id}
                  entry={entry}
                  open={entry.id === effectiveOpenId}
                  onToggle={() => setOpenId(entry.id === effectiveOpenId ? null : entry.id)}
                  resolveActions={resolveActions}
                  reveal={entry.id === initialOpenId}
                  now={now}
                />
              ))}
            </SettingCard>
          )}
        </>
      )}
    </section>
  )
}

function LogRow({
  entry,
  open,
  onToggle,
  resolveActions,
  reveal,
  now,
}: {
  entry: AppNotification
  open: boolean
  onToggle: () => void
  resolveActions: (entry: AppNotification) => ResolvedNotificationAction[]
  /** The row a toast's Open the log named: brought into view as the page shows it. */
  reveal: boolean
  now?: Date
}): JSX.Element {
  const where = logEntryWhere(entry)
  const detailsId = `log-entry-${entry.id}`
  const rowRef = useRef<HTMLLIElement>(null)
  // As the row mounts: a request remounts the page (its `key`), so a press
  // while the log is scrolled elsewhere brings the row back too. `reveal` holds
  // still for the life of the page, so this runs once.
  useEffect(() => {
    if (reveal) rowRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [reveal])
  return (
    <li ref={rowRef} data-log-entry={entry.id} data-open={open ? 'true' : undefined}>
      <RowButton density="bleed" aria-expanded={open} aria-controls={open ? detailsId : undefined} onClick={onToggle}>
        <span className="grid w-full grid-cols-[5.5rem_4.5rem_6rem_minmax(0,1fr)] items-baseline gap-3 px-2 py-1">
          <span className="font-mono text-micro tabular-nums text-[color:var(--text-subtle)]">
            {logTimeLabel(entry.timestamp, now)}
          </span>
          <span className={`text-micro font-semibold ${levelInk(entry.level)}`}>{logLevelName(entry.level)}</span>
          <span className="truncate text-micro text-[color:var(--text-muted)]">{logSourceName(entry)}</span>
          <span className="min-w-0">
            <span className="block text-body text-[color:var(--text-strong)]">{entry.title}</span>
            {entry.message ? (
              <span className="mt-0.5 block text-meta leading-5 text-[color:var(--text-muted)]">{entry.message}</span>
            ) : null}
            {where ? <span className="mt-0.5 block text-micro text-[color:var(--text-subtle)]">{where}</span> : null}
          </span>
        </span>
      </RowButton>
      <Disclosure open={open} id={detailsId}>
        <LogRowDetails entry={entry} actions={resolveActions(entry)} />
      </Disclosure>
    </li>
  )
}

function LogRowDetails({
  entry,
  actions,
}: {
  entry: AppNotification
  actions: ResolvedNotificationAction[]
}): JSX.Element {
  return (
    // Indented to the message column, so what opens reads as part of the row.
    <div className="pb-3 pl-[calc(16rem+2.25rem+1rem)] pr-4">
      {entry.details ? (
        <pre className="mb-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-[color:var(--border-subtle)] bg-[color:var(--bg-well)] px-2.5 py-2 font-mono text-micro leading-snug text-[color:var(--text-default)]">
          {entry.details}
        </pre>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        <GhostButton size="xs" onClick={() => void copyToClipboardWithToast(() => logEntryCopyText(entry))}>
          {copy.settings.logSettingsTab.copy}
        </GhostButton>
        {actions.map((action) => (
          <GhostButton key={action.id} size="xs" onClick={() => void action.run()}>
            {action.label}
          </GhostButton>
        ))}
      </div>
    </div>
  )
}
