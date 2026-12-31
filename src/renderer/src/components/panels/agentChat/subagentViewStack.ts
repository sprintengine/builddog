import { createContext, useContext, useMemo, useSyncExternalStore } from 'react'

import { readChatSide, showWork } from '../../workspace/pane/chatSide'
import { useConversationLinkContext } from './conversationLinkContext'

// The subagents a chat shows: a stack of the ones the person went into, the
// newest on top, keyed by the workspace and the chat the tab holds. They open in
// the Work tab at the right side of the chat (WorkTab.tsx), and the chat stays
// where it is. A workflow's board takes the chat's whole tab instead, with what
// is opened from it, for its columns; a project's stays in the Work tab. A chat
// with no right side, a dog bot's, has them at its right where there is the
// room, and over it until they are closed where there is not
// (`placeSubagentViews`, which `SubagentChatHost` says). It is one stack
// wherever it is drawn, so a window that is made narrower loses nothing.
// Back pops one level. It is never a layout tab, which would make
// a subagent a line in the sidebar and survive a restart; nothing here is saved,
// and after a restart the tab opens on its chat.
//
// `chat` is a sub-agent Studio started, a conversation of its own. `lane` is an
// agent a chat's CLI spawned, which is a part of that chat's transcript: its
// owner is the chat holding it, which a stack entry below may be. `workflow`
// is the board of a workflow the owner's agent started, by its task.
//
// A workflow's board, and what was opened from it, is also a place the
// window's Back and Forward go (owner, 2026-12-03: the board is a history
// entry, so Back returns to the chat): `boardLocation` names it, and
// `restoreBoardLocation` puts a stack back on it.

export type SubagentView =
  | { kind: 'chat'; agentId: string; label?: string }
  | { kind: 'lane'; ownerAgentId: string; laneId: string; label?: string }
  | { kind: 'workflow'; ownerAgentId: string; taskId: string; label?: string }

/** What the person clicked: a lane is read from the chat it was clicked in. */
export type SubagentTarget =
  { kind: 'chat'; agentId: string; label?: string } | { kind: 'lane'; laneId: string; label?: string }

/** The chat a stack belongs to. */
export type SubagentStackScope = { workspaceId: string; rootAgentId: string }

const NO_VIEWS: readonly SubagentView[] = []
let stacks: ReadonlyMap<string, readonly SubagentView[]> = new Map()
const listeners = new Set<() => void>()

const stackKey = (workspaceId: string, rootAgentId: string) => `${workspaceId}\0${rootAgentId}`

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * How many sub-agents of a Work tab stay drawn, out of sight, after the person
 * left them. One that is opened again is then there in the first frame, at
 * the place where it was left. One left longer ago is drawn anew, from the
 * events that the window kept (`useConversationSession.ts`).
 */
export const KEPT_THREADS = 3

export type KeptThread = Extract<SubagentView, { kind: 'chat' }>
const NO_THREADS: readonly KeptThread[] = []
/** The threads that were left in each Work tab, the one left last at the end. */
let kept: ReadonlyMap<string, readonly KeptThread[]> = new Map()

function keepThreads(key: string, threads: readonly KeptThread[]): void {
  if (threads.length === 0 && !kept.has(key)) return
  const next = new Map(kept)
  if (threads.length === 0) next.delete(key)
  else next.set(key, threads.slice(-KEPT_THREADS))
  kept = next
}

/** The Work tabs that are open, each with the thread that stood open the last time it was closed. */
const workTabs = new Map<string, { open: boolean; lostPlace: SubagentView | undefined }>()

/**
 * A chat's Work tab is open, until what this returns is called. Hiding the
 * side, another tab in front and a move of the tab leave it open. Closing it
 * takes the threads off the page, where they lose their place in their scroll.
 * So the kept ones are let go of, and the one that stood open is not kept when
 * it is left: each is then drawn anew, at the place where it was left.
 */
export function openWorkTab(workspaceId: string, rootAgentId: string): () => void {
  const key = stackKey(workspaceId, rootAgentId)
  workTabs.set(key, { open: true, lostPlace: workTabs.get(key)?.lostPlace })
  return () => {
    workTabs.set(key, { open: false, lostPlace: stacks.get(key)?.[0] })
    keepThreads(key, [])
    for (const listener of listeners) listener()
  }
}

/** The threads that a Work tab keeps drawn while they are not open. */
export function useKeptThreads(workspaceId: string, rootAgentId: string): readonly KeptThread[] {
  const read = () => kept.get(stackKey(workspaceId, rootAgentId)) ?? NO_THREADS
  return useSyncExternalStore(subscribe, read, read)
}

/**
 * The sub-agents that a chat keeps drawn, out of sight, because what they made
 * is open beside it: an artifact is read through the chat that made it, and
 * what is said about it goes into that chat's message box.
 */
export type NeededThread = { agentId: string; parentAgentId: string }
const NONE_NEEDED: readonly NeededThread[] = []
const wanted = new Map<string, (readonly NeededThread[])[]>()
let needed: ReadonlyMap<string, readonly NeededThread[]> = new Map()

/** Keeps the sub-agent at the end of `path`, and each one above it, drawn until what this returns is called. */
export function needThreads(workspaceId: string, rootAgentId: string, path: readonly string[]): () => void {
  const key = stackKey(workspaceId, rootAgentId)
  const asked = path.map((agentId, index) => ({ agentId, parentAgentId: path[index - 1] ?? rootAgentId }))
  const settle = (all: (readonly NeededThread[])[]) => {
    wanted.set(key, all)
    const each = new Map(all.flat().map((thread) => [thread.agentId, thread]))
    needed = new Map(needed).set(key, [...each.values()])
    for (const listener of listeners) listener()
  }
  settle([...(wanted.get(key) ?? []), asked])
  return () => settle((wanted.get(key) ?? []).filter((threads) => threads !== asked))
}

export function useNeededThreads(workspaceId: string, rootAgentId: string): readonly NeededThread[] {
  const read = () => needed.get(stackKey(workspaceId, rootAgentId)) ?? NONE_NEEDED
  return useSyncExternalStore(subscribe, read, read)
}

function write(workspaceId: string, rootAgentId: string, views: readonly SubagentView[]): void {
  const next = new Map(stacks)
  const key = stackKey(workspaceId, rootAgentId)
  if (placements.get(key) === 'work') {
    // Only a sub-agent of the chat itself: one opened from inside another is drawn as a part of that one.
    const left = stacks.get(key)?.[0]
    const threads = (kept.get(key) ?? []).filter((thread) => !left || !sameView(thread, left))
    const tab = workTabs.get(key)
    const inPlace = tab?.open === true && !(left && tab.lostPlace && sameView(left, tab.lostPlace))
    const all = left?.kind === 'chat' && inPlace ? [...threads, left] : threads
    // Once it is left it is drawn anew, and has its place again.
    if (tab?.lostPlace && !views.some((view) => sameView(view, tab.lostPlace!))) tab.lostPlace = undefined
    keepThreads(
      key,
      all.filter((thread) => !views.some((view) => sameView(view, thread))),
    )
  }
  if (views.length === 0) next.delete(key)
  else next.set(key, views)
  stacks = next
  for (const listener of listeners) listener()
}

/** Where a stack is drawn: at its chat's right in the chat's own tab, in the Work tab, or over its chat. */
export type SubagentPlacement = 'beside' | 'work' | 'over'

/** Where each stack stands. One with no word of it covers its chat. */
let placements: ReadonlyMap<string, Exclude<SubagentPlacement, 'over'>> = new Map()

/** The host's word on where a tab's stack is drawn. */
export function placeSubagentViews(workspaceId: string, rootAgentId: string, at: SubagentPlacement): void {
  const key = stackKey(workspaceId, rootAgentId)
  if ((placements.get(key) ?? 'over') === at) return
  const next = new Map(placements)
  if (at === 'over') next.delete(key)
  else next.set(key, at)
  placements = next
  if (at !== 'work') keepThreads(key, [])
  for (const listener of listeners) listener()
}

/**
 * The stacks that a person just opened something on. The host that draws one
 * takes it, and brings the Work tab forward for it. It waits for a host
 * that is not drawn yet: a link may open the chat first.
 */
const opened = new Set<string>()

function noteOpened(workspaceId: string, rootAgentId: string): void {
  opened.add(stackKey(workspaceId, rootAgentId))
  for (const listener of listeners) listener()
}

/** Whether something was opened on this stack since it was last asked. */
export function takeOpened(workspaceId: string, rootAgentId: string): boolean {
  return opened.delete(stackKey(workspaceId, rootAgentId))
}

/** Follows what is opened on a stack, for its host (`takeOpened`). */
export function useOpenedOnStack(workspaceId: string, rootAgentId: string): boolean {
  return useSyncExternalStore(subscribe, () => opened.has(stackKey(workspaceId, rootAgentId)))
}

function sameView(a: SubagentView, b: SubagentView): boolean {
  if (a.kind === 'chat') return b.kind === 'chat' && a.agentId === b.agentId
  if (a.kind === 'workflow') return b.kind === 'workflow' && a.ownerAgentId === b.ownerAgentId && a.taskId === b.taskId
  return b.kind === 'lane' && a.ownerAgentId === b.ownerAgentId && a.laneId === b.laneId
}

export function readSubagentViews(workspaceId: string, rootAgentId: string): readonly SubagentView[] {
  return stacks.get(stackKey(workspaceId, rootAgentId)) ?? NO_VIEWS
}

export function useSubagentViews(workspaceId: string, rootAgentId: string): readonly SubagentView[] {
  const read = () => readSubagentViews(workspaceId, rootAgentId)
  return useSyncExternalStore(subscribe, read, read)
}

/**
 * The views that hide the chat: the stack where it covers the chat, and none
 * where it stands at its right or in the Work tab. What asks which chat a person sees in the
 * middle of the tab (its name, its card, the chat a quote goes to) asks this.
 */
export function readCoveringSubagentViews(workspaceId: string, rootAgentId: string): readonly SubagentView[] {
  return placements.has(stackKey(workspaceId, rootAgentId)) ? NO_VIEWS : readSubagentViews(workspaceId, rootAgentId)
}

export function useCoveringSubagentViews(workspaceId: string, rootAgentId: string): readonly SubagentView[] {
  const read = () => readCoveringSubagentViews(workspaceId, rootAgentId)
  return useSyncExternalStore(subscribe, read, read)
}

/** Whether a subagent stands at the chat's right now, in the chat's own tab. */
export function useSubagentBeside(workspaceId: string, rootAgentId: string): boolean {
  const read = () =>
    placements.get(stackKey(workspaceId, rootAgentId)) === 'beside' &&
    readSubagentViews(workspaceId, rootAgentId).length > 0
  return useSyncExternalStore(subscribe, read, read)
}

/**
 * Whether this is a subagent's chat that stands at the right of the chat it
 * works for, in its tab or in Work, or that Work keeps drawn out of sight.
 */
export function standsBeside(workspaceId: string, agentId: string): boolean {
  const prefix = `${workspaceId}\0`
  return [...placements.keys()].some(
    (key) =>
      key.startsWith(prefix) &&
      [...(stacks.get(key) ?? []), ...(kept.get(key) ?? [])].some(
        (view) => view.kind === 'chat' && view.agentId === agentId,
      ),
  )
}

/**
 * Whether this is a subagent's chat that nobody opened: it is drawn out of
 * sight for an artifact of its own that is open (`needThreads`), and for
 * nothing else.
 */
export function drawnForArtifactOnly(workspaceId: string, agentId: string): boolean {
  const prefix = `${workspaceId}\0`
  return (
    [...needed].some(
      ([key, threads]) => key.startsWith(prefix) && threads.some((thread) => thread.agentId === agentId),
    ) &&
    ![...stacks].some(
      ([key, views]) =>
        key.startsWith(prefix) && views.some((view) => view.kind === 'chat' && view.agentId === agentId),
    )
  )
}

/** Whether a subagent's chat is the one that its stack shows now, wherever the stack stands. */
export function subagentInView(workspaceId: string, agentId: string): boolean {
  const prefix = `${workspaceId}\0`
  for (const [key, views] of stacks) {
    const top = views.at(-1)
    if (key.startsWith(prefix) && top?.kind === 'chat' && top.agentId === agentId) return true
  }
  return false
}

/** Take away what hides the chat. A subagent at its right hides nothing and stays. */
export function uncoverChat(workspaceId: string, rootAgentId: string): void {
  if (readCoveringSubagentViews(workspaceId, rootAgentId).length > 0) write(workspaceId, rootAgentId, [])
}

/**
 * Opens a subagent, from anywhere: a row in the chat, the Work tab, a
 * question, a link, a search. It is the only way one is opened, so where it is
 * drawn is decided in one place.
 *
 * `depth` is how many views stand under the place it was opened from: none for
 * the chat itself, whose next subagent takes the place of the one at its
 * right. Left out, it is opened from the top of the stack. One that is there
 * already comes back to the top.
 */
export function openSubagentView(workspaceId: string, rootAgentId: string, view: SubagentView, depth?: number): void {
  noteOpened(workspaceId, rootAgentId)
  const views = readSubagentViews(workspaceId, rootAgentId)
  const top = views.at(-1)
  if (top && sameView(top, view)) return
  const under = depth === undefined ? views : views.slice(0, depth)
  const at = under.findIndex((existing) => sameView(existing, view))
  write(workspaceId, rootAgentId, at >= 0 ? under.slice(0, at + 1) : [...under, view])
}

/** The whole stack as it is given: where a person was, or who made what they open. */
export function putSubagentViews(workspaceId: string, rootAgentId: string, views: readonly SubagentView[]): void {
  write(workspaceId, rootAgentId, views)
}

/**
 * Opens the sub-agent that a link names, in the chat it works for. Every link
 * to a sub-agent comes through here (a message's, and one that the system
 * hands the app), so where a sub-agent opens is decided here for all of them.
 * `under` is the agents above it, the chat's own first, as its link names them.
 */
export function openLinkedSubagent(workspaceId: string, under: readonly string[], agentId: string): void {
  const [rootAgentId, ...between] = under
  if (rootAgentId === undefined) return
  noteOpened(workspaceId, rootAgentId)
  putSubagentViews(
    workspaceId,
    rootAgentId,
    [...between, agentId].map((each) => ({ kind: 'chat', agentId: each })),
  )
}

/** One level back: the view under the top, which is the chat itself at the bottom. */
export function popSubagentView(workspaceId: string, rootAgentId: string): void {
  write(workspaceId, rootAgentId, readSubagentViews(workspaceId, rootAgentId).slice(0, -1))
}

/** Back to `depth` views on the stack: none is the chat itself. */
export function popSubagentViewsTo(workspaceId: string, rootAgentId: string, depth: number): void {
  write(workspaceId, rootAgentId, readSubagentViews(workspaceId, rootAgentId).slice(0, Math.max(0, depth)))
}

/**
 * Where a chat of this workspace stands on a workflow's board, as the
 * window's history keeps it: the stack from the board up, under the chat it
 * belongs to. Null while no chat of the workspace shows a board.
 */
export function boardLocation(workspaceId: string): string | null {
  const prefix = `${workspaceId}\0`
  for (const [key, views] of stacks) {
    if (!key.startsWith(prefix)) continue
    const at = views.findIndex((view) => view.kind === 'workflow')
    if (at >= 0) return JSON.stringify({ root: key.slice(prefix.length), views: views.slice(at) })
  }
  return null
}

/** `boardLocation`, kept current as the stacks change. */
export function useBoardLocation(workspaceId: string | null): string | null {
  const read = () => (workspaceId ? boardLocation(workspaceId) : null)
  return useSyncExternalStore(subscribe, read, read)
}

/**
 * Put the workspace's chats back where `location` says: on that board and
 * what was opened from it, or, for none, off every board, back to whatever
 * stood under it. A location that does not read is no board.
 */
export function restoreBoardLocation(workspaceId: string, location: string | null): void {
  let wanted: { root: string; views: SubagentView[] } | null = null
  if (location) {
    try {
      const read = JSON.parse(location) as { root?: unknown; views?: unknown }
      if (typeof read.root === 'string' && Array.isArray(read.views) && read.views.length > 0)
        wanted = { root: read.root, views: read.views as SubagentView[] }
    } catch {
      wanted = null
    }
  }
  const prefix = `${workspaceId}\0`
  for (const [key, views] of [...stacks]) {
    if (!key.startsWith(prefix)) continue
    const at = views.findIndex((view) => view.kind === 'workflow')
    if (at >= 0 && key.slice(prefix.length) !== wanted?.root)
      write(workspaceId, key.slice(prefix.length), views.slice(0, at))
  }
  if (!wanted) return
  noteOpened(workspaceId, wanted.root)
  const below = readSubagentViews(workspaceId, wanted.root)
  const at = below.findIndex((view) => view.kind === 'workflow')
  write(workspaceId, wanted.root, [...(at >= 0 ? below.slice(0, at) : below), ...wanted.views])
}

/** The conversation a view reads from: a chat's own, or for a lane the chat holding it. */
export function subagentViewOwner(view: SubagentView): string {
  return view.kind === 'chat' ? view.agentId : view.ownerAgentId
}

/**
 * The chat a person is looking at in the middle of a tab whose chat is
 * `rootAgentId`: the sub-agent that covers it, or the chat itself. A lane is not
 * a chat of its own, so with one on top it is the chat holding it.
 */
export function viewedChatOf(workspaceId: string, rootAgentId: string): string {
  const top = readCoveringSubagentViews(workspaceId, rootAgentId).at(-1)
  return top ? subagentViewOwner(top) : rootAgentId
}

/** For tests: forget every stack. */
export function resetSubagentViews(): void {
  stacks = new Map()
  placements = new Map()
  kept = new Map()
  wanted.clear()
  needed = new Map()
  workTabs.clear()
  opened.clear()
  for (const listener of listeners) listener()
}

/** True in a thread that is drawn out of sight: one that was left, or whose artifact is open. */
const ThreadLeftContext = createContext(false)
export const ThreadLeftProvider = ThreadLeftContext.Provider
export const useThreadLeft = (): boolean => useContext(ThreadLeftContext)

const SubagentStackContext = createContext<SubagentStackScope | null>(null)
export const SubagentStackProvider = SubagentStackContext.Provider

/** How many of the stack's views stand under what is drawn here, counting it: none in the chat itself. */
const SubagentDepthContext = createContext<number | undefined>(undefined)
export const SubagentDepthProvider = SubagentDepthContext.Provider

/** The depth to open a subagent from here (`openSubagentView`). */
export function useSubagentDepth(): number | undefined {
  return useContext(SubagentDepthContext)
}

/** The stack this view is drawn inside, where it is in a chat's tab. */
export function useSubagentStackScope(): SubagentStackScope | null {
  return useContext(SubagentStackContext)
}

/**
 * The list of a chat's subagents: the home page of its Work tab. Every "See
 * subagents" comes through here.
 */
export function openSubagentList(workspaceId: string): void {
  if (!readChatSide(workspaceId)) return
  const prefix = `${workspaceId}\0`
  for (const [key, at] of placements)
    if (at === 'work' && key.startsWith(prefix)) write(workspaceId, key.slice(prefix.length), [])
  showWork(workspaceId)
}

/**
 * Opens a subagent as a full chat, from a row in a chat, in a lane, or (with
 * `scope`) from beside the tab. A lane is read from the chat the row is in.
 */
export function useOpenSubagent(scope?: SubagentStackScope): ((target: SubagentTarget) => void) | null {
  const provided = useSubagentStackScope()
  const link = useConversationLinkContext()
  const stack = scope ?? provided
  const workspaceId = stack?.workspaceId
  const rootAgentId = stack?.rootAgentId
  const linkAgentId = link?.agentId
  const depth = useSubagentDepth()
  return useMemo(() => {
    if (!workspaceId || !rootAgentId) return null
    return (target: SubagentTarget) => {
      openSubagentView(
        workspaceId,
        rootAgentId,
        target.kind === 'chat'
          ? target
          : {
              kind: 'lane',
              ownerAgentId: linkAgentId ?? viewedChatOf(workspaceId, rootAgentId),
              laneId: target.laneId,
              ...(target.label ? { label: target.label } : {}),
            },
        depth,
      )
    }
  }, [workspaceId, rootAgentId, linkAgentId, depth])
}
