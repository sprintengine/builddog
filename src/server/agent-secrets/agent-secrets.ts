import { randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  isStudioSecretName,
  type StudioSecretAsk,
  type StudioSecretField,
  type StudioSecretUse,
} from '../../../packages/studio-protocol/src/public'
import type { BrokerFetch } from '../../main/module-host/broker-http'
import {
  HEADER_VALUE_UNSAFE,
  normalizeSecretRequest,
  secretRequestTarget,
  sendWithSecret,
} from '../../main/module-host/secret-request'
import type { ModuleSecretFetchInit } from '../../shared/modules/brokers'
import { copy } from '../../shared/copy'
import type { SnapshotStorage } from '../db/snapshot-storage'
import { openSecret, restrictToOwner, sealSecret, type SecretCipher } from '../platform/secret-cipher'
import type { SecretMask } from './secret-mask'

// The passwords, API keys and other secrets that chats' agents ask the person
// for (`secret.ask`, agent-secret-tools.ts), kept on the server that the chat
// lives on, and the clients that follow the asks (`agentSecrets.*` on the
// Studio protocol).
//
// A value is used in one of two ways, which the ask names and the card says:
//
// - `site`: BuildDog makes the web requests itself (`secret.fetch`), only to
//   the https origins that the person saw, and the agent is never given the
//   value. It is sealed with the operating system's own protection where the
//   desktop has that. Elsewhere the key would be a file that the agent can
//   read too, so the value stays in memory and a restart forgets it.
// - `file`: the value is a private file that the agent's commands read. The
//   agent can read it as well, and the card says so. The file lives in the
//   data folder's `run`, never in a project. Every agent CLI's sandbox lets a
//   command read there: Codex in its read-only and workspace-write sandboxes,
//   Claude Code with its sandbox on and off, and OpenCode, which has none
//   (measured on macOS, 2026-12-22).
//
// An ask and its value belong to one chat, and to nobody else's calls. The
// value goes when the person forgets it, when the chat is settled or deleted,
// or after `KEPT_MS`. The ask itself stays with the chat, without the value.
//
// A call of the agent's never waits on the person, because a CLI gives up on
// a call long before some people find a password (OpenCode after a minute).
// The answer reaches the agent as its next message, and it may look sooner by
// asking again with the same name.
//
// Nothing here hands a value back, and none is ever put in a log line or an
// error: every failure is a fixed sentence.

/** How long a saved value is kept. */
export const SECRET_KEPT_MS = 24 * 60 * 60_000
/** The most asks kept, over every chat. The oldest answered one that holds no value makes room for a new one. */
const MAX_ASKS = 500
/** The most asks that wait on the person in one chat, so that one chat cannot take the room of the others. */
const MAX_WAITING_IN_CHAT = 10
/** The most of an answer that `secret.fetch` hands an agent. */
export const SECRET_RESPONSE_LIMIT_BYTES = 256 * 1024
const RECORD_VERSION = 1

export type AgentSecretChat = { workspaceId: string; agentId: string }

type AskRecord = Omit<StudioSecretAsk, 'state'> & {
  chat: AgentSecretChat
  state: StudioSecretAsk['state']
  askedAt: number
  /** A `site` value as the desktop's cipher sealed it, in base64; absent where it is in memory alone. */
  sealed?: string
  /** A `file` ask's folder under `run/secrets`. */
  folder?: string
  /** Which of the fields the person filled in. */
  filled?: string[]
  /** The answer held for the agent as its next message, taken back when a call reads it first. */
  held?: { id: string; text: string }
}

export type AgentSecretFailure = { ok: false; code: string; message: string }

/** What the agent learns of an ask: never a value. */
export type AgentSecretStatus =
  | { state: 'waiting' | 'declined' | 'gone' }
  | { state: 'saved'; use: { kind: 'site'; sites: string[] }; expiresAt: number }
  | { state: 'saved'; use: { kind: 'file' }; files: Record<string, string>; expiresAt: number }

export type AgentSecretDraft = {
  name: string
  title: string
  reason: string
  url?: string
  use: StudioSecretUse
  fields: StudioSecretField[]
}

export type AgentSecretsDeps = {
  storage: SnapshotStorage
  /** The data folder's `run`, which only the person's own user can open. */
  runDir: string
  cipher: SecretCipher | null
  mask: SecretMask
  /** Hold a message for the chat's agent, as agent-surfaces.ts does. */
  deliver(
    chat: AgentSecretChat,
    text: string,
    source: string,
  ): { ok: true; id?: string } | { ok: false; reason: string }
  /** Take back a held message, unless it went already or holds more than `text`. */
  withdraw?(id: string, text: string): void
  /** `rest` is a settled chat; null when it cannot be told now. */
  chatState(chat: AgentSecretChat): 'open' | 'rest' | 'gone' | null
  /** What `waitingSince` says of a chat has started or stopped being a time. */
  waitingChanged?(chat: AgentSecretChat): void
  fetch?: BrokerFetch
  now?: () => number
  log?: (message: string) => void
}

export type AgentSecrets = ReturnType<typeof createAgentSecrets>

const sameChat = (a: AgentSecretChat, b: AgentSecretChat) => a.workspaceId === b.workspaceId && a.agentId === b.agentId
const chatKey = (chat: AgentSecretChat) => JSON.stringify([chat.workspaceId, chat.agentId])
const memoryKey = (record: AskRecord) => JSON.stringify([record.chat.workspaceId, record.chat.agentId, record.name])

/** An ask as a client reads it: nothing of where or how its value is kept. */
function askOf(record: AskRecord): StudioSecretAsk {
  return {
    name: record.name,
    title: record.title,
    reason: record.reason,
    ...(record.url ? { url: record.url } : {}),
    use: record.use,
    fields: record.fields,
    state: record.state,
    ...(record.by === undefined ? {} : { by: record.by }),
    ...(record.state === 'saved' && record.expiresAt !== undefined ? { expiresAt: record.expiresAt } : {}),
  }
}

function readRecords(body: string | null): AskRecord[] {
  if (!body) return []
  try {
    const kept = JSON.parse(body) as { version?: unknown; asks?: unknown }
    if (kept.version !== RECORD_VERSION || !Array.isArray(kept.asks)) return []
    return (kept.asks as AskRecord[]).filter(
      (each) =>
        isStudioSecretName(each?.name) &&
        typeof each.chat?.workspaceId === 'string' &&
        typeof each.chat.agentId === 'string' &&
        Array.isArray(each.fields),
    )
  } catch {
    return []
  }
}

export function createAgentSecrets(deps: AgentSecretsDeps) {
  const said = copy.server.agentSecrets
  const now = deps.now ?? Date.now
  const fetchImpl: BrokerFetch = deps.fetch ?? ((input, init) => fetch(input, init))
  const root = join(deps.runDir, 'secrets')
  let asks: AskRecord[] = []
  /** The live `site` values, by ask. */
  const values = new Map<string, string>()
  const followers = new Map<AgentSecretChat, (asks: StudioSecretAsk[]) => void>()
  let disposed = false

  const find = (chat: AgentSecretChat, name: string) =>
    asks.find((each) => each.name === name && sameChat(each.chat, chat))
  const ofChat = (chat: AgentSecretChat) => asks.filter((each) => sameChat(each.chat, chat)).map(askOf)

  function tell(chat: AgentSecretChat): void {
    for (const [followed, push] of followers) {
      if (!sameChat(followed, chat)) continue
      try {
        push(ofChat(chat))
      } catch {
        deps.log?.('An ask could not be sent to a client.')
      }
    }
  }

  /** Since when a chat has waited on the person for an ask; undefined for one that does not, or is put away. */
  function waitingSince(chat: AgentSecretChat): number | undefined {
    const waiting = asks.filter((each) => each.state === 'waiting' && sameChat(each.chat, chat))
    if (waiting.length === 0) return undefined
    const state = deps.chatState(chat)
    return state === 'rest' || state === 'gone' ? undefined : Math.min(...waiting.map((each) => each.askedAt))
  }

  /** The chats that were last said to wait on the person. */
  const waitingChats = new Map<string, AgentSecretChat>()
  function noteWaiting(chat: AgentSecretChat): void {
    const waits = waitingSince(chat) !== undefined
    if (waits === waitingChats.has(chatKey(chat))) return
    if (waits) waitingChats.set(chatKey(chat), chat)
    else waitingChats.delete(chatKey(chat))
    deps.waitingChanged?.(chat)
  }
  function noteAllWaiting(): void {
    const chats = new Map(waitingChats)
    for (const each of asks) if (each.state === 'waiting') chats.set(chatKey(each.chat), each.chat)
    for (const chat of chats.values()) noteWaiting(chat)
  }

  const save = () => deps.storage.write(JSON.stringify({ version: RECORD_VERSION, asks }))

  /** Let a value go, wherever it is kept. */
  async function forget(record: AskRecord): Promise<void> {
    values.delete(memoryKey(record))
    delete record.sealed
    delete record.expiresAt
    record.state = 'gone'
    const folder = record.folder
    delete record.folder
    if (folder) await rm(join(root, folder), { recursive: true, force: true })
  }

  /** Forget what is out of time or whose chat is at rest, and drop the asks of deleted chats. */
  async function sweepNow(): Promise<void> {
    const at = now()
    const touched = new Set<AskRecord>()
    for (const record of [...asks]) {
      const chat = deps.chatState(record.chat)
      const over = record.state === 'saved' && (record.expiresAt ?? 0) <= at
      if (record.state === 'saved' && (over || chat === 'rest' || chat === 'gone')) {
        await forget(record)
        touched.add(record)
      }
      if (chat === 'gone') {
        asks = asks.filter((each) => each !== record)
        touched.add(record)
      }
    }
    // A chat put away stops waiting on the person, and waits again once it is taken back.
    noteAllWaiting()
    if (touched.size === 0) return
    await save()
    for (const record of touched) tell(record.chat)
  }

  /** A `site` value, opened again after a restart; undefined when there is none. */
  async function open(record: AskRecord): Promise<string | undefined> {
    if (record.state !== 'saved') return undefined
    const held = values.get(memoryKey(record))
    if (held !== undefined || !record.sealed || !deps.cipher?.available()) return held
    const value = await openSecret(deps.cipher, Buffer.from(record.sealed, 'base64'))
    values.set(memoryKey(record), value)
    deps.mask.add(value)
    return value
  }

  async function load(): Promise<void> {
    asks = readRecords(await deps.storage.read())
    let changed = false
    for (const record of asks) {
      if (record.state !== 'saved') continue
      try {
        if (record.use.kind === 'site') {
          if (!record.sealed || !deps.cipher) throw new Error()
          // Not ready yet, as Electron on Linux is before the app is: it is opened when it is used.
          if (deps.cipher.available()) await open(record)
        } else {
          for (const field of record.fields)
            if (field.hidden && record.filled?.includes(field.name))
              deps.mask.add(await readFile(join(root, record.folder!, field.name), 'utf8'))
        }
      } catch {
        // In memory before a restart, sealed under another key, or a file that is gone.
        await forget(record).catch(() => undefined)
        changed = true
      }
    }
    // A folder that no ask names is left over from a stop part-way through a save.
    const known = new Set(asks.map((each) => each.folder))
    for (const folder of await readdir(root).catch(() => []))
      if (!known.has(folder)) await rm(join(root, folder), { recursive: true, force: true }).catch(() => undefined)
    if (changed) await save()
    await sweepNow()
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  /** One timer, for the saved value that runs out first; none while nothing is saved. */
  function wakeForNext(): void {
    clearTimeout(timer)
    const ends = asks.flatMap((each) => (each.state === 'saved' && each.expiresAt ? [each.expiresAt] : []))
    if (disposed || ends.length === 0) return
    timer = setTimeout(sweep, Math.max(1_000, Math.min(...ends) - now()))
    timer.unref?.()
  }

  // Everything that reads or changes an ask runs in turn, after what is kept has been read.
  let turn: Promise<unknown> = load()
    .catch(() => deps.log?.('The kept asks could not be read.'))
    .then(wakeForNext)
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = turn.then(work)
    turn = run.catch(() => undefined).then(wakeForNext)
    return run
  }
  const sweep = (): void => {
    if (!disposed) void inTurn(sweepNow).catch(() => deps.log?.('The kept secrets could not be swept.'))
  }

  /** A saved value that has run out goes when it is next looked at, not an hour later. */
  async function current(chat: AgentSecretChat, name: string): Promise<AskRecord | undefined> {
    const record = find(chat, name)
    if (record?.state === 'saved' && (record.expiresAt ?? 0) <= now()) {
      await forget(record)
      await save()
      tell(chat)
    }
    return record
  }

  function statusOf(record: AskRecord): AgentSecretStatus {
    if (record.state !== 'saved') return { state: record.state }
    const expiresAt = record.expiresAt!
    if (record.use.kind === 'site') return { state: 'saved', use: record.use, expiresAt }
    return {
      state: 'saved',
      use: { kind: 'file' },
      files: Object.fromEntries((record.filled ?? []).map((field) => [field, join(root, record.folder!, field)])),
      expiresAt,
    }
  }

  /** Hold the answer for the agent as its next message. The answer stands when that fails: the agent can look. */
  function deliver(record: AskRecord): void {
    const status = statusOf(record)
    const text =
      status.state !== 'saved'
        ? said.toldDeclined(record.title, record.name)
        : 'files' in status
          ? said.toldSavedFile(record.title, record.name, Object.entries(status.files))
          : said.toldSavedSite(record.title, record.name, status.use.sites)
    const held = deps.deliver(record.chat, text, `agent-secret:${memoryKey(record)}:${record.state}`)
    if (held.ok && held.id) record.held = { id: held.id, text }
    else if (!held.ok) deps.log?.('An answer could not be held for its agent.')
  }

  /** What the person typed, checked; a sentence for them when it cannot be used. */
  function checked(record: AskRecord, typed: Record<string, string>): Record<string, string> | string {
    const given: Record<string, string> = {}
    for (const field of record.fields) {
      // The line break that a copied value often ends in is never part of it.
      const value = (Object.hasOwn(typed, field.name) ? typed[field.name]! : '').replace(/[\r\n]+$/u, '')
      const used = record.use.kind === 'site' ? value.trim() : value
      if (!used) {
        if (field.optional) continue
        return record.fields.length === 1 ? said.empty : said.emptyField(field.label)
      }
      if (record.use.kind === 'site' && HEADER_VALUE_UNSAFE.test(used)) return said.unsendable
      given[field.name] = used
    }
    return Object.keys(given).length > 0 ? given : said.empty
  }

  async function writeFiles(given: Record<string, string>): Promise<string> {
    const folder = randomBytes(16).toString('hex')
    const path = join(root, folder)
    await mkdir(path, { recursive: true, mode: 0o700 })
    try {
      for (const [field, value] of Object.entries(given)) {
        const file = join(path, field)
        // Made the owner's alone while it is still empty.
        await writeFile(file, '', { mode: 0o600, flag: 'wx' })
        restrictToOwner(file)
        await writeFile(file, value, { mode: 0o600 })
      }
    } catch (error) {
      await rm(path, { recursive: true, force: true })
      throw error
    }
    return folder
  }

  return {
    /** Ask the person. An ask's name is used once in its chat, so that each card stays the record of one answer. */
    ask: (chat: AgentSecretChat, draft: AgentSecretDraft): Promise<{ ok: true } | AgentSecretFailure> =>
      inTurn(async () => {
        if (find(chat, draft.name)) return { ok: false, code: 'name_taken', message: said.nameTaken(draft.name) }
        const waiting = asks.filter((each) => each.state === 'waiting' && sameChat(each.chat, chat)).length
        if (waiting >= MAX_WAITING_IN_CHAT) return { ok: false, code: 'too_many_asks', message: said.tooManyWaiting }
        if (asks.length >= MAX_ASKS) {
          // Never one that is saved or waits: its value or its card would be lost.
          const ended = asks.find((each) => each.state !== 'saved' && each.state !== 'waiting')
          if (!ended) return { ok: false, code: 'too_many_asks', message: said.tooManyAsks }
          await forget(ended)
          asks = asks.filter((each) => each !== ended)
          tell(ended.chat)
        }
        asks.push({ ...draft, chat, state: 'waiting', askedAt: now() })
        await save()
        noteWaiting(chat)
        tell(chat)
        return { ok: true }
      }),

    /** What came of an ask, for its agent. */
    status: (chat: AgentSecretChat, name: string): Promise<AgentSecretStatus | null> =>
      inTurn(async () => {
        const record = await current(chat, name)
        if (!record) return null
        // The agent hears it now, so the copy held for its next message would say it twice.
        if (record.held) {
          deps.withdraw?.(record.held.id, record.held.text)
          delete record.held
          await save()
        }
        return statusOf(record)
      }),

    /** One web request with a `site` value, for the chat that asked for it. */
    async fetch(chat: AgentSecretChat, name: string, url: string, init: ModuleSecretFetchInit) {
      const request = normalizeSecretRequest(init)
      const target = secretRequestTarget(url)
      if (typeof target === 'string') return { ok: false as const, code: 'origin_not_allowed', message: target }
      const found = await inTurn(async () => {
        const record = await current(chat, name)
        if (!record) return said.noSuchAsk(name)
        if (record.use.kind !== 'site') return said.notForSites(name)
        const value = await open(record).catch(() => undefined)
        return value === undefined ? said.notSaved(name, record.state) : { value, allowedOrigins: record.use.sites }
      })
      if (typeof found === 'string') return { ok: false as const, code: 'not_set', message: found }
      return sendWithSecret(fetchImpl, { name, ...found }, target, request, SECRET_RESPONSE_LIMIT_BYTES)
    },

    /** The person's answer. The refusals are sentences for them. */
    answer: (
      chat: AgentSecretChat,
      name: string,
      typed: Record<string, string>,
      by: string | null,
    ): Promise<{ ok: true } | { ok: false; message: string }> =>
      inTurn(async () => {
        const record = find(chat, name)
        if (!record) return { ok: false, message: said.askGone }
        if (record.state !== 'waiting') return { ok: false, message: said.alreadyAnswered }
        const given = checked(record, typed)
        if (typeof given === 'string') return { ok: false, message: given }
        // Before it is kept or used anywhere, so nothing recorded from here on can hold it.
        for (const field of record.fields) if (field.hidden && given[field.name]) deps.mask.add(given[field.name]!)
        const before = { ...record }
        try {
          if (record.use.kind === 'site') {
            const value = Object.values(given)[0]!
            if (deps.cipher && !deps.cipher.keyBesideData && deps.cipher.available())
              record.sealed = (await sealSecret(deps.cipher, value)).toString('base64')
            values.set(memoryKey(record), value)
          } else record.folder = await writeFiles(given)
          Object.assign(record, {
            filled: Object.keys(given),
            state: 'saved',
            by,
            expiresAt: now() + SECRET_KEPT_MS,
          } satisfies Partial<AskRecord>)
          await save()
        } catch {
          await forget(record).catch(() => undefined)
          Object.assign(record, before)
          return { ok: false, message: said.couldNotKeep }
        }
        // First, so that the answer finds a chat that no longer waits, and goes at once.
        noteWaiting(chat)
        deliver(record)
        await save().catch(() => undefined)
        tell(chat)
        return { ok: true }
      }),

    /** The person declines an ask that waits, or forgets what they saved. */
    dismiss: (
      chat: AgentSecretChat,
      name: string,
      by: string | null,
    ): Promise<{ ok: true } | { ok: false; message: string }> =>
      inTurn(async () => {
        const record = find(chat, name)
        if (!record) return { ok: false, message: said.askGone }
        if (record.state === 'waiting') {
          record.state = 'declined'
          record.by = by
          noteWaiting(chat)
          deliver(record)
        } else if (record.state === 'saved') await forget(record)
        await save()
        tell(chat)
        return { ok: true }
      }),

    /** A client follows a chat's asks: all of them now, and again on each change. */
    follow(chat: AgentSecretChat, push: (asks: StudioSecretAsk[]) => void): () => void {
      const own = { ...chat }
      followers.set(own, push)
      void inTurn(async () => {
        if (followers.has(own)) push(ofChat(own))
      }).catch(() => undefined)
      return () => void followers.delete(own)
    },

    waitingSince,
    /** The chats that wait on the person now, once what is kept has been read. */
    waitingChats: () => turn.then(() => [...waitingChats.values()]),

    /** Chats were settled or deleted: their values go with them. */
    sweep,
    /** Everything asked so far is done; for a test and for the server's stop. */
    settled: () => turn.then(() => undefined),
    dispose(): void {
      disposed = true
      clearTimeout(timer)
      followers.clear()
    },
  }
}
