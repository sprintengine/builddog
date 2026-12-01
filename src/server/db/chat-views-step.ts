import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  formatChatAddress,
  formatEnvironmentRoute,
  isChatAddress,
  isEnvironmentId,
  parseEnvironmentRoute,
  type EnvironmentRoute,
} from '../../../packages/studio-protocol/src/environment'
import { writeDiagnosticLog } from '../../main/diagnostics-service'
import { parseMeshConversationSessionId } from '../../shared/tailnet-mesh'
import type { DataFormatStep } from '../environment/data-format'
import { readKeptStudioEnvironmentId } from '../environment/environment-id'
import { prepareStudioDatabase, STUDIO_DATABASE_FILENAME } from './database'
import type { SyncConnection } from './sqlite'

// Format 9: a window arranges chats by address (design-environments PR 3c-4b).
//
// Before it, a window held chat RECORDS: its list and its active chat were
// record ids, and each record carried its own arrangement (its layout, and the
// pane, editor and module state written when it was made). A chat on another
// environment was held by a record here that stood for it (a paired desktop's
// "attached" record, an SSH machine's or a WSL distribution's copy).
//
// After it, the arrangement is a view of the chat at its address
// (`<environmentId>:<chatId>`) in `chat_views`, and a window lists views by
// their key. The record keeps everything else, and every record is kept: the
// copies and attached records go in a later step of their own (format 10,
// `converted-chats-step.ts`).
//
// The step is a move, nothing more. Each view is at the address the chat
// pane already read for that record (`paneChatOfRecord`), so nothing a window
// shows changes, and no tab in a layout is rewritten.
//
// A chat on a machine this desktop has not heard from since environment ids
// existed has no address yet. Its view WAITS, keyed `waiting:<route>|<chatId>`,
// in its window's place, and opens by its route as before; it is given its
// address when the route first answers.
//
// What is kept here is frozen: a later change to how the app makes views
// must not change what this step did. It reads only the database,
// `studio-environment.json` (this Studio's id) and `environments.json` (the
// ids routes have answered as), and writes only the database, in one
// transaction. The format framework copies the database first and puts it
// back if this throws (`data-format.ts`).

/** The fields of a record that are its arrangement, and move to its view. */
export const ARRANGEMENT_FIELDS = [
  'layoutModel',
  'paneState',
  'moduleState',
  'editorState',
  'fileExplorerState',
  'backlogState',
  'gitPanelState',
] as const

/** Where `environments.json` keeps the id each route last answered as (main/environments/environment-registry.ts). */
const ENVIRONMENTS_FILENAME = 'environments.json'

/** The key of a view whose chat has no address yet. Never parses as an address. */
export function waitingViewKey(route: string | null, chatId: string): string {
  return `waiting:${route ?? ''}|${chatId}`
}

/** A view as this step writes it into `chat_views.body`. */
export type ConvertedView = {
  chatId: string
  /**
   * The route a chat on another environment is reached by; null for this
   * Studio's own. A route that does not read keeps its text, and waits for good.
   */
  route: string | null
  /** Null while the view waits for its route's id. */
  environmentId: string | null
  /** The record this view was made from. */
  fromRecord: string
  layoutModel: unknown
  layoutEditedAt: number
  paneState?: unknown
  moduleState?: unknown
}

type Window = Record<string, unknown> & {
  id: string
  workspaceIds?: unknown
  activeWorkspaceId?: unknown
  lastFocusedAt?: unknown
}

export type ChatViewsInput = {
  rows: ReadonlyArray<{ id: string; position: number; body: string }>
  /** The parsed `chat_registry` body, or null when there is none. */
  head: Record<string, unknown> | null
  /** This Studio's id; asked for only when some record needs it. */
  ownEnvironmentId: () => string
  /** The id a route (formatted) last answered as, or null. */
  environmentOfRoute: (route: string) => string | null
}

export type ChatViewsPlan = {
  views: Array<{ key: string; position: number; body: ConvertedView }>
  /** The records whose bodies change, with the body read and the body to write. */
  records: Array<{ id: string; from: string; to: string }>
  head: Record<string, unknown> | null
  report: {
    views: number
    waiting: number
    /** Records whose route does not read: their view waits for good. */
    unreadableRoutes: number
    /** Records whose view another record of the same chat already holds. */
    merged: number
    /** Rows left as they were: they do not read, or their mode is retired. */
    skipped: number
  }
}

/** Whether the registry's windows already list views (a converted head). */
export function isConvertedHead(head: Record<string, unknown> | null): boolean {
  const windows = head?.workspaceWindows
  return Array.isArray(windows) && windows.some((window) => isObject(window) && Array.isArray(window.chats))
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The modes retired when format 9 was written; their rows were never shown. Frozen: a mode retired later is not this step's. */
const RETIRED_MODES: readonly string[] = [
  'roadmap',
  'multiloop',
  'guided-brief',
  'reviews-host',
  'sprintengine',
  'automations-host',
]

/**
 * Whether format 8 read a chat row: the fields its record parser required.
 * Frozen here, so a later parser that asks for less (format 9's no longer
 * needs a layout) cannot change what this step converts. A row that fails is
 * one format 8 dropped at load: it is left as it is and gets no view.
 */
function readAtFormat8(raw: Record<string, unknown>): boolean {
  return (
    typeof raw.id === 'string' &&
    raw.id.trim() !== '' &&
    typeof raw.name === 'string' &&
    typeof raw.mode === 'string' &&
    raw.mode !== '' &&
    typeof raw.templateId === 'string' &&
    raw.templateId !== '' &&
    isObject(raw.layoutModel) &&
    isObject(raw.agents) &&
    (raw.folderPath === null || typeof raw.folderPath === 'string')
  )
}

/** The chat a record's view is of, by route (null: this Studio's own), as the pane read it before this step. */
function targetOf(record: Record<string, unknown>): { route: string | null; readable: boolean; chatId: string } {
  const id = record.id as string
  const origin = isObject(record.remoteOrigin) ? record.remoteOrigin : null
  if (origin) {
    const session = typeof origin.sessionId === 'string' ? parseMeshConversationSessionId(origin.sessionId) : null
    const chatId = session?.workspaceId ?? (typeof origin.workspaceId === 'string' ? origin.workspaceId : id)
    return routed({ kind: 'tailnet', connection: String(origin.connectionId ?? '') }, chatId)
  }
  const environment = isObject(record.environment) ? record.environment : null
  if (environment?.kind === 'ssh') return routed({ kind: 'ssh', machine: String(environment.id ?? '') }, id)
  if (environment?.kind === 'wsl') return routed({ kind: 'wsl', distro: String(environment.id ?? '') }, id)
  return { route: null, readable: true, chatId: id }
}

/**
 * A route as text. One that does not read keeps its own text (`tailnet:has
 * space`): it never places and is never this Studio's, and its view's key is
 * the one its body names.
 */
function routed(route: EnvironmentRoute, chatId: string): { route: string; readable: boolean; chatId: string } {
  try {
    const text = formatEnvironmentRoute(route)
    return { route: text, readable: parseEnvironmentRoute(text) !== null, chatId }
  } catch {
    const raw =
      route.kind === 'tailnet'
        ? route.connection
        : route.kind === 'ssh'
          ? route.machine
          : route.kind === 'wsl'
            ? route.distro
            : ''
    return { route: `${route.kind}:${raw}`, readable: false, chatId }
  }
}

/** The views, windows and records format 9 writes, from what format 8 holds. Pure. */
export function planChatViews(input: ChatViewsInput): ChatViewsPlan | null {
  if (isConvertedHead(input.head)) return null
  const report = { views: 0, waiting: 0, unreadableRoutes: 0, merged: 0, skipped: 0 }

  type Made = { recordId: string; position: number; key: string; view: ConvertedView }
  const made: Made[] = []
  const records: ChatViewsPlan['records'] = []
  for (const row of [...input.rows].sort((a, b) => a.position - b.position)) {
    let raw: unknown
    try {
      raw = JSON.parse(row.body)
    } catch {
      report.skipped += 1
      continue
    }
    if (!isObject(raw) || raw.id !== row.id || (typeof raw.mode === 'string' && RETIRED_MODES.includes(raw.mode))) {
      report.skipped += 1
      continue
    }
    if (!readAtFormat8(raw)) {
      report.skipped += 1
      continue
    }
    const target = targetOf(raw)
    const environmentId =
      target.route === null ? input.ownEnvironmentId() : target.readable ? input.environmentOfRoute(target.route) : null
    const address = { environmentId: environmentId ?? '', chatId: target.chatId }
    const placed = environmentId !== null && isEnvironmentId(environmentId) && isChatAddress(address)
    const key = placed ? formatChatAddress(address) : waitingViewKey(target.route, target.chatId)
    if (!target.readable) report.unreadableRoutes += 1
    const stamps = isObject(raw.fieldEditedAt) ? raw.fieldEditedAt : {}
    const view: ConvertedView = {
      chatId: target.chatId,
      route: target.route,
      environmentId: placed ? environmentId : null,
      fromRecord: row.id,
      layoutModel: raw.layoutModel,
      layoutEditedAt: typeof stamps.layoutModel === 'number' ? stamps.layoutModel : 0,
      ...(raw.paneState !== undefined ? { paneState: raw.paneState } : {}),
      ...(raw.moduleState !== undefined ? { moduleState: raw.moduleState } : {}),
    }
    made.push({ recordId: row.id, position: row.position, key, view })

    const stripped: Record<string, unknown> = { ...raw }
    for (const field of ARRANGEMENT_FIELDS) delete stripped[field]
    if (isObject(stripped.fieldEditedAt)) {
      const { layoutModel: _layout, ...rest } = stripped.fieldEditedAt
      stripped.fieldEditedAt = rest
    }
    records.push({ id: row.id, from: row.body, to: JSON.stringify(stripped) })
  }

  // The windows, as `normalizeWorkspaceWindows` read them at every load: a
  // record in the first window that lists it, a record in none in the primary.
  const sourceWindows: Window[] = Array.isArray(input.head?.workspaceWindows)
    ? (input.head.workspaceWindows as unknown[]).filter(
        (window): window is Window => isObject(window) && typeof window.id === 'string',
      )
    : []
  const primaryId =
    typeof input.head?.primaryWorkspaceWindowId === 'string' && input.head.primaryWorkspaceWindowId
      ? input.head.primaryWorkspaceWindowId
      : (sourceWindows[0]?.id ?? 'primary')
  const madeById = new Map(made.map((entry) => [entry.recordId, entry]))
  const windowOf = new Map<string, string>()
  const members = new Map<string, string[]>(sourceWindows.map((window) => [window.id, []]))
  for (const window of sourceWindows)
    for (const id of Array.isArray(window.workspaceIds) ? window.workspaceIds : []) {
      if (typeof id !== 'string' || !madeById.has(id) || windowOf.has(id)) continue
      windowOf.set(id, window.id)
      members.get(window.id)!.push(id)
    }
  if (!members.has(primaryId)) members.set(primaryId, [])
  for (const entry of made)
    if (!windowOf.has(entry.recordId)) {
      windowOf.set(entry.recordId, primaryId)
      members.get(primaryId)!.push(entry.recordId)
    }

  // One view per key. Of two records of one chat, the view is the one in the
  // window focused last; then the one that is its window's active chat; then
  // the earlier in its window; then the earlier record.
  const windowById = new Map(sourceWindows.map((window) => [window.id, window]))
  const focusedAt = (windowId: string) => {
    const at = windowById.get(windowId)?.lastFocusedAt
    return typeof at === 'number' ? at : 0
  }
  const rank = (entry: Made) => {
    const windowId = windowOf.get(entry.recordId)!
    return [
      -focusedAt(windowId),
      windowById.get(windowId)?.activeWorkspaceId === entry.recordId ? 0 : 1,
      members.get(windowId)!.indexOf(entry.recordId),
      entry.position,
    ]
  }
  const before = (a: Made, b: Made) => {
    const [x, y] = [rank(a), rank(b)]
    for (let index = 0; index < x.length; index += 1) if (x[index] !== y[index]) return x[index] < y[index]
    return false
  }
  const kept = new Map<string, Made>()
  for (const entry of made) {
    const there = kept.get(entry.key)
    if (!there || before(entry, there)) kept.set(entry.key, entry)
  }
  report.merged = made.length - kept.size
  const keyOf = (recordId: string) => madeById.get(recordId)?.key ?? null
  const holds = (recordId: string) => {
    const entry = madeById.get(recordId)
    return entry !== undefined && kept.get(entry.key) === entry
  }

  let head: Record<string, unknown> | null = null
  if (input.head) {
    const windows = [...members.keys()].map((windowId) => {
      const source: Window = windowById.get(windowId) ?? {
        id: windowId,
        kind: 'primary',
        bounds: null,
        isMaximized: false,
        displayId: null,
        createdAt: 0,
        lastFocusedAt: 0,
      }
      const { workspaceIds: _ids, activeWorkspaceId: active, ...rest } = source
      const chats = members
        .get(windowId)!
        .filter(holds)
        .map((id) => keyOf(id)!)
      const wanted = typeof active === 'string' ? keyOf(active) : null
      return {
        ...rest,
        chats,
        activeChat: wanted !== null && chats.includes(wanted) ? wanted : (chats[0] ?? null),
      }
    })
    const { activeWorkspaceId: topActive, workspaceWindows: _windows, ...rest } = input.head
    const top = typeof topActive === 'string' ? keyOf(topActive) : null
    head = {
      ...rest,
      workspaceWindows: windows,
      activeChat: top !== null && windows.some((window) => window.chats.includes(top)) ? top : null,
    }
  }

  const views = [...kept.values()]
    .sort((a, b) => a.position - b.position)
    .map((entry, position) => ({ key: entry.key, position, body: entry.view }))
  report.views = views.length
  report.waiting = views.filter((view) => view.body.environmentId === null).length
  return { views, records, head, report }
}

/**
 * The ids `environments.json` said each route answered as when this step ran;
 * none when it does not read. This step's own copy: the running app reads
 * the file through `environment/route-environment-ids.ts`.
 */
function readRouteIds(dataDir: string): Map<string, string> {
  const ids = new Map<string, string>()
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(join(dataDir, ENVIRONMENTS_FILENAME), 'utf8'))
  } catch {
    // Missing, unreadable or torn: every route waits; an id is never guessed.
    return ids
  }
  const routes = isObject(parsed) && isObject(parsed.routes) ? parsed.routes : {}
  for (const [key, id] of Object.entries(routes)) {
    const route = parseEnvironmentRoute(key)
    if (route && isEnvironmentId(id)) ids.set(formatEnvironmentRoute(route), id)
  }
  return ids
}

/** Run format 9 on an open connection; returns the plan it wrote, or null when the data was already converted. */
export function convertToChatViews(connection: SyncConnection, dataDir: string): ChatViewsPlan | null {
  const headRow = connection.get<{ body: string }>('SELECT body FROM chat_registry WHERE id = 1')
  let head: Record<string, unknown> | null = null
  if (headRow) {
    const parsed: unknown = JSON.parse(headRow.body)
    if (!isObject(parsed)) throw new Error('The chat registry does not read.')
    head = parsed
  }
  const rows = connection
    .all<{ id: string; position: number; body: string }>('SELECT id, position, body FROM chats ORDER BY position')
    .map((row) => ({ ...row }))
  let own: string | null = null
  const routeIds = readRouteIds(dataDir)
  const plan = planChatViews({
    rows,
    head,
    ownEnvironmentId: () => (own ??= readKeptStudioEnvironmentId(dataDir)),
    environmentOfRoute: (route) => routeIds.get(route) ?? null,
  })
  if (!plan) return null
  connection.transaction(() => {
    for (const view of plan.views)
      connection.run('INSERT OR IGNORE INTO chat_views (id, position, body) VALUES (?, ?, ?)', [
        view.key,
        view.position,
        JSON.stringify(view.body),
      ])
    for (const record of plan.records)
      connection.run('UPDATE chats SET body = ? WHERE id = ? AND body = ?', [record.to, record.id, record.from])
    if (plan.head) connection.run('UPDATE chat_registry SET body = ? WHERE id = 1', [JSON.stringify(plan.head)])
    connection.run('INSERT OR IGNORE INTO imports (source, imported_at, records, skipped) VALUES (?, ?, ?, ?)', [
      CHAT_VIEWS_SOURCE,
      Date.now(),
      plan.report.views,
      plan.report.skipped,
    ])
  })
  return plan
}

/** The `imports` row format 9 leaves. */
export const CHAT_VIEWS_SOURCE = 'chat-views'

/** The format step that moves each chat's arrangement into its view at its address: format 8 to 9. */
export const CHAT_VIEWS_STEP: DataFormatStep = {
  to: 9,
  files: [],
  database: true,
  run(dataDir) {
    const connection = prepareStudioDatabase(join(dataDir, STUDIO_DATABASE_FILENAME))
    try {
      const plan = convertToChatViews(connection, dataDir)
      const report = plan?.report
      if (report && (report.waiting > 0 || report.merged > 0 || report.skipped > 0 || report.unreadableRoutes > 0))
        void writeDiagnosticLog({
          level: 'warning',
          source: 'workspace',
          title: 'Chats moved to their addresses',
          message: `Each chat a window holds is now kept by its address. ${report.waiting} wait for their machine to answer, ${report.merged} were a second record of a chat already held, ${report.skipped} did not read and were left as they were.`,
          details: `views ${report.views}, waiting ${report.waiting}, unreadable routes ${report.unreadableRoutes}, merged ${report.merged}, skipped ${report.skipped}`,
        }).catch(() => undefined)
    } finally {
      connection.close()
    }
  },
}
