import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import {
  formatChatAddress,
  formatEnvironmentRoute,
  isChatAddress,
  isEnvironmentId,
  parseEnvironmentRoute,
  type EnvironmentRoute,
} from '../../../packages/studio-protocol/src/environment'
import { writeDiagnosticLog } from '../../main/diagnostics-service'
import { distroOfHostId, workspaceHostIdOf } from '../../shared/execution-host'
import { parseMeshConversationSessionId } from '../../shared/tailnet-mesh'
import { writeFileAtomicSync } from '../platform/atomic-file'
import type { DataFormatStep } from '../environment/data-format'
import { readKeptStudioEnvironmentId } from '../environment/environment-id'
import { prepareStudioDatabase, STUDIO_DATABASE_FILENAME } from './database'
import type { SyncConnection } from './sqlite'

// Format 10: chats live only on their machine.
//
// Before it, this desktop kept a record of chats other machines hold: a copy
// of each SSH machine's and WSL distribution's chat, and an "attached" record
// for a paired desktop's chat opened here before chats opened by address. Since
// format 9 a window holds every chat by a view at its address, so those
// records stand for nothing a window needs. This step deletes them, leaving a
// row in `converted_chats` for each: where the chat is now (its route, its id
// there and, when known, its address), and for a chat whose machine has not
// been handed its record yet, the record itself, which the hand-over delivers
// from there.
//
// A WSL chat whose agents all run in a terminal is the exception. Its
// terminals run on this computer through `wsl.exe`, so it becomes a chat of
// this computer, keeping its id and every field its resume reads; only the
// mark that said it was the distribution's goes. Its view moves to this
// computer's address. The distribution keeps its own record of it, which
// this desktop leaves out of that distribution's list. A WSL chat that holds
// terminal agents and chat agents both is split: the chat stays the
// distribution's, and its terminal agents move, with their sessions, into a
// new chat of this computer in the same folder, put beside it in its window.
// The distribution's record keeps those agents, which nothing there can run
// (its server has no terminals).
//
// Frozen: a later change to how the app reads records must not change what
// this step did. It reads the database, `studio-environment.json`,
// `environments.json` and the hand-over journal; it writes the database in
// one transaction, then the journal (which the format framework copies first,
// with the database, and puts back if this throws).

/** The `imports` row format 10 leaves; its presence says the step has run. */
export const CONVERTED_CHATS_SOURCE = 'converted-chats'

/**
 * Where format 10 puts back the pictures and files of a held message a
 * planned hand-over had taken, beside the held messages' own pictures
 * (`server/core/studio-scheduled-messages.ts`). Named among the step's files,
 * so a step undone takes it away.
 */
export const HANDED_BACK_FOLDER = 'held-message-pictures/handed-back-at-format-10'

/** The hand-over journal, which the step takes a converted chat off (`environment-migration.ts`). */
export const HANDOVER_JOURNAL_FILENAME = 'environment-migration.json'

const ENVIRONMENTS_FILENAME = 'environments.json'

/** The layout of a view made with none: the window fills it. */
const EMPTY_LAYOUT = { global: {}, layout: { type: 'row', children: [] } }

export type ConvertedChatRow = {
  oldId: string
  route: string
  chatId: string
  address: string | null
  /** The chat is this computer's now, under `oldId`; `route` is the distribution whose row of it is left out. */
  here: boolean
  /** The record, kept for a hand-over that has not delivered it. */
  body: string | null
}

type Journal = {
  v: 1
  environments: Record<
    string,
    {
      state?: unknown
      workspacesHandedOver?: unknown
      records?: Array<{ kind?: unknown; id?: unknown; file?: unknown }>
      migrationId?: unknown
      [member: string]: unknown
    }
  >
}

export type ConvertedChatsInput = {
  rows: ReadonlyArray<{ id: string; position: number; body: string }>
  views: ReadonlyArray<{ id: string; position: number; body: string }>
  head: Record<string, unknown> | null
  /** The hand-over journal; null when it does not read (every body is kept then, and it is not changed). */
  journal: Journal | null
  ownEnvironmentId: () => string
  environmentOfRoute: (route: string) => string | null
  platform: string
  /** The pull request record's rows (`pull_requests`), which name the chat and agent that opened each. */
  pullRequests?: ReadonlyArray<{ id: string; body: string }>
  /** The stores kept whole that name chats' agents (`store_records`), by name. */
  stores?: ReadonlyArray<{ name: string; body: string }>
  /** A planned hand-over's copy of a record (`environment-migration/pending/<migration>/<file>`), or null. */
  pendingCopy?: (migrationId: string, file: string) => Record<string, unknown> | null
  /** When the step runs: a pull request put back is watched again from then. */
  now?: number
  /** Whether a planned hand-over's folder still holds a carried file, by its digest. */
  hasPendingFile?: (migrationId: string, sha256: string) => boolean
  /** The folder a held message's pictures and files are put back into (`HANDED_BACK_FOLDER`), absolute. */
  handedBackFolder?: string
}

export type ConvertedChatsPlan = {
  converted: ConvertedChatRow[]
  /** Records deleted, each with the body read. */
  deleted: Array<{ id: string; from: string }>
  /** Records changed, with the body read and the body to write. */
  changed: Array<{ id: string; from: string; to: string }>
  /** Records made (a mixed chat's terminals). */
  made: Array<{ id: string; position: number; body: string }>
  /** Views whose key goes, views written (new, or under a new key), and views changed where they are. */
  viewsDeleted: string[]
  viewsWritten: Array<{ id: string; position: number; body: string }>
  viewsChanged: Array<{ id: string; body: string }>
  /** Pull request rows and whole stores whose records a split moved to the new chat. */
  pullRequestsChanged: Array<{ id: string; from: string; to: string }>
  /** Pull requests a planned hand-over had taken, put back for a chat of this computer. */
  pullRequestsRestored: Array<{ id: string; body: string }>
  /** Whole stores changed (`from` null: the store had no row yet). */
  storesChanged: Array<{ name: string; from: string | null; to: string }>
  /** Carried files put back, from a planned hand-over's folder (by digest) to where a held message names them. */
  filesRestored: Array<{ migrationId: string; sha256: string; to: string }>
  head: Record<string, unknown> | null
  /** The journal to write, or null to leave it as it is. */
  journal: Journal | null
  report: { moved: number; kept: number; split: number; bodies: number; placed: number }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function routeText(route: EnvironmentRoute): string {
  try {
    return formatEnvironmentRoute(route)
  } catch {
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
}

/** An agent that runs in a terminal of this computer: the kind with no `runtimeKind` too. */
const isTerminalAgent = (agent: unknown): boolean =>
  isObject(agent) && (agent.runtimeKind === undefined || agent.runtimeKind === 'terminal')

const waitingKey = (route: string | null, chatId: string) => `waiting:${route ?? ''}|${chatId}`

/**
 * A layout without the tabs of the agents `moved`, and those tabs, in order. A
 * tab set left empty goes, and one whose selected tab went selects the one
 * before it.
 */
function layoutWithout(layout: unknown, moved: ReadonlySet<string>): { kept: unknown; taken: unknown[] } {
  const taken: unknown[] = []
  const isMoved = (node: unknown) =>
    isObject(node) &&
    node.type === 'tab' &&
    node.component === 'agent' &&
    isObject(node.config) &&
    typeof node.config.agentId === 'string' &&
    moved.has(node.config.agentId)
  const walk = (node: unknown): unknown => {
    if (!isObject(node) || !Array.isArray(node.children)) return node
    const wasSelected = typeof node.selected === 'number' ? node.selected : null
    const children: unknown[] = []
    // The selected tab keeps the selection where it is now; when it went
    // itself, the one before it takes it (the first, with none before).
    let selected: number | undefined
    let keptBefore = 0
    for (const [index, child] of node.children.entries()) {
      if (isMoved(child)) {
        taken.push(child)
        continue
      }
      const next = walk(child)
      if (isObject(next) && next.type === 'tabset' && Array.isArray(next.children) && next.children.length === 0)
        continue
      if (index === wasSelected) selected = children.length
      else if (wasSelected !== null && index < wasSelected) keptBefore += 1
      children.push(next)
    }
    if (wasSelected !== null && selected === undefined)
      selected = Math.max(0, Math.min(keptBefore - 1, children.length - 1))
    return { ...node, children, ...(selected !== undefined ? { selected } : {}) }
  }
  if (!isObject(layout)) return { kept: layout, taken }
  const kept: Record<string, unknown> = { ...layout, layout: walk(layout.layout) }
  if (Array.isArray(layout.borders)) kept.borders = layout.borders.map((border) => walk(border))
  return { kept, taken }
}

/**
 * A stored body with every record of a moved agent named under the chat it
 * moved to: a `{ workspaceId, agentId }` pair, or a pull request's
 * `{ openedByWorkspaceId, openedByAgentId }`, wherever it sits. Null when
 * nothing in it changes (or it does not read).
 */
function reassignedText(
  text: string,
  splits: ReadonlyArray<{ from: string; agents: ReadonlySet<string> | null; to: string }>,
): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  let changed = false
  const moveTo = (workspaceId: unknown, agentId: unknown): string | null => {
    if (typeof workspaceId !== 'string' || typeof agentId !== 'string') return null
    return (
      splits.find((split) => split.from === workspaceId && (split.agents === null || split.agents.has(agentId)))?.to ??
      null
    )
  }
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk)
    if (!isObject(value)) return value
    const next: Record<string, unknown> = {}
    for (const [key, member] of Object.entries(value)) next[key] = walk(member)
    const to = moveTo(next.workspaceId, next.agentId)
    if (to) {
      next.workspaceId = to
      changed = true
    }
    const opener = moveTo(next.openedByWorkspaceId, next.openedByAgentId)
    if (opener) {
      next.openedByWorkspaceId = opener
      changed = true
    }
    return next
  }
  const result = walk(parsed)
  return changed ? JSON.stringify(result) : null
}

/** The id a mixed chat's terminals move to. Stable, so a plan made twice makes the same chat. */
export const splitTerminalsId = (id: string) => `${id}-terminals`

/** The records, views, windows and journal format 10 writes, from what format 9 holds. Pure. */
export function planConvertedChats(input: ConvertedChatsInput): ConvertedChatsPlan {
  const report = { moved: 0, kept: 0, split: 0, bodies: 0, placed: 0 }
  const converted: ConvertedChatRow[] = []
  const deleted: ConvertedChatsPlan['deleted'] = []
  const changed: ConvertedChatsPlan['changed'] = []
  const made: ConvertedChatsPlan['made'] = []
  let journal: Journal | null = input.journal ? (JSON.parse(JSON.stringify(input.journal)) as Journal) : null
  let journalChanged = false

  const addressOn = (route: string | null, chatId: string): string | null => {
    const environmentId = route === null ? input.ownEnvironmentId() : input.environmentOfRoute(route)
    const address = { environmentId: environmentId ?? '', chatId }
    return environmentId !== null && isEnvironmentId(environmentId) && isChatAddress(address)
      ? formatChatAddress(address)
      : null
  }
  // Whether a hand-over still waits to deliver this record: its route has not
  // handed its workspaces over, or still lists it planned. Unknown (a journal
  // that does not read) keeps it: the machine answers a record it has as its own.
  const waitsForHandover = (route: string, id: string): boolean => {
    if (!input.journal) return true
    const entry = input.journal.environments[route]
    if (!entry || entry.workspacesHandedOver !== true) return true
    return (
      entry.state === 'planned' && (entry.records ?? []).some((each) => each.kind === 'workspace' && each.id === id)
    )
  }
  // A chat of this computer now is never handed over: off the journal's
  // planned records, its record, its histories, and the pull requests its
  // agents opened, the messages scheduled or held for them and their
  // usage-limit resumes (put back here, under the chat they are now: `to`).
  // Only these agents' (`agents`, every one when null).
  const pullRequestsRestored: ConvertedChatsPlan['pullRequestsRestored'] = []
  const messagesRestored: Array<Record<string, unknown>> = []
  const resumesRestored: Array<Record<string, unknown>> = []
  const filesRestored: ConvertedChatsPlan['filesRestored'] = []
  const RESTORED_KINDS: ReadonlySet<unknown> = new Set(['pull-request', 'scheduled-message', 'usage-limit-resume'])
  // A held message as the store keeps it, from its waiting copy: its words,
  // under the chat it is in now, and its pictures and files put back on this
  // disk where they can be read (those the hand-over's folder still holds).
  const heldMessageOf = (body: Record<string, unknown>, migrationId: string, to: string): Record<string, unknown> => {
    const carried = isObject(body.carried) ? body.carried : {}
    const placed = (list: unknown, kind: 'image' | 'file') =>
      (Array.isArray(list) ? list : []).flatMap((entry, index) => {
        if (!isObject(entry) || typeof entry.sha256 !== 'string' || typeof entry.name !== 'string') return []
        if (input.hasPendingFile && !input.hasPendingFile(migrationId, entry.sha256)) return []
        const path = join(input.handedBackFolder ?? '', String(body.id), `${kind}-${index}`)
        filesRestored.push({ migrationId, sha256: entry.sha256, to: path })
        return [
          {
            path,
            name: entry.name,
            bytes: typeof entry.bytes === 'number' ? entry.bytes : 0,
            ...(kind === 'image' && typeof entry.mediaType === 'string' ? { mediaType: entry.mediaType } : {}),
          },
        ]
      })
    const images = placed(carried.images, 'image')
    const files = placed(carried.files, 'file')
    const kept = {
      ...(images.length ? { images } : {}),
      ...(files.length ? { files } : {}),
      ...(Array.isArray(carried.skills) && carried.skills.length ? { skills: carried.skills } : {}),
      ...(Array.isArray(carried.mentions) && carried.mentions.length ? { mentions: carried.mentions } : {}),
    }
    const { carried: _carried, ...words } = body
    return { ...words, workspaceId: to, ...(Object.keys(kept).length ? { carried: kept } : {}) }
  }
  const takeOffJournal = (
    route: string,
    id: string,
    options: { whole: boolean; agents: ReadonlySet<string> | null; to: string },
  ) => {
    const entry = journal?.environments[route]
    if (!entry || entry.state !== 'planned' || !Array.isArray(entry.records)) return
    const migrationId = typeof entry.migrationId === 'string' ? entry.migrationId : null
    const kept = entry.records.filter((each) => {
      if (options.whole && each.kind === 'workspace' && each.id === id) return false
      if (options.whole && each.kind === 'chat' && String(each.id).startsWith(`${id}:`)) return false
      if (!RESTORED_KINDS.has(each.kind) || !migrationId || typeof each.file !== 'string') return true
      const body = input.pendingCopy?.(migrationId, each.file)?.body
      if (!isObject(body) || body.workspaceId !== id) return true
      if (options.agents && !(typeof body.agentId === 'string' && options.agents.has(body.agentId))) return true
      if (each.kind === 'usage-limit-resume') {
        resumesRestored.push({ ...body, workspaceId: options.to })
        return false
      }
      if (each.kind === 'scheduled-message') {
        if (typeof body.id !== 'string' || !body.id) return true
        messagesRestored.push(heldMessageOf(body, migrationId, options.to))
        return false
      }
      if (typeof body.url !== 'string') return true
      const row = JSON.stringify({
        url: body.url,
        state: 'open',
        title: typeof body.title === 'string' ? body.title : '',
        // When it was put back: it sorts among the chat's newest, not as the oldest.
        openedAt: input.now ?? 0,
        openedByWorkspaceId: options.to,
        ...(typeof body.agentId === 'string' ? { openedByAgentId: body.agentId } : {}),
        ...(body.watched === true ? { watch: { startedAt: input.now ?? 0 } } : {}),
        ...(Array.isArray(body.untold) && body.untold.length > 0 ? { untold: body.untold } : {}),
      })
      // Its news names the chat it was for: the one the agent is in now.
      const moved =
        options.to === id ? null : reassignedText(row, [{ from: id, agents: options.agents, to: options.to }])
      pullRequestsRestored.push({ id: body.url, body: moved ?? row })
      return false
    })
    if (kept.length === entry.records.length) return
    entry.records = kept
    journalChanged = true
  }

  // View moves, applied to the views and windows below: key → new key and body.
  const viewRows = new Map<string, { position: number; body: Record<string, unknown> }>()
  for (const row of input.views) {
    try {
      const body: unknown = JSON.parse(row.body)
      if (isObject(body)) viewRows.set(row.id, { position: row.position, body })
    } catch {
      // A view that does not read is left as it is.
    }
  }
  const rekeys = new Map<string, { key: string; body: Record<string, unknown> }>()
  const viewOf = (route: string, chatId: string): string[] =>
    [...viewRows].filter(([, row]) => row.body.route === route && row.body.chatId === chatId).map(([key]) => key)
  const besides: Array<{ after: string[]; key: string; body: Record<string, unknown> }> = []
  // Views whose layout a split changed, by key.
  const edited = new Set<string>()
  // Each split: the chat, its terminal agents, and the chat they moved to.
  const splits: Array<{ from: string; agents: ReadonlySet<string>; to: string }> = []

  let nextPosition = Math.max(-1, ...input.rows.map((row) => row.position)) + 1

  for (const row of [...input.rows].sort((a, b) => a.position - b.position)) {
    let raw: unknown
    try {
      raw = JSON.parse(row.body)
    } catch {
      continue
    }
    if (!isObject(raw) || raw.id !== row.id) continue
    const id = row.id
    const origin = isObject(raw.remoteOrigin) ? raw.remoteOrigin : null
    const environment = isObject(raw.environment) ? raw.environment : null

    if (origin) {
      // A paired desktop's chat, attached here before chats opened by address.
      const session = typeof origin.sessionId === 'string' ? parseMeshConversationSessionId(origin.sessionId) : null
      const chatId = session?.workspaceId ?? (typeof origin.workspaceId === 'string' ? origin.workspaceId : id)
      const route = routeText({ kind: 'tailnet', connection: String(origin.connectionId ?? '') })
      converted.push({
        oldId: id,
        route,
        chatId,
        address: addressOn(route, chatId),
        here: false,
        body: null,
      })
      deleted.push({ id, from: row.body })
      report.moved += 1
      continue
    }

    let route: string | null = null
    if (environment?.kind === 'ssh') route = routeText({ kind: 'ssh', machine: String(environment.id ?? '') })
    else if (environment?.kind === 'wsl') route = routeText({ kind: 'wsl', distro: String(environment.id ?? '') })
    else {
      const distro = distroOfHostId(
        workspaceHostIdOf(raw as { hostId?: string | null; folderPath?: string | null }),
        input.platform,
      )
      if (distro) route = routeText({ kind: 'wsl', distro })
    }
    if (route === null) continue // This computer's own chat.

    const isWsl = parseEnvironmentRoute(route)?.kind === 'wsl'
    const agents = isObject(raw.agents) ? raw.agents : {}
    const terminals = Object.keys(agents).filter((agentId) => isTerminalAgent(agents[agentId]))
    const allTerminal = terminals.length === Object.keys(agents).length

    if (isWsl && allTerminal) {
      // Its terminals run here through `wsl.exe`: it is this computer's chat,
      // every resume field kept; the distribution keeps its own record, left out of its list here.
      const { environment: _environment, ...kept } = raw
      if (environment) changed.push({ id, from: row.body, to: JSON.stringify(kept) })
      const address = addressOn(null, id)
      converted.push({ oldId: id, route, chatId: id, address, here: true, body: null })
      takeOffJournal(route, id, { whole: true, agents: null, to: id })
      if (address)
        for (const key of [...viewOf(route, id), waitingKey(route, id)])
          if (viewRows.has(key) && key !== address)
            rekeys.set(key, {
              key: address,
              body: { ...viewRows.get(key)!.body, route: null, environmentId: input.ownEnvironmentId() },
            })
      report.kept += 1
      continue
    }

    // The chat is its machine's. A mixed WSL chat's terminal agents move into a
    // new chat of this computer, in the same folder, beside it.
    let body = raw
    if (isWsl && terminals.length > 0) {
      const newId = splitTerminalsId(id)
      const moved: Record<string, unknown> = {}
      const left: Record<string, unknown> = {}
      for (const [agentId, agent] of Object.entries(agents))
        (terminals.includes(agentId) ? moved : left)[agentId] = agent
      const distro = parseEnvironmentRoute(route)
      const hostId = distro?.kind === 'wsl' ? `wsl:${distro.distro}` : raw.hostId
      const {
        environment: _environment,
        remoteOrigin: _origin,
        settledAt: _settled,
        highlight: _highlight,
        snoozedUntil: _snoozed,
        scheduledAgentId: _scheduled,
        lastActiveAgentId: _active,
        fieldEditedAt: _stamps,
        ...rest
      } = raw
      made.push({
        id: newId,
        position: nextPosition++,
        body: JSON.stringify({
          ...rest,
          id: newId,
          name: `${typeof raw.name === 'string' ? raw.name : id} (terminals)`,
          hostId,
          agents: moved,
        }),
      })
      body = { ...raw, agents: left }
      splits.push({ from: id, agents: new Set(terminals), to: newId })
      takeOffJournal(route, id, { whole: false, agents: new Set(terminals), to: newId })
      // Its terminal agents' tabs go with them: out of this desktop's view of
      // the distribution's chat, into the new chat's.
      const moving = new Set(terminals)
      const taken: unknown[] = []
      for (const key of new Set([
        ...viewOf(route, id),
        waitingKey(route, id),
        ...(addressOn(route, id) ? [addressOn(route, id)!] : []),
        ...(!environment && addressOn(null, id) ? [addressOn(null, id)!] : []),
      ])) {
        const held = viewRows.get(key)
        if (!held) continue
        const split = layoutWithout(held.body.layoutModel, moving)
        if (split.taken.length === 0) continue
        held.body = { ...held.body, layoutModel: split.kept }
        edited.add(key)
        if (taken.length === 0) taken.push(...split.taken)
      }
      const terminalsLayout =
        taken.length > 0
          ? {
              global: {},
              borders: [],
              layout: { type: 'row', children: [{ type: 'tabset', selected: 0, children: taken }] },
            }
          : EMPTY_LAYOUT
      const address = addressOn(null, newId)
      if (address)
        besides.push({
          after: [
            ...viewOf(route, id),
            waitingKey(route, id),
            ...(addressOn(route, id) ? [addressOn(route, id)!] : []),
            // A record from before the hand-over was arranged as this computer's.
            ...(!environment && addressOn(null, id) ? [addressOn(null, id)!] : []),
          ],
          key: address,
          body: {
            chatId: newId,
            route: null,
            environmentId: input.ownEnvironmentId(),
            layoutModel: terminalsLayout,
            layoutEditedAt: 0,
          },
        })
      report.split += 1
    }
    const keepBody = waitsForHandover(route, id)
    if (keepBody) report.bodies += 1
    const address = addressOn(route, id)
    converted.push({
      oldId: id,
      route,
      chatId: id,
      address,
      here: false,
      body: keepBody ? JSON.stringify(body) : null,
    })
    deleted.push({ id, from: row.body })
    // A record from before the hand-over (no `environment`) was arranged as
    // this computer's chat: its view goes with it to the distribution, at its
    // address there, or waiting for it, with its arrangement.
    const own = environment ? null : addressOn(null, id)
    if (own && viewRows.has(own))
      rekeys.set(own, {
        key: address ?? waitingKey(route, id),
        body: { ...viewRows.get(own)!.body, route, environmentId: address ? input.environmentOfRoute(route) : null },
      })
    // A view still waiting for a route that has answered since takes its address.
    const waiting = waitingKey(route, id)
    if (address && viewRows.has(waiting) && !rekeys.has(waiting)) {
      rekeys.set(waiting, {
        key: address,
        body: { ...viewRows.get(waiting)!.body, environmentId: input.environmentOfRoute(route) },
      })
      report.placed += 1
    }
    report.moved += 1
  }

  // The views: rename each moved key; one whose new key a view already holds goes.
  const viewsDeleted: string[] = []
  const viewsWritten: ConvertedChatsPlan['viewsWritten'] = []
  const becomes = new Map<string, string | null>()
  for (const [from, to] of rekeys) {
    viewsDeleted.push(from)
    if (viewRows.has(to.key) || viewsWritten.some((view) => view.id === to.key)) {
      becomes.set(from, to.key)
      continue
    }
    viewsWritten.push({ id: to.key, position: viewRows.get(from)!.position, body: JSON.stringify(to.body) })
    becomes.set(from, to.key)
  }
  const placedBeside = besides
    .filter((beside) => !viewRows.has(beside.key) && !viewsWritten.some((view) => view.id === beside.key))
    .map((beside) => ({ ...beside, after: beside.after.map((key) => becomes.get(key) ?? key) }))
  // A split chat's view is made only where a window holds the chat it came from.
  const besideInWindow = new Set<string>()

  let head: Record<string, unknown> | null = null
  if (input.head && (becomes.size > 0 || placedBeside.length > 0)) {
    const windows = Array.isArray(input.head.workspaceWindows) ? (input.head.workspaceWindows as unknown[]) : []
    const seen = new Set<string>()
    const nextWindows = windows.map((window) => {
      if (!isObject(window) || !Array.isArray(window.chats)) return window
      const chats: string[] = []
      for (const entry of window.chats as unknown[]) {
        if (typeof entry !== 'string') continue
        const key = becomes.get(entry) ?? entry
        if (seen.has(key)) continue
        seen.add(key)
        chats.push(key)
        for (const beside of placedBeside)
          if (beside.after.includes(key) && !seen.has(beside.key)) {
            seen.add(beside.key)
            besideInWindow.add(beside.key)
            chats.push(beside.key)
          }
      }
      const active =
        typeof window.activeChat === 'string' ? (becomes.get(window.activeChat) ?? window.activeChat) : null
      return { ...window, chats, activeChat: active !== null && chats.includes(active) ? active : (chats[0] ?? null) }
    })
    const top =
      typeof input.head.activeChat === 'string' ? (becomes.get(input.head.activeChat) ?? input.head.activeChat) : null
    head = { ...input.head, workspaceWindows: nextWindows, activeChat: top }
  }

  let lastPosition = Math.max(-1, ...input.views.map((row) => row.position))
  for (const beside of placedBeside)
    if (besideInWindow.has(beside.key))
      viewsWritten.push({ id: beside.key, position: ++lastPosition, body: JSON.stringify(beside.body) })

  // A view a split changed that keeps its key is written where it is.
  const viewsChanged = [...edited]
    .filter((key) => !rekeys.has(key))
    .map((key) => ({ id: key, body: JSON.stringify(viewRows.get(key)!.body) }))

  // What a moved agent opened or was sent is the new chat's: its pull
  // requests (with their watches and untold news), held messages and
  // usage-limit resumes, so no hand-over takes them to the distribution.
  const pullRequestsChanged: ConvertedChatsPlan['pullRequestsChanged'] = []
  const storesChanged: ConvertedChatsPlan['storesChanged'] = []
  if (splits.length > 0)
    for (const row of input.pullRequests ?? []) {
      const to = reassignedText(row.body, splits)
      if (to !== null) pullRequestsChanged.push({ id: row.id, from: row.body, to })
    }
  // The held messages and resumes stores: a split's agents' moved, and those
  // a planned hand-over gave back added (once each).
  for (const [name, list, added, keyOf] of [
    ['scheduled_messages', 'messages', messagesRestored, (entry: Record<string, unknown>) => String(entry.id)],
    [
      'usage_limit_resumes',
      'pending',
      resumesRestored,
      (entry: Record<string, unknown>) => `${String(entry.workspaceId)}\u0000${String(entry.agentId)}`,
    ],
  ] as const) {
    const from = input.stores?.find((store) => store.name === name)?.body ?? null
    let text = from
    if (text !== null && splits.length > 0) text = reassignedText(text, splits) ?? text
    if (added.length > 0) {
      let parsed: unknown = null
      try {
        parsed = text === null ? null : JSON.parse(text)
      } catch {
        parsed = null
      }
      const store: Record<string, unknown> = isObject(parsed)
        ? parsed
        : name === 'scheduled_messages'
          ? { version: 1, messages: [], heldSources: [] }
          : { version: 1, autoResume: false, pending: [], resumed: [] }
      const existing = (Array.isArray(store[list]) ? store[list] : []) as Array<Record<string, unknown>>
      const there = new Set(existing.filter(isObject).map(keyOf))
      store[list] = [...existing, ...added.filter((entry) => !there.has(keyOf(entry)))]
      text = JSON.stringify(store)
    }
    if (text !== null && text !== from) storesChanged.push({ name, from, to: text })
  }

  if (!journalChanged) journal = null
  return {
    converted,
    deleted,
    changed,
    made,
    viewsDeleted,
    viewsWritten,
    viewsChanged,
    pullRequestsChanged,
    pullRequestsRestored,
    storesChanged,
    filesRestored,
    head,
    journal,
    report,
  }
}

/** The ids `environments.json` said each route answered as; none when it does not read. This step's own copy. */
function readRouteIds(dataDir: string): Map<string, string> {
  const ids = new Map<string, string>()
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(join(dataDir, ENVIRONMENTS_FILENAME), 'utf8'))
  } catch {
    return ids
  }
  const routes = isObject(parsed) && isObject(parsed.routes) ? parsed.routes : {}
  for (const [key, id] of Object.entries(routes)) {
    const route = parseEnvironmentRoute(key)
    if (route && isEnvironmentId(id)) ids.set(formatEnvironmentRoute(route), id)
  }
  return ids
}

/** The hand-over journal: none yet is an empty one; one that does not read is null. */
function readJournal(dataDir: string): Journal | null {
  const path = join(dataDir, HANDOVER_JOURNAL_FILENAME)
  if (!existsSync(path)) return { v: 1, environments: {} }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<Journal>
    return parsed?.v === 1 && isObject(parsed.environments) ? (parsed as Journal) : null
  } catch {
    return null
  }
}

/** A file a planned hand-over keeps, by its digest, in its folder. */
const pendingFile = (dataDir: string, migrationId: string, sha256: string) =>
  join(dataDir, 'environment-migration', 'pending', migrationId, 'files', sha256)

/** Run format 10 on an open connection; null when it has run already. */
export function convertChats(
  connection: SyncConnection,
  dataDir: string,
  platform: string = process.platform,
): ConvertedChatsPlan | null {
  if (connection.get('SELECT 1 AS done FROM imports WHERE source = ?', [CONVERTED_CHATS_SOURCE])) return null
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
  const views = connection
    .all<{ id: string; position: number; body: string }>('SELECT id, position, body FROM chat_views ORDER BY position')
    .map((row) => ({ ...row }))
  const pullRequests = connection
    .all<{ id: string; body: string }>('SELECT id, body FROM pull_requests ORDER BY position')
    .map((row) => ({ ...row }))
  const stores = connection
    .all<{ name: string; body: string }>(
      "SELECT name, body FROM store_records WHERE name IN ('scheduled_messages', 'usage_limit_resumes')",
    )
    .map((row) => ({ ...row }))
  let own: string | null = null
  const routeIds = readRouteIds(dataDir)
  const plan = planConvertedChats({
    rows,
    views,
    head,
    journal: readJournal(dataDir),
    ownEnvironmentId: () => (own ??= readKeptStudioEnvironmentId(dataDir)),
    environmentOfRoute: (route) => routeIds.get(route) ?? null,
    platform,
    pullRequests,
    stores,
    // A copy gone for good, or torn, says nothing of whose it is. One that is
    // there but cannot be read now stops the step, which is undone and run
    // again at the next start, rather than leave a chat's records to go to
    // the wrong machine.
    pendingCopy: (migrationId, file) => {
      let text: string
      try {
        text = readFileSync(join(dataDir, 'environment-migration', 'pending', migrationId, file), 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw new Error(
          `A waiting hand-over's copy ${file} could not be read (${error instanceof Error ? error.message : String(error)}).`,
        )
      }
      try {
        const copy: unknown = JSON.parse(text)
        return isObject(copy) ? copy : null
      } catch {
        return null
      }
    },
    now: Date.now(),
    hasPendingFile: (migrationId, sha256) => existsSync(pendingFile(dataDir, migrationId, sha256)),
    handedBackFolder: join(dataDir, HANDED_BACK_FOLDER),
  })
  // A held message's pictures and files go back before the store names them.
  for (const file of plan.filesRestored) {
    mkdirSync(dirname(file.to), { recursive: true, mode: 0o700 })
    copyFileSync(pendingFile(dataDir, file.migrationId, file.sha256), file.to)
  }
  connection.transaction(() => {
    for (const row of plan.converted)
      connection.run(
        'INSERT OR IGNORE INTO converted_chats (old_id, route, chat_id, address, here, body) VALUES (?, ?, ?, ?, ?, ?)',
        [row.oldId, row.route, row.chatId, row.address, row.here ? 1 : 0, row.body],
      )
    for (const record of plan.deleted)
      connection.run('DELETE FROM chats WHERE id = ? AND body = ?', [record.id, record.from])
    for (const record of plan.changed)
      connection.run('UPDATE chats SET body = ? WHERE id = ? AND body = ?', [record.to, record.id, record.from])
    for (const record of plan.made)
      connection.run('INSERT OR IGNORE INTO chats (id, position, body) VALUES (?, ?, ?)', [
        record.id,
        record.position,
        record.body,
      ])
    for (const key of plan.viewsDeleted) connection.run('DELETE FROM chat_views WHERE id = ?', [key])
    for (const view of plan.viewsChanged)
      connection.run('UPDATE chat_views SET body = ? WHERE id = ?', [view.body, view.id])
    let position =
      connection.get<{ last: number | null }>('SELECT MAX(position) AS last FROM pull_requests')?.last ?? -1
    for (const row of plan.pullRequestsRestored)
      connection.run('INSERT OR IGNORE INTO pull_requests (id, position, body) VALUES (?, ?, ?)', [
        row.id,
        ++position,
        row.body,
      ])
    for (const row of plan.pullRequestsChanged)
      connection.run('UPDATE pull_requests SET body = ? WHERE id = ? AND body = ?', [row.to, row.id, row.from])
    for (const store of plan.storesChanged)
      if (store.from === null)
        connection.run('INSERT OR IGNORE INTO store_records (name, body) VALUES (?, ?)', [store.name, store.to])
      else
        connection.run('UPDATE store_records SET body = ? WHERE name = ? AND body = ?', [
          store.to,
          store.name,
          store.from,
        ])
    for (const view of plan.viewsWritten)
      connection.run('INSERT OR IGNORE INTO chat_views (id, position, body) VALUES (?, ?, ?)', [
        view.id,
        view.position,
        view.body,
      ])
    if (plan.head) connection.run('UPDATE chat_registry SET body = ? WHERE id = 1', [JSON.stringify(plan.head)])
    connection.run('INSERT OR IGNORE INTO imports (source, imported_at, records, skipped) VALUES (?, ?, ?, ?)', [
      CONVERTED_CHATS_SOURCE,
      Date.now(),
      plan.converted.length,
      0,
    ])
  })
  // After the database: a failure here is put back with it by the framework.
  if (plan.journal)
    writeFileAtomicSync(join(dataDir, HANDOVER_JOURNAL_FILENAME), `${JSON.stringify(plan.journal)}\n`, {
      mode: 0o600,
      durable: true,
    })
  return plan
}

/** The format step that deletes the records standing for other machines' chats: format 9 to 10. */
export const CONVERTED_CHATS_STEP: DataFormatStep = {
  to: 10,
  files: [HANDOVER_JOURNAL_FILENAME, HANDED_BACK_FOLDER],
  database: true,
  run(dataDir) {
    const connection = prepareStudioDatabase(join(dataDir, STUDIO_DATABASE_FILENAME))
    try {
      const plan = convertChats(connection, dataDir)
      const report = plan?.report
      if (report && report.moved + report.kept > 0)
        void writeDiagnosticLog({
          level: 'info',
          source: 'workspace',
          title: 'Chats kept only on their machine',
          message: `${report.moved} record(s) that stood here for another machine's chat were let go; ${report.kept} WSL terminal chat(s) are this computer's now, and ${report.split} chat(s) had their terminals moved into a chat of this computer.`,
          details: `moved ${report.moved}, kept here ${report.kept}, split ${report.split}, waiting for a hand-over ${report.bodies}, views placed ${report.placed}`,
        }).catch(() => undefined)
    } finally {
      connection.close()
    }
  },
}
