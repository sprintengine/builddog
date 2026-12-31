import { nanoid } from 'nanoid'
import { windowPolicyAllows } from '../../studio/policyFeatures'
import { parseEnvironmentRoute } from '../../../../../packages/studio-protocol/src/environment'
import { rememberClosedPaneTab } from '../../utils/recentlyClosedTabs'
import { BROWSER_MAX_RECENT_URLS } from '../../../../shared/browser'
import { normalizeBrowserViewport } from '../../../../shared/browser-devices'
import { isAbsoluteFilePath } from '../../../../shared/paths'
import type {
  Workspace,
  WorkspaceId,
  WorkspacePaneState,
  WorkspacePaneTab,
  WorkspacePaneTabKind,
  WorkspaceWindowState,
} from '../../../../shared/workspace'
import { chatViewOfWorkspace, type WindowChatView } from '../windowChatViews'
import { requestPaneReveal } from '../../components/workspace/pane/paneReveal'
import { isPaneTabOnScreen } from '../../components/workspace/pane/paneSlots'

// The workspace pane's state (browser-pane epic): one record per workspace,
// persisted with it. Everything that decides what a tab record may contain
// lives here, so the store's writers, the persist normalizer and the
// migration that seeds the pane from a retired rail layout cannot disagree.

const WORKSPACE_PANE_TAB_KINDS: readonly WorkspacePaneTabKind[] = [
  'browser',
  'terminal',
  'files',
  'diff',
  'git',
  'document',
  'library',
  'extension',
  'work',
  'artifact',
]

// Kinds a workspace opens at most once: opening them again focuses the tab
// that exists. Browser and terminal tabs may open many.
const SINGLETON_PANE_TAB_KINDS: ReadonlySet<WorkspacePaneTabKind> = new Set(['files', 'diff', 'git', 'library', 'work'])

/** What makes one extension tab the same tab as another: the extension and its panel. */
function extensionTabKey(tab: Pick<WorkspacePaneTab, 'extension'>): string {
  return `${tab.extension?.key ?? ''}\u0000${tab.extension?.panel ?? ''}`
}

/** What makes one Artifact tab the same tab as another: the artifact, and the agent that made it. */
function artifactTabKey(tab: Pick<WorkspacePaneTab, 'artifact'>): string {
  return `${tab.artifact?.agentId ?? ''}\u0000${tab.artifact?.artifactId ?? ''}`
}

/** What a tab of this kind shows, where one thing has one tab; null for a kind that may show a thing twice. */
function shownInOneTab(tab: Pick<WorkspacePaneTab, 'kind' | 'artifact' | 'document' | 'extension'>): string | null {
  const key =
    tab.kind === 'extension'
      ? extensionTabKey(tab)
      : tab.kind === 'document'
        ? documentTabKey(tab)
        : tab.kind === 'artifact'
          ? artifactTabKey(tab)
          : null
  return key === null ? null : `${tab.kind}\u0000${key}`
}

const MAX_EXTENSION_ID_LENGTH = 200

/**
 * What makes one Document tab the same tab as another: its file, folded where
 * the filesystem folds it. Opening a plan that is already up focuses it.
 */
function documentTabKey(tab: Pick<WorkspacePaneTab, 'document'>): string {
  const path = tab.document?.path ?? ''
  const platform = rendererPlatform()
  return platform === 'darwin' || platform === 'win32' ? path.toLowerCase() : path
}

/**
 * The platform of the machine the files are on (the server's), as the
 * shell reports it. Read per call and defaulted rather than captured: this
 * module is loaded by tests that have no preload, and a case-sensitive answer
 * there is the conservative one.
 */
function rendererPlatform(): string {
  const api = typeof window === 'undefined' ? undefined : window.api
  const host = api?.hostPlatform
  const platform = typeof host === 'string' ? host : api?.platform
  return typeof platform === 'string' ? platform : 'linux'
}

const MAX_PANE_TABS = 24
const MAX_TITLE_LENGTH = 200
const MAX_URL_LENGTH = 2048
const MAX_DOCUMENT_PATH_LENGTH = 4096
// A pop-out window's id: minted by the pane (nanoid), and the same shape main
// accepts for one (pane-popout-broker.ts), so a mark the slice keeps is always
// one main could have opened a window for.
const POP_OUT_ID = /^[A-Za-z0-9_-]{1,64}$/

// The floating player is a miniature of a fixed size (owner ruling 2026-10-10):
// a 16:10 thumbnail, small enough to sit beside the transcript without taking
// it over, of a page laid out at `FLOAT_PAGE_WIDTH` and scaled down to fit, so
// what it shows is the page as a desktop window would draw it rather than the
// page's narrow-screen layout. The floor and ceiling below only bound a stored
// rect, which an older, resizable player wrote.
export const FLOAT_DEFAULT_WIDTH = 320
export const FLOAT_DEFAULT_HEIGHT = 200
export const FLOAT_PAGE_WIDTH = 1280
export const FLOAT_MIN_WIDTH = 240
export const FLOAT_MIN_HEIGHT = 160
export const FLOAT_MAX_WIDTH = 1200
export const FLOAT_MAX_HEIGHT = 900

/**
 * The kinds the floating player can show: a page. It keeps its panel mounted
 * while the pane is closed, which is what the player restyles.
 */
export function paneKindFloats(kind: WorkspacePaneTabKind): boolean {
  return kind === 'browser'
}
// A favicon data URL past this is not a favicon; the main process caps what it
// sends at the same size.
const MAX_FAVICON_LENGTH = 12_000

const KIND_SET = new Set<string>(WORKSPACE_PANE_TAB_KINDS)

function defaultWorkspacePaneState(): WorkspacePaneState {
  return { open: false, activeTabId: null, tabs: [] }
}

type DiffReveal = NonNullable<NonNullable<WorkspacePaneTab['diff']>['reveal']>

type DiffStep = NonNullable<DiffReveal['step']>
type DiffKept = NonNullable<NonNullable<WorkspacePaneTab['diff']>['kept']>

function normalizeDiffStep(input: unknown): DiffStep | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Partial<{ kind: unknown; hash: unknown; subject: unknown }>
  if (raw.kind === 'span' || raw.kind === 'uncommitted') return { kind: raw.kind }
  if (raw.kind === 'commit' && typeof raw.hash === 'string')
    return { kind: 'commit', hash: raw.hash, ...(typeof raw.subject === 'string' ? { subject: raw.subject } : {}) }
  if (raw.kind === 'conversation' || raw.kind === 'latest-turn') return { kind: raw.kind }
  const turnSeq = (input as { turnSeq?: unknown }).turnSeq
  if (raw.kind === 'turn' && Number.isSafeInteger(turnSeq) && (turnSeq as number) > 0)
    return { kind: 'turn', turnSeq: turnSeq as number }
  return null
}

function normalizeDiffKept(input: unknown): DiffKept | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as { step?: unknown; afterReveal?: unknown }
  const step = normalizeDiffStep(raw.step)
  if (!step) return null
  return { step, afterReveal: typeof raw.afterReveal === 'string' && raw.afterReveal ? raw.afterReveal : null }
}

function normalizeDiffReveal(input: unknown): DiffReveal | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Partial<DiffReveal>
  if (typeof raw.key !== 'string' || !raw.key) return null
  const reveal: DiffReveal = { key: raw.key }
  if (Array.isArray(raw.paths)) reveal.paths = raw.paths.filter((path): path is string => typeof path === 'string')
  const step = normalizeDiffStep(raw.step)
  if (step) reveal.step = step
  if (raw.range && typeof raw.range === 'object' && typeof raw.range.startLine === 'number') reveal.range = raw.range
  if (raw.side === 'modified' || raw.side === 'original') reveal.side = raw.side
  const chat = raw.chat as Partial<NonNullable<DiffReveal['chat']>> | undefined
  if (
    chat &&
    typeof chat.agentId === 'string' &&
    chat.agentId &&
    typeof chat.workspaceRoot === 'string' &&
    chat.workspaceRoot
  )
    reveal.chat = { agentId: chat.agentId, workspaceRoot: chat.workspaceRoot }
  return reveal
}

function normalizeTab(input: unknown): WorkspacePaneTab | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Partial<WorkspacePaneTab>
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null
  if (typeof raw.kind !== 'string' || !KIND_SET.has(raw.kind)) return null
  const tab: WorkspacePaneTab = { id: raw.id, kind: raw.kind as WorkspacePaneTabKind }
  if (typeof raw.title === 'string' && raw.title.trim().length > 0) {
    tab.title = raw.title.slice(0, MAX_TITLE_LENGTH)
  }
  if (typeof raw.poppedOut === 'string' && POP_OUT_ID.test(raw.poppedOut)) tab.poppedOut = raw.poppedOut
  if (tab.kind === 'browser') {
    if (typeof raw.url === 'string' && raw.url.length > 0 && raw.url.length <= MAX_URL_LENGTH) {
      tab.url = raw.url
    }
    const viewport = normalizeBrowserViewport(raw.viewport)
    if (viewport && viewport.mode !== 'fill') tab.viewport = viewport
    if (
      typeof raw.faviconUrl === 'string' &&
      raw.faviconUrl.startsWith('data:image/') &&
      raw.faviconUrl.length <= MAX_FAVICON_LENGTH
    ) {
      tab.faviconUrl = raw.faviconUrl
    }
  }
  if (paneKindFloats(tab.kind)) {
    const float = normalizeFloatRect(raw.float)
    if (float) tab.float = float
    if (raw.floating === true) tab.floating = true
  }
  if (tab.kind === 'terminal') {
    if (typeof raw.terminalId !== 'string' || raw.terminalId.trim().length === 0) return null
    tab.terminalId = raw.terminalId
    if (raw.attachOnly === true) tab.attachOnly = true
  }
  if (tab.kind === 'document') {
    // A document tab reads one file and has no picker to fall back to, so a
    // tab without a usable path is dropped rather than kept empty.
    const path = raw.document && typeof raw.document === 'object' ? (raw.document as { path?: unknown }).path : null
    if (typeof path !== 'string' || !isAbsoluteFilePath(path) || path.length > MAX_DOCUMENT_PATH_LENGTH) return null
    tab.document = { path }
  }
  if (tab.kind === 'extension') {
    // A panel tab names what it draws; without that there is nothing to show.
    const ext = raw.extension && typeof raw.extension === 'object' ? (raw.extension as Record<string, unknown>) : null
    const key = ext?.key
    const panel = ext?.panel
    if (
      typeof key !== 'string' ||
      typeof panel !== 'string' ||
      !key ||
      !panel ||
      key.length > MAX_EXTENSION_ID_LENGTH ||
      panel.length > MAX_EXTENSION_ID_LENGTH
    )
      return null
    tab.extension = { key, panel }
  }
  if (tab.kind === 'artifact') {
    const artifact = normalizeArtifact(raw.artifact)
    if (!artifact) return null
    tab.artifact = artifact
  }
  if (tab.kind === 'diff' && raw.diff && typeof raw.diff === 'object') {
    const focusPath = typeof raw.diff.focusPath === 'string' && raw.diff.focusPath ? raw.diff.focusPath : null
    const focusKind = raw.diff.focusKind === 'staged' || raw.diff.focusKind === 'unstaged' ? raw.diff.focusKind : null
    const repoRoot = typeof raw.diff.repoRoot === 'string' && raw.diff.repoRoot ? raw.diff.repoRoot : undefined
    const changelistId =
      typeof raw.diff.changelistId === 'string' && raw.diff.changelistId ? raw.diff.changelistId : undefined
    // An agent's reveal (editor.open_diff) rides the tab, and is carried through here
    // because every pane write normalizes, and dropping it here dropped the
    // agent's narrowing, range and step before the viewer ever saw them.
    const reveal = normalizeDiffReveal(raw.diff.reveal)
    const rawTour = (raw.diff as { tour?: unknown }).tour
    const tour =
      rawTour && typeof rawTour === 'object' && typeof (rawTour as { id?: unknown }).id === 'string'
        ? { id: (rawTour as { id: string }).id, playing: (rawTour as { playing?: unknown }).playing === true }
        : null
    const rawOffer = (raw.diff as { tourOffer?: unknown }).tourOffer
    const tourOffer = typeof rawOffer === 'string' && rawOffer ? rawOffer : null
    // The step the viewer has open, carried for the same reason as the reveal
    // and dropped with it on a restart.
    const kept = normalizeDiffKept((raw.diff as { kept?: unknown }).kept)
    const paired = normalizeDiffPaired((raw.diff as { paired?: unknown }).paired)
    tab.diff = {
      ...(repoRoot ? { repoRoot } : {}),
      ...(paired ? { paired } : {}),
      focusPath,
      focusKind,
      ...(changelistId ? { changelistId } : {}),
      ...(reveal ? { reveal } : {}),
      ...(tour ? { tour } : {}),
      ...(tourOffer ? { tourOffer } : {}),
      ...(kept ? { kept } : {}),
    }
  }
  return tab
}

const pairedId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200

const MAX_SUBAGENTS_UNDER = 20

/** The artifact that a tab shows, or null for one that names none. */
function normalizeArtifact(value: unknown): NonNullable<WorkspacePaneTab['artifact']> | null {
  if (!value || typeof value !== 'object') return null
  const { rootAgentId, agentId, artifactId, under, asked } = value as Record<string, unknown>
  if (!pairedId(rootAgentId) || !pairedId(agentId) || !pairedId(artifactId)) return null
  const { key, version, turnId } = (asked && typeof asked === 'object' ? asked : {}) as Record<string, unknown>
  return {
    rootAgentId,
    under: Array.isArray(under) ? under.filter(pairedId).slice(0, MAX_SUBAGENTS_UNDER) : [],
    agentId,
    artifactId,
    ...(typeof key === 'string'
      ? {
          asked: {
            key,
            version: Number.isSafeInteger(version) ? (version as number) : null,
            turnId: typeof turnId === 'string' ? turnId : null,
          },
        }
      : {}),
  }
}

/** The chat on a paired machine a Diff tab reads the changes of, or null for one in the wrong shape. */
function normalizeDiffPaired(value: unknown): NonNullable<NonNullable<WorkspacePaneTab['diff']>['paired']> | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  if (!pairedId(raw.connectionId) || !pairedId(raw.workspaceId) || !pairedId(raw.agentId)) return null
  const machineName = typeof raw.machineName === 'string' ? raw.machineName.slice(0, 200) : ''
  const route = typeof raw.route === 'string' && parseEnvironmentRoute(raw.route) !== null ? raw.route : null
  return {
    connectionId: raw.connectionId,
    workspaceId: raw.workspaceId,
    agentId: raw.agentId,
    machineName,
    ...(route ? { route } : {}),
  }
}

/**
 * The one validator for a pane record. Unknown kinds, duplicate ids, a second
 * copy of a singleton kind and an active id that names no tab are all
 * repaired rather than refused — a persisted record is never a reason to
 * lose the tabs beside the bad one.
 */
export function normalizeWorkspacePaneState(input: unknown): WorkspacePaneState | undefined {
  if (!input || typeof input !== 'object') return undefined
  const raw = input as Partial<WorkspacePaneState>
  const seenIds = new Set<string>()
  const seenSingletons = new Set<WorkspacePaneTabKind>()
  const oneTabEach = new Map<string, string>()
  // Where a dropped duplicate's active-ness goes: the tab that survived for the
  // same thing. Falling back to the first tab in the strip would drop the
  // person somewhere they did not ask to be, on one they did not name.
  const replacedBy = new Map<string, string>()
  const tabs: WorkspacePaneTab[] = []
  for (const candidate of Array.isArray(raw.tabs) ? raw.tabs : []) {
    const tab = normalizeTab(candidate)
    if (!tab || seenIds.has(tab.id)) continue
    if (SINGLETON_PANE_TAB_KINDS.has(tab.kind)) {
      if (seenSingletons.has(tab.kind)) continue
      seenSingletons.add(tab.kind)
    }
    const shows = shownInOneTab(tab)
    if (shows !== null) {
      const survivor = oneTabEach.get(shows)
      if (survivor !== undefined) {
        replacedBy.set(tab.id, survivor)
        continue
      }
      oneTabEach.set(shows, tab.id)
    }
    seenIds.add(tab.id)
    tabs.push(tab)
    if (tabs.length >= MAX_PANE_TABS) break
  }
  const asked = typeof raw.activeTabId === 'string' ? raw.activeTabId : null
  const activeTabId =
    asked !== null && seenIds.has(asked)
      ? asked
      : ((asked !== null ? replacedBy.get(asked) : undefined) ?? tabs[0]?.id ?? null)
  const recentUrls = normalizeRecentUrls(raw.recentUrls)
  return {
    open: raw.open === true,
    ...(raw.workSeeded === true ? { workSeeded: true as const } : {}),
    ...(raw.sideSeeded === true ? { sideSeeded: true as const } : {}),
    activeTabId,
    tabs,
    ...(recentUrls.length > 0 ? { recentUrls } : {}),
  }
}

/**
 * A stored float rect, or undefined.
 *
 * Sizes are clamped to the player's own bounds; the POSITION is not clamped
 * here because the window it must fit in is not known at this layer — a rect
 * saved on a wide monitor must survive being read on a laptop, and the pane
 * clamps it against the live card on render.
 */
function normalizeFloatRect(input: unknown): { x: number; y: number; width: number; height: number } | undefined {
  if (!input || typeof input !== 'object') return undefined
  const raw = input as Partial<{ x: number; y: number; width: number; height: number }>
  const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
  if (!finite(raw.x) || !finite(raw.y) || !finite(raw.width) || !finite(raw.height)) return undefined
  return {
    x: Math.round(raw.x),
    y: Math.round(raw.y),
    width: Math.round(Math.min(Math.max(raw.width, FLOAT_MIN_WIDTH), FLOAT_MAX_WIDTH)),
    height: Math.round(Math.min(Math.max(raw.height, FLOAT_MIN_HEIGHT), FLOAT_MAX_HEIGHT)),
  }
}

function normalizeRecentUrls(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const out: string[] = []
  for (const candidate of input) {
    if (typeof candidate !== 'string' || candidate.length > MAX_URL_LENGTH) continue
    if (!/^https?:\/\//i.test(candidate) || out.includes(candidate)) continue
    out.push(candidate)
    if (out.length >= BROWSER_MAX_RECENT_URLS) break
  }
  return out
}

/**
 * What is saved of the open tools. Left out is what belongs to this session:
 * the favicon, whether a tab floats or sits in a pop-out window, and in a diff
 * what an agent pointed at, the step that was open and a tour. A terminal's
 * shell may have ended by the time that its tab is read back.
 */
export function partializeWorkspacePaneState(input: unknown): WorkspacePaneState | undefined {
  const record = normalizeWorkspacePaneState(input)
  if (!record) return undefined
  return {
    ...record,
    tabs: record.tabs.map(({ faviconUrl: _favicon, floating: _floating, poppedOut: _poppedOut, ...tab }) => {
      if (tab.kind === 'terminal') return { ...tab, attachOnly: true }
      if (tab.artifact) {
        const { asked: _asked, ...artifact } = tab.artifact
        return { ...tab, artifact }
      }
      if (!tab.diff) return tab
      const { reveal: _reveal, kept: _kept, tour: _tour, tourOffer: _offer, ...diff } = tab.diff
      return { ...tab, diff }
    }),
  }
}

export type WorkspacePaneOpenInput = {
  kind: WorkspacePaneTabKind
  title?: string
  url?: string
  terminalId?: string
  diff?: WorkspacePaneTab['diff']
  /** Document only: the file to read. A document tab is not opened without one. */
  document?: WorkspacePaneTab['document']
  /** Extension only: the extension and panel to draw. An extension tab is not opened without one. */
  extension?: WorkspacePaneTab['extension']
  /** Artifact only: which one. An artifact tab is not opened without one. */
  artifact?: WorkspacePaneTab['artifact']
  // Whether the new (or found) tab becomes the active one and comes forward in
  // the layout. Default true; an agent opening a background tab passes false.
  activate?: boolean
}

export interface WorkspacePaneSliceActions {
  /**
   * Open a tab and return its id. A singleton kind (Files, Git, Diff) returns
   * the existing tab, patched with the input, instead of a second copy; a
   * Document tab does the same per file, an extension tab per panel, and an
   * Artifact tab per artifact. Null
   * for an unknown workspace.
   */
  openPaneTab: (id: WorkspaceId, input: WorkspacePaneOpenInput) => string | null
  closePaneTab: (id: WorkspaceId, tabId: string) => void
  /**
   * Bring a tab forward. `reveal: false` only records it: the layout reports a
   * tab the person selected there, which is already in front.
   */
  setActivePaneTab: (id: WorkspaceId, tabId: string, options?: { reveal?: boolean }) => void
  updatePaneTab: (id: WorkspaceId, tabId: string, patch: Partial<Omit<WorkspacePaneTab, 'id' | 'kind'>>) => void
  /**
   * Whether the person keeps the right side of the chat open (chatSide.ts).
   */
  setPaneOpen: (id: WorkspaceId, open: boolean) => void
  /**
   * Give a chat its Work tab, the first time that the chat is drawn. A
   * project's right side is shown with it. Any other chat's stays as it is,
   * unless the chat had tools in view there already (`shown`).
   */
  seedWorkTab: (id: WorkspaceId, as: 'project' | 'shown' | 'hidden') => void
  /**
   * The shortcut semantics of the old rail switches, for the singleton kinds.
   * When the kind's tab is on screen in the layout, its tab closes. When the
   * kind's tab is behind another tab, it comes forward. When the kind has no
   * tab, one opens. Returns whether the kind is showing afterwards.
   */
  togglePaneKind: (id: WorkspaceId, kind: WorkspacePaneTabKind) => boolean
  /** A browser tab finished loading `url`: remember it, newest first, deduped, capped. */
  notePaneRecentUrl: (id: WorkspaceId, url: string) => void
  /**
   * Float a browser tab over the workspace, or dock it back.
   *
   * Floating takes the tab out of the layout until it docks again. Docking
   * puts its tab back and brings it forward.
   *
   * The guest is never re-parented — the panel keeps its place in the tree and
   * is restyled — so neither direction reloads the page.
   */
  setPaneTabFloating: (id: WorkspaceId, tabId: string, floating: boolean) => void
  /**
   * Put a floating player away without docking it: the tab stops floating and
   * goes back into the layout without coming forward. The page keeps running
   * in its layer, so an agent driving it carries on out of sight.
   */
  dismissPaneTabFloat: (id: WorkspaceId, tabId: string) => void
  /**
   * Mark tabs as shown in the pop-out window `popOutId`. The tabs stay in the
   * strip; the window mounts their bodies and this pane draws a placeholder.
   *
   * If the tab in front left, the nearest tab still docked becomes the active
   * one. A popped-out tab can still be selected, and that is where the
   * placeholder and its "Bring back" are.
   */
  popOutPaneTabs: (id: WorkspaceId, tabIds: readonly string[], popOutId: string) => void
  /**
   * Bring tabs back from a pop-out window: every tab it holds, or only
   * `tabIds`. With `activeTabId` (one of the tabs coming back) that tab comes
   * forward in the layout. The window was the person's view of those tabs, so
   * they land where they can see them again.
   */
  dockPaneTabs: (
    id: WorkspaceId,
    popOutId: string,
    options?: { tabIds?: readonly string[]; activeTabId?: string | null },
  ) => void
}

// Pane tabs are a view's (`windowChatViews.ts`): each action finds the view
// of the record it names.
type PaneSliceCarrier = {
  workspaces: Workspace[]
  chatViews: WindowChatView[]
  workspaceWindows: WorkspaceWindowState[]
}
type PaneSliceSet = (mutator: (state: PaneSliceCarrier) => void) => void

// The record to mutate: minted on first use, otherwise the one that is there.
// Not re-normalized here — the writers below normalize what they changed — so
// a no-op write (setPaneOpen to the value it already has) keeps identity and
// wakes no subscriber.
function paneOf(ws: { paneState?: WorkspacePaneState }): WorkspacePaneState {
  if (!ws.paneState) ws.paneState = defaultWorkspacePaneState()
  return ws.paneState
}

function nextActiveAfterClose(tabs: WorkspacePaneTab[], closedIndex: number): string | null {
  // The neighbour on the right, then the left — the browser-tab convention.
  return tabs[closedIndex]?.id ?? tabs[closedIndex - 1]?.id ?? null
}

export function createWorkspacePaneSlice(set: PaneSliceSet): WorkspacePaneSliceActions {
  return {
    setPaneTabFloating: (id, tabId, floating) => {
      let revealed: string | null = null
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const pane = paneOf(ws)
        const tab = pane.tabs.find((candidate) => candidate.id === tabId)
        // A tab in a pop-out window is already off the pane: it has no
        // docked panel to restyle into a player.
        if (!tab || !paneKindFloats(tab.kind) || tab.poppedOut) return
        if (floating) {
          tab.floating = true
          // No rect is fabricated here: the window's size is not known at this
          // layer, and an absent rect means "the default corner", which the
          // player resolves against the live viewport.
          // Only one tab floats at a time: a second player would be a second
          // window with no way to tell them apart in the pane strip.
          for (const other of pane.tabs) if (other.id !== tabId) delete other.floating
        } else {
          delete tab.floating
          pane.activeTabId = tabId
          revealed = tabId
        }
        ws.paneState = normalizeWorkspacePaneState(pane)
      })
      // Docked again, the tab comes forward in its place in the layout.
      if (revealed) requestPaneReveal(id, revealed)
    },

    dismissPaneTabFloat: (id, tabId) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        const pane = ws?.paneState
        const tab = pane?.tabs.find((candidate) => candidate.id === tabId)
        if (!ws || !pane || !tab?.floating) return
        delete tab.floating
        // Docked again, it is the tab the pane shows when it next opens: the
        // one the person was last watching.
        pane.activeTabId = tabId
        ws.paneState = normalizeWorkspacePaneState(pane)
      }),

    popOutPaneTabs: (id, tabIds, popOutId) =>
      set((state) => {
        if (!POP_OUT_ID.test(popOutId)) return
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const pane = paneOf(ws)
        const asked = new Set(tabIds)
        const marked = new Set<string>()
        for (const tab of pane.tabs) {
          // A tab already in another window stays there: one tab, one window.
          if (!asked.has(tab.id) || tab.poppedOut) continue
          tab.poppedOut = popOutId
          // A floating player popped out is no longer floating: the window
          // is where it shows now, and a float left set would pin the pane
          // shut the next time the tab docks.
          delete tab.floating
          marked.add(tab.id)
        }
        if (marked.size === 0) return
        // Only the tab on screen leaving moves the pane's view. A placeholder
        // the person selected for a tab already out stays selected — a tab
        // opened from its window joining that window is not a reason to move.
        const activeIndex = pane.tabs.findIndex((tab) => tab.id === pane.activeTabId)
        if (activeIndex !== -1 && marked.has(pane.tabs[activeIndex].id)) {
          // The neighbour on the right, then the left — the rule closing a tab
          // follows — among the tabs still docked.
          const docked =
            pane.tabs.slice(activeIndex + 1).find((tab) => !tab.poppedOut) ??
            [...pane.tabs.slice(0, activeIndex)].reverse().find((tab) => !tab.poppedOut)
          if (docked) pane.activeTabId = docked.id
        }
        ws.paneState = normalizeWorkspacePaneState(pane)
      }),

    dockPaneTabs: (id, popOutId, options) => {
      let revealed: string | null = null
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws?.paneState) return
        const pane = ws.paneState
        const only = options?.tabIds ? new Set(options.tabIds) : null
        const docked: string[] = []
        for (const tab of pane.tabs) {
          if (tab.poppedOut !== popOutId || (only && !only.has(tab.id))) continue
          delete tab.poppedOut
          docked.push(tab.id)
        }
        if (docked.length === 0) return
        const landing = options?.activeTabId
        if (landing && docked.includes(landing)) {
          pane.activeTabId = landing
          revealed = landing
        }
        ws.paneState = normalizeWorkspacePaneState(pane)
      })
      if (revealed) requestPaneReveal(id, revealed)
    },

    openPaneTab: (id, input) => {
      // A managed policy that turns the browser pane off opens no browser tab, from anywhere.
      if (input.kind === 'browser' && !windowPolicyAllows('browser')) return null
      let opened: string | null = null
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const pane = paneOf(ws)
        const activate = input.activate !== false
        const shows = shownInOneTab(input)
        const existing = SINGLETON_PANE_TAB_KINDS.has(input.kind)
          ? pane.tabs.find((tab) => tab.kind === input.kind)
          : pane.tabs.find((tab) => shows !== null && shownInOneTab(tab) === shows)
        if (existing) {
          if (input.title !== undefined) existing.title = input.title
          if (input.artifact) existing.artifact = input.artifact
          if (input.diff !== undefined) {
            // Retargeting a Diff tab (a Git row, an agent's reveal) says where
            // to look, not "forget the tour": the tour the viewer has open and
            // an agent's waiting offer ride along unless the input names its own.
            const { tour, tourOffer } = existing.diff ?? {}
            existing.diff = {
              ...(tour ? { tour } : {}),
              ...(tourOffer ? { tourOffer } : {}),
              ...input.diff,
            }
          }
          opened = existing.id
        } else {
          if (pane.tabs.length >= MAX_PANE_TABS) return
          if (input.kind === 'document' && !input.document) return
          if (input.kind === 'extension' && !input.extension) return
          if (input.kind === 'artifact' && !input.artifact) return
          const tab: WorkspacePaneTab = { id: nanoid(8), kind: input.kind }
          if (input.title) tab.title = input.title
          if (input.kind === 'browser' && input.url) tab.url = input.url
          if (input.kind === 'terminal') tab.terminalId = input.terminalId ?? nanoid(10)
          if (input.kind === 'diff') tab.diff = input.diff ?? { focusPath: null, focusKind: null }
          if (input.kind === 'document' && input.document) tab.document = input.document
          if (input.kind === 'extension' && input.extension) tab.extension = input.extension
          if (input.kind === 'artifact' && input.artifact) tab.artifact = input.artifact
          pane.tabs.push(tab)
          opened = tab.id
        }
        if (activate) pane.activeTabId = opened
        else if (pane.activeTabId === null) pane.activeTabId = opened
        ws.paneState = normalizeWorkspacePaneState(pane)
      })
      // Opened in front, it comes forward wherever its kind is docked. One
      // opened behind joins the layout without moving what the person sees.
      if (opened && input.activate !== false) requestPaneReveal(id, opened)
      return opened
    },

    closePaneTab: (id, tabId) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const pane = paneOf(ws)
        const index = pane.tabs.findIndex((tab) => tab.id === tabId)
        if (index === -1) return
        // For ⌘⇧T (utils/recentlyClosedTabs.ts): what opens one like it again.
        const closed = pane.tabs[index]!
        rememberClosedPaneTab(id, closed)
        pane.tabs.splice(index, 1)
        if (pane.activeTabId === tabId) pane.activeTabId = nextActiveAfterClose(pane.tabs, index)
        ws.paneState = normalizeWorkspacePaneState(pane)
      }),

    setActivePaneTab: (id, tabId, options) => {
      let found = false
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const pane = paneOf(ws)
        if (!pane.tabs.some((tab) => tab.id === tabId)) return
        found = true
        if (pane.activeTabId !== tabId) pane.activeTabId = tabId
      })
      if (found && options?.reveal !== false) requestPaneReveal(id, tabId)
    },

    updatePaneTab: (id, tabId, patch) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const pane = paneOf(ws)
        const tab = pane.tabs.find((candidate) => candidate.id === tabId)
        if (!tab) return
        Object.assign(tab, patch)
        ws.paneState = normalizeWorkspacePaneState(pane)
      }),

    setPaneOpen: (id, open) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const pane = paneOf(ws)
        if (pane.open !== open) pane.open = open
      }),

    seedWorkTab: (id, as) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const pane = paneOf(ws)
        const mark = as === 'project' ? 'workSeeded' : 'sideSeeded'
        if (pane[mark]) return
        pane[mark] = true
        if (as !== 'hidden') pane.open = true
        if (!pane.tabs.some((tab) => tab.kind === 'work') && pane.tabs.length < MAX_PANE_TABS)
          pane.tabs.push({ id: nanoid(8), kind: 'work' })
        pane.activeTabId ??= pane.tabs.at(-1)?.id ?? null
        ws.paneState = normalizeWorkspacePaneState(pane)
      }),

    notePaneRecentUrl: (id, url) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const pane = paneOf(ws)
        if (pane.recentUrls?.[0] === url) return
        const recentUrls = normalizeRecentUrls([url, ...(pane.recentUrls ?? [])])
        if (recentUrls.length === 0) return
        ws.paneState = { ...pane, recentUrls }
      }),

    togglePaneKind: (id, kind) => {
      let showing = false
      let shown: string | null = null
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const pane = paneOf(ws)
        const index = pane.tabs.findIndex((tab) => tab.kind === kind)
        // Showing is on screen in the layout: a tab behind another comes forward instead.
        const isShowing = index !== -1 && isPaneTabOnScreen(id, pane.tabs[index].id)
        if (isShowing) {
          rememberClosedPaneTab(id, pane.tabs[index])
          pane.tabs.splice(index, 1)
          pane.activeTabId = nextActiveAfterClose(pane.tabs, index)
          ws.paneState = normalizeWorkspacePaneState(pane)
          return
        }
        if (index !== -1) {
          pane.activeTabId = pane.tabs[index].id
        } else {
          if (pane.tabs.length >= MAX_PANE_TABS) return
          const tab: WorkspacePaneTab = { id: nanoid(8), kind }
          if (kind === 'terminal') tab.terminalId = nanoid(10)
          if (kind === 'diff') tab.diff = { focusPath: null, focusKind: null }
          pane.tabs.push(tab)
          pane.activeTabId = tab.id
        }
        showing = true
        shown = pane.activeTabId
        ws.paneState = normalizeWorkspacePaneState(pane)
      })
      if (shown) requestPaneReveal(id, shown)
      return showing
    },
  }
}
