import { create } from 'zustand'

import {
  carryChat,
  keepChat,
  type ChatTransferProgress,
  type ChatTransferResult,
  type ChatTransferSide,
} from '../../../../../../packages/client-runtime/src/public'
import { formatEnvironmentRoute } from '../../../../../../packages/studio-protocol/src/environment'
import type { ConversationTransfer } from '../../../../../../packages/conversation-protocol/src/events'
import { copy } from '../../../../../shared/copy'
import { machineNameOf, resolveMachineIdentity, type MachineIdentity } from '../../../../../shared/machine-identity'
import { currentEnvironments } from '../../../hooks/useEnvironments'
import { followedEnvironmentChats, WINDOW_STUDIO_TARGET } from '../../../studio/environmentChats'
import { environmentCommandId, withEnvironmentStudio, WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import { showToast, useToastStore } from '../../../store/toastStore'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { confirmAction } from '../../actions/confirmAction'
import { shortMachineName } from '../../remote/machineRowModel'
import { machineCopyOf } from '../agentComposer/newChatMachines'
import { requestChatLinkOpen } from './environmentChatOpenRequest'

// "Continue on another machine": which machines can take a chat, and the moves
// that this window carries now. The carrying itself is every client's
// (`carryChat`, packages/client-runtime). This window reads the chat from one
// machine and hands it to the other, so a move stops when the window closes.
// The chat then says that the move did not finish, and offers to go on.

const words = copy.panels.agentChat.chatTransfer

/** A machine that a chat can continue on. */
export type ChatTransferMachine = {
  route: string
  environmentId: string
  name: string
  /** How the machine is drawn; null for this computer, which has no mark. */
  identity: MachineIdentity | null
  /** A workspace there in the chat's repository; null where the chat cannot go, and `unavailable` says why. */
  project: string | null
  unavailable?: string
}

/** A chat by the route of the machine that keeps it. */
export type TransferChat = { route: string; workspaceId: string; agentId: string }

type Running = { machine: string; progress: ChatTransferProgress; cancel: () => void }

/** The moves that this window carries now, by `chatTransferKey`. */
export const useChatTransferStore = create<{ running: Readonly<Record<string, Running>> }>()(() => ({ running: {} }))

export const chatTransferKey = (chat: Pick<TransferChat, 'route' | 'workspaceId'>) =>
  `${chat.route}\n${chat.workspaceId}`

function setRunning(key: string, running: Running | null): void {
  useChatTransferStore.setState((state) => {
    const { [key]: _gone, ...rest } = state.running
    return { running: running ? { ...rest, [key]: running } : rest }
  })
}

const sourceOf = (route: string) => followedEnvironmentChats().find((source) => source.route === route)
const environmentOf = (route: string) =>
  currentEnvironments().find((entry) => entry.routes.some((known) => formatEnvironmentRoute(known) === route))

function machineOf(route: string): { name: string; identity: MachineIdentity | null } {
  const entry = environmentOf(route)
  if (route === WINDOW_STUDIO_ROUTE || !entry) return { name: WINDOW_STUDIO_TARGET.name, identity: null }
  const identity = resolveMachineIdentity(entry.machine, useWorkspaceStore.getState().appSettings.machineMarks)
  return { name: machineNameOf(identity, shortMachineName(entry.displayName)), identity }
}

/**
 * The connected machines a chat could continue on: those that have its
 * repository first, then the rest, each with why it cannot take it. Null when
 * the move cannot be offered at all: the chat's machine does not serve it, or
 * no other machine that serves it is connected.
 */
export function chatTransferMachines(chat: Pick<TransferChat, 'route' | 'workspaceId'>): ChatTransferMachine[] | null {
  const from = sourceOf(chat.route)?.snapshot()
  if (!from?.rows.chatRecord?.transfer) return null
  const repository = from.rows.browse?.workspaces.find((entry) => entry.id === chat.workspaceId)?.repository ?? null
  const machines: ChatTransferMachine[] = []
  for (const source of followedEnvironmentChats()) {
    const { route, environmentId, rows, stale } = source.snapshot()
    const entry = environmentOf(route)
    if (route === chat.route || !environmentId || environmentId === from.environmentId) continue
    if (stale || !rows.browse?.reachable || !rows.chatRecord?.transfer || entry?.guest || entry?.chatContainer) continue
    if (machines.some((machine) => machine.environmentId === environmentId)) continue
    const project = machineCopyOf(rows.browse, repository)?.id ?? null
    machines.push({
      route,
      environmentId,
      ...machineOf(route),
      project,
      ...(project ? {} : { unavailable: repository ? words.projectNotThere : words.notInGit }),
    })
  }
  return machines.length > 0 ? machines.sort((a, b) => Number(!a.project) - Number(!b.project)) : null
}

/** What a window calls the machine of an environment: its own name for it, else the name that the chat kept. */
export function transferMachineName(to: { environmentId: string; name: string }): string {
  const route = routeOfEnvironment(to.environmentId)
  return route ? machineOf(route).name : to.name
}

/** The route that this window follows an environment by; null for one that it does not follow. */
export function routeOfEnvironment(environmentId: string): string | null {
  return followedEnvironmentChats().find((source) => source.environmentId() === environmentId)?.route ?? null
}

function side(route: string): ChatTransferSide | null {
  const environmentId = sourceOf(route)?.environmentId()
  if (!environmentId) return null
  const { name } = machineOf(route)
  return {
    place: { environmentId, name },
    ask: (work, timeoutMs) => withEnvironmentStudio({ route, name }, work, { timeoutMs, onlyWhenConnected: true }),
  }
}

// The chats that a person has in front of them, by their views. A chat that
// has moved opens in the place of one, and is only told of otherwise.
const inFront = new Map<string, () => boolean>()

/** Say whether a chat's view is in front, for as long as the view is there. */
export function noteChatInFront(key: string, front: () => boolean): () => void {
  inFront.set(key, front)
  return () => {
    if (inFront.get(key) === front) inFront.delete(key)
  }
}

/** Open a chat on a machine once that machine lists it, which it may not yet do for one that has just arrived. */
export function openTransferredChat(place: { environmentId: string; workspaceId: string }): void {
  const open = () =>
    requestChatLinkOpen({ kind: 'chat', environmentId: place.environmentId, chatId: place.workspaceId, agentId: null })
  const route = routeOfEnvironment(place.environmentId)
  const source = route ? sourceOf(route) : undefined
  const listed = () => source?.snapshot().rows.browse?.workspaces.some((entry) => entry.id === place.workspaceId)
  if (!source || listed()) return open()
  const done = () => {
    clearTimeout(timer)
    stop()
    open()
  }
  const timer = setTimeout(done, 10_000)
  const stop = source.watch(() => {
    if (listed()) done()
  })
  source.refresh()
}

/** Say what a move takes along and what it leaves, and start it on a yes. The chat's own bar shows how far it is. */
export function askToMoveChat(chat: TransferChat, title: string, to: ChatTransferMachine): Promise<boolean> {
  return confirmAction({
    title: words.askTitle(title, to.name),
    body: words.whatMoves(to.name),
    confirmLabel: words.moveTo(to.name),
    pendingLabel: words.moving,
    tone: 'default',
    failed: words.couldNotMove(title, to.name),
    act: async () => void moveChatToMachine(chat, title, to),
  })
}

/** Move a chat to a machine, and open it there. Asked again after a move that did not finish, it goes on with it. */
export async function moveChatToMachine(
  chat: TransferChat,
  title: string,
  to: Pick<ChatTransferMachine, 'route' | 'name' | 'project'>,
): Promise<void> {
  const again = () => void moveChatToMachine(chat, title, to)
  const key = chatTransferKey(chat)
  if (useChatTransferStore.getState().running[key]) return
  const source = side(chat.route)
  const destination = side(to.route)
  if (!to.project) return refused(title, to.name, words.noCopyThere(to.name))
  if (!source || !destination) return refused(title, to.name, words.machineNotConnected(to.name), again)
  const stop = new AbortController()
  const cancel = () => stop.abort()
  setRunning(key, { machine: to.name, progress: { stage: 'packing' }, cancel })
  try {
    const result = await carryChat({
      chat: { workspaceId: chat.workspaceId, agentId: chat.agentId },
      source,
      destination,
      project: to.project,
      commandId: environmentCommandId,
      signal: stop.signal,
      onProgress: (progress) => setRunning(key, { machine: to.name, progress, cancel }),
    })
    settled(key, title, to.name, destination.place.environmentId, result, again)
  } finally {
    setRunning(key, null)
    sourceOf(chat.route)?.refresh()
  }
}

/** Go on with a move that did not finish. */
export function resumeTransfer(chat: TransferChat, title: string, transfer: ConversationTransfer): void {
  const name = transferMachineName(transfer.to)
  const route = routeOfEnvironment(transfer.to.environmentId)
  const to = chatTransferMachines(chat)?.find((machine) => machine.route === route)
  if (to?.project) void moveChatToMachine(chat, title, to)
  else refused(title, name, route && side(route) ? words.noCopyThere(name) : words.machineNotConnected(name))
}

/** Give a chat back to its machine after a move that did not finish, unless the other machine has it. */
export async function keepTransferredChat(
  chat: TransferChat,
  title: string,
  transfer: ConversationTransfer,
): Promise<void> {
  const source = side(chat.route)
  const name = transferMachineName(transfer.to)
  if (!source) return refused(title, name, words.machineNotConnected(machineOf(chat.route).name))
  const route = routeOfEnvironment(transfer.to.environmentId)
  const away: ChatTransferSide = {
    place: transfer.to,
    ask: () => Promise.reject(new Error(words.machineNotConnected(name))),
  }
  const result = await keepChat({
    chat: { workspaceId: chat.workspaceId, agentId: chat.agentId },
    source,
    destination: (route && side(route)) || away,
    commandId: environmentCommandId,
    transferId: transfer.transferId,
  })
  settled(chatTransferKey(chat), title, name, transfer.to.environmentId, result)
}

function refused(title: string, machine: string, why: string, again?: () => void): void {
  const toast = showToast({
    tone: 'error',
    title: words.couldNotMove(title, machine),
    description: why,
    ...(again
      ? {
          actions: [
            {
              id: 'try-again',
              label: words.tryAgain,
              run: () => {
                useToastStore.getState().dismissToast(toast)
                again()
              },
            },
          ],
        }
      : {}),
  })
}

function settled(
  key: string,
  title: string,
  machine: string,
  environmentId: string,
  result: ChatTransferResult,
  again?: () => void,
): void {
  if (!result.ok) {
    if (result.mayBeInBoth)
      showToast({ tone: 'warn', title: words.keptHere(title), description: words.mayBeInBoth(machine) })
    else if (!result.cancelled)
      refused(title, machine, result.stayed ? result.message : words.mayHaveArrived(result.message), again)
    return
  }
  const place = { environmentId, workspaceId: result.arrival.workspaceId }
  const leftBehind = words.leftBehind(result.arrival)
  const front = inFront.get(key)?.() ?? false
  if (front) openTransferredChat(place)
  if (front && !leftBehind) return
  showToast({
    tone: leftBehind ? 'warn' : 'good',
    title: words.moved(title, machine),
    ...(leftBehind ? { description: leftBehind } : {}),
    ...(front ? {} : { actions: [{ id: 'open', label: words.open, run: () => openTransferredChat(place) }] }),
  })
}
