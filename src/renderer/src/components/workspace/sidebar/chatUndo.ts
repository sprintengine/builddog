import { useSyncExternalStore } from 'react'

import { copy } from '../../../../../shared/copy'
import { onChatAsked, type ChatAsk } from '../../../studio/pendingChatChanges'
import { useToastStore } from '../../../store/toastStore'

// Undo for what a person did to their chats from the sidebar, the keyboard
// or the palette: today a Settle and a Snooze. Each is reported in a toast
// with Undo (the toast spec's eighth consumer of its action row), and ⌘Z
// (`chat.undo`) undoes the newest group while its toast shows.
//
// Several actions of the same kind in a row are one group, and one toast that
// counts them: "Settled 3 chats". Each new action in the group shows the toast
// afresh, so it stays about five seconds after the latest one, and the group
// can be undone for as long as its toast is up.
//
// An undo puts a chat back through the chat's own server, by the same call
// that a hand gesture on its row makes, so a chat on a paired machine is put
// back there. A newer change to a chat cancels the undo of an older one: any
// change to a chat's rest asked from this window (`onChatAsked`) drops the
// chat from every group, and an entry checks at undo time that the chat still
// reads as the action left it, which catches a change made on another device.
//
// A new kind joins by naming itself in `UndoKind`, its words in `REPORT`, and
// which asks conflict with it in `CONFLICTS`.

type UndoKind = 'settle' | 'snooze'

type UndoEntry = {
  /** The chat, by its route and its id there (`pendingChatKey`). */
  chat: string
  /** Put the chat back as it was before the action, through its own server. */
  restore: () => void
  /** Whether the chat still reads as the action left it. An entry that does not is skipped. */
  stillAsLeft?: () => boolean
}

type UndoGroup = {
  kind: UndoKind
  entries: UndoEntry[]
  toastId: string
  /** Its toast says where settled chats go: the first few times only. */
  explained: boolean
}

const REPORT: Readonly<Record<UndoKind, (count: number) => string>> = {
  settle: copy.workspace.sidebar.chatUndo.settled,
  snooze: copy.workspace.sidebar.chatUndo.snoozed,
}

// The asks that change a chat's rest, which a Settle or a Snooze is about.
const REST_ASKS: ReadonlySet<ChatAsk> = new Set<ChatAsk>(['rest', 'snooze'])
const CONFLICTS: Readonly<Record<UndoKind, ReadonlySet<ChatAsk>>> = { settle: REST_ASKS, snooze: REST_ASKS }

// A settled chat leaves the list, which reads as deleted to a person who has
// not met the word. The first settles say where the chat went, and then it is known.
const SETTLE_HINT_KEY = 'builddog.settle-explained'
const SETTLE_HINTS = 2
/** Long enough to read two sentences. */
const EXPLAINED_MS = 9000

function takeSettleHint(): boolean {
  try {
    const shown = Number(window.localStorage.getItem(SETTLE_HINT_KEY) ?? 0)
    if (shown >= SETTLE_HINTS) return false
    window.localStorage.setItem(SETTLE_HINT_KEY, String(shown + 1))
    return true
  } catch {
    return false
  }
}

/** Oldest first; the newest group is the last. */
let groups: UndoGroup[] = []
let shows = 0
const listeners = new Set<() => void>()
let unhear: (() => void) | null = null
let unwatchToasts: (() => void) | null = null

function publish(): void {
  for (const listener of listeners) listener()
  const holding = groups.length > 0
  if (holding && !unhear) {
    unhear = onChatAsked(cancelOlder)
    unwatchToasts = useToastStore.subscribe(dropGroupsWithoutToast)
  } else if (!holding && unhear) {
    unhear()
    unwatchToasts?.()
    unhear = null
    unwatchToasts = null
  }
}

/** Show the group's toast afresh, so it stays about five seconds from now, under a new id. */
function showToastFor(group: UndoGroup): void {
  const previous = group.toastId
  group.toastId = `chat-undo:${++shows}`
  useToastStore.getState().showToast({
    id: group.toastId,
    tone: 'neutral',
    title: REPORT[group.kind](group.entries.length),
    ...(group.explained ? { description: copy.workspace.sidebar.chatUndo.whereSettledChatsAre } : {}),
    ...(group.explained ? { autoDismissMs: EXPLAINED_MS } : {}),
    actions: [{ id: 'undo', label: copy.workspace.sidebar.chatUndo.undo, run: () => undoGroup(group) }],
  })
  if (previous) useToastStore.getState().dismissToast(previous)
}

/** A group whose toast has gone, timed out or dismissed, can no longer be undone. */
function dropGroupsWithoutToast(): void {
  const showing = new Set(useToastStore.getState().toasts.map((toast) => toast.id))
  const kept = groups.filter((group) => showing.has(group.toastId))
  if (kept.length === groups.length) return
  groups = kept
  publish()
}

/** A newer change to a chat drops it from every group whose undo it conflicts with. */
function cancelOlder(chat: string, ask: ChatAsk): void {
  let changed = false
  for (const group of groups) {
    if (!CONFLICTS[group.kind].has(ask)) continue
    const kept = group.entries.filter((entry) => entry.chat !== chat)
    if (kept.length === group.entries.length) continue
    group.entries = kept
    changed = true
  }
  if (!changed) return
  for (const group of groups) {
    if (group.entries.length === 0) useToastStore.getState().dismissToast(group.toastId)
    // The count changes in place; the toast keeps its clock.
    else
      useToastStore.getState().showToast({
        id: group.toastId,
        tone: 'neutral',
        title: REPORT[group.kind](group.entries.length),
        ...(group.explained ? { description: copy.workspace.sidebar.chatUndo.whereSettledChatsAre } : {}),
        actions: [{ id: 'undo', label: copy.workspace.sidebar.chatUndo.undo, run: () => undoGroup(group) }],
      })
  }
  groups = groups.filter((group) => group.entries.length > 0)
  publish()
}

/**
 * An action that can be undone has been done to a chat: its chat's own server
 * said yes. It joins the newest group when that group is of the same kind and
 * still showing, and starts a group of its own otherwise.
 */
export function recordUndoable(kind: UndoKind, entry: UndoEntry): void {
  const newest = groups.at(-1)
  if (newest && newest.kind === kind) {
    // A chat deleted since, or changed on another device, has nothing left to
    // undo, so it is not counted either.
    newest.entries = [...newest.entries.filter((each) => each.stillAsLeft?.() !== false), entry]
    showToastFor(newest)
  } else {
    const group: UndoGroup = { kind, entries: [entry], toastId: '', explained: kind === 'settle' && takeSettleHint() }
    groups.push(group)
    showToastFor(group)
  }
  publish()
}

function undoGroup(group: UndoGroup): void {
  if (!groups.includes(group)) return
  groups = groups.filter((candidate) => candidate !== group)
  useToastStore.getState().dismissToast(group.toastId)
  publish()
  for (const entry of group.entries) if (entry.stillAsLeft?.() !== false) entry.restore()
}

/** Undo the newest group (`chat.undo`). Whether there was one. */
export function undoNewest(): boolean {
  const newest = groups.at(-1)
  if (!newest) return false
  undoGroup(newest)
  return true
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const undoable = (): boolean => groups.length > 0

/** Whether there is something to undo now. */
export function useUndoAvailable(): boolean {
  return useSyncExternalStore(subscribe, undoable)
}

/** Forget every group (tests). */
export function resetChatUndo(): void {
  for (const group of groups) useToastStore.getState().dismissToast(group.toastId)
  groups = []
  publish()
}
