import { hostPlatform } from '../../clientCapabilities'
import { revealLabel } from '../../utils/revealLabel'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  DEFAULT_WORKTREE_POOL_SETTINGS,
  dependencyInstallSettingFor,
  WORKTREE_INSTALL_COMMAND_MAX,
  WORKTREE_POOL_DISK_LIMIT_CHOICES_GB,
  WORKTREE_POOL_IDLE_RETURN_CHOICES_MIN,
  WORKTREE_POOL_KEEP_IDLE_MAX,
  WORKTREE_POOL_MAX_SLOTS_CEILING,
  WORKTREE_POOL_MAX_SLOTS_MIN,
  type WorktreeDependencyInstallSetting,
  type WorktreeDependencyInstallView,
  type WorktreeInventory,
  type WorktreePoolActionInput,
  type WorktreePoolHeldAction,
  type WorktreePoolSettings,
} from '../../../../shared/ipc/worktree-pool'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { copyToClipboardWithToast } from '../../utils/copyToClipboardWithToast'
import { clipboardPath, samePath } from '../../utils/paths'
import { plainError, type PlainError } from '../../utils/plainError'
import { formatRelativeMsAgo } from '../../utils/relativeTime'
import { orThrow, reportDone, reportFailure } from '../../utils/reportFailure'
import { confirmAction } from '../actions/confirmAction'
import { UnreadableRow } from '../actions/StateRows'
import { useAction } from '../actions/useAction'
import {
  Badge,
  Checkbox,
  DefinitionList,
  EmptyState,
  FrontTruncatedText,
  IconButton,
  InlineNotice,
  InboxSearchInput,
  Input,
  OverflowMenu,
  RefreshIcon,
  SegmentedControl,
  Select,
  SettingCard,
  SettingRow,
  Spinner,
  Tooltip,
  useConfirmDialog,
  type DefinitionItem,
  type OverflowMenuItem,
} from '../ui'
import { DangerButton, GhostButton, OutlineButton, PrimaryButton } from '../ui/Buttons'
import { Chevron, Disclosure } from '../ui/Disclosure'
import { Table } from '../ui/Table'
import { SettingToggle, SettingsPageHeader, SettingsSectionTitle } from './SettingsAtoms'
import { FreeSpaceDialog } from './WorktreesFreeSpaceDialog'
import {
  applyInstallChange,
  buildWorktreeProjects,
  bytesOf,
  formatBytes,
  installAt,
  inventoryRootsOf,
  partLabel,
  removedByLimits,
  rowMatches,
  withDependencyInstall,
  worktreeTotals,
  type WorktreeFilter,
  type WorktreeProjectView,
  type WorktreeRow,
} from './worktreesSettingsModel'
import { isImeKey } from '../../utils/imeKey'
import { gitApi } from '../../studio/git'
import { worktreesApi } from '../../studio/worktrees'
import { windowStudioIsAnotherMachine } from '../../studio/windowStudioClient'
import { machineRouteOfPath } from '../../../../shared/machine-spelling'
import { isMachinePath } from '../../../../shared/machine-paths'
import { copy as appCopy } from '../../../../shared/copy'
import { useSizeAttributes, type SizeAttributes } from '../../hooks/useSizeAttributes'
import { formatDateTime } from '../../utils/clockFormat'

const WORDS = appCopy.settings.worktreesSettingsTab

/**
 * Whether this computer's file manager can show a worktree: a folder on an
 * SSH machine is not on its disk, so its path is copied instead.
 */
const revealable = (path: string): boolean => !isMachinePath(path)

/**
 * Settings ▸ Worktrees (owner, 2026-10-05): every worktree Studio's agents
 * work in, where it is, who has it, and what it costs on disk; the pool's
 * settings; and the ways to give the space back.
 *
 * The page reads main's inventory (worktree-pool/worktree-inventory.ts) and
 * never runs git itself. Sizes come from the last measurement until the page
 * measures again: once when it opens, and on the refresh button. Every removal
 * goes through the pool (a slot) or its checked removal (anything else), each
 * of which checks the worktree again before it touches it.
 */

const KEEP_IDLE_ITEMS = Array.from({ length: WORKTREE_POOL_KEEP_IDLE_MAX + 1 }, (_, n) => ({
  value: String(n),
  label: n === 0 ? WORDS.none : String(n),
}))
const MAX_SLOT_ITEMS = [2, 4, 6, 8, 12, 16, 24, WORKTREE_POOL_MAX_SLOTS_CEILING]
  .filter((n) => n >= WORKTREE_POOL_MAX_SLOTS_MIN)
  .map((n) => ({ value: String(n), label: String(n) }))
const DISK_LIMIT_ITEMS = [
  { value: 'none', label: WORDS.noLimit },
  ...WORKTREE_POOL_DISK_LIMIT_CHOICES_GB.map((gb) => ({
    value: String(gb),
    label: WORDS.gB(gb),
  })),
]

/** `30 minutes`, `2 hours`, `1 day`: an idle period as the setting's menu says it. */
function idlePeriodLabel(minutes: number): string {
  if (minutes % (24 * 60) === 0) return `${minutes / (24 * 60)} day${minutes === 24 * 60 ? '' : 's'}`
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? '' : 's'}`
  return `${minutes} minutes`
}

const IDLE_RETURN_ITEMS = WORKTREE_POOL_IDLE_RETURN_CHOICES_MIN.map((minutes) => ({
  value: String(minutes),
  label: idlePeriodLabel(minutes),
}))

const STATE_TONE = {
  'in-use': 'accent',
  busy: 'neutral',
  held: 'warn',
  ready: 'neutral',
  other: 'neutral',
  missing: 'error',
} as const

const USAGE_SEGMENTS = [
  { key: 'inUse', label: WORDS.inUse, color: 'var(--tone-accent)' },
  { key: 'ready', label: WORDS.readyToReuse, color: 'var(--tone-neutral)' },
  { key: 'held', label: WORDS.holdingWork, color: 'var(--tone-warn)' },
  { key: 'other', label: WORDS.notInThePool, color: 'var(--tone-merged)' },
] as const

/**
 * The last inventory this window read, kept while the window lives: closing
 * Settings and opening it again draws what was there at once and refreshes
 * underneath, instead of a blank page while git reads every worktree again.
 */
let lastInventory: WorktreeInventory | null = null

/** Forget the kept inventory, so one test's page does not open on another's. */
export function forgetWorktreeInventoryForTests(): void {
  lastInventory = null
}

/** Whether Remove takes a row: a ready slot, or a worktree of no pool that nothing holds. */
const selectable = (row: WorktreeRow): boolean => row.removal === 'evict' || row.removal === 'remove'

/** Sizes measured this recently are shown as they are; opening the page measures only older ones. */
const SIZES_FRESH_MS = 15 * 60_000

/** A desktop window reaches its own Studio's worktrees; a web tab's Studio keeps them to the desktop. */
function hasApi(): boolean {
  return !windowStudioIsAnotherMachine()
}

export function WorktreesSettingsTab({
  onOpenChat,
}: {
  /** Leave Settings for this chat. */
  onOpenChat: (id: string) => void
}): React.JSX.Element {
  const dialog = useConfirmDialog()
  const workspaces = useWorkspaceStore((s) => s.workspaces)
  const [inventory, setInventory] = useState<WorktreeInventory | null>(() => lastInventory)
  const [settings, setSettings] = useState<WorktreePoolSettings>(DEFAULT_WORKTREE_POOL_SETTINGS)
  // The pool settings of each other machine a project here is on (an SSH
  // machine's, a WSL distribution's), by its route: that machine's own pool
  // cuts the project's worktrees, so its install choice is kept there.
  const [machineSettings, setMachineSettings] = useState<ReadonlyMap<string, WorktreePoolSettings>>(new Map())
  const [loadError, setLoadError] = useState<PlainError | null>(null)
  const [measuring, setMeasuring] = useState(false)
  /** Why the pool's settings could not be read; its controls would otherwise show the defaults as if they were saved. */
  const [settingsError, setSettingsError] = useState<PlainError | null>(null)
  const action = useAction()
  const [filter, setFilter] = useState<WorktreeFilter>('all')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [freeOpen, setFreeOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  // Dependency installs running in leased worktrees, by worktree; shown on its row with Cancel.
  const [installs, setInstalls] = useState<ReadonlyMap<string, WorktreeDependencyInstallView>>(new Map())
  const mounted = useRef(true)
  // Each read is numbered, and an answer older than one already applied is
  // dropped: a slow read answered after a quicker, later one would otherwise
  // put an older picture back.
  const latestRead = useRef(0)
  const appliedRead = useRef(0)
  // Measurements in flight. Their answer reads the pools after measuring, so
  // a change announced meanwhile needs no read of its own.
  const measuringNow = useRef(0)

  // Each machine's settings, asked of it beside the inventory; one that
  // cannot be asked keeps what it last said.
  const readMachineSettings = useCallback(async (repoRoots: readonly string[]) => {
    const firstRootOf = new Map<string, string>()
    for (const root of repoRoots) {
      const route = machineRouteOfPath(root)
      if (route && !firstRootOf.has(route)) firstRootOf.set(route, root)
    }
    for (const [route, root] of firstRootOf) {
      const read = await worktreesApi.getWorktreePoolSettings(root).catch(() => null)
      if (read && mounted.current) setMachineSettings((current) => new Map(current).set(route, read))
    }
  }, [])

  const read = useCallback(
    async (measure: boolean) => {
      if (!hasApi()) return
      // The projects are read from the store at the moment of asking, not
      // subscribed to: a background agent's write elsewhere must not re-read
      // every worktree.
      const repoRoots = inventoryRootsOf(useWorkspaceStore.getState().workspaces)
      const sequence = ++latestRead.current
      void readMachineSettings(repoRoots)
      if (measure) {
        measuringNow.current += 1
        setMeasuring(true)
      }
      try {
        const next = await worktreesApi.getWorktreeInventory({ repoRoots, measure })
        if (!mounted.current) return
        if (sequence < appliedRead.current) {
          // A measurement overtaken by a quicker read: its sizes are kept in
          // main now, and one more quick read brings them in.
          if (measure) void read(false)
          return
        }
        appliedRead.current = sequence
        lastInventory = next
        setInventory(next)
        setLoadError(null)
        setNow(Date.now())
      } catch (error) {
        if (mounted.current && sequence >= appliedRead.current) {
          setLoadError(plainError(error))
        }
      } finally {
        if (measure) measuringNow.current -= 1
        if (measure && mounted.current && measuringNow.current === 0) setMeasuring(false)
      }
    },
    [readMachineSettings],
  )

  const readSettings = useCallback(
    () =>
      worktreesApi.getWorktreePoolSettings().then(
        (value) => {
          if (!mounted.current) return
          setSettings(value)
          setSettingsError(null)
        },
        (error: unknown) => {
          if (mounted.current) setSettingsError(plainError(error))
        },
      ),
    [],
  )

  useEffect(() => {
    mounted.current = true
    // Fast first (what is known), then measured, unless the sizes on hand
    // are recent: `du` over every worktree is the slow part of opening.
    void read(false).then(() => {
      const measuredAt = lastInventory?.measuredAt ?? null
      if (measuredAt === null || Date.now() - measuredAt > SIZES_FRESH_MS) void read(true)
    })
    void readSettings()
    let timer: ReturnType<typeof setTimeout> | null = null
    const unsubscribe = worktreesApi.onWorktreePoolChanged(() => {
      // A measurement under way answers with the pools as they are after it.
      if (measuringNow.current > 0) return
      // A lease or a return moves several records in a row; one re-read covers them.
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void read(false), 400)
    })
    return () => {
      mounted.current = false
      if (timer) clearTimeout(timer)
      unsubscribe()
    }
  }, [read, readSettings])

  useEffect(() => {
    let live = true
    const unsubscribe = worktreesApi.onWorktreeInstallChanged((view) => {
      setInstalls((current) => applyInstallChange(current, view))
    })
    void worktreesApi
      .listWorktreeInstalls()
      .then((views) => {
        if (live) setInstalls((current) => views.reduce(applyInstallChange, current))
      })
      // Installs still show as they start and end (the subscription above);
      // only one already running when the page opened is missed.
      .catch((error: unknown) => console.warn('[worktrees] could not list the running installs', error))
    return () => {
      live = false
      unsubscribe()
    }
  }, [])

  const projects = useMemo(
    () => (inventory ? buildWorktreeProjects(inventory, workspaces, now) : []),
    [inventory, workspaces, now],
  )
  const totals = useMemo(() => worktreeTotals(projects), [projects])
  const overviewSized = useSizeAttributes<HTMLDivElement>(OVERVIEW_SIZES)
  const rowsByKey = useMemo(() => {
    const map = new Map<string, WorktreeRow>()
    for (const project of projects) for (const row of [...project.poolRows, ...project.otherRows]) map.set(row.key, row)
    return map
  }, [projects])
  // A ticked worktree that a chat has taken since is not one to remove.
  const selectedRows = [...selected].flatMap((key) => rowsByKey.get(key) ?? []).filter(selectable)

  const saveSettings = async (patch: Partial<WorktreePoolSettings>) => {
    const saved = await worktreesApi.setWorktreePoolSettings(patch)
    if (!mounted.current) return
    setSettings(saved)
    // A lower limit removes worktrees at once.
    void read(false)
  }
  const updateSettings = (patch: Partial<WorktreePoolSettings>) =>
    void action.run({
      key: Object.keys(patch).join(),
      failed: WORDS.couldNotSaveTheSettings,
      apply: () => setSettings((current) => ({ ...current, ...patch })),
      act: () => saveSettings(patch),
      undo: () => setSettings(settings),
    })

  /**
   * A change that makes the pool remove ready worktrees at once, which a
   * smaller number in a list does as surely as turning reuse off: it says how
   * many go, and asks. One that removes none is just saved.
   */
  const changeLimits = (patch: Partial<WorktreePoolSettings>, title: string, confirmLabel: string) => {
    const removed = removedByLimits(projects, { ...settings, ...patch })
    if (removed.length === 0) {
      updateSettings(patch)
      return
    }
    const bytes = bytesOf(removed)
    void confirmAction({
      title,
      body: WORDS.readyWorktreesRemovedNow(
        removed.length,
        bytes ? formatBytes(bytes) : null,
        settings.keepIgnoredFiles,
      ),
      confirmLabel,
      pendingLabel: WORDS.removing,
      failed: WORDS.couldNotSaveTheSettings,
      act: () => saveSettings(patch),
    })
  }

  // Off means no idle slot is kept (the pool's limit drops to none), so every
  // ready worktree is removed at once: said, and asked, before it happens.
  const setPoolEnabled = (enabled: boolean) =>
    changeLimits({ enabled }, WORDS.stopReusingWorktrees, WORDS.turnOffAndRemove)
  const lowerLimits = (patch: Partial<WorktreePoolSettings>) =>
    changeLimits(patch, WORDS.lowerTheLimit, WORDS.lowerAndRemove)

  // Off, the pool may remove the worktrees it kept, and the files in them, at
  // once: asked first, as turning the pool off is.
  const setKeepIgnoredFiles = (keepIgnoredFiles: boolean) => {
    const kept = [...rowsByKey.values()].filter(
      (row) => row.state === 'ready' && row.slot?.kept && !machineRouteOfPath(row.repoRoot),
    ).length
    if (keepIgnoredFiles || kept === 0) {
      updateSettings({ keepIgnoredFiles })
      return
    }
    void confirmAction({
      title: WORDS.deleteKeptIgnoredFiles,
      body: WORDS.keptWorktreesCanBeDeleted(kept),
      confirmLabel: WORDS.turnOff,
      pendingLabel: WORDS.turningOff,
      failed: WORDS.couldNotSaveTheSettings,
      act: () => saveSettings({ keepIgnoredFiles }),
    })
  }

  /** The pool settings that rule a project: its own machine's pool's. */
  const settingsOf = (repoRoot: string): WorktreePoolSettings => {
    const route = machineRouteOfPath(repoRoot)
    return route ? (machineSettings.get(route) ?? DEFAULT_WORKTREE_POOL_SETTINGS) : settings
  }

  const updateInstall = (repoRoot: string, setting: WorktreeDependencyInstallSetting): void => {
    const route = machineRouteOfPath(repoRoot)
    if (!route) {
      updateSettings({ dependencyInstall: withDependencyInstall(settings.dependencyInstall, repoRoot, setting) })
      return
    }
    // A project on another machine: its choice is that machine's pool's, which installs there.
    const patch = {
      dependencyInstall: withDependencyInstall(settingsOf(repoRoot).dependencyInstall, repoRoot, setting),
    }
    void worktreesApi
      .setWorktreePoolSettings(patch, repoRoot)
      .then((saved) => {
        if (mounted.current) setMachineSettings((current) => new Map(current).set(route, saved))
      })
      .catch((error: unknown) =>
        reportFailure(WORDS.couldNotSaveTheSettings, error, () => updateInstall(repoRoot, setting)),
      )
  }

  const cancelInstall = (install: WorktreeDependencyInstallView) =>
    void action.run({
      key: `install:${install.id}`,
      failed: WORDS.couldNotCancelTheInstall,
      act: () => worktreesApi.cancelWorktreeInstall(install.id),
      done: (stopped) =>
        reportDone(stopped ? WORDS.stoppedTheAgentStartsWithout(install.command) : WORDS.thatInstallHadAlreadyEnded),
    })

  type Outcome = { ok: boolean; message?: string | null }
  /** Take one step against worktrees, their rows marked busy meanwhile. Throws the reason when it did not work. */
  const perform = async (keys: string[], step: () => Promise<Outcome>, done: string): Promise<void> => {
    setBusy((current) => new Set([...current, ...keys]))
    try {
      const outcome = orThrow(await step())
      // In a toast, so it is seen from any row of a long page.
      reportDone(outcome.message || done)
    } finally {
      if (mounted.current) {
        setBusy((current) => new Set([...current].filter((key) => !keys.includes(key))))
        setSelected((current) => new Set([...current].filter((key) => !keys.includes(key))))
        void read(false)
      }
    }
  }
  const run = (keys: string[], step: () => Promise<Outcome>, done: string, failed: string): Promise<void> =>
    perform(keys, step, done).catch((error: unknown) => reportFailure(failed, error))

  const poolAction = (row: WorktreeRow, input: WorktreePoolActionInput, done: string, failed: string) =>
    run([row.key], () => worktreesApi.worktreePoolAction(input), done, failed)

  const removeOne = (row: WorktreeRow) =>
    row.removal === 'evict' && row.slot
      ? worktreesApi.worktreePoolAction({ kind: 'evict', repoRoot: row.repoRoot, slotId: row.slot.id })
      : worktreesApi.removeOtherWorktree({ repoRoot: row.repoRoot, path: row.path })

  const confirmRemove = (row: WorktreeRow) => {
    const unmerged = row.entry?.merged === false && row.branch
    void confirmAction({
      title: WORDS.remove(row.name),
      body: (
        <>
          {WORDS.deletesTheFolderAndFrees(row.bytes ? formatBytes(row.bytes) : null)}{' '}
          {unmerged
            ? WORDS.theBranchAndItsCommits(row.branch, row.entry?.uniqueCommits ?? '')
            : row.slot
              ? WORDS.theNextChatGetsA
              : row.branch
                ? WORDS.theBranchIsKept(row.branch)
                : ''}
        </>
      ),
      confirmLabel: WORDS.remove2,
      pendingLabel: WORDS.removing,
      failed: WORDS.couldNotRemove(row.name),
      act: () => perform([row.key], () => removeOne(row), WORDS.removedName(row.name)),
    })
  }

  const removeSelected = () => {
    const rows = selectedRows
    const bytes = bytesOf(rows)
    void confirmAction({
      title: WORDS.removeWorktree(rows.length),
      body: WORDS.deletesTheirFoldersAndFrees(bytes ? formatBytes(bytes) : null),
      confirmLabel: WORDS.remove2,
      pendingLabel: WORDS.removing,
      failed: WORDS.couldNotRemoveEvery,
      act: () => performRemoval(rows),
    })
  }

  const performRemoval = (rows: WorktreeRow[]) =>
    perform(
      rows.map((row) => row.key),
      async () => {
        const failures: string[] = []
        for (const row of rows) {
          // One that fails must not stop the others.
          const outcome = await removeOne(row).catch((error: unknown) => ({
            ok: false,
            message: plainError(error).text,
          }))
          if (!outcome.ok) failures.push(`${row.name}: ${outcome.message ?? WORDS.notRemoved}`)
        }
        return failures.length
          ? { ok: false, message: WORDS.removed(rows.length - failures.length, failures.join(' ')) }
          : { ok: true }
      },
      WORDS.removedWorktrees(rows.length),
    )

  const clearInput = (row: WorktreeRow, slotId: string): WorktreePoolActionInput => ({
    kind: 'clear-ignored',
    repoRoot: row.repoRoot,
    slotId,
  })
  const clearIgnored = (row: WorktreeRow) => {
    const { slot } = row
    if (!slot) return
    void confirmAction({
      title: WORDS.clearIgnoredFilesIn(row.name),
      body: WORDS.deletesItsDependenciesAndBuild,
      confirmLabel: WORDS.clear,
      pendingLabel: WORDS.clearing,
      failed: WORDS.couldNotClear(row.name),
      act: () => perform([row.key], () => worktreesApi.worktreePoolAction(clearInput(row, slot.id)), WORDS.cleared),
    })
  }

  const heldAction = async (row: WorktreeRow, action: WorktreePoolHeldAction) => {
    if (!row.slot) return
    let message: string | undefined
    if (action === 'commit') {
      const value = await dialog.prompt({
        title: WORDS.commitTheChangesIn(row.name),
        body: <p>{WORDS.commitsEverythingInItOnBranch(row.branch)}</p>,
        inputLabel: WORDS.commitMessage,
        initialValue: WORDS.workLeftInAPooled,
        required: true,
        confirmLabel: WORDS.commit,
      })
      if (value === null) return
      message = value
    }
    const input = { kind: 'held' as const, repoRoot: row.repoRoot, slotId: row.slot.id, action, message }
    if (action === 'discard') {
      void confirmAction({
        title: WORDS.discardTheChangesIn(row.name),
        body: WORDS.deletesUncommittedChangesAndUntracke,
        confirmLabel: WORDS.discard,
        pendingLabel: WORDS.discarding,
        failed: WORDS.couldNotDiscard(row.name),
        act: () => perform([row.key], () => worktreesApi.worktreePoolAction(input), WORDS.discardedBackInThePool),
      })
      return
    }
    const done: Record<Exclude<WorktreePoolHeldAction, 'discard'>, string> = {
      commit: WORDS.committedBackInThePool,
      stash: WORDS.stashedBackInThePool,
      keep: WORDS.keptAsAnOrdinaryWorktree,
    }
    const failed = { commit: WORDS.couldNotCommit, stash: WORDS.couldNotStash, keep: WORDS.couldNotKeep }
    await poolAction(row, input, done[action], failed[action](row.name))
  }

  // `git worktree prune` forgets every missing worktree of the project, and
  // keeps one locked by another profile or by hand without a word: what it did
  // is read back from git's listing, not assumed.
  const prune = (row: WorktreeRow) =>
    run(
      [row.key],
      async () => {
        const pruned = await gitApi.pruneGitWorktrees(row.repoRoot)
        if (!pruned.ok) return pruned
        const listed = await gitApi.listGitWorktrees(row.repoRoot)
        // Without the listing there is nothing to say what git did, only that it ran.
        if (!listed.ok)
          return {
            ok: true,
            message: WORDS.gitPrunedMissingWorktreesBut(row.name),
          }
        const still = listed.data.worktrees.find((worktree) => samePath(worktree.path, row.path))
        if (still) {
          return {
            ok: false,
            message: still.locked
              ? WORDS.gitKeptItIsLocked(row.name, still.lockedReason)
              : WORDS.gitStillLists(row.name),
          }
        }
        const others = projects
          .find((project) => samePath(project.repoRoot, row.repoRoot))
          ?.otherRows.filter(
            (other) =>
              other.state === 'missing' &&
              other.key !== row.key &&
              // Forgotten, not kept: a locked one is still in git's listing.
              !listed.data.worktrees.some((worktree) => samePath(worktree.path, other.path)),
          ).length
        return {
          ok: true,
          message: others ? WORDS.gitForgotAndOtherMissing(row.name, others) : WORDS.gitForgot(row.name),
        }
      },
      WORDS.removedMissingWorktree,
      WORDS.couldNotRemove(row.name),
    )

  const toggle = (set: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>, key: string) =>
    set((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  if (!hasApi()) {
    return (
      <div role="tabpanel" id="settings-panel-worktrees" aria-labelledby="settings-tab-worktrees">
        <SettingsPageHeader title={WORDS.worktrees} />
        <EmptyState density="list" title={WORDS.worktreesAreManagedFromThe} />
      </div>
    )
  }

  const counts: Record<WorktreeFilter, number> = {
    all: totals.count,
    'in-use': totals.inUse,
    ready: totals.ready,
    held: totals.held,
    other: totals.other,
  }
  const limitBytes = settings.diskLimitGb !== null ? settings.diskLimitGb * 1024 ** 3 : null
  const barTotal = Math.max(totals.bytes.all, limitBytes ?? 0, 1)
  const visibleProjects = projects
    .map((project) => ({
      project,
      poolRows: project.poolRows.filter((row) => rowMatches(row, filter, query)),
      otherRows: project.otherRows.filter((row) => rowMatches(row, filter, query)),
    }))
    .filter(({ poolRows, otherRows }) => poolRows.length + otherRows.length > 0)
  const selectedBytes = bytesOf(selectedRows)
  const sizesNote = measuring
    ? WORDS.measuring
    : inventory?.measuredAt
      ? WORDS.sizesMeasured(formatRelativeMsAgo(inventory.measuredAt, now))
      : null

  return (
    <div role="tabpanel" id="settings-panel-worktrees" aria-labelledby="settings-tab-worktrees">
      <SettingsPageHeader title={WORDS.worktrees} />

      {loadError ? (
        <InlineNotice
          tone="error"
          title={WORDS.couldNotReadTheWorktrees}
          hint={loadError.text}
          detail={loadError.detail}
          action={
            <OutlineButton size="xs" onClick={() => void read(false)}>
              {appCopy.actions.tryAgain}
            </OutlineButton>
          }
          className="mb-4"
        />
      ) : null}

      <SettingCard className="mb-6 px-4 py-4">
        {/* Reflows with the page's own width, not the window's: five across only where
            every label fits on its line. */}
        <div
          ref={overviewSized}
          className="grid grid-cols-2 gap-4 contain-inline-size data-[columns=3]:grid-cols-3 data-[columns=5]:grid-cols-5"
          aria-label={WORDS.overview}
        >
          <Stat
            label={WORDS.worktrees}
            value={String(totals.count)}
            sub={`in ${projects.length} project${projects.length === 1 ? '' : 's'}`}
          />
          <Stat
            label={WORDS.inUse}
            swatch={USAGE_SEGMENTS[0].color}
            value={String(totals.inUse)}
            sub={
              totals.chats
                ? `by ${totals.chats} chat${totals.chats === 1 ? '' : 's'}`
                : totals.inUse
                  ? WORDS.byChatsAndAgents
                  : WORDS.noneRightNow
            }
          />
          <Stat
            label={WORDS.readyToReuse}
            swatch={USAGE_SEGMENTS[1].color}
            value={String(totals.ready)}
            sub={WORDS.keptForReuse}
          />
          <Stat
            label={WORDS.holdingWork}
            swatch={USAGE_SEGMENTS[2].color}
            value={String(totals.held)}
            sub={totals.held ? WORDS.needsYou : WORDS.nothingWaiting}
          />
          <Stat
            label={WORDS.onDisk}
            value={totals.bytes.all ? formatBytes(totals.bytes.all) : '—'}
            sub={settings.diskLimitGb !== null ? WORDS.poolLimitGb(settings.diskLimitGb) : WORDS.noPoolLimit}
          />
        </div>
        <div
          className="mt-4 flex h-2 overflow-hidden rounded-full bg-[color:var(--bg-well)]"
          role="img"
          aria-label={USAGE_SEGMENTS.map(
            (segment) => `${segment.label} ${formatBytes(totals.bytes[segment.key])}`,
          ).join(', ')}
        >
          {USAGE_SEGMENTS.map((segment) =>
            totals.bytes[segment.key] > 0 ? (
              <span
                key={segment.key}
                className="h-full"
                style={{ width: `${(totals.bytes[segment.key] / barTotal) * 100}%`, backgroundColor: segment.color }}
              />
            ) : null,
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-4 text-meta text-[color:var(--text-muted)]">
          {/* Only the parts the bar shows: a nought here repeats the count above it. */}
          {USAGE_SEGMENTS.filter((segment) => totals.bytes[segment.key] > 0).map((segment) => (
            <span key={segment.key} className="inline-flex items-center gap-1.5">
              <Swatch color={segment.color} />
              {segment.label} {formatBytes(totals.bytes[segment.key])}
            </span>
          ))}
          {limitBytes !== null ? (
            <span className="ml-auto text-[color:var(--text-subtle)]">
              {totals.bytes.pool > limitBytes
                ? WORDS.poolOverItsGBLimit(settings.diskLimitGb)
                : WORDS.underThePoolLimit(formatBytes(limitBytes - totals.bytes.pool))}
            </span>
          ) : null}
        </div>
        {/* The sizes' freshness, measuring them again and freeing the space,
            on the card that shows the sizes (owner, 2026-12-17: a page's
            controls sit in the page, not in the bar). */}
        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          {sizesNote ? <span className="mr-1 text-meta text-[color:var(--text-subtle)]">{sizesNote}</span> : null}
          <Tooltip content={WORDS.measureEveryWorktreeAgain}>
            <IconButton
              aria-label={measuring ? WORDS.measuringEveryWorktree : WORDS.measureEveryWorktreeAgain}
              disabled={measuring}
              onClick={() => void read(true)}
            >
              {measuring ? <Spinner className="icon-sm" /> : <RefreshIcon />}
            </IconButton>
          </Tooltip>
          <OutlineButton size="sm" className="ml-auto" disabled={!inventory} onClick={() => setFreeOpen(true)}>
            {WORDS.freeUpSpace}
          </OutlineButton>
        </div>
      </SettingCard>

      <SettingsSectionTitle className="mb-2">{WORDS.pool}</SettingsSectionTitle>
      <SettingCard className="mb-6">
        {settingsError ? (
          <UnreadableRow label={WORDS.pool} error={settingsError} onRetry={() => void readSettings()} />
        ) : (
          <>
            <SettingToggle
              label={WORDS.reuseWorktreesForNewChats}
              enabled={settings.enabled}
              onChange={setPoolEnabled}
            />
            <SettingRow label={WORDS.readyWorktreesToKeep} disabled={!settings.enabled}>
              <Select
                ariaLabel={WORDS.readyWorktreesToKeep}
                items={KEEP_IDLE_ITEMS}
                value={String(settings.keepIdle)}
                disabled={!settings.enabled}
                onChange={(value) => lowerLimits({ keepIdle: Number(value) })}
              />
            </SettingRow>
            <SettingRow label={WORDS.giveBackIdleWorktreesAfter} disabled={!settings.enabled}>
              <Select
                ariaLabel={WORDS.giveBackIdleWorktreesAfter}
                items={
                  IDLE_RETURN_ITEMS.some((item) => item.value === String(settings.idleReturnMinutes))
                    ? IDLE_RETURN_ITEMS
                    : [
                        ...IDLE_RETURN_ITEMS,
                        {
                          value: String(settings.idleReturnMinutes),
                          label: idlePeriodLabel(settings.idleReturnMinutes),
                        },
                      ]
                }
                value={String(settings.idleReturnMinutes)}
                disabled={!settings.enabled}
                onChange={(value) => updateSettings({ idleReturnMinutes: Number(value) })}
              />
            </SettingRow>
            {/* The pool's two limits, read as one sentence (owner, 2026-12-13): the
            disk that it may take, and the most worktrees that one project may
            hold. The second is still the one that the pool-full notice tells a
            person to raise here. */}
            <SettingRow label={WORDS.diskLimit} disabled={!settings.enabled}>
              <Select
                ariaLabel={WORDS.diskLimit}
                items={
                  settings.diskLimitGb !== null &&
                  !DISK_LIMIT_ITEMS.some((item) => item.value === String(settings.diskLimitGb))
                    ? [
                        ...DISK_LIMIT_ITEMS,
                        {
                          value: String(settings.diskLimitGb),
                          label: WORDS.gB2(settings.diskLimitGb),
                        },
                      ]
                    : DISK_LIMIT_ITEMS
                }
                value={settings.diskLimitGb === null ? 'none' : String(settings.diskLimitGb)}
                disabled={!settings.enabled}
                onChange={(value) => lowerLimits({ diskLimitGb: value === 'none' ? null : Number(value) })}
              />
              <span className="text-body text-[color:var(--text-muted)]">{WORDS.andAtMost}</span>
              <Select
                ariaLabel={WORDS.mostWorktreesPerProject}
                items={MAX_SLOT_ITEMS}
                value={String(settings.maxSlots)}
                disabled={!settings.enabled}
                onChange={(value) => lowerLimits({ maxSlots: Number(value) })}
              />
              <span className="text-body text-[color:var(--text-muted)]">{WORDS.perProject}</span>
            </SettingRow>
            {/* Not dimmed with reuse off: worktrees kept before that still go by it. */}
            <SettingToggle
              label={WORDS.keepWorktreesWithIgnoredFiles}
              description={WORDS.whenOffIgnoredFilesAreDeleted}
              enabled={settings.keepIgnoredFiles}
              onChange={setKeepIgnoredFiles}
            />
          </>
        )}
        <SettingRow label={WORDS.location}>
          <code className="rounded-[var(--radius-chip)] bg-[color:var(--bg-well)] px-2 py-1 font-mono text-meta text-[color:var(--text-default)]">
            {WORDS.projectBuilddogWorktreesProject}
          </code>
        </SettingRow>
      </SettingCard>

      <SettingsSectionTitle className="mb-2" count={totals.count}>
        {WORDS.worktrees}
      </SettingsSectionTitle>
      {/* The field takes what the filter leaves, and drops under it when that is too little. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SegmentedControl<WorktreeFilter>
          ariaLabel={WORDS.show}
          value={filter}
          onChange={setFilter}
          items={[
            { value: 'all', label: WORDS.all(counts.all) },
            { value: 'in-use', label: WORDS.inUse2(counts['in-use']) },
            { value: 'ready', label: WORDS.ready(counts.ready) },
            { value: 'held', label: WORDS.holdingWork2(counts.held) },
            { value: 'other', label: WORDS.notInThePool2(counts.other) },
          ]}
        />
        <div className="flex min-w-48 flex-1">
          <InboxSearchInput
            ariaLabel={WORDS.filterWorktrees}
            placeholder={WORDS.filterByBranchChatOr}
            value={query}
            onChange={setQuery}
          />
        </div>
      </div>

      {!inventory && !loadError ? (
        <div className="flex items-center gap-2 py-6 text-meta text-[color:var(--text-muted)]">
          <Spinner className="icon-sm" />
          {WORDS.readingEveryWorktree}
        </div>
      ) : visibleProjects.length === 0 ? (
        <EmptyState
          density="list"
          title={projects.length === 0 ? WORDS.noWorktreesYet : WORDS.nothingMatches}
          body={projects.length === 0 ? WORDS.eachNewChatGetsIts : undefined}
        />
      ) : (
        visibleProjects.map(({ project, poolRows, otherRows }) => (
          <ProjectCard
            key={project.repoRoot}
            project={project}
            poolRows={poolRows}
            otherRows={otherRows}
            now={now}
            narrowed={filter !== 'all' || query.trim() !== ''}
            expanded={expanded}
            selected={selected}
            busy={busy}
            onToggleExpanded={(key) => toggle(setExpanded, key)}
            onToggleSelected={(key) => toggle(setSelected, key)}
            poolEnabled={settingsOf(project.repoRoot).enabled}
            install={dependencyInstallSettingFor(settingsOf(project.repoRoot), project.repoRoot)}
            onInstallChange={(setting) => updateInstall(project.repoRoot, setting)}
            installs={installs}
            actions={{
              openChat: onOpenChat,
              remove: confirmRemove,
              clearIgnored,
              held: (row, action) => void heldAction(row, action),
              prune: (row) => void prune(row),
              cancelInstall,
            }}
          />
        ))
      )}

      {selectedRows.length > 0 ? (
        <div className="sticky bottom-0 mt-4 flex items-center gap-3 rounded-[var(--radius-shell)] border border-[color:var(--border-strong)] bg-[color:var(--bg-surface-raised)] px-4 py-2.5">
          <span className="text-body font-medium text-[color:var(--text-strong)]">
            {WORDS.countSelected(selectedRows.length)}
          </span>
          <span className="text-meta text-[color:var(--text-muted)]">{formatBytes(selectedBytes)}</span>
          <span className="flex-1" />
          <GhostButton size="xs" onClick={() => setSelected(new Set())}>
            {WORDS.clearSelection}
          </GhostButton>
          <DangerButton size="xs" onClick={removeSelected}>
            {WORDS.removeCountFreeSize(selectedRows.length, formatBytes(selectedBytes))}
          </DangerButton>
        </div>
      ) : null}

      <FreeSpaceDialog
        open={freeOpen}
        projects={projects}
        onClose={() => setFreeOpen(false)}
        onRun={async ({ remove, clear }) => {
          if (remove.length) await performRemoval(remove)
          if (clear.length)
            await perform(
              clear.map((row) => row.key),
              async () => {
                for (const row of clear)
                  if (row.slot) orThrow(await worktreesApi.worktreePoolAction(clearInput(row, row.slot.id)))
                return { ok: true }
              },
              WORDS.cleared,
            )
        }}
      />
    </div>
  )
}

function Swatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="inline-block size-2 shrink-0 rounded-[var(--radius-chip)]"
      style={{ backgroundColor: color }}
    />
  )
}

// The overview's columns, from its own width: two, three from 480px, and five
// from 720px.
const OVERVIEW_SIZES: SizeAttributes = {
  'data-columns': ({ width }) => (width >= 720 ? '5' : width >= 480 ? '3' : '2'),
}

function Stat({ label, value, sub, swatch }: { label: string; value: string; sub: string; swatch?: string }) {
  return (
    <div className="min-w-0">
      {/* One line, so the swatch sits beside the label and every value below
          stays level with its neighbours'. */}
      <div className="flex min-w-0 items-center gap-1.5 text-meta text-[color:var(--text-muted)]">
        {swatch ? <Swatch color={swatch} /> : null}
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 text-title font-semibold tabular-nums text-[color:var(--text-strong)]">{value}</div>
      <div className="truncate text-meta text-[color:var(--text-subtle)]">{sub}</div>
    </div>
  )
}

type RowActions = {
  openChat: (workspaceId: string) => void
  remove: (row: WorktreeRow) => void
  clearIgnored: (row: WorktreeRow) => void
  held: (row: WorktreeRow, action: WorktreePoolHeldAction) => void
  prune: (row: WorktreeRow) => void
  cancelInstall: (install: WorktreeDependencyInstallView) => void
}

function ProjectCard({
  project,
  poolRows,
  otherRows,
  now,
  narrowed,
  expanded,
  selected,
  busy,
  onToggleExpanded,
  onToggleSelected,
  poolEnabled,
  install,
  onInstallChange,
  installs,
  actions,
}: {
  project: WorktreeProjectView
  poolRows: WorktreeRow[]
  otherRows: WorktreeRow[]
  now: number
  /** Whether a filter or a search is narrowing the list, so the rows shown are the ones that were asked for. */
  narrowed: boolean
  expanded: ReadonlySet<string>
  selected: ReadonlySet<string>
  busy: ReadonlySet<string>
  onToggleExpanded: (key: string) => void
  onToggleSelected: (key: string) => void
  poolEnabled: boolean
  /** The project's install choice; null when it never made one (off). */
  install: WorktreeDependencyInstallSetting | null
  onInstallChange: (setting: WorktreeDependencyInstallSetting) => void
  installs: ReadonlyMap<string, WorktreeDependencyInstallView>
  actions: RowActions
}) {
  // A project starts closed, as its name, its count and its size: the page
  // opens on a summary of every project and not on every worktree of all of
  // them. A filter or a search opens the projects it leaves, because the rows
  // it found are what was asked for. A person's own click wins over both.
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? narrowed
  const count = project.poolRows.length + project.otherRows.length
  const facts = [
    project.defaultRef ? WORDS.forksFrom(project.defaultRef) : null,
    project.lastFetchAt ? WORDS.fetched(formatRelativeMsAgo(project.lastFetchAt, now)) : null,
  ].filter(Boolean)
  const rowProps = { now, expanded, selected, busy, onToggleExpanded, onToggleSelected, installs, actions }
  // Two lines, so neither has to squeeze: the name, its count and the folder
  // button on the first, which never wrap; where it lives and what it forks
  // from under them, the path giving way first and from its front. The second
  // line starts under the name: the button's inset, the chevron and its gap.
  return (
    <SettingCard className="mb-4 overflow-hidden">
      <div className="border-b border-[color:var(--border-subtle)] py-2 pl-2 pr-3">
        <div className="flex items-center gap-2">
          <GhostButton
            size="xs"
            aria-expanded={open}
            data-worktree-project={project.name}
            onClick={() => setChosen(!open)}
            className="min-w-0 whitespace-nowrap"
          >
            <Chevron open={open} className="size-icon-xs text-[color:var(--text-subtle)]" />
            <span className="truncate font-semibold text-[color:var(--text-strong)]">{project.name}</span>
          </GhostButton>
          <span className="shrink-0 whitespace-nowrap text-meta tabular-nums text-[color:var(--text-muted)]">
            {WORDS.worktreeCount(count)}
            {project.bytes ? ` · ${formatBytes(project.bytes)}` : ''}
          </span>
          <span className="flex-1" />
          {revealable(project.repoRoot) ? (
            <GhostButton
              size="xs"
              className="shrink-0 whitespace-nowrap"
              onClick={() => void window.api.showItemInFolder(project.containerPath ?? project.repoRoot)}
            >
              {revealLabel(hostPlatform())}
            </GhostButton>
          ) : (
            <GhostButton
              size="xs"
              className="shrink-0 whitespace-nowrap"
              onClick={() => void copyToClipboardWithToast(clipboardPath(project.containerPath ?? project.repoRoot))}
            >
              {WORDS.copyPath}
            </GhostButton>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-2 pl-[calc(var(--icon-xs)+--spacing(3.5))] text-meta text-[color:var(--text-subtle)]">
          <FrontTruncatedText text={project.repoRoot} className="font-mono" />
          {facts.length ? <span className="shrink-0 whitespace-nowrap">{facts.join(' · ')}</span> : null}
        </div>
      </div>
      {project.heldByOtherInstance ? (
        <InlineNotice
          tone="warn"
          className="m-3"
          title={WORDS.anotherCopyOfStudioManages}
          hint={WORDS.changeItsWorktreesFromThat}
        />
      ) : null}
      {project.error ? <InlineNotice noAction="words-say" tone="error" className="m-3" title={project.error} /> : null}
      <Disclosure open={open}>
        <DependencyInstallSettings
          projectName={project.name}
          install={install}
          disabled={!poolEnabled || project.heldByOtherInstance}
          onChange={onInstallChange}
        />
        <Table
          fixed
          ariaLabel={WORDS.worktreesOf(project.name)}
          className="w-full"
          colgroup={
            <colgroup>
              {/* Sized for the Settings column (about 920px, 680px at the
                  narrowest window). Four text tracks there left a folder name
                  120px and cut every agent's worktree to "agent-a1d…", so the
                  branch rides under the name and the state badge leads what
                  the worktree is doing: two tracks that share what the size
                  and the actions leave. */}
              <col className="w-8" />
              <col className="w-[32%]" />
              <col />
              <col className="w-24" />
              <col className="w-20" />
              <col className="w-36" />
            </colgroup>
          }
        >
          <thead>
            <tr>
              <Table.Head sticky={false}>
                <span className="sr-only">{WORDS.select}</span>
              </Table.Head>
              <Table.Head sticky={false}>{WORDS.worktree}</Table.Head>
              <Table.Head sticky={false}>{WORDS.status}</Table.Head>
              <Table.Head sticky={false}>{WORDS.lastUsed}</Table.Head>
              <Table.Head sticky={false} numeric>
                {WORDS.size}
              </Table.Head>
              <Table.Head sticky={false}>
                <span className="sr-only">{WORDS.actions}</span>
              </Table.Head>
            </tr>
          </thead>
          <tbody>
            {poolRows.map((row) => (
              <WorktreeTableRow key={row.key} row={row} {...rowProps} />
            ))}
            {otherRows.length > 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="bg-[color:var(--bg-surface)] px-2 py-1.5 pl-8 text-meta text-[color:var(--text-subtle)]"
                >
                  {WORDS.notInThePoolOther}
                </td>
              </tr>
            ) : null}
            {otherRows.map((row) => (
              <WorktreeTableRow key={row.key} row={row} {...rowProps} />
            ))}
          </tbody>
        </Table>
      </Disclosure>
    </SettingCard>
  )
}

function WorktreeTableRow({
  row,
  now,
  expanded,
  selected,
  busy,
  onToggleExpanded,
  onToggleSelected,
  installs,
  actions,
}: {
  row: WorktreeRow
  now: number
  expanded: ReadonlySet<string>
  selected: ReadonlySet<string>
  busy: ReadonlySet<string>
  onToggleExpanded: (key: string) => void
  onToggleSelected: (key: string) => void
  installs: ReadonlyMap<string, WorktreeDependencyInstallView>
  actions: RowActions
}) {
  const isOpen = expanded.has(row.key)
  const install = installAt(installs, row.path)
  const isBusy = busy.has(row.key) || row.state === 'busy'
  // What the row's second line says, and says whole on hover where the column cuts it.
  const where = [row.branchNote, usedBySub(row, now)].filter(Boolean).join(' · ')
  const menu: OverflowMenuItem[] = [
    ...(revealable(row.path)
      ? [
          {
            id: 'reveal',
            label: revealLabel(hostPlatform()),
            onSelect: () => void window.api.showItemInFolder(row.path),
            disabled: row.state === 'missing',
          },
        ]
      : []),
    {
      id: 'copy',
      label: WORDS.copyPath,
      onSelect: () => void copyToClipboardWithToast(clipboardPath(row.path)),
    },
  ]
  if (row.state === 'ready') {
    menu.push(
      { kind: 'separator', id: 'sep' },
      {
        id: 'clear',
        label: WORDS.clearIgnoredFiles,
        onSelect: () => actions.clearIgnored(row),
        disabled: isBusy,
      },
    )
  } else if (row.state === 'held') {
    menu.push(
      { kind: 'separator', id: 'sep' },
      {
        id: 'stash',
        label: WORDS.stashChangesAndReuse,
        onSelect: () => actions.held(row, 'stash'),
        disabled: isBusy,
      },
      {
        id: 'keep',
        label: WORDS.keepItOutOfThe,
        onSelect: () => actions.held(row, 'keep'),
        disabled: isBusy,
      },
      {
        id: 'discard',
        label: WORDS.discardChanges,
        destructive: true,
        onSelect: () => actions.held(row, 'discard'),
        disabled: isBusy,
      },
    )
  }

  return (
    <>
      <Table.Row
        className={isOpen ? 'bg-[color:var(--bg-selected)]' : 'hover:bg-[color:var(--bg-hover)]'}
        onClick={(event: React.MouseEvent<HTMLTableRowElement>) => {
          // not-copy: a CSS selector for the controls inside a row, which code matches and no person reads.
          if ((event.target as HTMLElement).closest('button, input, a, [role="menu"]')) return
          onToggleExpanded(row.key)
        }}
      >
        <Table.Cell className="pl-3">
          {selectable(row) ? (
            <Checkbox
              checked={selected.has(row.key)}
              onChange={() => onToggleSelected(row.key)}
              ariaLabel={WORDS.select2(row.name)}
              disabled={isBusy}
            />
          ) : null}
        </Table.Cell>
        <Table.Cell className="py-2">
          <div className="truncate text-body font-medium text-[color:var(--text-strong)]" title={row.path}>
            {row.name}
          </div>
          {/* A branch's end says what it is for; its head is a prefix many share. */}
          <div
            className={`flex min-w-0 font-mono text-meta ${row.branch ? 'text-[color:var(--text-muted)]' : 'text-[color:var(--text-subtle)]'}`}
            title={row.branch ?? undefined}
          >
            <FrontTruncatedText text={row.branch ?? WORDS.noBranch} />
          </div>
        </Table.Cell>
        <Table.Cell className="py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <Badge tone={STATE_TONE[row.state]} className="shrink-0">
              {row.stateLabel}
            </Badge>
            {isBusy ? <Spinner size={12} label={WORDS.working} /> : null}
            {/* A ready one's words are when it was last used, which has a column of its own. */}
            {row.state === 'ready' && row.lastUsedAt ? null : (
              <span className="truncate text-body text-[color:var(--text-default)]" title={row.usedBy}>
                {row.usedBy}
              </span>
            )}
          </div>
          <div
            className={`mt-0.5 text-meta text-[color:var(--text-subtle)] ${install ? 'truncate' : 'line-clamp-2'}`}
            title={install ? (install.lastLine ?? undefined) : where}
          >
            {install ? WORDS.installingDependencies(install.lastLine ?? install.command) : where}
          </div>
        </Table.Cell>
        <Table.Cell
          className="whitespace-nowrap text-meta tabular-nums text-[color:var(--text-muted)]"
          title={row.lastUsedAt ? formatDateTime(row.lastUsedAt) : undefined}
        >
          {row.lastUsedAt ? formatRelativeMsAgo(row.lastUsedAt, now) : '—'}
        </Table.Cell>
        <Table.Cell numeric className="whitespace-nowrap text-[color:var(--text-muted)]">
          {formatBytes(row.bytes)}
        </Table.Cell>
        <Table.Cell className="pr-3">
          <div className="flex items-center justify-end gap-1 whitespace-nowrap">
            {install ? (
              <OutlineButton size="xs" onClick={() => actions.cancelInstall(install)}>
                {WORDS.cancelInstall}
              </OutlineButton>
            ) : row.state === 'held' ? (
              <PrimaryButton size="xs" disabled={isBusy} onClick={() => actions.held(row, 'commit')}>
                {WORDS.commit2}
              </PrimaryButton>
            ) : row.chat && (row.state === 'in-use' || row.state === 'busy') ? (
              <OutlineButton size="xs" onClick={() => actions.openChat(row.chat!.workspaceId)}>
                {WORDS.openChat}
              </OutlineButton>
            ) : row.state === 'missing' ? (
              <OutlineButton size="xs" disabled={isBusy} onClick={() => actions.prune(row)}>
                {WORDS.prune}
              </OutlineButton>
            ) : selectable(row) ? (
              <OutlineButton size="xs" disabled={isBusy} onClick={() => actions.remove(row)}>
                {WORDS.remove2}
              </OutlineButton>
            ) : null}
            <OverflowMenu ariaLabel={WORDS.moreFor(row.name)} items={menu} />
          </div>
        </Table.Cell>
      </Table.Row>
      {isOpen ? (
        <tr className="border-b border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]">
          <td colSpan={6} className="px-4 py-4 pl-8">
            <RowDetail row={row} now={now} actions={actions} busy={isBusy} />
          </td>
        </tr>
      ) : null}
    </>
  )
}

/**
 * A project's choice to install dependencies in its pooled worktrees (owner
 * ruling 2026-10-06): off until turned on here, because the install runs the
 * repository's own scripts. The command is kept as typed and saved when the
 * field is left; empty means the one the lockfile implies.
 */
function DependencyInstallSettings({
  projectName,
  install,
  disabled,
  onChange,
}: {
  projectName: string
  install: WorktreeDependencyInstallSetting | null
  disabled: boolean
  onChange: (setting: WorktreeDependencyInstallSetting) => void
}) {
  const enabled = install?.enabled === true
  const saved = install?.command ?? ''
  const [draft, setDraft] = useState(saved)
  useEffect(() => setDraft(saved), [saved])
  const commit = () => {
    const command = draft.trim()
    if (command !== saved) onChange({ enabled, command: command || null })
  }
  return (
    <div className="border-b border-[color:var(--border-subtle)]">
      <SettingToggle
        label={WORDS.installDependenciesWhenTheLockfile}
        description={WORDS.reinstallsBeforeAnAgentStarts}
        enabled={enabled}
        disabled={disabled}
        onChange={(next) => onChange({ enabled: next, command: install?.command ?? null })}
      />
      {enabled ? (
        <SettingRow label={WORDS.installCommand} disabled={disabled}>
          <Input
            size="sm"
            aria-label={WORDS.installCommandFor(projectName)}
            placeholder={WORDS.fromTheLockfile}
            value={draft}
            maxLength={WORKTREE_INSTALL_COMMAND_MAX}
            disabled={disabled}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (isImeKey(event)) return
              if (event.key === 'Enter') commit()
            }}
            className="w-64 font-mono"
          />
        </SettingRow>
      ) : null}
    </div>
  )
}

function usedBySub(row: WorktreeRow, now: number): string {
  const slot = row.slot
  if (row.state === 'in-use' && slot?.lease) {
    const how = slot.lease.agentId ? WORDS.leasedWithWorktreeLease : row.chat?.settled ? WORDS.settledChat : WORDS.chat
    return `${how} · ${formatRelativeMsAgo(slot.lease.leasedAt, now)}`
  }
  if (row.state === 'held' && slot?.held) return WORDS.since(formatRelativeMsAgo(slot.held.since, now))
  if (row.state === 'ready' && slot?.parked) return WORDS.keptForItsChatOn(slot.parked.branch)
  if (row.state === 'ready' && slot?.kept) return WORDS.keptBecause(slot.kept)
  if (row.state === 'ready' && slot?.lastBranch) return WORDS.lastOn(slot.lastBranch)
  if (row.keptBecause && row.state === 'other') return row.keptBecause
  return ''
}

function RowDetail({ row, now, actions, busy }: { row: WorktreeRow; now: number; actions: RowActions; busy: boolean }) {
  const slot = row.slot
  const entry = row.entry
  const items = (
    [
      {
        term: WORDS.path,
        description: <span className="break-all font-mono">{row.path}</span>,
      },
      row.branch
        ? {
            term: WORDS.branch,
            description: <span className="font-mono">{row.branch}</span>,
          }
        : null,
      slot?.baseRef
        ? {
            term: row.state === 'ready' ? WORDS.at : WORDS.forkedFrom,
            description: (
              <span className="font-mono">
                {slot.baseRef}
                {slot.baseSha ? ` ${slot.baseSha.slice(0, 7)}` : ''}
              </span>
            ),
          }
        : null,
      row.chat
        ? {
            term: WORDS.chat2,
            description: WORDS.chatTitle(row.chat.title, Boolean(row.chat.settled)),
          }
        : null,
      slot?.lease
        ? {
            term: WORDS.leased,
            description: WORDS.returnsToThePoolWhen(
              formatRelativeMsAgo(slot.lease.leasedAt, now),
              Boolean(slot.lease.agentId),
            ),
          }
        : null,
      slot ? { term: WORDS.leasesServed, description: String(slot.uses) } : null,
      slot?.lastBranch && row.state === 'ready' ? { term: WORDS.lastBranch, description: slot.lastBranch } : null,
      slot?.error ? { term: WORDS.lastError, description: slot.error } : null,
      row.keptBecause && !slot ? { term: WORDS.kept, description: row.keptBecause } : null,
      slot?.kept && row.state === 'ready'
        ? {
            term: WORDS.kept,
            description: WORDS.staysOnDiskUntilIts(slot.kept.charAt(0).toUpperCase(), slot.kept.slice(1)),
          }
        : null,
    ] as Array<DefinitionItem | null>
  ).filter((item): item is DefinitionItem => item !== null)
  const parts = (slot?.size ?? entry?.size)?.parts ?? []
  const total = (slot?.size ?? entry?.size)?.bytes ?? 0

  return (
    <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-8">
      <div className="min-w-0">
        {row.state === 'held' ? (
          <p className="mb-3 text-body text-[color:var(--text-default)]">
            {slot?.held?.detail ?? WORDS.theChatWasDoneWith}
          </p>
        ) : null}
        <DefinitionList layout="compact-grid" items={items} />
        {entry?.changes.length ? (
          <pre className="mt-3 overflow-x-auto rounded-[var(--radius-chip)] bg-[color:var(--bg-well)] px-3 py-2 font-mono text-meta text-[color:var(--text-default)]">
            {entry.changes.map((change) => `${change.code.padEnd(2)} ${change.path}`).join('\n')}
            {(entry.changedPaths ?? 0) > entry.changes.length
              ? WORDS.andMore((entry.changedPaths ?? 0) - entry.changes.length)
              : ''}
          </pre>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {row.state === 'held' ? (
            <>
              <PrimaryButton size="xs" disabled={busy} onClick={() => actions.held(row, 'commit')}>
                {WORDS.commitToBranch(row.branch)}
              </PrimaryButton>
              <OutlineButton size="xs" disabled={busy} onClick={() => actions.held(row, 'stash')}>
                {WORDS.stashAndReuse}
              </OutlineButton>
              <OutlineButton size="xs" disabled={busy} onClick={() => actions.held(row, 'keep')}>
                {WORDS.keepItOutOfThe}
              </OutlineButton>
              <GhostButton size="xs" tone="danger" disabled={busy} onClick={() => actions.held(row, 'discard')}>
                {WORDS.discardChanges}
              </GhostButton>
            </>
          ) : null}
          {row.state === 'ready' ? (
            <>
              <OutlineButton size="xs" disabled={busy} onClick={() => actions.clearIgnored(row)}>
                {WORDS.clearIgnoredFiles}
              </OutlineButton>
              <GhostButton size="xs" tone="danger" disabled={busy} onClick={() => actions.remove(row)}>
                {WORDS.removeFromThePool}
              </GhostButton>
            </>
          ) : null}
          {row.state !== 'missing' && revealable(row.path) ? (
            <GhostButton size="xs" onClick={() => void window.api.showItemInFolder(row.path)}>
              {revealLabel(hostPlatform())}
            </GhostButton>
          ) : null}
        </div>
      </div>
      <div className="min-w-0">
        <div className="mb-2 text-meta font-medium text-[color:var(--text-muted)]">{WORDS.onDisk}</div>
        {parts.length === 0 ? (
          <p className="text-meta text-[color:var(--text-subtle)]">{WORDS.notMeasuredYet}</p>
        ) : (
          <ul className="space-y-1.5">
            {parts.map((part) => (
              <li key={part.name} className="text-meta">
                <div className="flex justify-between gap-3">
                  <span className="truncate font-mono text-[color:var(--text-default)]">{partLabel(part.name)}</span>
                  <span className="tabular-nums text-[color:var(--text-muted)]">{formatBytes(part.bytes)}</span>
                </div>
                <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-[color:var(--bg-well)]">
                  <span
                    className="block h-full bg-[color:var(--text-subtle)]"
                    style={{ width: `${total ? Math.max(1, (part.bytes / total) * 100) : 0}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
