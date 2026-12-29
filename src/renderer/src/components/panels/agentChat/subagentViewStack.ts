import { createContext, useContext, useMemo, useSyncExternalStore } from 'react'

import { showChatCard } from '../../workspace/pane/panel/chatCardStore'
import { useConversationLinkContext } from './conversationLinks'

// What a chat's tab is showing in place of the chat: a stack of the subagents
// the person went into, the newest on top, keyed by the workspace and the chat
// the tab holds. Back pops one level. It is never a layout tab, which would make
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

function write(workspaceId: string, rootAgentId: string, views: readonly SubagentView[]): void {
  const next = new Map(stacks)
  const key = stackKey(workspaceId, rootAgentId)
  if (views.length === 0) next.delete(key)
  else next.set(key, views)
  stacks = next
  for (const listener of listeners) listener()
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

/** Go into a subagent, or back to it where it is already on the stack. */
export function pushSubagentView(workspaceId: string, rootAgentId: string, view: SubagentView): void {
  const views = readSubagentViews(workspaceId, rootAgentId)
  const at = views.findIndex((existing) => sameView(existing, view))
  write(workspaceId, rootAgentId, at >= 0 ? views.slice(0, at + 1) : [...views, view])
}

/**
 * Draw a subagent straight over its chat, whatever was drawn over the chat
 * before. One that is on top already stays as it is.
 */
export function showSubagentView(workspaceId: string, rootAgentId: string, view: SubagentView): void {
  const top = readSubagentViews(workspaceId, rootAgentId).at(-1)
  if (top && sameView(top, view)) return
  write(workspaceId, rootAgentId, [view])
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
  const below = readSubagentViews(workspaceId, wanted.root)
  const at = below.findIndex((view) => view.kind === 'workflow')
  write(workspaceId, wanted.root, [...(at >= 0 ? below.slice(0, at) : below), ...wanted.views])
}

/** The conversation a view reads from: a chat's own, or for a lane the chat holding it. */
export function subagentViewOwner(view: SubagentView): string {
  return view.kind === 'chat' ? view.agentId : view.ownerAgentId
}

/**
 * The chat a person is looking at where `rootAgentId` is the tab's: the
 * sub-agent on top of its stack, or the chat itself. A lane is not a chat of its
 * own, so with one on top it is the chat holding it.
 */
export function viewedChatOf(workspaceId: string, rootAgentId: string): string {
  const top = readSubagentViews(workspaceId, rootAgentId).at(-1)
  return top ? subagentViewOwner(top) : rootAgentId
}

/** For tests: forget every stack. */
export function resetSubagentViews(): void {
  stacks = new Map()
  for (const listener of listeners) listener()
}

const SubagentStackContext = createContext<SubagentStackScope | null>(null)
export const SubagentStackProvider = SubagentStackContext.Provider

/** The stack this view is drawn inside, where it is in a chat's tab. */
export function useSubagentStackScope(): SubagentStackScope | null {
  return useContext(SubagentStackContext)
}

/**
 * The list of a chat's subagents: the agent's card, at its subagents, which
 * follows the agent in view. Every "See subagents" comes through here.
 */
export function openSubagentList(workspaceId: string): void {
  showChatCard(workspaceId, 'subagents')
}

/**
 * Opens a subagent as a full chat in the main pane, from a row in a chat, in a
 * lane, or (with `scope`) from beside the tab. A lane is read from the chat the
 * row is in.
 */
export function useOpenSubagent(scope?: SubagentStackScope): ((target: SubagentTarget) => void) | null {
  const provided = useSubagentStackScope()
  const link = useConversationLinkContext()
  const stack = scope ?? provided
  const workspaceId = stack?.workspaceId
  const rootAgentId = stack?.rootAgentId
  const linkAgentId = link?.agentId
  return useMemo(() => {
    if (!workspaceId || !rootAgentId) return null
    return (target: SubagentTarget) => {
      pushSubagentView(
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
      )
    }
  }, [workspaceId, rootAgentId, linkAgentId])
}
