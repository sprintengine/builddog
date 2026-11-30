import type { IJsonModel } from 'flexlayout-react'

import {
  formatChatAddress,
  formatEnvironmentRoute,
  isChatAddress,
  isEnvironmentId,
  parseEnvironmentRoute,
  type EnvironmentRoute,
} from '../../packages/studio-protocol/src/environment'
import { environmentRouteOfMeshConnection } from './environment-keys'
import { parseMeshConversationSessionId } from './tailnet-mesh'
import type { Workspace, WorkspaceModuleStateBag, WorkspacePaneState } from './workspace'

// A window arranges chats by their address (design-environments PR 3c-4b).
//
// A view is how this desktop arranges one chat: its layout, and the pane tabs
// and module state it was made with. It is kept at the chat's address,
// `<environmentId>:<chatId>`, whatever environment holds the chat, and a
// window lists the views it holds by that key. The chat's record (its name,
// folder, agents) is the record's, not the view's.
//
// A chat on a machine this desktop has not heard from since environment ids
// existed has no address yet: its view WAITS, keyed `waiting:<route>|<chatId>`,
// and is placed at its address when the route first answers (`placeViews`).
// Format 9 (`server/db/chat-views-step.ts`) made the first views; what is here
// is what the running app does, and is kept apart from that frozen step.

/** A view's key: its chat's address, or a waiting key. */
export type ChatViewKey = string

/** What a view keeps of how its chat is arranged. */
export type ChatViewArrangement = {
  layoutModel: IJsonModel
  paneState?: WorkspacePaneState
  moduleState?: WorkspaceModuleStateBag
}

export type ChatView = ChatViewArrangement & {
  key: ChatViewKey
  chatId: string
  /** The route the chat's environment is reached by; null for this Studio's own chats. */
  route: string | null
  /** The chat's environment; null while the view waits for its route's id. */
  environmentId: string | null
  /** The `editedAt` of the layout write that last won (per-field last write wins). */
  layoutEditedAt: number
  /** The record format 9 made this view from. */
  fromRecord?: string
}

/** The fields a record body may still carry that are a view's (an old queued create, a hydrate). */
export const RECORD_ARRANGEMENT_FIELDS = [
  'layoutModel',
  'paneState',
  'moduleState',
  'editorState',
  'fileExplorerState',
  'backlogState',
  'gitPanelState',
] as const

/** The layout of a view made with none (a copy, a legacy record without one): the window fills it. */
export const EMPTY_CHAT_VIEW_LAYOUT: IJsonModel = { global: {}, layout: { type: 'row', children: [] } }

const WAITING_PREFIX = 'waiting:'

/** The key of a view whose chat has no address yet. Never parses as an address. */
export function waitingChatViewKey(route: string | null, chatId: string): ChatViewKey {
  return `${WAITING_PREFIX}${route ?? ''}|${chatId}`
}

export function isWaitingChatViewKey(key: string): boolean {
  return key.startsWith(WAITING_PREFIX)
}

/** The key a view of `chatId` has: its address when its environment is known, else a waiting key. */
export function chatViewKeyOf(view: Pick<ChatView, 'chatId' | 'route' | 'environmentId'>): ChatViewKey {
  const address = { environmentId: view.environmentId ?? '', chatId: view.chatId }
  if (view.environmentId !== null && isEnvironmentId(view.environmentId) && isChatAddress(address))
    return formatChatAddress(address)
  return waitingChatViewKey(view.route, view.chatId)
}

/**
 * The chat a record here stands for: the route of the environment that holds
 * it (null for this Studio's own) and its id there. This is what the chat pane
 * read before views (`paneChatOfRecord`): a paired desktop's attached record
 * names that machine and its chat there, an SSH machine's or a WSL
 * distribution's copy names its environment, and every other record is this
 * Studio's own. It goes with the records that stand for other machines' chats
 * (design-environments PR 3c-5).
 */
export function chatTargetOfRecord(record: Pick<Workspace, 'id' | 'environment' | 'remoteOrigin'>): {
  route: string | null
  chatId: string
} {
  const origin = record.remoteOrigin
  if (origin) {
    const session = origin.sessionId ? parseMeshConversationSessionId(origin.sessionId) : null
    return {
      route: routeText(environmentRouteOfMeshConnection(origin.connectionId)),
      chatId: session?.workspaceId ?? origin.workspaceId ?? record.id,
    }
  }
  const environment = record.environment
  if (environment?.kind === 'ssh')
    return { route: routeText({ kind: 'ssh', machine: environment.id }), chatId: record.id }
  if (environment?.kind === 'wsl')
    return { route: routeText({ kind: 'wsl', distro: environment.id }), chatId: record.id }
  return { route: null, chatId: record.id }
}

/**
 * A route as text. One that does not read (a connection id with a space)
 * keeps its own text, as format 9 kept it: it is never placed, and it is
 * never read as this Studio's own, which a null route is.
 */
function routeText(route: EnvironmentRoute): string {
  try {
    const text = formatEnvironmentRoute(route)
    if (parseEnvironmentRoute(text)) return text
  } catch {
    // Kept as its own text, below.
  }
  const raw =
    route.kind === 'tailnet'
      ? route.connection
      : route.kind === 'ssh'
        ? route.machine
        : route.kind === 'wsl'
          ? route.distro
          : ''
  return `${route.kind}:${raw}`
}

/**
 * Whether a view is of this Studio's own chat: no route, and placed at an
 * address (this Studio's). Every reader of "this Studio's chats a window
 * holds" asks this, never a null route alone.
 */
export function isOwnChatView(view: Pick<ChatView, 'route' | 'environmentId'>): boolean {
  return view.route === null && view.environmentId !== null
}

/**
 * Whether `view` is the view of the chat `record` stands for. A placed view
 * is kept at its chat's address, and two records can name one address by two
 * routes (an SSH machine's copy and a paired desktop's attached record of one
 * machine). So once `addressing` knows the environment the record's route
 * answered as, a placed view is the record's exactly when it is at that
 * address (a route repointed to another machine names another chat). A
 * waiting view, a record whose route has not answered, or a read with no
 * addressing, is by route and chat id.
 */
export function viewIsOfRecord(
  view: Pick<ChatView, 'route' | 'chatId' | 'environmentId'>,
  record: Pick<Workspace, 'id' | 'environment' | 'remoteOrigin'>,
  addressing?: ChatViewAddressing,
): boolean {
  const target = chatTargetOfRecord(record)
  if (view.chatId !== target.chatId) return false
  const environmentId = addressing && view.environmentId !== null ? environmentOfTarget(target, addressing) : null
  if (environmentId !== null) return environmentId === view.environmentId
  return view.route === target.route
}

/** Where views are made: this Studio's id, and the id each route last answered as. */
export type ChatViewAddressing = {
  ownEnvironmentId(): string
  environmentOfRoute(route: string): string | null
}

/** The environment a record's chat is at, as `addressing` tells it; null while its route has not answered. */
function environmentOfTarget(target: { route: string | null }, addressing: ChatViewAddressing): string | null {
  const environmentId =
    target.route === null ? addressing.ownEnvironmentId() : addressing.environmentOfRoute(target.route)
  return environmentId !== null && isEnvironmentId(environmentId) ? environmentId : null
}

/** The key the view of a record's chat has, or would have: its address, else a waiting key. */
export function chatViewKeyOfRecord(
  record: Pick<Workspace, 'id' | 'environment' | 'remoteOrigin'>,
  addressing: ChatViewAddressing,
): ChatViewKey {
  const target = chatTargetOfRecord(record)
  return chatViewKeyOf({ ...target, environmentId: environmentOfTarget(target, addressing) })
}

/** The view a record's chat gets, with the arrangement it was made with. */
export function viewOfRecord(
  record: Pick<Workspace, 'id' | 'environment' | 'remoteOrigin'>,
  arrangement: ChatViewArrangement,
  layoutEditedAt: number,
  addressing: ChatViewAddressing,
): ChatView {
  const target = chatTargetOfRecord(record)
  const view: Omit<ChatView, 'key'> = {
    chatId: target.chatId,
    route: target.route,
    environmentId: environmentOfTarget(target, addressing),
    layoutModel: arrangement.layoutModel,
    layoutEditedAt,
    ...(arrangement.paneState !== undefined ? { paneState: arrangement.paneState } : {}),
    ...(arrangement.moduleState !== undefined && Object.keys(arrangement.moduleState).length > 0
      ? { moduleState: arrangement.moduleState }
      : {}),
  }
  return { key: chatViewKeyOf(view), ...view }
}

/** A record body with every arrangement field taken out, and the arrangement it carried. */
export function splitRecordArrangement<T extends object>(
  body: T,
): { record: Omit<T, (typeof RECORD_ARRANGEMENT_FIELDS)[number]>; arrangement: Partial<ChatViewArrangement> } {
  const record = { ...body } as Record<string, unknown>
  const arrangement: Partial<ChatViewArrangement> = {}
  if (isObject(record.layoutModel)) arrangement.layoutModel = record.layoutModel as unknown as IJsonModel
  if (isObject(record.paneState)) arrangement.paneState = record.paneState as unknown as WorkspacePaneState
  if (isObject(record.moduleState)) arrangement.moduleState = record.moduleState
  for (const field of RECORD_ARRANGEMENT_FIELDS) delete record[field]
  if (isObject(record.fieldEditedAt) && 'layoutModel' in record.fieldEditedAt) {
    const { layoutModel: _layout, ...stamps } = record.fieldEditedAt
    record.fieldEditedAt = stamps
  }
  return { record: record as Omit<T, (typeof RECORD_ARRANGEMENT_FIELDS)[number]>, arrangement }
}

/** A view as stored or sent, or null when it does not read. */
export function parseChatView(raw: unknown, key?: string): ChatView | null {
  if (!isObject(raw)) return null
  const viewKey = key ?? raw.key
  if (typeof viewKey !== 'string' || !viewKey) return null
  if (typeof raw.chatId !== 'string' || !raw.chatId) return null
  if (raw.route !== null && typeof raw.route !== 'string') return null
  if (raw.environmentId !== null && typeof raw.environmentId !== 'string') return null
  if (!isObject(raw.layoutModel)) return null
  return {
    key: viewKey,
    chatId: raw.chatId,
    route: raw.route,
    environmentId: raw.environmentId,
    layoutModel: raw.layoutModel as unknown as IJsonModel,
    layoutEditedAt:
      typeof raw.layoutEditedAt === 'number' && Number.isFinite(raw.layoutEditedAt) ? raw.layoutEditedAt : 0,
    ...(isObject(raw.paneState) ? { paneState: raw.paneState as unknown as WorkspacePaneState } : {}),
    ...(isObject(raw.moduleState) ? { moduleState: raw.moduleState } : {}),
    ...(typeof raw.fromRecord === 'string' ? { fromRecord: raw.fromRecord } : {}),
  }
}

/** A view's row body: everything but its key, which is the row's id. */
export function chatViewBody(view: ChatView): string {
  const { key: _key, ...body } = view
  return JSON.stringify(body)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
