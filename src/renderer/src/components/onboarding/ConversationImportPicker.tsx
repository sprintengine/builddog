import { useCallback, useEffect, useState } from 'react'

import type { ConversationImportFolder } from '../../../../shared/electron-api'
import type { ConversationImportScan } from './useConversationImportScan'
import { showToast } from '../../store/toastStore'
import { windowChatStores } from '../../studio/chatStores'
import { formatRelativeMsAgo } from '../../utils/relativeTime'
import { ChevronDownIcon } from '../AppIcons'
import { CardButton, Checkbox, IconButton, LinkButton, RowButton, Spinner, Tooltip } from '../ui'
import {
  DEFAULT_IMPORT_RANGE,
  IMPORT_RANGES,
  IMPORT_SOURCE_LABEL,
  defaultImportSelection,
  describeImportResult,
  describeTotals,
  folderCheckState,
  formatImportSize,
  importableSessions,
  rangeSelection,
  sameSelection,
  selectionTotals,
  sessionKey,
  withFolder,
  type ImportRange,
} from './conversationImport'
import { copy } from '../../../../shared/copy'

// The conversations that a person had with their agents outside BuildDog, to
// bring in as chats. It offers the last day, the last week and the last 30
// days, each with how many conversations it holds and how big they are, and
// opens to choose them by hand, folder by folder. First-run setup's chats
// step, the first-run card and the dialog in Settings all show this, and
// differ only in the frame around it.

const words = copy.onboarding.conversationImportPicker

const RANGE_TITLE: Record<ImportRange, string> = {
  day: words.theLastDay,
  week: words.theLastWeek,
  month: words.theLastThirtyDays,
}

/** The ticked sessions, starting from the default range, and the import that brings them in. */
export function useConversationImportSelection(folders: readonly ConversationImportFolder[]) {
  const [selected, setSelected] = useState<Set<string>>(() => defaultImportSelection(folders, Date.now()))
  const [importing, setImporting] = useState(false)
  // The folders arrive after the first render; the default range is ticked then.
  useEffect(() => setSelected(defaultImportSelection(folders, Date.now())), [folders])
  const runImport = useCallback(async (): Promise<boolean> => {
    setImporting(true)
    try {
      const result = await importSelected(folders, selected)
      if (!result) return false
      showToast(describeImportResult(result))
      return result.ok && result.imported.length > 0
    } catch (error) {
      showToast({
        tone: 'error',
        title: words.couldnTImport(error instanceof Error ? error.message : String(error)),
      })
      return false
    } finally {
      setImporting(false)
    }
  }, [folders, selected])
  return { selected, setSelected, importing, runImport }
}

/**
 * Bring in the ticked sessions as chats. Null when none is ticked. Throws
 * when this window reaches no BuildDog.
 */
export async function importSelected(folders: readonly ConversationImportFolder[], selected: ReadonlySet<string>) {
  const sessions = folders
    .flatMap((folder) => folder.sessions)
    .filter((session) => selected.has(sessionKey(session)))
    .map(({ source, sessionId }) => ({ source, sessionId }))
  if (sessions.length === 0) return null
  const stores = windowChatStores()
  if (!stores) throw new Error(words.thisWindowCantReachBuildDog)
  return stores.importConversations({ sessions })
}

export function ConversationImportPicker({
  scan,
  selected,
  onSelectedChange,
  disabled,
}: {
  scan: ConversationImportScan
  selected: ReadonlySet<string>
  onSelectedChange: (next: Set<string>) => void
  disabled?: boolean
}) {
  const [picked, setPicked] = useState<ImportRange | null>(null)
  const [byHand, setByHand] = useState(false)
  if (scan.status === 'loading')
    return (
      <div className="flex items-center gap-2 py-6 text-meta text-[color:var(--text-muted)]">
        <Spinner className="icon-sm shrink-0" />
        {words.lookingForSavedSessions}
      </div>
    )
  if (scan.status === 'error')
    return (
      <p className="py-6 text-meta text-[color:var(--text-muted)]">
        {words.couldnTReadSavedSessions}
        {scan.message}
      </p>
    )
  if (scan.folders.every((folder) => importableSessions(folder).length === 0))
    return <p className="py-6 text-meta text-[color:var(--text-muted)]">{words.noConversationsToImport}</p>
  const now = Date.now()
  const folders = scan.folders
  const all = folders.flatMap((folder) => folder.sessions)
  const ranges = IMPORT_RANGES.map((range) => ({ range, keys: rangeSelection(folders, range, now) }))
  // The range shown as picked is the one last pressed, or else the default,
  // for as long as the ticks are still exactly its conversations.
  const shown =
    [picked, DEFAULT_IMPORT_RANGE, ...IMPORT_RANGES].find(
      (range) => range && sameSelection(ranges.find((entry) => entry.range === range)!.keys, selected),
    ) ?? null
  const totals = selectionTotals(all, selected)
  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label={words.howFarBack} className="grid grid-cols-3 gap-2">
        {ranges.map(({ range, keys }) => (
          <CardButton
            key={range}
            variant="bordered"
            selected={shown === range}
            role="radio"
            aria-checked={shown === range}
            aria-pressed={undefined}
            disabled={disabled}
            className="gap-0.5 px-3 py-2.5"
            onClick={() => {
              setPicked(range)
              onSelectedChange(new Set(keys))
            }}
          >
            <span className="font-semibold text-[color:var(--text-strong)]">{RANGE_TITLE[range]}</span>
            <span className="text-meta text-[color:var(--text-muted)]">
              {describeTotals(selectionTotals(all, keys))}
            </span>
          </CardButton>
        ))}
      </div>
      <div className="overflow-hidden rounded-md border border-[color:var(--border-default)]">
        <RowButton
          density="bleed"
          aria-expanded={byHand}
          className="flex min-h-control-md w-full items-center gap-2 px-3"
          onClick={() => setByHand(!byHand)}
        >
          <span className="flex-1 text-left font-semibold text-[color:var(--text-strong)]">
            {words.chooseThemYourself}
          </span>
          <Chevron open={byHand} />
        </RowButton>
        {byHand ? (
          <FolderList folders={folders} selected={selected} onSelectedChange={onSelectedChange} disabled={disabled} />
        ) : null}
      </div>
      <div className="flex items-baseline gap-4">
        <p className="text-meta text-[color:var(--text-muted)]">{describeTotals(totals)}</p>
        {totals.count > 0 ? (
          <LinkButton
            ink="quiet"
            underline="never"
            className="ml-auto"
            disabled={disabled}
            onClick={() => onSelectedChange(new Set())}
          >
            {words.bringNone}
          </LinkButton>
        ) : null}
      </div>
    </div>
  )
}

function Chevron({ open }: { open: boolean }) {
  return (
    <ChevronDownIcon
      className={`size-icon-xs shrink-0 transition-transform duration-[var(--motion-fast)] ease-[var(--motion-ease)] motion-reduce:transition-none ${
        open ? 'rotate-180' : ''
      }`}
    />
  )
}

/** The sessions by the folder each ran in, each folder ticked whole or opened to tick its sessions one by one. */
function FolderList({
  folders,
  selected,
  onSelectedChange,
  disabled,
}: {
  folders: readonly ConversationImportFolder[]
  selected: ReadonlySet<string>
  onSelectedChange: (next: Set<string>) => void
  disabled?: boolean
}) {
  const [openFolder, setOpenFolder] = useState<string | null>(null)
  const now = Date.now()
  return (
    <ul className="space-y-1 px-3 pb-2" aria-label={words.foldersWithSavedSessions}>
      {folders.map((folder) => {
        const offered = importableSessions(folder)
        const state = folderCheckState(folder, selected)
        const open = openFolder === folder.folderPath
        return (
          <li key={folder.folderPath}>
            <div className="flex min-h-control-sm items-center gap-2">
              <div className="min-w-0 flex-1">
                <Checkbox
                  checked={state === true}
                  indeterminate={state === 'mixed'}
                  disabled={disabled || offered.length === 0}
                  onChange={(next) => onSelectedChange(withFolder(selected, folder, next))}
                  size="body"
                  label={
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="truncate text-[color:var(--text-strong)]" title={folder.folderPath}>
                        {folder.name}
                      </span>
                      <span className="shrink-0 text-meta text-[color:var(--text-muted)]">
                        {offered.length === 0 ? words.allImported : describeTotals(selectionTotals(offered))}
                      </span>
                    </span>
                  }
                />
              </div>
              <span className="shrink-0 text-meta text-[color:var(--text-subtle)]">
                {formatRelativeMsAgo(folder.lastActiveAt, now)}
              </span>
              {/* A glyph of one width, not "Choose" / "Hide": two words of two
                  widths moved the timestamp beside them on every toggle. */}
              <Tooltip content={open ? words.hideSessions : words.chooseSessions}>
                <IconButton
                  size="xs"
                  aria-expanded={open}
                  aria-label={words.sessionsIn(open ? words.hide : words.choose, folder.name)}
                  onClick={() => setOpenFolder(open ? null : folder.folderPath)}
                >
                  <Chevron open={open} />
                </IconButton>
              </Tooltip>
            </div>
            {open ? (
              <ul className="mb-2 ml-6 space-y-0.5" aria-label={words.sessionsIn2(folder.name)}>
                {folder.sessions.map((session) => {
                  const key = sessionKey(session)
                  return (
                    <li key={key} className="flex min-h-control-xs items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <Checkbox
                          checked={session.imported || selected.has(key)}
                          disabled={disabled || session.imported}
                          onChange={(next) => {
                            const updated = new Set(selected)
                            if (next) updated.add(key)
                            else updated.delete(key)
                            onSelectedChange(updated)
                          }}
                          label={<span className="block truncate">{session.title}</span>}
                        />
                      </div>
                      <span className="shrink-0 text-micro text-[color:var(--text-subtle)]">
                        {session.imported
                          ? words.imported
                          : words.sourceAndWhen(
                              IMPORT_SOURCE_LABEL[session.source] ?? session.source,
                              formatRelativeMsAgo(session.updatedAt, now),
                            )}
                      </span>
                      {session.size !== undefined && !session.imported ? (
                        <span className="shrink-0 text-micro tabular-nums text-[color:var(--text-subtle)]">
                          {formatImportSize(session.size)}
                        </span>
                      ) : null}
                      {/* The folder row's toggle column, held empty, so a
                          session's last word ends where its folder's time does. */}
                      <span aria-hidden="true" className="w-[var(--hit-target-min)] shrink-0" />
                    </li>
                  )
                })}
              </ul>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}
