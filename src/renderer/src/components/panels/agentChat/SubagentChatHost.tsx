import {
  createContext,
  type JSX,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import {
  CloseIconButton,
  GhostButton,
  IconButton,
  InlineNotice,
  LinkButton,
  OutlineButton,
  OverflowMenu,
  TruncatedText,
} from '../../ui'
import { useChatViewActive } from './chatViewActivity'
import { LaneChatView } from './LaneChatView'
import { WorkflowBoardView } from './workflowBoard'
import { SubagentFamilyScope } from './subagentFamily'
import type { SubagentFamily } from './subagentFamilyMember'
import { usePublishSubagentFamily, useSubagentFamilyShown } from './subagentFamilyStore'
import { harnessName } from './subagentIcon'
import {
  placeSubagentViews,
  readSubagentViews,
  popSubagentViewsTo,
  SubagentDepthProvider,
  SubagentStackProvider,
  subagentViewOwner,
  takeOpened,
  ThreadLeftProvider,
  useKeptThreads,
  useNeededThreads,
  useOpenedOnStack,
  useSubagentViews,
  type SubagentView,
} from './subagentViewStack'
import { isProjectsAgent, useProjectAround } from '../../projects/projectsModel'
import { useIsProjectChat } from '../../workspace/pane/useChatSideLayout'
import { showWork } from '../../workspace/pane/chatSide'
import { ChevronLeftIcon } from '../../AppIcons'
import { useChatPanelFacts } from './chatPanelStore'
import { useOpenChanges } from './openChanges'
import { focusOpenedView, focusThreadRow, goToChatBeside, HasSideContext, lendWorkViews } from './workTabViews'
import { copy } from '../../../../../shared/copy'
import { useSizeAttributes, type SizeAttributes } from '../../../hooks/useSizeAttributes'
import type { AgentFailure } from '../../../../../../packages/conversation-protocol/src/failure'
import { presentAgentFailure } from '../../../../../../packages/conversation-timeline/src/agentFailure'

// A chat, with the subagent the person went into. It opens in the Work tab at
// the chat's right side (WorkTab.tsx), one at a time, and the chat stays in the
// middle: a sub-agent never takes the middle, which is always the chat that the
// tab is for. A workflow's board takes the whole tab, except a project's. A dog
// bot's chat has no right side, so there a subagent stands at the chat's right
// where the page is wide enough for two, and covers the chat where it is not.
// The chat where it is covered, and any sub-agent chat under the top of
// the stack, stay mounted and hidden, as a tab that is not selected is: what
// such a view holds (a message queued behind its turn) lives in that view, and
// its turn may end while it is hidden. So do the ones that a person left
// last in the Work tab (`KEPT_THREADS`). A lane is only a reading of its owner's transcript, so it has nothing
// to keep and only the top one is mounted. The Work tab reads who
// the agent in view is related to from here.

export type SubagentChatCrumb = { key: string; name: string; depth: number }

/** What the host hands the view it draws for one sub-agent on the stack. */
export type SubagentChatLayer = {
  agentId: string
  parentAgentId: string
  parentName: string
  crumbs: readonly SubagentChatCrumb[]
  active: boolean
  /** It is not open: the Work tab keeps it drawn for when it is opened again. */
  kept: boolean
  onCrumb: (depth: number) => void
  onBack: () => void
  /** To the chat that runs it: the view under it, or the chat that stands beside the Work tab. */
  onGoToParent: () => void
}

/** What a subagent runs on, in words: its harness and its model. */
export function subagentFacts(cli: string | null, modelId: string): string {
  const model = modelId.replace(/\[.*$/u, '')
  return [cli ? harnessName(cli) : null, model && model !== 'default' ? model : null].filter(Boolean).join(' · ')
}

/** The path back up from the view at `depth`: the chat first, then each view it was reached through. */
export function subagentCrumbs(
  rootName: string,
  views: readonly SubagentView[],
  depth: number,
  nameOf: (view: SubagentView) => string | undefined,
): SubagentChatCrumb[] {
  return [
    { key: 'root', name: rootName, depth: 0 },
    ...views.slice(0, depth).map((view, index) => ({
      key: `${index}`,
      name: nameOf(view) ?? view.label ?? copy.panels.agentChat.subagentChatHost.subagent,
      depth: index + 1,
    })),
  ]
}

/**
 * The crumbs the band shows by name, and those it folds behind "…". The chat
 * it started from and the parent just above stay named; every view between
 * them folds, so a sub-agent of a sub-agent of a sub-agent reads
 * "‹ Chat / … / Parent / This one" however deep it goes.
 */
export function foldSubagentCrumbs(crumbs: readonly SubagentChatCrumb[]): {
  first: SubagentChatCrumb | undefined
  folded: SubagentChatCrumb[]
  last: SubagentChatCrumb | undefined
} {
  if (crumbs.length <= 2) return { first: crumbs[0], folded: [], last: crumbs[1] }
  return { first: crumbs[0], folded: crumbs.slice(1, -1), last: crumbs.at(-1) }
}

// Narrow, below 36rem, the chat folds into the menu. Tight, below 420px, what
// the agent runs on gives way to its status.
const BAND_SIZES: SizeAttributes = {
  'data-narrow': ({ width }) => width < 576,
  'data-tight': ({ width }) => width < 420,
}

/** The narrowest tab that holds a chat and a subagent beside it, each still a readable column. */
const BESIDE_MIN_WIDTH = 860

/** Closes the subagent at the chat's right. Null where it covers the chat, whose way back is its first crumb. */
const SubagentCloseContext = createContext<(() => void) | null>(null)
export const useCloseSubagentBeside = (): (() => void) | null => useContext(SubagentCloseContext)

/** True in a Work tab, where a header is the way back and a name. */
const InWorkTabContext = createContext(false)
export const useInWorkTab = (): boolean => useContext(InWorkTabContext)

/** The way back in the Work tab: to the view under this one, or to the home page. */
export function WorkBackButton({ crumbs, onCrumb }: Pick<SubagentChatLayer, 'crumbs' | 'onCrumb'>): JSX.Element {
  return (
    <IconButton
      data-work-back=""
      aria-label={copy.panels.agentChat.subagentChatHost.back}
      onClick={() => onCrumb(crumbs.at(-1)?.depth ?? 0)}
    >
      <ChevronLeftIcon className="icon-sm" />
    </IconButton>
  )
}

/** Its changes, for a person who wants them. Nothing where it changed nothing. */
function ThreadMenu({ workspaceId, agentId, name }: { workspaceId: string; agentId: string; name: string }) {
  const changes = useChatPanelFacts(workspaceId, agentId)?.changes ?? null
  const { open } = useOpenChanges(workspaceId, agentId)
  if (!open || !changes || changes.added + changes.removed === 0) return null
  return (
    <OverflowMenu
      ariaLabel={copy.panels.agentChat.subagentChatHost.actionsFor(name)}
      items={[
        {
          id: 'changes',
          label: copy.workspace.pane.panel.chatPanel.changes,
          hint: `+${changes.added} −${changes.removed}`,
          onSelect: open,
        },
      ]}
    />
  )
}

type SubagentViewHeaderProps = {
  /** The conversation it is over, for what its menu opens. A lane has none of its own. */
  chat?: { workspaceId: string; agentId: string }
  crumbs: readonly SubagentChatCrumb[]
  name: string
  /** What it runs on, in words. */
  facts?: string
  status?: ReactNode
  /** The control beside its status: a lane's Stop. */
  action?: ReactNode
  onCrumb: (depth: number) => void
}

/** What stands over a subagent's chat. */
export function SubagentViewHeader(props: SubagentViewHeaderProps): JSX.Element {
  const inWorkTab = useContext(InWorkTabContext)
  return inWorkTab ? <WorkViewHeader {...props} /> : <SubagentBand {...props} />
}

/**
 * In the Work tab: back, whose thread it is, and what can be done with it. A
 * project's thread goes by its name alone. Any other says what it runs on and
 * how it is doing, where there is the room.
 */
function WorkViewHeader({ chat, crumbs, name, facts, status, action, onCrumb }: SubagentViewHeaderProps): JSX.Element {
  const ofProject = useProjectAround() !== null
  const sized = useSizeAttributes<HTMLDivElement>(BAND_SIZES)
  return (
    <div
      ref={sized}
      data-subagent-header=""
      className="group/band flex h-control-lg shrink-0 items-center gap-1 bg-[color:var(--agent-surface)] px-2"
    >
      <WorkBackButton crumbs={crumbs} onCrumb={onCrumb} />
      <TruncatedText
        as="h2"
        text={name}
        className="min-w-0 flex-1 text-body font-medium text-[color:var(--text-strong)]"
      />
      {!ofProject && (facts || status) ? (
        <span className="flex shrink-0 items-center gap-1 text-micro tabular-nums text-[color:var(--text-muted)]">
          {facts ? <span className="group-data-tight/band:hidden">{facts}</span> : null}
          {facts && status ? (
            <span aria-hidden="true" className="group-data-tight/band:hidden">
              ·
            </span>
          ) : null}
          {status}
        </span>
      ) : null}
      {action}
      {chat ? <ThreadMenu {...chat} name={name} /> : null}
    </div>
  )
}

/** The band over a subagent's chat: the way back up, its name, and how it is doing. */
function SubagentBand({ crumbs, name, facts, status, action, onCrumb }: SubagentViewHeaderProps): JSX.Element {
  // The chat it stands beside is in view, so its path starts below that chat.
  const close = useCloseSubagentBeside()
  const { first, folded, last } = foldSubagentCrumbs(close ? crumbs.filter((crumb) => crumb.depth > 0) : crumbs)
  // In a narrow band (the side panel open beside the chat) the chat it started
  // from folds too, behind the same "…", and the parent just above is the one
  // named way back. A wide band folds only what lies between. The band marks
  // its own width (BAND_SIZES), so the width read is its own and not the
  // window's.
  const sized = useSizeAttributes<HTMLDivElement>(BAND_SIZES)
  const foldMenu = (items: readonly SubagentChatCrumb[], className: string) =>
    items.length ? (
      <span className={`shrink-0 items-center gap-2 ${className}`}>
        <OverflowMenu
          ariaLabel={copy.panels.agentChat.subagentChatHost.backUp(items.length)}
          align="start"
          items={items.map((crumb, index) => ({
            id: crumb.key,
            label: `${index === 0 && crumb.depth === 0 ? '‹ ' : ''}${crumb.name}`,
            onSelect: () => onCrumb(crumb.depth),
          }))}
          renderTriggerControl={(props) => (
            <LinkButton {...props} ink="quiet">
              …
            </LinkButton>
          )}
        />
        <span aria-hidden="true">/</span>
      </span>
    ) : null
  // Each named step shrinks before the name of the agent in view, never to
  // nothing, and truncates inside its own box: a link laid out inline cannot
  // be narrower than its words, so its words ran out under the next step's.
  const crumbLink = (crumb: SubagentChatCrumb, className: string) => (
    <span key={crumb.key} className={`min-w-12 shrink-[3] items-center gap-2 ${className}`}>
      <LinkButton ink="quiet" layout="row" onClick={() => onCrumb(crumb.depth)} className="min-w-0">
        <TruncatedText as="span" text={`${crumb.depth === 0 ? '‹ ' : ''}${crumb.name}`} className="min-w-0" />
      </LinkButton>
      <span aria-hidden="true">/</span>
    </span>
  )
  return (
    <div
      ref={sized}
      data-subagent-header=""
      className={`group/band flex h-control-lg shrink-0 items-center gap-2 border-b border-[color:var(--border-subtle)] bg-[color:var(--agent-surface)] px-3 text-meta text-[color:var(--text-muted)] contain-inline-size`}
    >
      <nav
        aria-label={copy.panels.agentChat.subagentChatHost.backUpToTheChat}
        className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden"
      >
        {first ? (
          <>
            {/* Wide: the chat it started from, then what lies between folded. */}
            {crumbLink(first, last ? 'flex group-data-narrow/band:hidden' : 'flex')}
            {foldMenu(folded, 'flex group-data-narrow/band:hidden')}
            {/* Narrow: all but the parent folded, the chat included. */}
            {last ? foldMenu([first, ...folded], 'hidden group-data-narrow/band:flex') : null}
          </>
        ) : null}
        {last ? crumbLink(last, 'flex') : null}
        <span aria-current="page" className="flex min-w-0 shrink font-medium text-[color:var(--text-strong)]">
          <TruncatedText as="span" text={name} className="min-w-0" />
        </span>
      </nav>
      {facts || status ? (
        <span className="ml-auto flex shrink-0 items-center gap-1 text-micro tabular-nums">
          {facts ? <span className="group-data-tight/band:hidden">{facts}</span> : null}
          {facts && status ? (
            <span aria-hidden="true" className="group-data-tight/band:hidden">
              ·
            </span>
          ) : null}
          {status}
        </span>
      ) : null}
      {action}
      {close ? (
        <CloseIconButton aria-label={copy.panels.agentChat.subagentChatHost.close(name)} onClick={close} />
      ) : null}
    </div>
  )
}

/**
 * Why a sub-agent ended, said once over its chat: what went wrong as a title,
 * one sentence of what to do (the shared presenter's), its own words under
 * Show details, and the way back to the chat that runs it, which is where it
 * is resumed (its parent's `subagent.resume`, or the person asking the parent).
 * One whose CLI is not signed in has its sign-in button in the chat instead.
 */
export function SubagentEndNotice({
  error,
  failure,
  name,
  parentName,
  onOpenParent,
}: {
  error: string | null
  /** What kind of failure `error` is, where its CLI said. */
  failure?: AgentFailure
  /** The sub-agent, as its header names it. */
  name?: string
  parentName?: string
  onOpenParent?: () => void
}): JSX.Element | null {
  if (!error || failure?.kind === 'auth_expired') return null
  const words = copy.panels.agentChat.subagentChatHost
  const presented = presentAgentFailure({ failure, detail: error }, { agentName: name ?? words.thisSubagent })
  const title = presented.kind === 'unknown' ? words.itEndedWithAnError(name ?? words.thisSubagent) : presented.title
  const sentence =
    presented.kind === 'unknown'
      ? parentName
        ? words.askParentToResume(parentName)
        : words.resumeFromParent
      : presented.sentence
  return (
    <InlineNotice
      noAction="control-beside"
      tone="error"
      title={title}
      hint={sentence}
      detail={error}
      className="mx-3 mt-2 shrink-0"
      {...(onOpenParent && parentName
        ? {
            action: (
              <OutlineButton size="xs" onClick={onOpenParent}>
                {words.openParent(parentName)}
              </OutlineButton>
            ),
          }
        : {})}
    />
  )
}

/**
 * Where a subagent cannot take a message there is no box at all, only this, in
 * the box's place (owner ruling 2026-11-07): why, that it has to go through the
 * parent, and the way there. A pairing that may only read cannot message the
 * parent either, so there it is not told to. Only the button names the parent: a chat's title
 * can be a sentence, and twice in one bar it was most of what the bar said.
 */
export function SubagentBlockedBar({
  why,
  readOnly = false,
  parentName,
  onGoToParent,
}: {
  why: string
  readOnly?: boolean
  parentName: string
  onGoToParent: () => void
}): JSX.Element {
  return (
    <div
      data-subagent-blocked=""
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-lg)] border border-dashed border-[color:var(--border-default)] bg-[color:var(--bg-surface)] px-5 py-3"
    >
      <p className="min-w-0 flex-1 basis-60 text-meta text-[color:var(--text-muted)]">
        <span className="font-medium text-[color:var(--text-default)]">{why}</span>
        {readOnly ? null : ` ${copy.panels.agentChat.subagentChatHost.messageWhoStartedIt}`}
      </p>
      <OutlineButton size="xs" onClick={onGoToParent} className="max-w-full shrink-0">
        <TruncatedText as="span" text={copy.panels.agentChat.subagentChatHost.goTo(parentName)} className="min-w-0" />
      </OutlineButton>
    </div>
  )
}

/** Whether the element is wide enough for a chat with a subagent at its right. */
function useRoomBeside(ref: RefObject<HTMLElement | null>): boolean {
  const [room, setRoom] = useState(false)
  // Before the first paint, so a tab that opens on a subagent never shows it covering the chat first.
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return undefined
    const measure = () => {
      const { width } = element.getBoundingClientRect()
      // A tab behind another has no size, and keeps the place it had.
      if (width > 0) setRoom(width >= BESIDE_MIN_WIDTH)
    }
    measure()
    if (typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return room
}

function FamilyPublisher({
  workspaceId,
  rootAgentId,
  family,
}: {
  workspaceId: string
  rootAgentId: string
  family: SubagentFamily
}): null {
  usePublishSubagentFamily(workspaceId, rootAgentId, family)
  return null
}

// The chat keeps the larger part, and the subagent never less than a readable column.
const BESIDE_CLASS =
  'h-full min-h-0 w-[44%] min-w-[380px] max-w-[640px] shrink-0 border-l border-[color:var(--border-subtle)]'

/** What a view on the stack is drawn under, so it stays mounted while the stack moves around it. */
function viewKeyOf(view: SubagentView): string {
  if (view.kind === 'chat') return `chat:${view.agentId}`
  return view.kind === 'lane'
    ? `lane:${view.ownerAgentId}:${view.laneId}`
    : `workflow:${view.ownerAgentId}:${view.taskId}`
}

type DrawnView = {
  key: string
  view: SubagentView
  depth: number
  top: boolean
  /** Left by the person, and at rest. */
  kept: boolean
  /** Who started it, for one that is drawn because its artifact is open. */
  parentAgentId?: string
}

export function SubagentChatHost({
  workspaceId,
  rootAgentId,
  rootName,
  renderChat,
  chatName,
  children,
}: {
  workspaceId: string
  rootAgentId: string
  rootName: string
  /** One sub-agent's chat, under its header. `onBack` goes to the view under it. */
  renderChat: (chat: SubagentChatLayer) => ReactNode
  /** What a sub-agent on the stack is called, where it can be read. */
  chatName?: (agentId: string) => string | undefined
  /** The chat itself. */
  children: ReactNode
}): JSX.Element {
  const views = useSubagentViews(workspaceId, rootAgentId)
  const keptThreads = useKeptThreads(workspaceId, rootAgentId)
  const neededThreads = useNeededThreads(workspaceId, rootAgentId)
  const project = useProjectAround()
  const scope = useMemo(() => ({ workspaceId, rootAgentId }), [workspaceId, rootAgentId])
  const nameOf = (view: SubagentView) => (view.kind === 'chat' ? chatName?.(view.agentId) : undefined)
  const placeRef = useRef<HTMLDivElement | null>(null)
  const seen = useChatViewActive(placeRef)
  const active = useSubagentFamilyShown(workspaceId, rootAgentId) && seen
  const room = useRoomBeside(placeRef)
  // Decided by where the chat stands, and not by the list of projects, which comes later than the chat.
  const hasSide = useContext(HasSideContext) && (project === null || isProjectsAgent(project, rootAgentId))
  const ofProject = useIsProjectChat(workspaceId) || project !== null
  const onBoard = views.some((view) => view.kind === 'workflow')
  // A board has the whole tab, for its columns (owner ruling 2026-12-03). A project's own chat never leaves the middle.
  const inWork = hasSide && (ofProject || !onBoard)
  const beside = room && !hasSide && !onBoard
  const place = inWork ? 'work' : beside ? 'beside' : 'over'
  // Said to the stack's other readers before the paint that moves it.
  useLayoutEffect(() => placeSubagentViews(workspaceId, rootAgentId, place), [workspaceId, rootAgentId, place])
  useEffect(() => () => placeSubagentViews(workspaceId, rootAgentId, 'over'), [workspaceId, rootAgentId])
  // The views are drawn into one element, which moves between the places that they stand in. One that changes
  // its place, as a board opened from inside a sub-agent does to it, is so never drawn again and keeps what it holds.
  const [workElement] = useState(() => {
    const element = document.createElement('div')
    element.className = 'h-full min-h-0'
    return element
  })
  const inlineRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    if (!inWork) inlineRef.current?.append(workElement)
  }, [inWork, workElement])
  useLayoutEffect(
    () => (inWork ? lendWorkViews(workspaceId, { rootAgentId, element: workElement }) : undefined),
    [inWork, workspaceId, rootAgentId, workElement],
  )
  const opened = useOpenedOnStack(workspaceId, rootAgentId)
  useEffect(() => {
    if (!opened || !takeOpened(workspaceId, rootAgentId) || !inWork) return
    showWork(workspaceId, rootAgentId)
    focusOpenedView(workspaceId, rootAgentId)
  }, [opened, inWork, workspaceId, rootAgentId])

  const onCrumb = useCallback(
    (depth: number) => {
      const left = readSubagentViews(workspaceId, rootAgentId)
      popSubagentViewsTo(workspaceId, rootAgentId, depth)
      if (!inWork) return
      const first = left[0]
      if (depth > 0) focusOpenedView(workspaceId, rootAgentId)
      else focusThreadRow(workspaceId, first?.kind === 'chat' ? first.agentId : null)
    },
    [workspaceId, rootAgentId, inWork],
  )
  const onBack = useCallback(
    () => onCrumb(Math.max(0, readSubagentViews(workspaceId, rootAgentId).length - 1)),
    [onCrumb, workspaceId, rootAgentId],
  )
  const onChatBeside = useCallback(() => goToChatBeside(workspaceId, rootAgentId), [workspaceId, rootAgentId])
  const close = useCallback(() => popSubagentViewsTo(workspaceId, rootAgentId, 0), [workspaceId, rootAgentId])
  const drawView = (view: SubagentView, depth: number, top: boolean, kept: boolean, startedBy?: string): ReactNode => {
    const under = views[depth - 1]
    // A project's chat goes by the project's name, as everywhere else.
    const crumbs = subagentCrumbs(project?.name ?? rootName, views, depth, nameOf)
    const parentName = crumbs.at(-1)!.name
    const onGoToParent = inWork && depth === 0 ? onChatBeside : onBack
    if (view.kind === 'workflow')
      return top ? (
        <WorkflowBoardView workspaceId={workspaceId} view={view} crumbs={crumbs} onCrumb={onCrumb} onBack={onBack} />
      ) : null
    if (view.kind === 'lane')
      return top ? (
        <LaneChatView
          workspaceId={workspaceId}
          view={view}
          parentName={parentName}
          crumbs={crumbs}
          onCrumb={onCrumb}
          onBack={onBack}
          onGoToParent={onGoToParent}
        />
      ) : null
    const parentAgentId = startedBy ?? (under ? subagentViewOwner(under) : rootAgentId)
    const layer = { agentId: view.agentId, parentAgentId, parentName, crumbs, active: top, kept }
    return renderChat({ ...layer, onCrumb, onBack, onGoToParent })
  }
  // An element that moves in the page loses its place in its scroll, so each view stays where it was first drawn.
  const drawnOrder = useRef<readonly string[]>([])
  const mounted: DrawnView[] = [
    ...views.map((view, depth) => ({
      key: viewKeyOf(view),
      view,
      depth,
      top: depth === views.length - 1,
      kept: false,
    })),
    ...(inWork ? keptThreads : []).map((view) => ({ key: viewKeyOf(view), view, depth: 0, top: false, kept: true })),
  ]
  // A thread whose artifact is open beside the chat is not at rest: what it saves next shows there.
  const drawnNow = new Set(mounted.map(({ key, kept }) => (kept ? null : key)))
  for (const { agentId, parentAgentId } of neededThreads) {
    const view = { kind: 'chat' as const, agentId }
    const key = viewKeyOf(view)
    if (drawnNow.has(key)) continue
    const at = mounted.findIndex((each) => each.key === key)
    const drawn = { key, view, depth: 0, top: false, kept: false, parentAgentId }
    if (at < 0) mounted.push(drawn)
    else mounted[at] = drawn
  }
  const placeOf = (key: string) => {
    const at = drawnOrder.current.indexOf(key)
    return at < 0 ? drawnOrder.current.length : at
  }
  mounted.sort((a, b) => placeOf(a.key) - placeOf(b.key))
  const order = mounted.map(({ key }) => key)
  useLayoutEffect(() => {
    drawnOrder.current = order
  })
  const drawnViews = mounted.map(({ key, view, depth, top, kept, parentAgentId }) => {
    const drawn = drawView(view, depth, top, kept, parentAgentId)
    const aside = kept || parentAgentId !== undefined
    return drawn ? (
      <SubagentDepthProvider key={key} value={depth + 1}>
        <div
          className={top ? 'flex h-full min-h-0 flex-col' : 'hidden'}
          {...(inWork ? { 'data-work-view': top ? 'top' : aside ? 'kept' : 'under' } : {})}
        >
          <ThreadLeftProvider value={aside}>{drawn}</ThreadLeftProvider>
        </div>
      </SubagentDepthProvider>
    ) : null
  })
  return (
    <SubagentStackProvider value={scope}>
      <SubagentFamilyScope workspaceId={workspaceId} rootAgentId={rootAgentId} active={active}>
        {(family) => <FamilyPublisher workspaceId={workspaceId} rootAgentId={rootAgentId} family={family} />}
      </SubagentFamilyScope>
      <div ref={placeRef} className="flex h-full min-h-0">
        <div className={views.length > 0 && place === 'over' ? 'hidden' : 'h-full min-h-0 min-w-0 flex-1'}>
          <SubagentDepthProvider value={0}>{children}</SubagentDepthProvider>
        </div>
        {inWork ? null : (
          <div
            ref={inlineRef}
            className={views.length === 0 ? 'hidden' : beside ? BESIDE_CLASS : 'h-full min-h-0 min-w-0 flex-1'}
            {...(beside && views.length > 0 ? { 'data-subagent-beside': '' } : {})}
          />
        )}
        {createPortal(
          <InWorkTabContext.Provider value={inWork}>
            <SubagentCloseContext.Provider value={beside ? close : null}>{drawnViews}</SubagentCloseContext.Provider>
          </InWorkTabContext.Provider>,
          workElement,
        )}
      </div>
    </SubagentStackProvider>
  )
}

/** Shown where a view's subagent is gone: a sub-agent deleted while it was open, or a lane that is not there. */
export function SubagentGone({ words, onBack }: { words: string; onBack: () => void }): JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-meta text-[color:var(--text-muted)]">
      <p>{words}</p>
      <GhostButton size="inline" tone="subtle" onClick={onBack}>
        {copy.panels.agentChat.subagentChatHost.goBack}
      </GhostButton>
    </div>
  )
}
