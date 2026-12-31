import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

import { jsonValueProblem } from '../../../packages/extension-sdk/src/json-value'
import { SURFACE_PROTOCOL_VERSION } from '../../../packages/extension-sdk/src/components/surface-catalog'
import {
  cloneJson,
  parsePointer,
  pointerProblem,
  writePointer,
  type JsonObject,
} from '../../../packages/extension-sdk/src/surfaces/model'
import {
  isStudioAgentSurfaceId,
  STUDIO_SURFACE_LIMITS,
  type StudioAgentSurfacePress,
  type StudioAgentSurfacePush,
  type StudioSurfaceDown,
  type StudioSurfaceUp,
} from '../../../packages/studio-protocol/src/public'
import type { JsonValue } from '../../../packages/extension-sdk/src/json-value'
import { copy } from '../../shared/copy'
import type { SecretMask } from '../agent-secrets/secret-mask'
import type { StudioDatabase } from '../db/database'
import { pressAsWritten } from './agent-surface-press'
import { checkAgentSurface, surfaceSnapshotMessages, type AgentSurfaceChecked } from './agent-surface-check'
import { errorMessage } from '../../shared/errors'
import { isRecord } from '../../shared/records'

// The surfaces that chats' agents draw in their chats (`surface.show`,
// `surface.ask`, agent-surface-tools.ts), kept on the server that the chat
// lives on, and the clients that follow them (`agentSurfaces.*` on the Studio
// protocol).
//
// A surface is A2UI 1.0 data for BuildDog's catalogue: a flat list of
// components and a data model, as an extension's surface panel is, and every
// client draws it through the same reader. It is a record of its chat, kept in
// the data folder's database (`agent_surfaces`, a row each), so a client that
// reconnects, a paired machine and a browser tab all draw the same surface,
// and one drawn yesterday is still drawn after a restart. The agent names each
// surface with an id of its own, unique in its chat, and a client finds the
// surface of a call by that id, while the call still runs.
//
// Each client that follows a surface is a viewer, with an id made here. Its
// first envelope is the surface's snapshot, and each change the agent makes
// goes to every viewer as one envelope at the next revision. A press comes up
// numbered, as a panel's action does, and is answered in an envelope: applied,
// or refused with a sentence, such as a press from a client that may only
// look, or one on a surface that no longer takes presses.
//
// What a press does depends on how the surface was drawn:
//
// - Asked (`surface.ask`): the first press answers it. The agent's call that
//   waits on it gets the action and its values, and the surface keeps the
//   choice and takes no more presses. When no call waits (the agent stopped
//   waiting, or the server started again), the answer is held for the agent
//   as its next message instead, as a press on a shown surface is.
// - Shown (`surface.show`): each press is held for the agent as its next
//   message, through the chat's scheduled messages: sent once its turn ends,
//   at once when it is not in one, and starting a new turn in a chat that has
//   ended. Several in one turn go together, in order.
//
// Who may press is the viewer's grant as it stands at the press: one that
// holds `conversation:operate` drives the chat, and any other may look.

/** The most surfaces kept, over every chat: the oldest go first. */
const MAX_SURFACES = 2_000
/** The most surfaces held in memory at once beyond the ones that are followed or waited on. */
const MAX_CACHED = 64
/** The most changes of the data model in one update: an envelope holds at most 256 messages. */
export const AGENT_SURFACE_MAX_PATCHES = 200
const RECORD_VERSION = 1
/** The most that the surfaces weigh, as JSON, that go with a chat to another machine. */
const MAX_MOVED_SURFACE_BYTES = 16 * 1024 * 1024

export type AgentSurfaceChat = { workspaceId: string; agentId: string }
export type AgentSurfaceMode = 'show' | 'ask'

/** A press as the record keeps it: what the person reads of it, and what the agent is handed. */
export type AgentSurfaceChoice = StudioAgentSurfacePress & {
  action: string
  context: JsonObject
  source: string
  /** It held a saved value, which is not kept: this is what is left of it, and no answer for the agent. */
  unkept?: true
}

type SurfaceRecord = {
  version: number
  chat: AgentSurfaceChat
  surfaceId: string
  mode: AgentSurfaceMode
  state: 'open' | 'answered' | 'closed'
  components: Record<string, unknown>[]
  data: JsonObject
  /** Saved values are masked in this copy, so what the agent wrote there is gone. */
  masked?: true
  revision: number
  choice?: AgentSurfaceChoice
  /** The answer held for the agent as its next message, while no call waited: taken back when a call takes it. */
  held?: { id: string; text: string }
  sent?: StudioAgentSurfacePress
  createdAt: number
  updatedAt: number
}

/** A surface as it goes with its chat to another machine. */
export type MovedSurface = Pick<
  SurfaceRecord,
  'surfaceId' | 'mode' | 'state' | 'components' | 'data' | 'masked' | 'choice' | 'sent' | 'createdAt'
>

/** The surfaces that came in a chat's package from another machine; what is not in shape is left out. */
export function parseMovedSurfaces(value: unknown): MovedSurface[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, MAX_SURFACES).flatMap((each): MovedSurface[] => {
    if (!isRecord(each) || !isStudioAgentSurfaceId(each.surfaceId)) return []
    const { surfaceId, mode, state, components, data, choice, sent, createdAt } = each
    if (mode !== 'show' && mode !== 'ask') return []
    if (state !== 'open' && state !== 'answered' && state !== 'closed') return []
    if (!Array.isArray(components) || !components.every(isRecord) || !isRecord(data)) return []
    const press = pressIn(choice)
    if (state === 'answered' && !press) return []
    const last = pressIn(sent)
    return [
      {
        surfaceId,
        mode,
        state,
        components,
        data: data as JsonObject,
        ...(each.masked === true ? { masked: true as const } : {}),
        ...(press && isRecord(choice)
          ? {
              choice: {
                ...press,
                action: typeof choice.action === 'string' ? choice.action : '',
                context: isRecord(choice.context) ? (choice.context as JsonObject) : {},
                source: typeof choice.source === 'string' ? choice.source : '',
                ...(choice.unkept === true ? { unkept: true as const } : {}),
              },
            }
          : {}),
        ...(last ? { sent: last } : {}),
        createdAt: typeof createdAt === 'number' ? createdAt : 0,
      },
    ]
  })
}

/** What a person pressed, read from another machine's package, or null. */
function pressIn(value: unknown): StudioAgentSurfacePress | null {
  if (!isRecord(value) || typeof value.label !== 'string' || typeof value.at !== 'number') return null
  return { label: value.label.slice(0, 200), by: typeof value.by === 'string' ? value.by : null, at: value.at }
}

/** Who presses, as the connection's grant says now. */
export type AgentSurfaceInvoker = {
  /** The paired device or browser tab by its name; null for the person's own window. */
  name: string | null
  /** Whether the grant drives the chat (`conversation:operate`), and so may answer in it. */
  mayAnswer: boolean
}

/** One client's subscription, as its connection hands it over. */
export type AgentSurfaceSubscriber = {
  connectionId: string
  chat: AgentSurfaceChat
  surfaceId: string
  /** Who the connection is now; null once its grant is gone. */
  invoker(): AgentSurfaceInvoker | null
  push(payload: StudioAgentSurfacePush): void
}

export type AgentSurfaceOpened = { ok: true; close(): void } | { ok: false; code: 'busy'; message: string }

/** What a waiting `surface.ask` learns. */
export type AgentSurfaceWaited =
  { kind: 'answered'; choice: AgentSurfaceChoice } | { kind: 'closed' } | { kind: 'waiting' }

export type AgentSurfaceFailure = { ok: false; code: string; message: string }
/** A surface that BuildDog draws: what the reader warned of, and an outline of what it drew. */
export type AgentSurfaceDrawn = Extract<AgentSurfaceChecked, { ok: true }>

/** A change of a surface: components replaced or added by id, and the data model replaced or patched. */
export type AgentSurfaceChange = {
  components?: Record<string, unknown>[]
  data?: JsonObject
  patches?: Array<{ path: string; value?: JsonValue }>
}

export type AgentSurfacesDeps = {
  database: StudioDatabase
  /** Takes the secrets that a person gave this machine's agents out of what is kept, shown and sent to another one. */
  mask?: Pick<SecretMask, 'deep'>
  /**
   * Hold a message for the chat's agent, as the person's own words: sent once
   * its turn ends, at once when none runs. `source` names the press, so the
   * same press is held once. `shown` stands for the text wherever it is kept
   * or listed until it goes, when the text itself holds a saved value.
   */
  deliver(
    chat: AgentSurfaceChat,
    text: string,
    source: string,
    shown?: string,
  ): { ok: true; id?: string } | { ok: false; reason: string }
  /** Take back a held message, unless it went already or holds more than `text`. */
  withdraw?(id: string, text: string): void
  /** Whether the chat's agent is in a turn now. */
  turnRunning?(chat: AgentSurfaceChat): boolean
  now?: () => number
  log?: (message: string) => void
}

type Viewer = {
  id: string
  connectionId: string
  subscriber: AgentSurfaceSubscriber
  /** The newest press number from this viewer: an older one is a replay. */
  lastEdit: number
  /** The newest press answered, which each envelope to this viewer carries. */
  answered: number
  closed: boolean
}

type Entry = {
  key: string
  record: SurfaceRecord
  viewers: Map<string, Viewer>
  waiters: Set<(outcome: AgentSurfaceWaited) => void>
  /** Changes of this surface, one after another. */
  turn: Promise<void>
  /** Saves not yet committed: an entry is let go of only once there are none. */
  saving: number
  /** The database has it masked, so only this entry can still tell what a press or an answer means. */
  whole: boolean
}

const keyOf = (chat: AgentSurfaceChat, surfaceId: string) => JSON.stringify([chat.workspaceId, chat.agentId, surfaceId])
/** What the keys of a chat's surfaces, and of no other chat's, all start with. */
const keysStart = (chat: AgentSurfaceChat) => `${JSON.stringify([chat.workspaceId, chat.agentId]).slice(0, -1)},`
const sameChat = (a: AgentSurfaceChat, b: AgentSurfaceChat) =>
  a.workspaceId === b.workspaceId && a.agentId === b.agentId

/** A record as a row holds it, or null for one that cannot be read. */
function readRecord(body: string): SurfaceRecord | null {
  try {
    const value: unknown = JSON.parse(body)
    if (!isRecord(value) || value.version !== RECORD_VERSION) return null
    if (!Array.isArray(value.components) || !isRecord(value.data) || !isRecord(value.chat)) return null
    return value as SurfaceRecord
  } catch {
    return null
  }
}

/** The text of what was pressed: its own literal text, label or title, else the action's name. */
function labelOf(components: readonly Record<string, unknown>[], source: string, action: string): string {
  const component = components.find((each) => each.id === source)
  for (const prop of ['text', 'label', 'title'])
    if (component && typeof component[prop] === 'string' && component[prop].trim())
      return (component[prop] as string).trim().slice(0, 200)
  return action.slice(0, 200)
}

/** The press as its agent reads it, under the sentence that the person reads: the surface, the action and its values. */
function pressMessage(
  sentence: string,
  record: SurfaceRecord,
  choice: AgentSurfaceChoice,
  userMessage?: string,
): string {
  const said = userMessage?.trim() ? `${userMessage.trim()}\n${sentence}` : sentence
  return `${said}\n${JSON.stringify({ surfaceId: record.surfaceId, action: choice.action, context: choice.context })}`
}

/** What of a choice is the agent's to read. */
const answerOf = ({ action, context, source }: AgentSurfaceChoice) => ({ action, context, source })

/** The components after a change: each one given replaces the one of the same id, or is added. */
function mergedComponents(
  before: readonly Record<string, unknown>[],
  given: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
  const byId = new Map(given.map((each) => [each.id, each]))
  const merged = before.map((each) => byId.get(each.id) ?? each)
  const known = new Set(before.map((each) => each.id))
  return [...merged, ...given.filter((each) => !known.has(each.id))]
}

export type AgentSurfaces = ReturnType<typeof createAgentSurfaces>

export function createAgentSurfaces(deps: AgentSurfacesDeps) {
  const now = deps.now ?? Date.now
  const said = copy.server.agentSurfaces
  const masked = <T>(value: T): T => deps.mask?.deep(value) ?? value
  /** What a client draws of a surface. */
  const drawnOf = ({ components, data }: Pick<SurfaceRecord, 'components' | 'data'>) => ({
    components: masked(components),
    data: masked(data),
  })
  /** A press of the record's, as a client reads it. */
  const pressOf = (press: StudioAgentSurfacePress): StudioAgentSurfacePress => ({
    label: masked(press.label),
    by: press.by,
    at: press.at,
    ...(press.waiting ? { waiting: true } : {}),
  })

  function statePush(record: SurfaceRecord): StudioAgentSurfacePush {
    if (record.state === 'answered' && record.choice)
      return { type: 'state', state: 'answered', choice: pressOf(record.choice) }
    if (record.state === 'closed') {
      // A shown surface has no answer, but its last press says what the person did with it.
      const pressed = record.choice ?? record.sent
      return { type: 'state', state: 'closed', ...(pressed ? { choice: pressOf(pressed) } : {}) }
    }
    return { type: 'state', state: 'open', mode: record.mode, ...(record.sent ? { sent: pressOf(record.sent) } : {}) }
  }
  const entries = new Map<string, Entry>()
  const loading = new Map<string, Promise<Entry | null>>()
  /** Every viewer by its id, with the surface that it follows once the surface is here. */
  const viewers = new Map<string, { viewer: Viewer; entry: Entry | null }>()
  /** The viewers that follow a surface that their chat does not have yet, by the surface's key. */
  const awaiting = new Map<string, Viewer[]>()

  /** The entry of a surface, read from the database when it is not held; null for none. */
  function entryOf(chat: AgentSurfaceChat, surfaceId: string): Promise<Entry | null> {
    const key = keyOf(chat, surfaceId)
    const held = entries.get(key)
    if (held) {
      // Most recently used last, for the cache's bound.
      entries.delete(key)
      entries.set(key, held)
      return Promise.resolve(held)
    }
    let pending = loading.get(key)
    if (!pending) {
      pending = deps.database
        .get<{ body: string }>('SELECT body FROM agent_surfaces WHERE id = ?', [key])
        .then((row) => {
          const record = row ? readRecord(row.body) : null
          if (!record) return null
          // A load that raced a show of the same surface takes the one shown.
          return entries.get(key) ?? hold(key, record)
        })
        .finally(() => loading.delete(key))
      loading.set(key, pending)
    }
    return pending
  }

  function hold(key: string, record: SurfaceRecord): Entry {
    const entry: Entry = {
      key,
      record,
      viewers: new Map(),
      waiters: new Set(),
      turn: Promise.resolve(),
      saving: 0,
      whole: false,
    }
    entries.set(key, entry)
    // Past the bound, the least recently used entries that nobody follows, waits on or is saving are let go,
    // but for one whose answer, still to come or still to be read, only this memory has in full.
    for (const [other, held] of entries) {
      if (entries.size <= MAX_CACHED) break
      if (held === entry || held.viewers.size > 0 || held.waiters.size > 0 || held.saving > 0) continue
      if (held.whole && (held.record.state === 'open' || held.record.held)) continue
      entries.delete(other)
    }
    return entry
  }

  /** Run `work` in the surface's turn, after every change before it. */
  function inTurn<T>(entry: Entry, work: () => Promise<T>): Promise<T> {
    const run = entry.turn.then(work)
    entry.turn = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  /**
   * A surface as it is kept, or goes to another machine. The one in memory is
   * as the agent wrote it and the person answered it. This one has no saved
   * value in it, and says where one is missing.
   */
  function withoutSecrets<T extends Pick<SurfaceRecord, 'components' | 'data' | 'masked' | 'choice' | 'sent'>>(
    surface: T,
  ): T {
    const drawn = drawnOf(surface)
    const { choice, sent } = surface
    const kept = choice && { ...choice, label: masked(choice.label), ...masked(answerOf(choice)) }
    return {
      ...surface,
      ...drawn,
      ...(isDeepStrictEqual(drawn, { components: surface.components, data: surface.data }) ? {} : { masked: true }),
      ...(choice && kept
        ? { choice: isDeepStrictEqual(answerOf(kept), answerOf(choice)) ? kept : { ...kept, unkept: true } }
        : {}),
      ...(sent ? { sent: { ...sent, label: masked(sent.label) } } : {}),
    }
  }

  async function save(entry: Entry, created = false): Promise<void> {
    entry.record.updatedAt = now()
    entry.saving += 1
    const kept = withoutSecrets(entry.record)
    entry.whole = !isDeepStrictEqual(kept, entry.record)
    try {
      await deps.database.batch([
        {
          sql: `INSERT INTO agent_surfaces (id, updated_at, body) VALUES (?, ?, ?)
                ON CONFLICT (id) DO UPDATE SET updated_at = excluded.updated_at, body = excluded.body`,
          params: [entry.key, entry.record.updatedAt, JSON.stringify(kept)],
        },
        // The oldest go once there are more than the bound, checked as a surface is made.
        ...(created
          ? [
              {
                sql: `DELETE FROM agent_surfaces WHERE id IN
                      (SELECT id FROM agent_surfaces ORDER BY updated_at DESC LIMIT -1 OFFSET ?)`,
                params: [MAX_SURFACES],
              },
            ]
          : []),
      ])
    } finally {
      entry.saving -= 1
    }
  }

  function down(
    entry: Entry,
    viewer: Viewer,
    messages: Record<string, unknown>[],
    refused?: string,
  ): StudioSurfaceDown {
    return {
      surface: entry.record.surfaceId,
      revision: entry.record.revision,
      appliedEdit: viewer.answered,
      ...(messages.length > 0 ? { messages } : {}),
      ...(refused === undefined ? {} : { refused: refused.slice(0, STUDIO_SURFACE_LIMITS.refusalChars) }),
    }
  }

  function send(viewer: Viewer, payload: StudioAgentSurfacePush): void {
    if (viewer.closed) return
    try {
      viewer.subscriber.push(payload)
    } catch (error) {
      deps.log?.(`[agent surfaces] a push to a viewer failed: ${errorMessage(error)}`)
    }
  }

  function broadcast(entry: Entry, messages: Record<string, unknown>[] | null): void {
    for (const viewer of entry.viewers.values()) {
      if (messages) send(viewer, { type: 'down', viewer: viewer.id, down: down(entry, viewer, messages) })
      send(viewer, statePush(entry.record))
    }
  }

  /**
   * A viewer starts following a surface: in the surface's turn, so its
   * snapshot is the surface after every change before it, and every change
   * after it reaches the viewer.
   */
  function attach(entry: Entry, viewer: Viewer): void {
    void inTurn(entry, async () => {
      if (viewer.closed) return
      entry.viewers.set(viewer.id, viewer)
      viewers.set(viewer.id, { viewer, entry })
      for (const message of surfaceSnapshotMessages({ surfaceId: entry.record.surfaceId, ...drawnOf(entry.record) }))
        send(viewer, { type: 'down', viewer: viewer.id, down: down(entry, viewer, [message]) })
      send(viewer, statePush(entry.record))
    })
  }

  /** Save a surface that the chat did not have, and draw it for whoever follows it already. */
  async function keepNew(entry: Entry): Promise<void> {
    await inTurn(entry, () => save(entry, true))
    const waiting = awaiting.get(entry.key) ?? []
    awaiting.delete(entry.key)
    for (const viewer of waiting) attach(entry, viewer)
  }

  function settleWaiters(entry: Entry, outcome: AgentSurfaceWaited): void {
    const waiting = [...entry.waiters]
    entry.waiters.clear()
    for (const resolve of waiting) resolve(outcome)
  }

  /** Apply a change to a copy of the record's components and data; a sentence for the agent when it cannot be. */
  function changed(
    record: SurfaceRecord,
    change: AgentSurfaceChange,
  ): { components: Record<string, unknown>[]; data: JsonObject; messages: Record<string, unknown>[] } | string {
    const components = change.components ? mergedComponents(record.components, change.components) : record.components
    const messages: Record<string, unknown>[] = []
    if (change.components && change.components.length > 0)
      messages.push({
        version: SURFACE_PROTOCOL_VERSION,
        updateComponents: { surfaceId: record.surfaceId, components: change.components },
      })
    let data = record.data
    if (change.data) {
      data = cloneJson(change.data)
      messages.push({
        version: SURFACE_PROTOCOL_VERSION,
        updateDataModel: { surfaceId: record.surfaceId, path: '/', value: data },
      })
    }
    for (const [index, patch] of (change.patches ?? []).entries()) {
      const keys = parsePointer(patch.path)
      if (!keys) return said.patchProblem(index, said.notPointer(patch.path.slice(0, 80)))
      const problem = pointerProblem(keys, patch.path)
      if (problem) return said.patchProblem(index, problem)
      try {
        data = writePointer(data, keys, patch.value === undefined ? undefined : cloneJson(patch.value))
      } catch (error) {
        return said.patchProblem(index, errorMessage(error))
      }
      messages.push({
        version: SURFACE_PROTOCOL_VERSION,
        updateDataModel: {
          surfaceId: record.surfaceId,
          path: patch.path,
          ...(patch.value === undefined ? {} : { value: patch.value }),
        },
      })
    }
    return { components, data, messages }
  }

  async function handlePress(entry: Entry, viewer: Viewer, up: StudioSurfaceUp, edit: number): Promise<void> {
    const answer = (refused?: string): void => {
      viewer.answered = edit
      send(viewer, { type: 'down', viewer: viewer.id, down: down(entry, viewer, [], refused) })
    }
    // A grant that is gone takes the press with it, as a panel's hub drops what waits.
    const invoker = viewer.subscriber.invoker()
    if (!invoker || viewer.closed) return
    if (!invoker.mayAnswer) return answer(said.mayOnlyLook(invoker.name))
    const record = entry.record
    if (record.state === 'answered') return answer(said.alreadyAnswered)
    if (record.state === 'closed') return answer(said.closed)
    const action = isRecord(up.message.action) ? up.message.action : null
    const context = action?.context ?? {}
    if (
      !action ||
      typeof action.name !== 'string' ||
      !action.name ||
      !isRecord(context) ||
      jsonValueProblem(context) !== null
    )
      return answer(said.unreadablePress)
    const pressed = pressAsWritten(
      record,
      {
        name: action.name,
        source: typeof action.sourceComponentId === 'string' ? action.sourceComponentId : '',
        context: context as JsonObject,
        ...(typeof action.userMessage === 'string' ? { userMessage: action.userMessage } : {}),
      },
      masked,
    )
    if (!pressed) return answer(said.hiddenValue)
    const { name, source, userMessage } = pressed
    const choice: AgentSurfaceChoice = {
      label: labelOf(record.components, source, name),
      by: invoker.name,
      at: now(),
      action: name,
      context: pressed.context,
      source,
    }
    /** Hold the press for the agent. A saved value in it is neither kept nor listed while it waits. */
    const deliver = (sentence: string) => {
      const text = pressMessage(sentence, record, choice, userMessage)
      const shown = masked(text) === text ? undefined : `${masked(sentence)}\n${said.valueNotKept}`
      return { text: shown ?? text, ...deps.deliver(record.chat, text, held, shown) }
    }
    const held = `agent-surface:${entry.key}:${viewer.id}:${edit}`
    if (record.mode === 'ask') {
      // A call waits on the answer: it takes it. Otherwise the answer goes to the agent as its next message.
      if (entry.waiters.size === 0) {
        const delivered = deliver(said.answered(choice.label, record.surfaceId))
        if (!delivered.ok) return answer(said.notSent(delivered.reason))
        if (delivered.id) record.held = { id: delivered.id, text: delivered.text }
      }
      record.state = 'answered'
      record.choice = choice
      settleWaiters(entry, { kind: 'answered', choice })
    } else {
      const delivered = deliver(said.pressed(choice.label, record.surfaceId))
      if (!delivered.ok) return answer(said.notSent(delivered.reason))
      record.sent = {
        label: choice.label,
        by: choice.by,
        at: choice.at,
        ...(deps.turnRunning?.(record.chat) ? { waiting: true } : {}),
      }
    }
    answer()
    broadcast(entry, null)
    await save(entry)
  }

  return {
    /**
     * Draw a new surface in the chat: refused when the chat has one of that
     * id already, or when BuildDog would not draw it.
     */
    async show(
      chat: AgentSurfaceChat,
      input: { surfaceId: string; components: Record<string, unknown>[]; data: JsonObject; mode: AgentSurfaceMode },
    ): Promise<AgentSurfaceDrawn | AgentSurfaceFailure> {
      // What is drawn is checked, which is the surface with the person's saved values masked.
      const checked = await checkAgentSurface({ surfaceId: input.surfaceId, ...drawnOf(input) })
      if (!checked.ok) return { ok: false, code: 'invalid_surface', message: checked.error }
      const key = keyOf(chat, input.surfaceId)
      if (await entryOf(chat, input.surfaceId))
        return { ok: false, code: 'already_shown', message: said.idTaken(input.surfaceId) }
      // Two shows of one id at once: the first that gets here makes it.
      if (entries.has(key)) return { ok: false, code: 'already_shown', message: said.idTaken(input.surfaceId) }
      const at = now()
      const entry = hold(key, {
        version: RECORD_VERSION,
        chat,
        surfaceId: input.surfaceId,
        mode: input.mode,
        state: 'open',
        components: cloneJson(input.components as JsonValue[]) as Record<string, unknown>[],
        data: cloneJson(input.data),
        revision: 1,
        createdAt: at,
        updatedAt: at,
      })
      await keepNew(entry)
      return checked
    },

    /** Change a surface of the chat, for everyone who sees it. */
    async update(
      chat: AgentSurfaceChat,
      surfaceId: string,
      change: AgentSurfaceChange,
    ): Promise<AgentSurfaceDrawn | AgentSurfaceFailure> {
      const entry = await entryOf(chat, surfaceId)
      if (!entry) return { ok: false, code: 'not_found', message: said.noSuchSurface(surfaceId) }
      return inTurn(entry, async () => {
        const next = changed(entry.record, change)
        if (typeof next === 'string') return { ok: false as const, code: 'invalid_arguments', message: next }
        const drawn = changed(
          { ...entry.record, ...drawnOf(entry.record) },
          {
            components: masked(change.components),
            data: masked(change.data),
            patches: change.patches?.map((patch) => ({ ...patch, value: masked(patch.value) })),
          },
        )
        if (typeof drawn === 'string') return { ok: false as const, code: 'invalid_arguments', message: drawn }
        const checked = await checkAgentSurface({ surfaceId, components: drawn.components, data: drawn.data })
        if (!checked.ok) return { ok: false as const, code: 'invalid_surface', message: checked.error }
        entry.record.components = next.components
        entry.record.data = next.data
        entry.record.revision += 1
        broadcast(entry, drawn.messages)
        await save(entry)
        return checked
      })
    },

    /** Close a surface of the chat: it stays readable and takes no more presses, and a call that waits on it is told. */
    async close(chat: AgentSurfaceChat, surfaceId: string): Promise<{ ok: true } | AgentSurfaceFailure> {
      const entry = await entryOf(chat, surfaceId)
      if (!entry) return { ok: false, code: 'not_found', message: said.noSuchSurface(surfaceId) }
      return inTurn(entry, async () => {
        if (entry.record.state === 'open') {
          entry.record.state = 'closed'
          settleWaiters(entry, { kind: 'closed' })
          broadcast(entry, null)
          await save(entry)
        }
        return { ok: true as const }
      })
    },

    /**
     * Wait on an asking surface's answer for at most `ms`. One answered or
     * closed already says so at once. A call that `signal` says was given up on
     * stops waiting, so a press after that reaches the agent as its next message.
     */
    async wait(
      chat: AgentSurfaceChat,
      surfaceId: string,
      ms: number,
      signal?: AbortSignal,
    ): Promise<AgentSurfaceWaited | AgentSurfaceFailure> {
      const entry = await entryOf(chat, surfaceId)
      if (!entry) return { ok: false, code: 'not_found', message: said.noSuchSurface(surfaceId) }
      // After every change made before it, so a press already on its way is seen.
      await entry.turn
      if (signal?.aborted) return { kind: 'waiting' }
      const record = entry.record
      if (record.mode !== 'ask') return { ok: false, code: 'not_asking', message: said.notAsking(surfaceId) }
      if (record.state === 'answered' && record.choice) {
        if (record.choice.unkept) return { ok: false, code: 'answer_not_kept', message: said.answerNotKept }
        // A call takes the answer now, so the copy held for the agent's next message would say it twice.
        if (record.held) {
          deps.withdraw?.(record.held.id, record.held.text)
          delete record.held
          await inTurn(entry, () => save(entry))
        }
        return { kind: 'answered', choice: record.choice }
      }
      if (record.state === 'closed') return { kind: 'closed' }
      return new Promise<AgentSurfaceWaited>((resolve) => {
        const done = (outcome: AgentSurfaceWaited) => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', givenUp)
          entry.waiters.delete(done)
          resolve(outcome)
        }
        const givenUp = () => done({ kind: 'waiting' })
        const timer = setTimeout(givenUp, ms)
        timer.unref?.()
        signal?.addEventListener('abort', givenUp, { once: true })
        entry.waiters.add(done)
      })
    },

    /**
     * The chat's turn ended: no call of its agent waits any more, so its
     * asking surfaces stop being waited on, and a press reaches the agent as
     * its next message instead.
     */
    turnEnded(chat: AgentSurfaceChat): void {
      for (const entry of entries.values())
        if (entry.waiters.size > 0 && sameChat(entry.record.chat, chat)) settleWaiters(entry, { kind: 'waiting' })
    },

    /**
     * A client follows a surface: it is sent the snapshot and the state, then
     * every change. One that the chat does not have yet (its agent's call is
     * still checking it, or it is gone) is said to be unavailable, and is
     * drawn once the agent shows it.
     */
    open(subscriber: AgentSurfaceSubscriber): AgentSurfaceOpened {
      let here = 0
      for (const { viewer } of viewers.values()) if (viewer.connectionId === subscriber.connectionId) here += 1
      if (here >= STUDIO_SURFACE_LIMITS.subscriptionsPerConnection)
        return { ok: false, code: 'busy', message: said.tooManyHere(STUDIO_SURFACE_LIMITS.subscriptionsPerConnection) }
      const viewer: Viewer = {
        id: randomUUID(),
        connectionId: subscriber.connectionId,
        subscriber,
        lastEdit: 0,
        answered: 0,
        closed: false,
      }
      const key = keyOf(subscriber.chat, subscriber.surfaceId)
      viewers.set(viewer.id, { viewer, entry: null })
      void entryOf(subscriber.chat, subscriber.surfaceId).then(
        (entry) => {
          if (viewer.closed) return
          if (entry) return attach(entry, viewer)
          // Drawn once its agent shows it, unless the surface came while this read ran.
          const shown = entries.get(key)
          if (shown) return attach(shown, viewer)
          awaiting.set(key, [...(awaiting.get(key) ?? []), viewer])
          send(viewer, { type: 'unavailable', message: said.gone })
        },
        (error: unknown) => {
          deps.log?.(`[agent surfaces] a surface could not be read: ${errorMessage(error)}`)
          send(viewer, { type: 'unavailable', message: said.gone })
        },
      )
      return {
        ok: true,
        close() {
          viewer.closed = true
          const held = viewers.get(viewer.id)
          viewers.delete(viewer.id)
          held?.entry?.viewers.delete(viewer.id)
          const waiting = awaiting.get(key)?.filter((each) => each !== viewer)
          if (waiting && waiting.length > 0) awaiting.set(key, waiting)
          else awaiting.delete(key)
        },
      }
    },

    /** A press from a client's viewer; dropped unless it is that connection's own. */
    act(connectionId: string, viewerId: string, up: StudioSurfaceUp): void {
      const held = viewers.get(viewerId)
      if (!held?.entry || held.viewer.connectionId !== connectionId || held.viewer.closed) return
      const { viewer, entry } = held
      if (up.surface !== entry.record.surfaceId || !(up.edit > viewer.lastEdit)) return
      viewer.lastEdit = up.edit
      void inTurn(entry, () => handlePress(entry, viewer, up, up.edit)).catch((error: unknown) => {
        deps.log?.(`[agent surfaces] a press was not handled: ${errorMessage(error)}`)
      })
    },

    /** The chat of a connection's viewer, for the audit of its press; null for none. */
    chatOfViewer(connectionId: string, viewerId: string): AgentSurfaceChat | null {
      const held = viewers.get(viewerId)
      return held?.entry && held.viewer.connectionId === connectionId ? held.entry.record.chat : null
    },

    /**
     * The surfaces of a chat, for the machine that it moves to: the newest
     * first, up to `maxBytes`. `missing` has the ids of those that do not fit.
     */
    async pack(
      chat: AgentSurfaceChat,
      maxBytes = MAX_MOVED_SURFACE_BYTES,
    ): Promise<{ packed: MovedSurface[]; missing: string[] }> {
      await Promise.all([...entries.values()].map((entry) => sameChat(entry.record.chat, chat) && entry.turn))
      const start = keysStart(chat)
      const rows = await deps.database.all<{ body: string }>(
        'SELECT body FROM agent_surfaces WHERE substr(id, 1, ?) = ? ORDER BY updated_at DESC',
        [start.length, start],
      )
      const packed: MovedSurface[] = []
      const missing: string[] = []
      let bytes = 0
      for (const { body } of rows) {
        const record = readRecord(body)
        if (!record) continue
        const weight = Buffer.byteLength(body)
        if (bytes + weight > maxBytes) {
          missing.push(record.surfaceId)
          continue
        }
        bytes += weight
        const { surfaceId, mode, state, components, data, masked: hidden, choice, sent, createdAt } = record
        const moved: MovedSurface = {
          surfaceId,
          mode,
          state,
          components,
          data,
          ...(hidden ? { masked: hidden } : {}),
          ...(choice ? { choice } : {}),
          ...(sent ? { sent } : {}),
          createdAt,
        }
        packed.push(withoutSecrets(moved))
      }
      return { packed, missing }
    },

    /** Keep the surfaces that came with a chat that moved here. */
    async unpack(chat: AgentSurfaceChat, moved: readonly MovedSurface[]): Promise<void> {
      // The oldest first, so that they stay the first to go when there are too many.
      for (const surface of [...moved].reverse()) {
        const key = keyOf(chat, surface.surfaceId)
        if (await entryOf(chat, surface.surfaceId)) continue
        await keepNew(hold(key, { version: RECORD_VERSION, chat, ...surface, revision: 1, updatedAt: now() }))
      }
    },

    /**
     * Give a fork the surfaces that its chat had by the time that it was
     * forked at. They are closed, since the question of each is the first
     * chat's to answer, and they show what was pressed by then.
     */
    async fork(from: AgentSurfaceChat, to: AgentSurfaceChat, until: number): Promise<void> {
      const { packed } = await this.pack(from, Number.POSITIVE_INFINITY)
      const copies = packed
        .filter((surface) => surface.createdAt <= until)
        .map(({ choice, sent, ...surface }): MovedSurface => ({
          ...surface,
          state: 'closed',
          ...(choice && choice.at <= until ? { choice } : {}),
          ...(sent && sent.at <= until ? { sent: pressOf({ ...sent, waiting: false }) } : {}),
        }))
      await this.unpack(to, copies)
    },

    /** Delete a chat's surfaces, as its transcript is deleted for good. */
    async remove(chat: AgentSurfaceChat): Promise<void> {
      const held = [...entries.values()].filter((entry) => sameChat(entry.record.chat, chat))
      for (const entry of held) {
        settleWaiters(entry, { kind: 'closed' })
        for (const viewer of entry.viewers.values()) {
          // It follows nothing from here on, so a press of it goes nowhere.
          viewers.set(viewer.id, { viewer, entry: null })
          send(viewer, { type: 'unavailable', message: said.gone })
        }
        entry.viewers.clear()
      }
      // After every change under way, whose save would bring its row back.
      await Promise.all(held.map((entry) => entry.turn))
      for (const entry of held) entries.delete(entry.key)
      const start = keysStart(chat)
      await deps.database.batch([
        { sql: 'DELETE FROM agent_surfaces WHERE substr(id, 1, ?) = ?', params: [start.length, start] },
      ])
    },

    /** Resolves once every change asked for so far is done. For tests. */
    async settled(): Promise<void> {
      await Promise.all([...entries.values()].map((entry) => entry.turn))
    },
  }
}
