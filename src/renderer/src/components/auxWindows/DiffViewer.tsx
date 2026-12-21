import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { DiffOnMount } from '@monaco-editor/react'
import { DiffEditor } from '../editor/MonacoEditor'
import type { DiffEditorHandle } from './diffEditorHandle'
import { RibbonDiffEditor, type RibbonDiffEditorHandle } from './RibbonDiffEditor'
import type * as Monaco from 'monaco-editor'
import type { GitRepoState } from '../../hooks/useGitStatus'
import { hunkKey, type GitHunkView } from '../../../../shared/git/hunks'
import { hunkOwnerId, normalizeChangelistPath, type Changelist } from '../../../../shared/git/changelists'
import { detectLanguage, isImageFile } from '../../utils/files'
import { DiffScopeFilter, DiffScopeNote } from './DiffScopeFilter'
import { DiffWindowChromeContext, type DiffWindowChrome } from './diffWindowChrome'
import type { BranchDiffItem } from './branchSteps'
import type { DiffViewerSource } from './diffViewerSource'
import type { DiffSource } from './diffSource'
import { useGitDiffSource } from './gitDiffSource'
import { usePairedDiffSource } from './pairedDiffSource'
import { remeasureMonacoFontsOnLoad, useCodeFontFamily } from '../../utils/fonts'
import { useMonacoBaseTheme } from '../../hooks/useAppTheme'
import { findDiffFocusIndex, searchDiffFiles, type DiffFileItem } from './diffFileList'
import {
  countViewed,
  diffViewedKey,
  fingerprintDiffContent,
  isDiffViewed,
  nextUnviewedIndex,
  withViewedMark,
} from './diffViewedMarks'
import { useDiffViewedMarks } from './useDiffViewedMarks'
import { navigateFile, nextDiffPosition, resolveEdgeHunkIndex, takesNavigationKey } from './diffNavigation'
import {
  Checkbox,
  EmptyState,
  IconButton,
  GearGlyph,
  InlineNotice,
  LinkButton,
  MenuItem,
  MicroChip,
  NextDifferenceGlyph,
  NextFileGlyph,
  OpenInEditorGlyph,
  OutlineButton,
  Popover,
  PreviousDifferenceGlyph,
  PreviousFileGlyph,
  CollapseUnchangedGlyph,
  InboxSearchInput,
  SegmentedControl,
  Select,
  SideBySideGlyph,
  Toolbar,
  ToolbarButton,
  ToolbarDivider,
  Tooltip,
  UnifiedGlyph,
  roveMenuFocus,
} from '../ui'
import { MENU_LIST_CLASS } from '../ui/menuClasses'
import { FOCUS_RING_INSET_CLASS } from '../ui/tokens'
import { TITLE_BAR_HEIGHT, TRAFFIC_LIGHT_INSET } from '../workspace/AppTitleBar'
import { WindowCloseButton } from '../workspace/WindowControls'
import { DiffChatToolbar } from './DiffChatToolbar'
import { diffSelectionQuote, type DiffChatSelection } from './diffToChat'
import { deliverQuoteToWorkspaceChat } from '../panels/agentChat/composerHandoff'
import { usePaneHost } from '../workspace/pane/paneHost'
import { openExternalFileWindow } from './openFileWindow'
import { openFileSurface } from '../../utils/openFileSurface'
import { configureMonacoLanguages } from '../../utils/patchLanguage'
import { revealEditorRange } from '../../utils/agentEditorReveal'
import type { EditorRange } from '../../../../shared/editor-reveal'
import type { GitFileStatus } from '../../../../shared/electron-api'
import type { DiffScopeSelection } from '../../../../shared/workspace'
import { isTurnItem, turnSpanKeyOf, type TurnCheckpointReader } from './turnScopes'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { writeAuxWindowSetting } from './auxSettingsWrite'
import { getGitEntry } from '../../hooks/useGitStatus'
import type { DiffViewMode } from '../../store/slices/settingsSlice'
import { hunkGutterLine } from '../../../../shared/git/hunks'
import { HunkGutter, GLYPH_MARGIN_LANE_CENTER, type GlyphMarginHost } from './HunkGutter'
import { hunkBoxes, hunkFileKey } from './hunkGutterModel'
import { useFileHunks } from './useFileHunks'
import { isTourItem } from './tours/tourModel'
import { TourMenu } from './tours/TourMenu'
import { useTourPlayer, useTourState, type TourHostState } from './tours/useTourMode'
import {
  DEFAULT_DIFF_EDITOR_PREFS,
  diffEditorOptions,
  differenceCounterLabel,
  includeAction,
  includeBoxState,
  isIncludable,
  liveDiffEditorOptions,
  type DiffEditorPrefs,
  type IncludeBoxState,
} from './diffToolbarModel'
import { DiffFileTree, DiffFileTreeColumn, FilesColumnGlyph } from './DiffFileTree'
import {
  DEFAULT_EDITOR_TREE_PREFS,
  DIFF_PANE_TREE_PREFS_KEY,
  DIFF_WINDOW_TREE_PREFS_KEY,
  readTreeColumnPrefs,
  writeTreeColumnPrefs,
  type EditorTreePrefs,
} from './editorTreePrefs'
import { copy as appCopy } from '../../../../shared/copy'

// The diff viewer: the changed-file list, a read-only Monaco DiffEditor, and
// hunk navigation that flows across files. Two hosts render it — the
// standalone aux window (DiffViewerWindow) and the workspace pane's Diff tab
// (browser-pane epic) — and the only thing that differs is the band above it:
// the window draws a title bar with the traffic-light inset and closes on
// Escape; the pane draws a panel-header band with an "Open in separate
// window" action and scopes its arrow keys to itself.
//
// Those two band actions are also the sticky preference's only writers:
// opening a diff in the window says "this is where
// diffs go", showing it in the app says the opposite, and the next Git row
// obeys that remembered choice. There is no drag-a-tab-out gesture in
// the pane strip for any kind, so the buttons ARE the gesture.

export type DiffViewerVariant = 'window' | 'pane'

type Props = {
  repoRoot: string
  focusPath: string | null
  focusKind: 'staged' | 'unstaged' | null
  /**
   * Show only one changelist's files (`changelistOwnerId`, agent changelists).
   * Null/absent is "All changes" and is the whole of the pre-changelist
   * behaviour: no extra read, no extra chrome, the same file list.
   *
   * It is the filter the viewer OPENS on, not the filter it is stuck with — the
   * header strip's select is the person's copy of it, and a list that has since
   * been deleted degrades to all changes with the strip saying so.
   */
  changelistId?: string | null
  /**
   * The workspace this diff belongs to. The pane host knows it outright; the
   * window host carries it as a URL param so "Show in the app" can name the
   * pane it hands the diff back to. Null in a window opened before the param
   * existed — the action hides rather than guessing a workspace.
   */
  workspaceId?: string | null
  variant?: DiffViewerVariant
  /** Pane host only: the canonical count of the view, for the tab strip; null once the viewer is gone. */
  onItemCountChange?: (count: number | null) => void
  /**
   * Show the branch's commits as steps above the file list
   * (the-diff-an-agent-made / changed-files-and-commit-steps). Pane only: the
   * aux window is opened on one file from the working tree and has no branch to
   * step through.
   */
  branchSteps?: boolean
  /**
   * An agent's reveal (editor.open_diff): show only these repo-relative paths,
   * with a "Showing 3 of 40 changed files · Show all" line as the way back.
   * Null shows every file, which is every diff a person opens.
   */
  pathsFilter?: readonly string[] | null
  /** The lines of `focusPath` to land on and briefly highlight, on `focusSide`. */
  focusRange?: EditorRange | null
  focusSide?: 'modified' | 'original'
  /** The branch step or the chat's turn to open on (pane only); applied again whenever `revealKey` changes. */
  focusStep?: DiffScopeSelection | null
  /** Changes with every agent reveal, so the same range or filter can be shown twice. */
  revealKey?: string | null
  /** The step an earlier mount had open, as the host keeps it (pane only). */
  keptStep?: { step: DiffScopeSelection; afterReveal: string | null } | null
  /** The step open now changed; the host keeps it for the next mount. */
  onKeepStep?: (kept: { step: DiffScopeSelection; afterReveal: string | null }) => void
  /** The chat that this checkout's diff belongs to, whose turns the filter offers (pane only). */
  chatTurns?: TurnCheckpointReader | null
  /**
   * The diff tours this viewer holds, as its host keeps them across a remount:
   * the tour it had open (and whether it was playing), and a tour an agent has
   * just written. Nothing plays until the owner presses Start.
   */
  tourHost?: TourHostState | null
  /** The owner has seen the offered tour (started it or put it off); the host clears its "tour ready" mark. */
  onTourOfferTaken?: () => void
  /** The tour the viewer has open changed; the host keeps it for the next mount. */
  onTourCurrentChange?: (current: TourHostState['current']) => void
  /** Whether this viewer is on screen now — `tour.goto` moves only a viewer the owner can see. Defaults to true. */
  visible?: boolean
  /**
   * A checkout on another machine, read from it (a paired machine's chat,
   * `conversation-changes`): the same viewer, its branch steps and files read
   * there in place of this computer's git. Null reads this computer's
   * checkout. It has no folder here, so what opens one (Open in editor, the
   * tree's menu, a separate window) and what belongs to this computer's
   * checkout (tours, changelists) are not offered.
   */
  source?: DiffViewerSource | null
}

type DiffContent =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'binary' }
  | { state: 'too-large' }
  | { state: 'ready'; original: string; modified: string; language: string }

const NO_CHANGELISTS: Changelist[] = []
const NO_DIRECTORY_STATUS: Record<string, GitFileStatus> = {}
const NO_REFRESH = async (): Promise<void> => {}

/** The changelist select's "no filter" option. Not a list id — the model has no
 *  id for "everything", and inventing one would put a phantom list in front of
 *  every function that takes one. */
const ALL_CHANGES = '__all-changes__'

// The narrowest body that shows two sides: the width below which Monaco's own
// diff editor switched to one column (`renderSideBySideInlineBreakpoint`'s
// default), kept so the switch happens where it always has.
const SIDE_BY_SIDE_MIN_WIDTH = 900

// Two reads of the same file that say the same thing. The live re-read below
// drops a result that matches what is on screen, so an unchanged file costs two
// file reads and no render — no model reset, no scroll jump, no diff recompute.
function sameDiffContent(a: DiffContent, b: DiffContent): boolean {
  if (a.state !== b.state) return false
  if (a.state === 'ready' && b.state === 'ready') {
    return a.original === b.original && a.modified === b.modified && a.language === b.language
  }
  if (a.state === 'error' && b.state === 'error') return a.message === b.message
  return true
}

// One file's diff as the viewer draws it: the source's two sides, in the
// language that the file's name says. A picture is never read as text, but an
// SVG file is text, so its two sides are read and shown.
function isPictureFile(path: string): boolean {
  return isImageFile(path) && !/\.svg$/iu.test(path)
}

async function loadDiffContent(read: DiffSource['read'], item: DiffFileItem): Promise<DiffContent> {
  const language = detectLanguage(item.relativePath)
  if (isPictureFile(item.path) || isPictureFile(item.relativePath)) {
    return { state: 'binary' }
  }
  const sides = await read(item)
  return sides.state === 'ready' ? { ...sides, language } : sides
}

// The window's way home: the same diff in the workspace's own Diff tab, which
// shows in a window of its own (diffShowsInWindow) with the branch steps, tours
// and changelist default this one lacks.
function ShowInAppButton({ onClick }: { onClick: () => void }) {
  return (
    <Tooltip content={appCopy.auxWindows.diffViewer.showInTheApp} placement="bottom">
      <ToolbarButton ariaLabel={appCopy.auxWindows.diffViewer.showInTheApp} onClick={onClick}>
        <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
          <rect x="2.5" y="3" width="11" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M10 3v10" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </ToolbarButton>
    </Tooltip>
  )
}

/**
 * The gear: the reading options that are not worth a band item each — word
 * wrap, and whether whitespace-only changes count. Folding the unchanged lines
 * away is a band item of its own, because it is the one that people reach for. Grouping them keeps the
 * reading controls together. `ToolbarButton menu` draws the corner triangle and says
 * `aria-haspopup`; the rows are the kit's `menuitemcheckbox`, because each one
 * is a state and not an action.
 */
function DiffSettingsMenu({
  prefs,
  onChange,
}: {
  prefs: DiffEditorPrefs
  onChange: (patch: Partial<DiffEditorPrefs>) => void
}) {
  const [open, setOpen] = React.useState(false)
  const surfaceRef = React.useRef<HTMLElement | null>(null)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      ariaLabel={appCopy.auxWindows.diffViewer.diffSettings}
      popupRole="menu"
      placement="bottom-end"
      onOpenAutoFocus={(surface) => {
        surfaceRef.current = surface
        surface.querySelector<HTMLButtonElement>('[data-menu-item="true"]')?.focus()
      }}
      surfaceClassName={`min-w-[11rem] ${MENU_LIST_CLASS}`}
      renderTrigger={({ ref, togglePopover }) => (
        <Tooltip content={appCopy.auxWindows.diffViewer.diffSettings} placement="bottom">
          <ToolbarButton
            ref={ref}
            ariaLabel={appCopy.auxWindows.diffViewer.diffSettings}
            menu
            expanded={open}
            onClick={togglePopover}
          >
            <GearGlyph />
          </ToolbarButton>
        </Tooltip>
      )}
    >
      <MenuItem
        checked={prefs.wordWrap}
        onClick={() => onChange({ wordWrap: !prefs.wordWrap })}
        onKeyDown={(event) => roveMenuFocus(event, surfaceRef.current)}
      >
        {appCopy.auxWindows.diffViewer.wordWrap}
      </MenuItem>
      <MenuItem
        checked={prefs.ignoreTrimWhitespace}
        onClick={() => onChange({ ignoreTrimWhitespace: !prefs.ignoreTrimWhitespace })}
        onKeyDown={(event) => roveMenuFocus(event, surfaceRef.current)}
      >
        {appCopy.auxWindows.diffViewer.ignoreWhitespace}
      </MenuItem>
    </Popover>
  )
}

// The aux window's empty states were their own dialect: bare centred
// mono text, no CTA, and copy a person is meant to READ rendered in
// `--text-disabled` — the ink of a dead control. They are the kit's `EmptyState`
// now; a failure is the kit's notice, because a failure is not an empty state.
function CenteredMessage({ children }: { children: React.ReactNode }) {
  return <EmptyState title={children} />
}

function CenteredError({ message }: { message: string }) {
  return (
    <div className="flex h-full items-center justify-center px-6">
      <InlineNotice tone="error" className="max-w-md">
        {message}
      </InlineNotice>
    </div>
  )
}

/**
 * What the content becomes while the NEXT file's diff is being read.
 *
 * The answer is "the file you were looking at", and that is the whole of
 * finding 13. Routing a file step through `{ state: 'loading' }` made
 * `DiffBody` return the message component instead of the editor, which is a
 * different element type — so React unmounted Monaco and mounted it again on
 * every press of ↓. The live re-read path never did this: it swaps the two
 * texts under a mounted editor, and a file step is the same move with a
 * different pair of texts.
 *
 * A message is still the right answer where there is no editor to keep: the
 * first read of a window, and a step into another repository, where the diff on
 * screen is not merely stale but about somewhere else.
 */
export function contentAcrossTargetChange(previous: DiffContent, sameRepo: boolean): DiffContent {
  return previous.state === 'ready' && sameRepo ? previous : { state: 'loading' }
}

/**
 * Exported for `DiffViewer.remount.test.tsx`, which calls it as a plain
 * function (it holds no hooks, deliberately) and reads the element it returns.
 * The view decides the editor: side by side is the ribbon editor, and unified
 * is Monaco's own diff editor, so changing the view mounts the other one. Two
 * calls whose only difference is any other preference must return an element
 * of the same `type` and the same `key`, because that, and nothing else, is
 * what decides whether React remounts the editor.
 */
export function DiffBody({
  content,
  repoState,
  currentItem,
  view,
  onMount,
  onRibbonMount,
  monacoTheme,
  options,
  stepLoading,
}: {
  content: DiffContent
  repoState: GitRepoState
  currentItem: DiffFileItem | null
  /** The view on screen, which is the person's choice unless a tour or a narrow window decides it. */
  view: DiffViewMode
  onMount: DiffOnMount
  onRibbonMount: (editor: RibbonDiffEditorHandle, monaco: typeof Monaco) => void
  monacoTheme: 'vs' | 'vs-dark'
  /** The construction options, already carrying the current preferences. */
  options: Monaco.editor.IStandaloneDiffEditorConstructionOptions
  /** A branch step's file list is still being read. */
  stepLoading?: boolean
}) {
  if (repoState === 'not-git')
    return <CenteredMessage>{appCopy.auxWindows.diffViewer.notAGitRepository}</CenteredMessage>
  if (!currentItem) {
    if (repoState === 'loading' || repoState === 'idle')
      return <CenteredMessage>{appCopy.auxWindows.diffViewer.loadingChanges}</CenteredMessage>
    // `repoState` goes ready as soon as `git status` returns, which is well
    // before a step's own diff resolves. Without this the pane asserts "No
    // changed files." — confidently, and wrongly — for the whole of that read.
    if (stepLoading) return <CenteredMessage>{appCopy.auxWindows.diffViewer.loadingChanges}</CenteredMessage>
    return <CenteredMessage>{appCopy.auxWindows.diffViewer.noChangedFiles}</CenteredMessage>
  }
  if (content.state === 'loading') return <CenteredMessage>{appCopy.auxWindows.diffViewer.loadingDiff}</CenteredMessage>
  if (content.state === 'error') return <CenteredError message={content.message} />
  if (content.state === 'binary')
    return <CenteredMessage>{appCopy.auxWindows.diffViewer.binaryFileDiffNotShown}</CenteredMessage>
  if (content.state === 'too-large')
    return <CenteredMessage>{appCopy.auxWindows.diffViewer.fileIsTooLargeTo}</CenteredMessage>

  if (view === 'side-by-side')
    return (
      <RibbonDiffEditor
        theme={monacoTheme}
        original={content.original}
        modified={content.modified}
        language={content.language}
        options={options}
        onMount={onRibbonMount}
      />
    )
  return (
    <DiffEditor
      height="100%"
      beforeMount={configureMonacoLanguages}
      theme={monacoTheme}
      original={content.original}
      modified={content.modified}
      language={content.language}
      // The wrapper disposes the models BEFORE the editor on unmount, and
      // Monaco 0.55's diff widget asserts on a model that vanishes under it
      // ("TextModel got disposed before DiffEditorWidget model got reset").
      // Keep them, and dispose them after the editor is gone (see onMount).
      keepCurrentOriginalModel
      keepCurrentModifiedModel
      // NO `key` here, and none above: the other preferences reach Monaco
      // through `options` at construction and through `editor.updateOptions`
      // afterwards (diffToolbarModel), never through a new element. A key that
      // moved with them would dispose the models under the diff widget
      // mid-reset, which is the exact failure the workaround above exists for.
      options={options}
      onMount={onMount}
    />
  )
}

/** What the viewer takes from its host, whatever its source is. */
type HostProps = Omit<
  Props,
  'repoRoot' | 'changelistId' | 'branchSteps' | 'focusStep' | 'keptStep' | 'onKeepStep' | 'source' | 'chatTurns'
>

/**
 * The viewer as its hosts open it: on this computer's checkout, read through
 * git, or on a paired machine's chat with `source`. Each is a diff source
 * (diffSource.ts), and the viewer draws what its source offers.
 */
export function DiffViewer({
  repoRoot,
  changelistId = null,
  branchSteps = false,
  focusStep = null,
  keptStep = null,
  onKeepStep,
  source = null,
  chatTurns = null,
  ...host
}: Props) {
  const steps = { branchSteps, focusStep, revealKey: host.revealKey ?? null, keptStep, onKeepStep }
  return source ? (
    <PairedDiffViewer paired={source} steps={steps} host={host} />
  ) : (
    <GitDiffViewer input={{ repoRoot, changelistId, turns: chatTurns, ...steps }} host={host} />
  )
}

function GitDiffViewer({
  input,
  host,
}: {
  input: Omit<Parameters<typeof useGitDiffSource>[0], 'workspaceId' | 'focusPath' | 'focusKind'>
  host: HostProps
}) {
  const source = useGitDiffSource({
    ...input,
    workspaceId: host.workspaceId ?? null,
    focusPath: host.focusPath,
    focusKind: host.focusKind,
  })
  return <DiffSourceViewer {...host} source={source} />
}

function PairedDiffViewer({
  paired,
  steps,
  host,
}: {
  paired: DiffViewerSource
  steps: Parameters<typeof usePairedDiffSource>[1]
  host: HostProps
}) {
  const source = usePairedDiffSource(paired, steps)
  return <DiffSourceViewer {...host} source={source} />
}

/**
 * The viewer on any diff source: the files it holds, each file's two sides,
 * and the controls of what else the source offers. A source that offers none
 * of git's capabilities draws none of git's controls.
 */
export function DiffSourceViewer({
  source,
  focusPath,
  focusKind,
  workspaceId = null,
  variant = 'window',
  onItemCountChange,
  pathsFilter = null,
  focusRange = null,
  focusSide = 'modified',
  revealKey = null,
  tourHost = null,
  onTourOfferTaken,
  onTourCurrentChange,
  visible = true,
}: HostProps & { source: DiffSource }) {
  const repoState = source.state
  const treeRevision = source.revision
  const include = source.include ?? null
  const changelists = source.changelists ?? null
  const filterList = changelists?.list ?? null
  const lists = changelists?.lists ?? NO_CHANGELISTS
  const isMac = window.api.platform === 'darwin'
  const monacoTheme = useMonacoBaseTheme()

  // ── Diff tours ──────────────────────────────────────────────────────────
  // While a tour plays, the viewer steps through the tour's files instead of
  // the working tree's or a commit step's: one list swapped for another under
  // the same mounted editor (tours/useTourMode). An agent's `paths` narrowing
  // below applies to the ordinary list only.
  // Tours are written and played in this computer's checkouts.
  const tourState = useTourState({ workspaceId: source.tours ? workspaceId : null, host: tourHost, visible })
  const unnarrowedItems = source.files
  // The agent's `paths` narrowing. The person owns it from the first click on
  // "Show all"; a new reveal (a new key) narrows again.
  const pathsKey = pathsFilter && pathsFilter.length > 0 ? `${revealKey ?? ''}\n${pathsFilter.join('\n')}` : null
  const [pathsShownAll, setPathsShownAll] = useState<string | null>(null)
  const narrowing = pathsKey !== null && pathsShownAll !== pathsKey
  const narrowedItems = useMemo(() => {
    if (!narrowing || !pathsFilter) return unnarrowedItems
    const wanted = new Set(pathsFilter.map(normalizeChangelistPath))
    return unnarrowedItems.filter((item) => wanted.has(normalizeChangelistPath(item.relativePath)))
  }, [narrowing, pathsFilter, unnarrowedItems])
  const narrowedCounts = useMemo(() => {
    if (!narrowing) return null
    const distinct = (list: DiffFileItem[]): number => new Set(list.map((item) => item.relativePath)).size
    return { shown: distinct(narrowedItems), total: distinct(unnarrowedItems) }
  }, [narrowing, narrowedItems, unnarrowedItems])
  const items = tourState.items ?? narrowedItems

  useEffect(() => {
    onItemCountChange?.(items.length)
  }, [items.length, onItemCountChange])
  useEffect(() => () => onItemCountChange?.(null), [onItemCountChange])

  const [currentIndex, setCurrentIndex] = useState(-1)
  const initializedRef = useRef(false)
  const currentPathKeyRef = useRef<string | null>(null)
  // The PATH alone, without the kind. Including a file moves it between the
  // staged and unstaged groups — the entry the key names disappears and a new
  // one for the same file appears — so this is what the anchor falls back to
  // before it gives up and clamps to a neighbour (T4: the include box must not
  // walk the person off the file they just included).
  const currentPathRef = useRef<string | null>(null)

  // Initialise focus once the first status snapshot arrives, then keep the cursor
  // anchored to the same (path, kind) as the list changes underneath us (file
  // saved / staged). If the focused entry disappears, clamp into range.
  useEffect(() => {
    if (items.length === 0) {
      setCurrentIndex(-1)
      currentPathKeyRef.current = null
      currentPathRef.current = null
      return
    }
    if (!initializedRef.current) {
      const index = findDiffFocusIndex(items, focusPath, focusKind)
      const resolved = index >= 0 ? index : 0
      initializedRef.current = true
      setCurrentIndex(resolved)
      currentPathKeyRef.current = keyFor(items[resolved])
      currentPathRef.current = items[resolved]?.path ?? null
      return
    }
    const previousKey = currentPathKeyRef.current
    const keptIndex = previousKey ? items.findIndex((item) => keyFor(item) === previousKey) : -1
    if (keptIndex >= 0) {
      if (keptIndex !== currentIndex) setCurrentIndex(keptIndex)
      currentPathRef.current = items[keptIndex]?.path ?? null
      return
    }
    // Same file, other group: including or excluding the open file is the one
    // thing that reliably does this, and following it is what makes the header
    // strip's checkbox feel like a checkbox rather than a jump.
    const previousPath = currentPathRef.current
    const samePathIndex = previousPath ? items.findIndex((item) => item.path === previousPath) : -1
    if (samePathIndex >= 0) {
      if (samePathIndex !== currentIndex) setCurrentIndex(samePathIndex)
      currentPathKeyRef.current = keyFor(items[samePathIndex])
      return
    }
    const clamped = Math.min(Math.max(currentIndex, 0), items.length - 1)
    setCurrentIndex(clamped)
    currentPathKeyRef.current = keyFor(items[clamped])
    currentPathRef.current = items[clamped]?.path ?? null
  }, [items, focusPath, focusKind, currentIndex])

  const currentItem = currentIndex >= 0 ? (items[currentIndex] ?? null) : null

  const [content, setContent] = useState<DiffContent>({ state: 'loading' })
  // Viewed marks (diffViewedMarks.ts): working-tree and commit-step files can
  // be ticked off as read; a tour's stops are the agent's, not a review list.
  const viewedEnabled = Boolean(source.viewed) && !tourState.items
  const viewed = useDiffViewedMarks({
    repoRoot: viewedEnabled ? source.root : null,
    items,
    revision: treeRevision,
    ready: repoState === 'ready',
    complete: Boolean(source.viewed?.complete) && !narrowing,
    active: visible,
    currentKey: currentItem ? diffViewedKey(currentItem) : null,
    load: (item) => loadDiffContent(source.read, item),
    probe: (item) => source.viewed?.probe(item) ?? Promise.resolve(null),
  })
  // Which file the content on screen was read for: a step keeps the previous
  // file's diff drawn while the next one loads, and that diff must not be
  // measured against the next file's mark.
  const [contentFor, setContentFor] = useState<string | null>(null)
  const currentKey = currentItem ? diffViewedKey(currentItem) : null
  const contentFingerprint = useMemo(
    () => (contentFor !== null && contentFor === currentKey ? fingerprintDiffContent(content) : null),
    [content, contentFor, currentKey],
  )
  const noteViewedContent = viewed.noteContent
  useEffect(() => {
    if (currentItem && contentFingerprint !== null) noteViewedContent(currentItem, contentFingerprint)
    // The fingerprint is what moves; the item is read with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentFingerprint, noteViewedContent])
  const currentViewed =
    Boolean(currentItem) && contentFingerprint !== null && isDiffViewed(viewed.marks, currentItem!, contentFingerprint)
  const viewedCount = countViewed(viewed.marks, items)
  // Read by the target effect, which has to know what is on screen without
  // depending on it — depending on `content` would re-read the diff every time
  // the diff was read.
  const contentRef = useRef<DiffContent>(content)
  contentRef.current = content
  const diffEditorRef = useRef<DiffEditorHandle | null>(null)
  // The MODIFIED editor and the lane its glyph margin hangs widgets in — the
  // two things the per-hunk include boxes need. State rather than a ref
  // because the boxes are React's to render and must appear when Monaco does.
  const [gutterHost, setGutterHost] = useState<{ editor: GlyphMarginHost; lane: number } | null>(null)
  // The editor and Monaco itself, for the tour layer — state, like the gutter
  // host, because the layer is React's to draw and must follow the mount.
  const [mountedEditor, setMountedEditor] = useState<{
    editor: DiffEditorHandle
    monaco: typeof Monaco
    /** Which editor it is: the ribbon editor side by side, or Monaco's diff editor. */
    kind: DiffViewMode
  } | null>(null)
  // The last diff Monaco drew and which item it was for: a tour step is placed
  // on a file only once that file's diff is the one on screen.
  const [diffState, setDiffState] = useState<{ version: number; key: string | null }>({ version: 0, key: null })
  const tourActiveRef = useRef(false)
  const tourPlayingKeysRef = useRef<Monaco.editor.IContextKey<boolean>[]>([])
  const tourKeyRef = useRef<(direction: 'next' | 'prev') => void>(() => {})
  // The tour's `]` / `[` outside the editor (the strip, the step list), read
  // through a ref by key handlers declared before the tour itself is.
  const tourHandleKeyRef = useRef<(event: KeyboardEvent | React.KeyboardEvent) => boolean>(() => false)
  // Where the stepper stops, in order down the file. TWO sources, and which is
  // authoritative is finding 9: the counter reads git's `-U0` hunks while the
  // stepper read Monaco's `getLineChanges()`, and with `ignoreTrimWhitespace`
  // on Monaco can find nothing to step through in a file the counter says has
  // two differences — so ↓ walked straight past it. git's hunks win whenever
  // git has answered; Monaco's are the fallback for the files git has no hunks
  // for (a branch step, a file whose read has not landed).
  const monacoStepsRef = useRef<DiffStep[]>([])
  const gitStepsRef = useRef<DiffStep[] | null>(null)
  const diffSteps = (): DiffStep[] => gitStepsRef.current ?? monacoStepsRef.current
  const hunkIndexRef = useRef(0)
  const pendingEdgeRef = useRef<'first' | 'last' | null>(null)

  // A retarget after the first snapshot — the pane's Git tab activating another
  // row while the viewer is mounted — moves the cursor without a remount:
  // remounting disposes Monaco's models under the diff widget mid-reset.
  //
  // `focusKeyRef` is the request that has been dealt with. A request that
  // comes with another scope, such as a turn's card opened over Uncommitted,
  // arrives before that scope's files do. So a request is dealt with only once
  // a list that has settled holds its file. Until then it waits, and a file
  // that the person picks in the meantime sets it aside.
  const askedFocusKey = `${focusPath ?? ''}::${focusKind ?? ''}`
  const askedFocusKeyRef = useRef(askedFocusKey)
  askedFocusKeyRef.current = askedFocusKey
  const focusKeyRef = useRef(askedFocusKey)
  const scoped = Boolean(source.scopes)
  const scopeLoading = Boolean(source.scopes?.loading)
  useEffect(() => {
    if (focusKeyRef.current === askedFocusKey) return
    if (!initializedRef.current || items.length === 0 || scopeLoading) return
    const index = findDiffFocusIndex(items, focusPath, focusKind)
    // findDiffFocusIndex falls back to 0 when nothing matches. In the working
    // tree that is harmless — the list IS the status — but a commit step holds
    // only its own files, so a Git-panel row for a file this step never touched
    // would silently move the cursor to an unrelated one. Stay put instead.
    if (scoped && focusPath && items[index]?.path !== focusPath) return
    focusKeyRef.current = askedFocusKey
    if (index < 0) return
    hunkIndexRef.current = 0
    pendingEdgeRef.current = null
    currentPathKeyRef.current = keyFor(items[index])
    currentPathRef.current = items[index]?.path ?? null
    setCurrentIndex(index)
  }, [askedFocusKey, focusPath, focusKind, items, scoped, scopeLoading])

  // One token for every read in flight, target change and live re-read alike:
  // whoever started last is the only one allowed to land.
  const loadSeqRef = useRef(0)
  // A SECOND, monotonic token, taken only by the live re-reads below. They
  // cannot take `loadSeqRef`'s: incrementing it would cancel the target
  // effect's own in-flight read, and merely READING it (which is what the live
  // effect did until this was reviewed) hands two concurrent live re-reads the
  // same number, so the older one passes the check and lands last — the stale
  // text this whole effect exists to remove. Two counters, both checked on
  // resolve: the load token says "no file switch since", the live token says
  // "no newer live re-read since". Not extractable as a pure function without
  // lifting the whole read out of the component, so it is asserted here in
  // words rather than in a test.
  const liveSeqRef = useRef(0)
  // The item the live re-read should read, without making that effect depend on
  // the item (it must fire on the tree moving, and on nothing else).
  const currentItemRef = useRef<DiffFileItem | null>(null)
  currentItemRef.current = currentItem

  // Which source the content on screen was read from: its `read`, which is a
  // new function for a new place to read from. A step within one source may
  // keep the previous diff on screen; a change of source may not.
  const contentReadRef = useRef(source.read)
  // A turn scope can read the same file from other snapshots when the scope
  // moves, as from Latest turn to This conversation. Nothing else about the
  // file changes then.
  const currentTurnSpan = currentItem && isTurnItem(currentItem) ? turnSpanKeyOf(currentItem.span) : null

  useEffect(() => {
    if (!currentItem) {
      loadSeqRef.current += 1
      setContent({ state: 'loading' })
      monacoStepsRef.current = []
      setDifferenceCount(0)
      return
    }
    loadSeqRef.current += 1
    const token = loadSeqRef.current
    const sameRepo = contentReadRef.current === source.read
    contentReadRef.current = source.read
    const next = contentAcrossTargetChange(contentRef.current, sameRepo)
    if (next.state !== 'ready') {
      // Only when the editor is going away anyway: leaving these behind while
      // the previous file is still drawn is what keeps the stepper and the
      // counter describing what is actually on screen.
      monacoStepsRef.current = []
      setDifferenceCount(0)
    }
    setContent(next)
    hunkIndexRef.current = 0
    const loadingFor = diffViewedKey(currentItem)
    void loadDiffContent(source.read, currentItem).then((next) => {
      if (loadSeqRef.current !== token) return
      setContent(next)
      setContentFor(loadingFor)
    })
  }, [
    source.read,
    currentItem?.path,
    currentItem?.kind,
    // Stepping to another commit leaves path and kind identical while both sides
    // move; without these the pane would keep showing the previous step's diff.
    (currentItem as BranchDiffItem | null)?.originalRev,
    (currentItem as BranchDiffItem | null)?.modifiedRev,
    currentTurnSpan,
  ])

  // Live content. The file LIST re-read when the working tree moved; the open
  // file's content never did, so a save behind the window (an agent's edit, a
  // commit, a stash) left yesterday's text on screen until the person clicked
  // another row and back. This re-reads the same two sides on the status hook's
  // own debounced tick, WITHOUT going through the loading state: the editor
  // stays mounted, and the diff-update callback re-reveals the hunk the cursor
  // was on, so the position survives as well as it can.
  const appliedRevisionRef = useRef<number | null>(null)
  // A playing tour may read another checkout (a worktree agent's): its tree
  // ticks re-read the file on screen too, so the text and the tour's re-found
  // lines are measured against the same files.
  const liveRevision = treeRevision + tourState.tourTree
  useEffect(() => {
    if (appliedRevisionRef.current === liveRevision) return
    const previous = appliedRevisionRef.current
    appliedRevisionRef.current = liveRevision
    // Nothing to re-read until this viewer has seen a completed read: 0 is
    // "the hook has not answered yet", and the first real number is the read
    // the target effect above is already loading from.
    if (previous === null || previous === 0) return
    const item = currentItemRef.current
    if (!item) return
    const loadToken = loadSeqRef.current
    liveSeqRef.current += 1
    const liveToken = liveSeqRef.current
    void loadDiffContent(source.read, item).then((next) => {
      // A file switch during the read supersedes it: its own load is authoritative.
      if (loadSeqRef.current !== loadToken) return
      // And a LATER live re-read supersedes an earlier one: two ticks of the
      // status hook close together read the same two sides twice, and without
      // this the slower (older) read is free to land second.
      if (liveSeqRef.current !== liveToken) return
      setContent((previous) => (sameDiffContent(previous, next) ? previous : next))
      setContentFor(diffViewedKey(item))
    })
  }, [liveRevision, source.read])

  // The steppers, reachable from the mount callback above the definitions they
  // point at. Monaco keybindings are registered ONCE, at mount, and a keybinding
  // that closed over the first render's `navigate` would step from the file that
  // was open when the window opened.
  const navigateRef = useRef<(direction: 'next' | 'prev') => void>(() => {})
  const navigateWholeFileRef = useRef<(direction: 'next' | 'prev') => void>(() => {})

  const revealHunk = useCallback((index: number) => {
    const editor = diffEditorRef.current
    const steps = diffSteps()
    if (!editor || steps.length === 0) return
    const clamped = Math.min(Math.max(index, 0), steps.length - 1)
    const step = steps[clamped]
    hunkIndexRef.current = clamped
    // A pure deletion has no line on the modified side; reveal the original
    // there, otherwise the modified one (the diff editor syncs scroll).
    if (step.side === 'original') {
      editor.getOriginalEditor().revealLineInCenter(step.line)
      return
    }
    const modified = editor.getModifiedEditor()
    modified.revealLineInCenter(step.line)
    modified.setPosition({ lineNumber: step.line, column: 1 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // An agent's range on the focus file, waiting for that file's diff to be on
  // screen. Consumed once — after the viewer's own "land on the first hunk" —
  // so the lines the agent means are what the person sees, highlighted for a
  // beat, with the caret and the keyboard left alone.
  const pendingRangeRef = useRef<{ path: string; range: EditorRange; side: 'modified' | 'original' } | null>(null)
  const clearRangeHighlightRef = useRef<(() => void) | null>(null)
  const landPendingRange = useCallback(() => {
    const pending = pendingRangeRef.current
    const editor = diffEditorRef.current
    const item = currentItemRef.current
    if (!pending || !editor || !item) return
    if (item.path.replace(/\\/g, '/').toLowerCase() !== pending.path.replace(/\\/g, '/').toLowerCase()) return
    pendingRangeRef.current = null
    const side = pending.side === 'original' ? editor.getOriginalEditor() : editor.getModifiedEditor()
    window.requestAnimationFrame(() => {
      clearRangeHighlightRef.current?.()
      clearRangeHighlightRef.current = revealEditorRange(side, pending.range, { highlight: true, moveCaret: false })
    })
  }, [])
  // Keyed on the reveal alone: the range props are re-created by every host
  // render, and a new object is not a new request.
  const rangeRequestRef = useRef({ focusPath, focusRange, focusSide })
  rangeRequestRef.current = { focusPath, focusRange, focusSide }
  useEffect(() => {
    const request = rangeRequestRef.current
    if (!revealKey || !request.focusRange || !request.focusPath) return
    pendingRangeRef.current = { path: request.focusPath, range: request.focusRange, side: request.focusSide }
    // Already on screen (a retarget to the file that is showing): land now.
    if (contentRef.current.state === 'ready') landPendingRange()
  }, [revealKey, landPendingRange])
  useEffect(() => () => clearRangeHighlightRef.current?.(), [])

  // What every editor needs once it is mounted, whichever of the two it is.
  const attachEditor = useCallback(
    (editor: DiffEditorHandle, monaco: typeof Monaco, kind: DiffViewMode) => {
      diffEditorRef.current = editor
      setMountedEditor({ editor, monaco, kind })
      const original = editor.getOriginalEditor()
      const modifiedEditor = editor.getModifiedEditor()
      // The modified editor is drawn in both views: side by side it is the
      // right-hand side, and unified relays both sides into it. Every hunk
      // box goes here.
      const modified = modifiedEditor as unknown as GlyphMarginHost
      setGutterHost({
        editor: modified,
        lane: monaco.editor.GlyphMarginLane?.Center ?? GLYPH_MARGIN_LANE_CENTER,
      })
      editor.onDidDispose(() => {
        // Let go of the gutter first: its widgets belong to an editor that no
        // longer exists, and a later effect must not try to remove them from it.
        // Guarded on identity — a file switch mounts the next editor around the
        // same time this fires, and clearing unconditionally would blank a
        // gutter that has already been handed its new home.
        setGutterHost((current) => (current && current.editor === modified ? null : current))
        setMountedEditor((current) => (current && current.editor === editor ? null : current))
        // Changing the view unmounts this editor and mounts the other one; an
        // update meant for the new one must not reach this one.
        if (diffEditorRef.current === editor) diffEditorRef.current = null
      })
      // The keys, bound on BOTH sides' editors, so that they work from
      // whichever side has the keyboard. An old-side tour step plays in the
      // original editor, and side by side a person may click into either.
      //
      // Monaco has the keyboard whenever the diff is focused, and the window
      // listener deliberately keeps out of it (`takesNavigationKey`), so
      // without these F7 and ⌘↑ / ⌘↓ would simply stop working the moment a
      // person clicked into the text they are stepping through. `addCommand`
      // is how a keybinding is added to the editor that owns them, and it
      // supersedes nothing Monaco itself binds: F7 is unbound in a read-only
      // diff, and ⌘↑ / ⌘↓ are only its "cursor to top / bottom", which the
      // ⌘Home / ⌘End of the same editor still gives.
      //
      // `]` / `[` step a tour while the diff has the keyboard, and only while
      // one plays: the context key keeps both keys ordinary characters
      // otherwise, and neither touches F7 or ⌘↑ / ⌘↓.
      const keys: Monaco.editor.IContextKey<boolean>[] = []
      for (const side of [modifiedEditor, original]) {
        keys.push(side.createContextKey('builddogTourPlaying', tourActiveRef.current))
        side.addCommand(monaco.KeyCode.BracketRight, () => tourKeyRef.current('next'), 'builddogTourPlaying')
        side.addCommand(monaco.KeyCode.BracketLeft, () => tourKeyRef.current('prev'), 'builddogTourPlaying')
        side.addCommand(monaco.KeyCode.F7, () => navigateRef.current('next'))
        side.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.F7, () => navigateRef.current('prev'))
        side.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.DownArrow, () => navigateWholeFileRef.current('next'))
        side.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.UpArrow, () => navigateWholeFileRef.current('prev'))
        // "Add to chat" as an action of both sides' editors, so the editor's
        // own command list and ⌘⇧A reach the toolbar's field (DiffChatToolbar).
        side.addAction({
          id: 'builddog.diff.addSelectionToChat',
          label: appCopy.auxWindows.diffViewer.addSelectionToChat,
          keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyA],
          run: () => askChatRef.current(),
        })
      }
      tourPlayingKeysRef.current = keys
      editor.onDidUpdateDiff(() => {
        const changes = editor.getLineChanges() ?? []
        monacoStepsRef.current = changes.map(monacoStep)
        // The toolbar's counter reads this; the ref alone cannot re-render it.
        setDifferenceCount(changes.length)
        const drawnFor = currentItemRef.current
        setDiffState((current) => ({ version: current.version + 1, key: keyFor(drawnFor ?? undefined) }))
        // A tour places its own step; revealing a hunk here would scroll
        // under it.
        if (tourActiveRef.current) {
          pendingEdgeRef.current = null
          return
        }
        const pending = pendingEdgeRef.current
        if (pending) {
          pendingEdgeRef.current = null
          revealHunk(resolveEdgeHunkIndex(pending, diffSteps().length))
        } else {
          revealHunk(hunkIndexRef.current)
        }
        landPendingRange()
      })
    },
    [revealHunk, landPendingRange],
  )

  // Monaco's diff editor, in the unified view.
  const handleDiffMount = useCallback<DiffOnMount>(
    (editor, monaco) => {
      // The models the wrapper created for this mount; it keeps them (see the
      // props), so they are released here once the widget has let go of them.
      const model = editor.getModel()
      editor.onDidDispose(() => {
        window.setTimeout(() => {
          model?.original.dispose()
          model?.modified.dispose()
        }, 0)
      })
      // An editor mounted before the mono face arrived measured a fallback;
      // see `remeasureWhenMonoFontLoads` for why the caret drifts until it does.
      remeasureMonacoFontsOnLoad(editor, monaco)
      attachEditor(editor, monaco, 'unified')
    },
    [attachEditor],
  )

  // The ribbon editor, side by side. It keeps its own models and its fonts.
  const handleRibbonMount = useCallback(
    (editor: RibbonDiffEditorHandle, monaco: typeof Monaco) => attachEditor(editor, monaco, 'side-by-side'),
    [attachEditor],
  )

  const navigate = useCallback(
    (direction: 'next' | 'prev') => {
      if (items.length === 0 || currentIndex < 0) return
      const move = nextDiffPosition(
        { fileIndex: currentIndex, hunkIndex: hunkIndexRef.current },
        direction,
        diffSteps().length,
        items.length,
      )
      if (move.type === 'none') return
      if (move.type === 'hunk') {
        revealHunk(move.hunkIndex)
        return
      }
      // Cross into another file; the edge resolves once its diff recomputes.
      focusKeyRef.current = askedFocusKeyRef.current
      pendingEdgeRef.current = move.edge
      hunkIndexRef.current = 0
      currentPathKeyRef.current = keyFor(items[move.fileIndex])
      currentPathRef.current = items[move.fileIndex]?.path ?? null
      setCurrentIndex(move.fileIndex)
    },
    [items, currentIndex, revealHunk],
  )

  // Land on a file by index — the toolbar's `‹ 2/27 files ›` stepper and
  // ⌘↑ / ⌘↓. It goes through the SAME pendingEdgeRef the hunk walk uses when it
  // crosses a boundary, so a file with no hunks at all (binary, mode-only) is
  // arrived at and shown rather than stepped over.
  const goToFileIndex = useCallback(
    (fileIndex: number) => {
      if (fileIndex < 0 || fileIndex >= items.length || fileIndex === currentIndex) return
      focusKeyRef.current = askedFocusKeyRef.current
      pendingEdgeRef.current = 'first'
      hunkIndexRef.current = 0
      currentPathKeyRef.current = keyFor(items[fileIndex])
      currentPathRef.current = items[fileIndex]?.path ?? null
      setCurrentIndex(fileIndex)
    },
    [items, currentIndex],
  )

  const navigateWholeFile = useCallback(
    (direction: 'next' | 'prev') => {
      const move = navigateFile(currentIndex, direction, items.length)
      if (move.type !== 'file') return
      goToFileIndex(move.fileIndex)
    },
    [currentIndex, items.length, goToFileIndex],
  )

  navigateRef.current = navigate
  navigateWholeFileRef.current = navigateWholeFile

  // The viewer is read-only, so arrows always navigate hunks — except with the
  // platform's command modifier held, which steps a whole FILE (⌘↑ / ⌘↓ on
  // macOS, Ctrl elsewhere). The modifier is tested first: a plain ArrowDown
  // must never also fire while ⌘ is down, or one press would move twice.
  // F7 / Shift+F7 step hunks the same way the in-pane Monaco viewer does.
  // Returns whether
  // the key was taken.
  const handleNavigationKey = useCallback(
    (event: {
      key: string
      shiftKey: boolean
      metaKey?: boolean
      ctrlKey?: boolean
      preventDefault: () => void
    }): boolean => {
      const fileStep = isMac ? event.metaKey === true : event.ctrlKey === true
      if (fileStep && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault()
        navigateWholeFile(event.key === 'ArrowDown' ? 'next' : 'prev')
        return true
      }
      if (fileStep) return false
      if (event.key === 'ArrowDown' || (event.key === 'F7' && !event.shiftKey)) {
        event.preventDefault()
        navigate('next')
        return true
      }
      if (event.key === 'ArrowUp' || (event.key === 'F7' && event.shiftKey)) {
        event.preventDefault()
        navigate('prev')
        return true
      }
      return false
    },
    [navigate, navigateWholeFile, isMac],
  )

  // The window owns its whole keyboard, so the keys are window-wide there and
  // Escape closes it. In the pane the same keys are scoped to the viewer's own
  // focus (a window-wide ArrowDown would hijack every list in the app). Neither
  // scope changed in T4; what changed is that the band now contains controls
  // that own the arrow keys themselves, so `takesNavigationKey` keeps a hunk
  // step from firing on top of a view change or a menu walk — and MONACO is one
  // of those controls. With the diff focused the steppers come from the
  // editor's own keybindings (`handleDiffMount`), never from here, so one press
  // is one move.
  useEffect(() => {
    if (variant !== 'window') return
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (takesNavigationKey(target) && tourHandleKeyRef.current(event)) return
      if (takesNavigationKey(target) && handleNavigationKey(event)) return
      // Escape inside the gear menu closes the MENU (the popover's own handler);
      // it must not also take the window down with it. Inside the file tree
      // it means "back to the diff", which the tree does itself. A control that
      // used the Escape itself, as the file search does to clear its text,
      // marks it handled, and then the window stays open.
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (!target?.closest?.('[role="menu"], [role="tree"]')) void window.api.windowClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleNavigationKey, variant])

  const positionLabel =
    items.length > 0 && currentIndex >= 0
      ? appCopy.auxWindows.diffViewer.fileOf(currentIndex + 1, items.length, currentViewed)
      : appCopy.auxWindows.diffViewer.noChanges

  // Ticking a file off moves on to the next one not yet read, the way a
  // reviewed file folds away; the last one stays where it is.
  const toggleViewed = (next: boolean) => {
    if (!currentItem || contentFingerprint === null) return
    viewed.setViewed(currentItem, contentFingerprint, next)
    if (!next) return
    const after = nextUnviewedIndex(
      withViewedMark(viewed.marks, currentItem, contentFingerprint, true),
      items,
      currentIndex,
    )
    if (after >= 0) goToFileIndex(after)
  }

  // ── The failure band ────────────────────────────────────────────────────
  // ONE message, and it is the newest one. There were three states here —
  // the hand-off's, the file box's and the hunk read's — collapsed at the
  // render with `??`, which is a PRIORITY, not a recency: a "No open workspace"
  // from ten minutes ago outranked git's reason for refusing the click a person
  // had just made, and nothing cleared any of them when the file changed, so a
  // complaint about one file was still on screen over another.
  const [bandError, setBandError] = useState<string | null>(null)
  // "Add to chat": the selected lines, as a quote, into the composer of the
  // workspace's chat (diffToChat.ts). In the pane the chat is in this window;
  // the window asks main to find the window that holds it.
  const paneHost = usePaneHost()
  const [chatAsk, setChatAsk] = useState(0)
  const askChatRef = useRef(() => setChatAsk((count) => count + 1))
  const sendSelectionToChat = useCallback(
    async (selection: DiffChatSelection, note: string): Promise<boolean> => {
      if (!workspaceId) return false
      setBandError(null)
      const quote = diffSelectionQuote(selection, note)
      if (quote.kind === 'too-long') {
        setBandError(appCopy.auxWindows.diffViewer.thoseLinesAreTooLong)
        return false
      }
      // A chat's own changes are quoted into that chat, wherever it runs. A
      // pane out in a window of its own has no chat beside it, so its quote
      // goes the way the diff window's does, to the window that holds the chat.
      const accepted =
        variant === 'pane' && paneHost !== 'pop-out'
          ? deliverQuoteToWorkspaceChat(workspaceId, quote.text, source.chatAgentId) !== null
          : (await window.api.sendDiffToChat({ workspaceId, text: quote.text }).catch(() => null))?.accepted === true
      if (!accepted) setBandError(appCopy.auxWindows.diffViewer.noOpenChatToAdd)
      return accepted
    },
    [variant, paneHost, workspaceId, source.chatAgentId],
  )
  // Accept Left and Accept Right, where the source can settle its two sides.
  // One runs at a time, and a refusal is said in the band.
  const accept = source.accept ?? null
  const [accepting, setAccepting] = useState<'left' | 'right' | null>(null)
  const runAccept = useCallback(
    (side: 'left' | 'right') => {
      if (!accept) return
      setBandError(null)
      setAccepting(side)
      accept[side].run().then(
        () => setAccepting(null),
        (error: unknown) => {
          setAccepting(null)
          setBandError(error instanceof Error ? error.message : String(error))
        },
      )
    },
    [accept],
  )
  const handBack = source.showInApp
  const showInApp = useCallback(() => {
    if (!handBack) return
    const target = currentItem ?? items[0] ?? null
    void (async () => {
      setBandError(null)
      const accepted = await handBack(target)
      // Closed only once a window has SAID it took the diff. "On its way" was
      // not enough: the hand-off is a broadcast that every workspace window is
      // free to ignore (none of them holds this workspace, or none is open at
      // all), and closing on the strength of that left the person with neither
      // the window nor the tab. On a refusal the window stays up and says why.
      if (!accepted) {
        setBandError(appCopy.auxWindows.diffViewer.noOpenWorkspaceToShow)
        return
      }
      await window.api.windowClose()
    })()
  }, [currentItem, items, handBack])

  // ── How the diff is drawn ───────────────────────────────────────────────
  // `diffView` is the persisted app setting (settingsSlice); the other three
  // are this window's own session state. All four reach Monaco through
  // `liveDiffEditorOptions`, so changing any of them is an `updateOptions`
  // call and never a remount.
  // Narrowed on read: the persisted envelope is a JSON blob a previous version
  // (or a hand edit) could have left anything in, and an unrecognised value
  // would leave the radiogroup with no checked segment at all.
  const diffView = useWorkspaceStore((state) => (state.diffView === 'unified' ? 'unified' : 'side-by-side'))
  const [sessionPrefs, setSessionPrefs] = useState(DEFAULT_DIFF_EDITOR_PREFS)
  const editorPrefs = useMemo<DiffEditorPrefs>(() => ({ diffView, ...sessionPrefs }), [diffView, sessionPrefs])
  // The code font is a construction option too, and a live one: a change in
  // Settings reaches the editor through the same `updateOptions` the wrapper
  // makes for a new options object, and the effect below puts the live options
  // and a playing tour's overrides back on top of it.
  const codeFontFamily = useCodeFontFamily()
  // Monaco's own editor only ever draws the unified view: side by side is the
  // ribbon editor, which takes no layout options.
  const editorOptions = useMemo(
    () => ({ ...diffEditorOptions(editorPrefs, codeFontFamily), renderSideBySide: false }),
    [editorPrefs, codeFontFamily],
  )

  // ── The tour, played ────────────────────────────────────────────────────
  const [tourHostNode, setTourHostNode] = useState<HTMLElement | null>(null)
  const selectItem = useCallback(
    (index: number) => {
      const item = items[index]
      if (!item) return
      focusKeyRef.current = askedFocusKeyRef.current
      pendingEdgeRef.current = null
      hunkIndexRef.current = 0
      currentPathKeyRef.current = keyFor(item)
      currentPathRef.current = item.path
      setCurrentIndex(index)
    },
    [items],
  )
  const tour = useTourPlayer({
    state: tourState,
    currentItem,
    currentIndex,
    selectItem,
    contentState: content.state,
    diffState,
    editor: mountedEditor?.editor ?? null,
    monaco: mountedEditor?.monaco ?? null,
    host: tourHostNode,
    visible,
    hideUnchanged: sessionPrefs.hideUnchanged,
    ...(onTourOfferTaken ? { onOfferTaken: onTourOfferTaken } : {}),
    ...(onTourCurrentChange ? { onCurrentChange: onTourCurrentChange } : {}),
  })
  tourActiveRef.current = tour.active
  tourHandleKeyRef.current = tour.handleKey
  tourKeyRef.current = (direction) => tour.stepByKeyRef.current(direction)
  useEffect(() => {
    for (const key of tourPlayingKeysRef.current) key.set(tour.active)
  }, [tour.active, mountedEditor])
  const tourOptionsKey = JSON.stringify(tour.optionOverrides)

  useEffect(() => {
    // No editor yet is not a missed update: the construction options above
    // carry the same values, so a mount that happens later starts correct.
    // `onDidUpdateDiff` fires after this and re-reveals the hunk the cursor was
    // on, so toggling the view keeps the person's place.
    const editor = diffEditorRef.current
    if (!editor) return
    // A playing tour may pin the layout (an old-side step plays side by side)
    // and turns smooth scrolling on; both go back when it stops.
    editor.updateOptions({ ...liveDiffEditorOptions(editorPrefs), ...tour.optionOverrides, renderSideBySide: false })
    if (tourActiveRef.current) return
    // Switching to unified relays both sides into one editor. Monaco keeps the
    // scroll offset, which is not the same thing as keeping the HUNK — so the
    // cursor is re-revealed rather than left to whatever the relayout produced.
    revealHunk(hunkIndexRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorPrefs, revealHunk, tourOptionsKey, codeFontFamily])

  // The view on screen. A playing tour may pin it. Side by side also needs
  // room for two columns of code and the gutter between them, so below the
  // width at which Monaco's own diff editor gave up on two columns (its
  // `renderSideBySideInlineBreakpoint`), the diff is shown unified, as it was
  // before the ribbon editor.
  const [hostWidth, setHostWidth] = useState<number | null>(null)
  useEffect(() => {
    if (!tourHostNode || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setHostWidth(entry.contentRect.width))
    observer.observe(tourHostNode)
    return () => observer.disconnect()
  }, [tourHostNode])
  const roomForTwoColumns = hostWidth === null || hostWidth >= SIDE_BY_SIDE_MIN_WIDTH
  const bodyView: DiffViewMode =
    tour.layout ?? (diffView === 'side-by-side' && roomForTwoColumns ? 'side-by-side' : 'unified')

  const setDiffView = useCallback((next: DiffViewMode) => {
    // See auxSettingsWrite: an aux window may only write a setting after
    // re-reading what the workspace window has persisted since it opened.
    writeAuxWindowSetting(() => useWorkspaceStore.getState().setDiffView(next))
  }, [])

  // ── The file include box ────────────────────────────────────────────────
  // Whole-file stage / unstage of the file on screen, through the same
  // `git:stage` / `git:unstage` IPC the Git panel's rows use.
  const gitEntry = getGitEntry(include?.status ?? null, currentItem?.path ?? null)
  const observedInclude = useMemo(
    () => includeBoxState(gitEntry ? { staged: gitEntry.staged, unstaged: gitEntry.unstaged } : null),
    [gitEntry?.staged, gitEntry?.unstaged],
  )
  // `git status` is debounced by a second under the watcher, so between the
  // click and the next read the box would still show the old state — and a
  // second click would compute the OPPOSITE action from it and undo the first.
  // The optimistic value is what the box shows and what `includeAction` reads
  // until git agrees; the busy latch refuses a second write while one is in
  // flight. Keyed on the PATH, not the (kind, path) key, because including a
  // file is exactly what moves it between the two kinds.
  const [includeOverride, setIncludeOverride] = useState<{ path: string; state: IncludeBoxState } | null>(null)
  const includeBusyRef = useRef(false)
  // What the file's include box means UNDER A FILTER: this list's hunks, and
  // their include state. Filled in below, after the hunk read that answers it —
  // through a ref rather than by moving the read up here, because the callback
  // must not be rebuilt on every watcher tick. Empty (`list: null`) whenever
  // there is no filter, and then the box is the whole-file box it always was.
  const listStageRef = useRef<{ list: string | null; hunks: GitHunkView[] }>({ list: null, hunks: [] })

  const fileInclude =
    includeOverride && includeOverride.path === currentItem?.path ? includeOverride.state : observedInclude

  useEffect(() => {
    if (!includeOverride) return
    if (includeOverride.path !== currentItem?.path) {
      setIncludeOverride(null)
      return
    }
    if (
      observedInclude.checked === includeOverride.state.checked &&
      observedInclude.indeterminate === includeOverride.state.indeterminate
    ) {
      setIncludeOverride(null)
    }
  }, [includeOverride, observedInclude, currentItem?.path])

  const toggleInclude = useCallback(() => {
    const item = currentItem
    if (!include || !item || !isIncludable(item) || includeBusyRef.current) return
    const owned = listStageRef.current
    const action = includeAction(fileInclude)
    includeBusyRef.current = true
    setIncludeOverride({
      path: item.path,
      state: { checked: action === 'stage', indeterminate: false },
    })
    void (async () => {
      try {
        // UNDER A FILTER the box is not "this file": it is "my list's part of
        // this file". Staging the whole file would quietly stage another
        // agent's hunks — the one thing a per-agent view exists to prevent — so
        // the box loops the list's own hunks instead. Order does not matter:
        // main locates a hunk by the fingerprint of its body, not by an index
        // that staging the hunk above it would have moved.
        const result = owned.list
          ? await include.setHunks(item, owned.hunks, action)
          : await include.setFile(item, action)
        if (!result.ok) {
          // Let the real state win rather than leaving a box that lies.
          setIncludeOverride(null)
          setBandError(result.message ?? result.stderr ?? appCopy.auxWindows.diffViewer.couldNotChangeWhatIs)
        } else {
          setBandError(null)
        }
        await include.refresh()
      } catch (error) {
        setBandError(error instanceof Error ? error.message : appCopy.auxWindows.diffViewer.couldNotChangeWhatIs)
      } finally {
        // The refresh above awaits a completed `git status`, so by here the
        // truth is on screen: drop the optimistic value unconditionally rather
        // than leaving a box that disagrees with the index for good if the
        // write landed somewhere we did not predict.
        setIncludeOverride(null)
        includeBusyRef.current = false
      }
    })()
  }, [currentItem, fileInclude, include])

  // ── The hunk include boxes ──────────────────────────────────────────────
  // One box per hunk of the diff on screen, in Monaco's glyph margin, and the
  // file's own "N differences, M included" count. Both come from ONE read in
  // main, so the boxes and the sentence above them can never be describing two
  // different moments (useFileHunks / src/main/git-hunks.ts).
  // Only a source that offers the next commit has hunks to read.
  const fileHunks = useFileHunks({
    repoRoot: include?.repoRoot ?? source.root,
    item: include ? currentItem : null,
    treeRevision,
    refreshGitStatus: include?.refresh ?? NO_REFRESH,
  })
  // Whose hunks these are, for the hunks the filtered list does NOT own. The
  // model answers per hunk (`hunkOwnerId` — most new-side lines covered, the
  // file's home list for the remainder), so a file that three agents touched
  // reads as three names down one gutter. Empty whenever there is no filter,
  // which is what leaves the ordinary gutter exactly as T7 drew it.
  const currentIncludable = Boolean(include) && isIncludable(currentItem)
  const foreignHunkOwners = useMemo(() => {
    if (!filterList || !currentItem || !currentIncludable) return undefined
    const names = new Map(lists.map((list) => [list.id, list.name]))
    const owners: Record<string, string> = {}
    for (const hunk of fileHunks.hunks) {
      const ownerId = hunkOwnerId(lists, currentItem.relativePath, hunk)
      if (ownerId === filterList.id) continue
      owners[hunkKey(hunk)] = names.get(ownerId) ?? ownerId
    }
    return Object.keys(owners).length > 0 ? owners : undefined
  }, [filterList, lists, fileHunks.hunks, currentIncludable, currentItem?.relativePath])

  // The hunks the FILTERED list owns in the file on screen — what its include
  // box acts on, and what its tri-state reads.
  const listHunks = useMemo(() => {
    if (!filterList || !currentItem || !currentIncludable) return []
    return fileHunks.hunks.filter((hunk) => hunkOwnerId(lists, currentItem.relativePath, hunk) === filterList.id)
  }, [filterList, lists, fileHunks.hunks, currentIncludable, currentItem?.relativePath])
  listStageRef.current = { list: filterList && listHunks.length > 0 ? filterList.id : null, hunks: listHunks }

  // The include box under a filter is the LIST's tri-state, not the file's: all
  // of my hunks in, some in, none in. A pending click still wins over it — the
  // optimistic value is the same one the unfiltered box uses, and it is dropped
  // the moment git has answered either way.
  const listInclude = useMemo<IncludeBoxState | null>(() => {
    if (!filterList || listHunks.length === 0) return null
    const included = listHunks.filter((hunk) => hunk.included).length
    if (included === 0) return { checked: false, indeterminate: false }
    if (included === listHunks.length) return { checked: true, indeterminate: false }
    return { checked: false, indeterminate: true }
  }, [filterList, listHunks])
  const boxInclude =
    includeOverride && includeOverride.path === currentItem?.path ? fileInclude : (listInclude ?? fileInclude)

  const gutterBoxes = useMemo(
    () =>
      hunkBoxes({
        hunks: fileHunks.hunks,
        key: hunkFileKey(currentItem),
        override: fileHunks.override,
        relativePath: currentItem?.relativePath ?? '',
        ...(foreignHunkOwners ? { foreignOwners: foreignHunkOwners } : {}),
      }),
    [
      fileHunks.hunks,
      fileHunks.override,
      foreignHunkOwners,
      currentItem?.kind,
      currentItem?.path,
      currentItem?.relativePath,
    ],
  )

  // The stepper's stops, from the same hunks the boxes and the counter come
  // from — so "2 differences" and two presses of ↓ are the same two. Null when
  // git has not counted this file (a branch step, a binary, a read still in
  // flight), and Monaco's changes stand in.
  gitStepsRef.current = fileHunks.summary
    ? fileHunks.hunks.map((hunk) => ({ line: hunkGutterLine(hunk), side: 'modified' as const }))
    : null

  // The band belongs to the FILE on screen. A failure about the last one is not
  // a fact about this one, and leaving it up made the window look broken on a
  // file that was perfectly fine. Declared before the mirror below so that a
  // step which both changes the file and lands a read failure ends on the
  // failure rather than on the clear.
  useEffect(() => {
    setBandError(null)
  }, [currentItem?.path])

  // The hunk read's own failure, folded into the one band. It clears itself
  // when a later read succeeds — but only if the band is still showing what it
  // put there, or a hand-off refusal since would vanish with it.
  const hunkErrorRef = useRef<string | null>(null)
  useEffect(() => {
    const previous = hunkErrorRef.current
    hunkErrorRef.current = fileHunks.error
    if (fileHunks.error) {
      setBandError(fileHunks.error)
      return
    }
    setBandError((current) => (current !== null && current === previous ? null : current))
  }, [fileHunks.error])

  // ── Open in editor ──────────────────────────────────────────────────────
  // The pane routes through `openFileSurface`, which honours the person's
  // "where do files open" preference. The WINDOW cannot: it has no pane to add
  // a tab to and writing that preference from here is the hazard T3 named, so
  // it opens the external editor window — the aux window's own sibling.
  const openInEditor = useCallback(() => {
    const item = currentItem
    if (!item) return
    const name = item.relativePath.split('/').filter(Boolean).pop() ?? item.relativePath
    if (variant === 'window') {
      void openExternalFileWindow({ workspaceId: workspaceId ?? '', path: item.path, name })
      return
    }
    if (!workspaceId) return
    openFileSurface({ workspaceId, path: item.path, name })
  }, [currentItem, variant, workspaceId])

  // ── The file tree ───────────────────────────────────────────────────────
  // The files this diff holds, as the Files tree with a filter applied
  // (DiffFileTree). Its column is shown or hidden, and sized, per host: the
  // window's starts shown; the pane's starts hidden, because the pane's Diff
  // tab is the narrow right-hand column and the file arrows already step the list
  // there. Kept in this host's own localStorage key — never the settings
  // envelope, which the window must not write (auxSettingsWrite.ts).
  const treePrefsKey = variant === 'window' ? DIFF_WINDOW_TREE_PREFS_KEY : DIFF_PANE_TREE_PREFS_KEY
  // A diff that has a window to itself starts with its files shown, as the
  // editor window does; the pane's narrow column starts without.
  const hostChrome = useContext(DiffWindowChromeContext)
  const [treePrefs, setTreePrefs] = useState<EditorTreePrefs>(() =>
    readTreeColumnPrefs(treePrefsKey, {
      ...DEFAULT_EDITOR_TREE_PREFS,
      visible: variant === 'window' || hostChrome !== null,
    }),
  )
  const updateTreePrefs = useCallback(
    (next: EditorTreePrefs) => {
      setTreePrefs(next)
      writeTreeColumnPrefs(treePrefsKey, next)
    },
    [treePrefsKey],
  )
  // A tour may read another checkout (a worktree agent's); its files are
  // rooted where they were written.
  const treeRoot = isTourItem(items[0]) ? items[0].repoRoot : source.root
  // The tree's Open: any file, not only the one on screen — routed as the
  // band's "Open in editor" is.
  const openPathInEditor = useCallback(
    (path: string, name: string) => {
      if (variant === 'window') {
        void openExternalFileWindow({ workspaceId: workspaceId ?? '', path, name })
        return
      }
      if (workspaceId) openFileSurface({ workspaceId, path, name })
    },
    [variant, workspaceId],
  )

  // ── The counter ─────────────────────────────────────────────────────────
  // Monaco's count, mirrored from the ref it writes into a callback so the
  // sentence has something to re-render on. It is only the FALLBACK total:
  // `differenceCounterLabel` prefers git's, which is also what the stepper
  // walks (`gitStepsRef`), so the words and the arrows count the same things.
  const [differenceCount, setDifferenceCount] = useState(0)
  const counterLabel = differenceCounterLabel({
    item: currentItem,
    differenceCount,
    fileInclude,
    hunkSummary: fileHunks.summary,
  })

  // The select IS the name: one control and one fact rather than a label beside
  // a control that could disagree with it. The file count is NOT repeated here
  // — the toolbar's stepper already reads "1/7 files" over the same list, and in
  // the pane's width a second count pushed the right half of the strip under
  // the left one.
  const filterOptions = useMemo(
    () => [
      { value: ALL_CHANGES, label: appCopy.auxWindows.diffViewer.allChanges },
      ...lists.map((list) => ({ value: list.id, label: list.name })),
    ],
    [lists],
  )

  // The window's name, editor-style: `Commit: <file>`. ONE string, used by
  // both the OS title (the window switcher, which T3 set) and the title bar the
  // person is looking at — they cannot drift apart if there is only one of
  // them. The pane host never touches the document title: it does not own the
  // window.
  const relativePath = currentItem?.relativePath ?? null
  const fileName = relativePath ? (relativePath.split('/').filter(Boolean).pop() ?? relativePath) : null
  const windowTitle =
    source.title ?? (fileName ? appCopy.auxWindows.diffViewer.commitFile(fileName) : appCopy.auxWindows.diffViewer.diff)
  useEffect(() => {
    if (variant !== 'window') return
    document.title = windowTitle
  }, [windowTitle, variant])

  // ── The window's top ────────────────────────────────────────────────────
  // Laid out as the editor window is (2026-11-28): two columns and one line
  // between them. The files column runs from the window's top to its foot, with
  // the traffic lights in its corner, and the band over the diff is the rest of
  // the title bar. The viewer used to stack a title strip, a row of commit
  // chips, a note, a toolbar and a file row over the code: five bands where the
  // editor window has one.
  const chrome: DiffWindowChrome | null =
    variant === 'window'
      ? {
          trafficLights: isMac,
          // Frameless on win/linux, so the window draws its own way out. A
          // read-only diff has nothing unsaved to ask about.
          controls: isMac ? null : <WindowCloseButton onClick={() => void window.api.windowClose()} />,
        }
      : hostChrome
  const dragClass = chrome ? 'app-drag' : ''

  const noFiles = items.length === 0 || currentIndex < 0
  // The filter is on, the lists have been read, and the list is empty — the
  // agent's work has all been committed. That is an ANSWER, not an empty
  // repository, so it says whose list it is and offers the one click out.
  const filteredEmpty =
    Boolean(filterList) &&
    items.length === 0 &&
    repoState === 'ready' &&
    (!source.scopes || source.scopes.showsWorktree)

  // The files column's switch: first in the band over the column it opens, the
  // same mark and place as the editor window's. With the column hidden it
  // leads the band over the diff instead.
  const filesToggleLabel = treePrefs.visible
    ? appCopy.auxWindows.diffViewer.hideChangedFiles
    : appCopy.auxWindows.diffViewer.showChangedFiles
  const filesToggle = (
    <Tooltip content={filesToggleLabel} placement="bottom">
      <IconButton
        tone={treePrefs.visible ? 'strong' : 'subtle'}
        onClick={() => updateTreePrefs({ ...treePrefs, visible: !treePrefs.visible })}
        aria-label={filesToggleLabel}
        aria-pressed={treePrefs.visible}
        className="app-no-drag shrink-0"
      >
        <FilesColumnGlyph />
      </IconButton>
    </Tooltip>
  )

  // What the files are chosen from: what is compared, and whose changes. They
  // choose the list, so they stand over it — at the end of the search over the
  // files, or at the head of the band when the files are hidden. A playing
  // tour steps through its own files, and its strip says which.
  const scopes = source.scopes
  const scopeFilter = scopes && !tour.active ? <DiffScopeFilter scopes={scopes} /> : null
  const scopeNote = scopes?.note && !tour.active ? <DiffScopeNote note={scopes.note} /> : null
  // WHOSE changes you are looking at, and the one click back to all of them.
  // Only under a filter: an ordinary diff has nothing to choose between.
  const filterControl = changelists ? (
    <div className="flex min-w-0 items-center gap-1.5">
      <Select
        size="xs"
        ariaLabel={appCopy.auxWindows.diffViewer.showOneChangelist}
        className="min-w-0 flex-1"
        triggerMinWidthClassName="min-w-0"
        value={filterList ? filterList.id : ALL_CHANGES}
        items={filterOptions}
        onChange={(next) => changelists.choose(next === ALL_CHANGES ? null : next)}
      />
      {changelists.missing ? (
        // The list this window was opened on has been deleted, or its agent
        // exited and reconcile cleared it. Say so and show everything — a
        // viewer that went blank because its filter outlived its list is the
        // failure this exists for.
        <MicroChip className="shrink-0">{appCopy.auxWindows.diffViewer.thatChangelistIsGone}</MicroChip>
      ) : null}
    </div>
  ) : null

  // The search over the files narrows the tree by path. It leaves the file
  // arrows alone: they still step through every file that the diff holds.
  const [fileQuery, setFileQuery] = useState('')
  const treeIndices = useMemo(() => searchDiffFiles(items, fileQuery), [items, fileQuery])
  const treeItems = useMemo(
    () => (treeIndices ? treeIndices.map((index) => items[index]!) : items),
    [treeIndices, items],
  )
  const selectTreeIndex = useCallback(
    (index: number) => goToFileIndex(treeIndices ? (treeIndices[index] ?? -1) : index),
    [treeIndices, goToFileIndex],
  )

  // The titles over the two sides: each side's name and the file's path, one
  // over each side when they stand side by side, and "left → right" over one
  // column. Side by side is the ribbon editor, and each title is as wide as
  // the editor under it, with the ribbon gutter's width between them. Monaco
  // draws the unified view in one column.
  const sides = currentItem ? source.sides(currentItem) : null
  const [titleWidths, setTitleWidths] = useState<{ left: number; gap: number } | null>(null)
  useEffect(() => {
    if (!mountedEditor || mountedEditor.kind !== 'side-by-side') {
      setTitleWidths(null)
      return
    }
    const { editor } = mountedEditor
    const measure = () => {
      const left = editor.getOriginalEditor().getDomNode()?.getBoundingClientRect()
      const right = editor.getModifiedEditor().getDomNode()?.getBoundingClientRect()
      if (!left || !right) return
      setTitleWidths({ left: Math.round(left.width), gap: Math.max(0, Math.round(right.left - left.right)) })
    }
    measure()
    const listeners = [
      editor.getOriginalEditor().onDidLayoutChange(measure),
      editor.getModifiedEditor().onDidLayoutChange(measure),
    ]
    return () => listeners.forEach((listener) => listener.dispose())
  }, [mountedEditor])
  const sideBySide = bodyView === 'side-by-side'
  const sideTitles =
    sides && relativePath && content.state === 'ready' ? (
      <div className="flex h-7 shrink-0 items-center text-meta">
        {sideBySide ? (
          <>
            <SideTitle
              name={sides.base}
              path={tour.renamedFrom ?? relativePath}
              style={titleWidths ? { width: titleWidths.left, marginRight: titleWidths.gap } : undefined}
              className={titleWidths ? 'shrink-0' : 'w-1/2'}
            />
            <SideTitle name={sides.current} path={relativePath} className="min-w-0 flex-1" />
          </>
        ) : (
          <SideTitle
            name={appCopy.auxWindows.diffViewer.sidesCompared(sides.base, sides.current)}
            path={relativePath}
            className="min-w-0 flex-1"
          />
        )}
      </div>
    ) : null

  return (
    <div
      className={
        variant === 'window'
          ? 'flex h-screen w-screen bg-[color:var(--bg-surface)] text-[color:var(--text-default)]'
          : `flex h-full w-full bg-[color:var(--bg-surface)] text-[color:var(--text-default)] ${FOCUS_RING_INSET_CLASS}`
      }
      tabIndex={variant === 'pane' ? 0 : undefined}
      onKeyDown={
        variant === 'pane'
          ? (event) => {
              if (!takesNavigationKey(event.target as HTMLElement | null)) return
              if (tour.handleKey(event)) return
              handleNavigationKey(event)
            }
          : undefined
      }
    >
      {treePrefs.visible ? (
        <DiffFileTreeColumn prefs={treePrefs} onPrefsChange={updateTreePrefs}>
          <DiffFileTree
            items={treeItems}
            currentIndex={treeIndices ? treeIndices.indexOf(currentIndex) : currentIndex}
            rootPath={treeRoot}
            workspaceId={source.openInEditor ? workspaceId : null}
            workspaceWindow={variant === 'pane'}
            // Files that are not on this computer's disk have nothing here for
            // the tree's menu to act on, and opening one shows its diff.
            readOnly={!source.openInEditor}
            gitStatus={include?.status ?? null}
            directoryStatus={include?.directoryStatus ?? NO_DIRECTORY_STATUS}
            refreshGitStatus={include?.refresh ?? NO_REFRESH}
            onSelectIndex={selectTreeIndex}
            onOpenFile={openPathInEditor}
            onEscape={() => diffEditorRef.current?.getModifiedEditor().focus()}
            emptyTitle={treeIndices ? appCopy.auxWindows.diffViewer.noFilesMatch : undefined}
            bandClassName={`${TITLE_BAR_HEIGHT} pr-1.5 ${dragClass} ${chrome?.trafficLights ? TRAFFIC_LIGHT_INSET : 'pl-2'}`}
            bandLeading={filesToggle}
            belowBand={
              <div className="flex shrink-0 flex-col gap-1.5 px-2 pb-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <InboxSearchInput
                    value={fileQuery}
                    onChange={setFileQuery}
                    ariaLabel={appCopy.auxWindows.diffViewer.searchFiles}
                    placeholder={appCopy.auxWindows.diffViewer.searchFiles}
                    trailing={scopeFilter}
                  />
                  {scopeNote}
                </div>
                {filterControl}
              </div>
            }
          />
        </DiffFileTreeColumn>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* The band over the diff, and with the files column shown, the rest of
            the window's title bar. How you move through the diff and how it is
            drawn on the left; whether the file is in the commit or read, and
            how many differences it has, at the right. */}
        <div
          className={`flex ${TITLE_BAR_HEIGHT} shrink-0 items-center gap-1 ${dragClass} ${
            !treePrefs.visible && chrome?.trafficLights ? TRAFFIC_LIGHT_INSET : 'pl-1.5'
          } ${chrome?.controls ? '' : 'pr-1.5'}`}
        >
          {treePrefs.visible ? null : filesToggle}
          {!treePrefs.visible && (scopeFilter || filterControl) ? (
            <div className="app-no-drag flex min-w-0 shrink items-center gap-1.5">
              {scopeFilter}
              {scopeNote}
              {filterControl ? <div className="w-56 min-w-0">{filterControl}</div> : null}
            </div>
          ) : null}
          <Toolbar ariaLabel={appCopy.auxWindows.diffViewer.diff} className="app-no-drag shrink-0 !px-0">
            {/* An agent's new tour, waiting: at the front of the band, where a
                narrow window cannot clip it off. */}
            {tour.offerChip}
            <Tooltip
              content={appCopy.auxWindows.diffViewer.previousChange(
                isMac ? '⇧F7' : appCopy.auxWindows.diffViewer.shiftF7,
              )}
              placement="bottom"
            >
              <ToolbarButton
                ariaLabel={appCopy.auxWindows.diffViewer.previousChange2}
                disabled={noFiles}
                onClick={() => navigate('prev')}
              >
                <PreviousDifferenceGlyph />
              </ToolbarButton>
            </Tooltip>
            <Tooltip content={appCopy.auxWindows.diffViewer.nextChangeF7} placement="bottom">
              <ToolbarButton
                ariaLabel={appCopy.auxWindows.diffViewer.nextChange}
                disabled={noFiles}
                onClick={() => navigate('next')}
              >
                <NextDifferenceGlyph />
              </ToolbarButton>
            </Tooltip>
            <ToolbarDivider />
            {/* The FILE steppers, as opposed to the change steppers beside them. */}
            <Tooltip
              content={appCopy.auxWindows.diffViewer.previousFile(isMac ? '⌘↑' : appCopy.auxWindows.diffViewer.ctrlUp)}
              placement="bottom"
            >
              <ToolbarButton
                ariaLabel={appCopy.auxWindows.diffViewer.previousFileName}
                disabled={noFiles || currentIndex <= 0}
                onClick={() => navigateWholeFile('prev')}
              >
                <PreviousFileGlyph />
              </ToolbarButton>
            </Tooltip>
            <Tooltip
              content={appCopy.auxWindows.diffViewer.nextFile(isMac ? '⌘↓' : appCopy.auxWindows.diffViewer.ctrlDown)}
              placement="bottom"
            >
              <ToolbarButton
                ariaLabel={appCopy.auxWindows.diffViewer.nextFileName}
                disabled={noFiles || currentIndex >= items.length - 1}
                onClick={() => navigateWholeFile('next')}
              >
                <NextFileGlyph />
              </ToolbarButton>
            </Tooltip>
            {/* A file that is not on this computer's disk has no editor here to open in. */}
            {source.openInEditor ? (
              <Tooltip content={appCopy.auxWindows.diffViewer.openInEditor} placement="bottom">
                <ToolbarButton
                  ariaLabel={appCopy.auxWindows.diffViewer.openInEditor}
                  disabled={!currentItem || (variant === 'pane' && !workspaceId)}
                  onClick={openInEditor}
                >
                  <OpenInEditorGlyph />
                </ToolbarButton>
              </Tooltip>
            ) : null}
            {/* The window reads this computer's checkout; a far one stays in the pane. */}
            {variant === 'window' && handBack ? <ShowInAppButton onClick={showInApp} /> : null}
            <ToolbarDivider />
            <SegmentedControl<DiffViewMode>
              iconOnly
              ariaLabel={appCopy.auxWindows.diffViewer.diffView}
              value={diffView}
              onChange={setDiffView}
              items={[
                {
                  value: 'side-by-side',
                  label: appCopy.auxWindows.diffViewer.sideBySide,
                  icon: <SideBySideGlyph />,
                  tooltip: appCopy.auxWindows.diffViewer.sideBySide,
                },
                {
                  value: 'unified',
                  label: appCopy.auxWindows.diffViewer.unified,
                  icon: <UnifiedGlyph />,
                  tooltip: appCopy.auxWindows.diffViewer.unified,
                },
              ]}
              className="mx-1 shrink-0"
            />
            <Tooltip content={appCopy.auxWindows.diffViewer.collapseUnchangedLines} placement="bottom">
              <ToolbarButton
                ariaLabel={appCopy.auxWindows.diffViewer.collapseUnchangedLines}
                pressed={sessionPrefs.hideUnchanged}
                onClick={() => setSessionPrefs((prefs) => ({ ...prefs, hideUnchanged: !prefs.hideUnchanged }))}
              >
                <CollapseUnchangedGlyph />
              </ToolbarButton>
            </Tooltip>
            <DiffSettingsMenu
              prefs={editorPrefs}
              onChange={(patch) => setSessionPrefs((prefs) => ({ ...prefs, ...patch }))}
            />
            {workspaceId && source.tours ? (
              <TourMenu
                workspaceId={workspaceId}
                currentTourId={tourState.openTourId}
                onOpen={(id) => {
                  tourState.setOpenTourId(id)
                  tourState.setStarted(false)
                }}
              />
            ) : null}
          </Toolbar>
          {/* The file steppers announce where they landed, as the page count beside them once did. */}
          <span className="sr-only" aria-live="polite">
            {positionLabel}
          </span>

          {/* The rest of the band drags the window. */}
          <div className="min-w-0 flex-1 self-stretch" />

          {currentIncludable && currentItem ? (
            <span className="app-no-drag inline-flex shrink-0 px-1">
              <Checkbox
                checked={boxInclude.checked}
                indeterminate={boxInclude.indeterminate}
                onChange={toggleInclude}
                ariaLabel={
                  listStageRef.current.list && filterList
                    ? appCopy.auxWindows.diffViewer.includeSChangesToIn(filterList.name, currentItem.relativePath)
                    : appCopy.auxWindows.diffViewer.includeInTheCommit(currentItem.relativePath)
                }
              />
            </span>
          ) : null}
          {viewedEnabled && currentItem ? (
            <span className="app-no-drag flex shrink-0 items-center gap-2 px-1 text-meta">
              <span
                className="whitespace-nowrap tabular-nums text-[color:var(--text-muted)]"
                aria-label={appCopy.auxWindows.diffViewer.viewedOf(viewedCount, items.length)}
              >
                {viewedCount}/{items.length}
              </span>
              <Checkbox
                label={appCopy.auxWindows.diffViewer.viewed}
                checked={currentViewed}
                disabled={contentFingerprint === null}
                onChange={toggleViewed}
              />
            </span>
          ) : null}
          {accept ? (
            <span className="app-no-drag flex shrink-0 items-center gap-1 px-1">
              {(['left', 'right'] as const).map((side) => (
                <OutlineButton
                  key={side}
                  size="xs"
                  busy={accepting === side}
                  disabled={accepting !== null}
                  onClick={() => runAccept(side)}
                >
                  {accept[side].label}
                </OutlineButton>
              ))}
            </span>
          ) : null}
          {/* Not a live region: the file steppers already announce every move. */}
          {currentItem && content.state === 'ready' ? (
            <span className="shrink-0 whitespace-nowrap px-1 text-meta tabular-nums text-[color:var(--text-muted)]">
              {counterLabel}
            </span>
          ) : null}
          {chrome?.controls ? (
            <div className="app-no-drag flex shrink-0 items-stretch self-stretch">{chrome.controls}</div>
          ) : null}
        </div>

        {/* A playing tour's strip: which stop, and the way out. */}
        {tour.strip}

        {/* The names of the two sides, over the diff. */}
        {sideTitles}

        {/* One band for every failure this window can report — the whole file's
            include, a single hunk's, and a hand-off back to the app that no
            window took. Whichever failed last is what is shown, and changing
            file clears it. */}
        {bandError ? (
          <InlineNotice tone="error" className="mx-3 mb-2 shrink-0">
            {bandError}
          </InlineNotice>
        ) : null}

        {narrowedCounts && !tourState.active ? (
          // The agent's narrowing, said once and undone in one click.
          <div
            role="status"
            className="flex h-7 shrink-0 items-center gap-1.5 px-3 text-meta text-[color:var(--text-muted)]"
          >
            <span className="truncate">
              {appCopy.auxWindows.diffViewer.showing(narrowedCounts.shown, narrowedCounts.total)}
            </span>
            <span aria-hidden="true">·</span>
            <LinkButton onClick={() => setPathsShownAll(pathsKey)}>{appCopy.auxWindows.diffViewer.showAll}</LinkButton>
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1">
          {tour.stepList}
          <div
            ref={setTourHostNode}
            className="tour-host relative min-h-0 min-w-0 flex-1"
            data-swapping={tour.swapping ? 'true' : undefined}
          >
            {source.failure !== null ? (
              // The source could not be asked, or would not say: in its words.
              <CenteredError message={source.failure} />
            ) : !tour.active && changelists?.pending ? (
              // The lists are one IPC read behind the status snapshot.
              <CenteredMessage>{appCopy.auxWindows.diffViewer.loadingChangesU2026}</CenteredMessage>
            ) : !tour.active && filteredEmpty ? (
              <EmptyState
                title={appCopy.auxWindows.diffViewer.noChangesIn(
                  filterList?.name ?? appCopy.auxWindows.diffViewer.thisChangelist,
                )}
                body={appCopy.auxWindows.diffViewer.itsChangesWereCommittedMoved}
                action={
                  <OutlineButton size="sm" onClick={() => changelists?.choose(null)}>
                    {appCopy.auxWindows.diffViewer.showAllChanges}
                  </OutlineButton>
                }
              />
            ) : (
              <DiffBody
                content={content}
                repoState={repoState}
                currentItem={currentItem}
                view={bodyView}
                onMount={handleDiffMount}
                onRibbonMount={handleRibbonMount}
                monacoTheme={monacoTheme}
                options={editorOptions}
                stepLoading={Boolean(scopes?.loading)}
              />
            )}
            {/* Renders nothing of its own — only portals into the widget nodes
                it hangs in Monaco's glyph margin. */}
            {content.state === 'ready' ? (
              <HunkGutter
                editor={gutterHost?.editor ?? null}
                lane={gutterHost?.lane ?? GLYPH_MARGIN_LANE_CENTER}
                boxes={gutterBoxes}
                onToggle={fileHunks.toggle}
              />
            ) : null}
            {/* "Add to chat" over a selection: only with a workspace to send it to. */}
            {content.state === 'ready' && workspaceId ? (
              <DiffChatToolbar
                diffEditor={mountedEditor?.editor ?? null}
                path={currentItem?.relativePath ?? null}
                onSend={sendSelectionToChat}
                focusRequest={chatAsk}
              />
            ) : null}
            {/* The tour's callout portals into a view zone of the editor; the
                file card and the Start card stand over the body. */}
            {tour.callout}
            {tour.fileCard}
            {tour.readyCard}
          </div>
        </div>
      </div>
    </div>
  )
}

function keyFor(item: DiffFileItem | undefined): string | null {
  return item ? `${item.kind}:${item.path}` : null
}

/** One stop for the change stepper: a line, and which editor it is a line of. */
type DiffStep = { line: number; side: 'original' | 'modified' }

/** Monaco's own idea of a change, as a stop. Used only when git has none to
 *  give — see `gitStepsRef`. */
function monacoStep(change: Monaco.editor.ILineChange): DiffStep {
  return change.modifiedEndLineNumber === 0
    ? { line: Math.max(1, change.originalStartLineNumber), side: 'original' }
    : { line: Math.max(1, change.modifiedStartLineNumber), side: 'modified' }
}

/** One side's title over the diff: its name, and the file's path beside it. */
function SideTitle({
  name,
  path,
  className,
  style,
}: {
  name: string
  path: string
  className: string
  style?: React.CSSProperties
}) {
  return (
    <span className={`flex items-baseline gap-2 overflow-hidden px-3 ${className}`} style={style} title={path}>
      <span className="shrink-0 font-medium text-[color:var(--text-strong)]">{name}</span>
      <span className="min-w-0 truncate text-[color:var(--text-muted)]">{path}</span>
    </span>
  )
}
