// The person's Studio chats for capability modules (SDK `getActivityService`,
// permission `conversation:read`): a summary of every chat in the open
// workspaces, the messages the person sent with the end of each reply, and the
// steps of each chat, live and from its history, with every tool call's input
// and output.
//
// Read-only. It reads the transcripts that the chat view reads, through the
// runtime's own readers, and every event is redacted the way the conversation
// service redacts what it hands modules before anything is read off it. The
// steps are grouped in module-activity-steps.ts and followed in
// module-activity-follow.ts. Chats that a module started are the person's too
// and are included; chats in a closed workspace are not reachable here.

import { conversationWorkingRoot, type AgentState } from '../../shared/agent-state'
import { cliForConversationProvider } from '../../shared/conversation-harness'
import type { ConversationThreadsResult } from '../../shared/conversation-index'
import {
  readConversationMessageOrigin,
  type ConversationEvent,
  type ConversationListSessionsInput,
  type ConversationListSessionsResult,
  type ConversationLoadEarlierInput,
  type ConversationPageResult,
  type ConversationToolDetailInput,
  type ConversationToolDetailResult,
  type ConversationTranscriptInput,
  type ConversationTranscriptResult,
} from '../../shared/conversation-runtime'
import type {
  ActivityChatRef,
  ActivityChatSummary,
  ActivityPrompt,
  ActivityStepsOptions,
  ModuleActivityErrorCode,
  ModuleActivityRegistry,
} from '../../shared/modules/activity-service'
import { replyTextAfter } from '../../../packages/conversation-protocol/src/public'
import { redactEvent } from '../companion-agent-service'
import { quotesToPlainText } from '../../shared/chat-quotes'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import { createChatFollows, type ChatFollowSource } from './chat-follows'
import { createActivityStepsStream } from './module-activity-follow'
import { activityStepsPage, createActivityStepsReader } from './module-activity-steps'
import { followCursor, isRef } from './module-conversation-service'

export type ModuleActivityWorkspace = {
  id: string
  folderPath?: string | null
  agents: Record<string, AgentState | undefined>
}

/** The slice of the conversation runtime the service reads through. */
export type ModuleActivityRuntime = {
  listThreads(input: { workspaceRoot: string; workspaceId: string }): Promise<ConversationThreadsResult>
  listSessions(input?: ConversationListSessionsInput): ConversationListSessionsResult
  readTranscript(
    input: ConversationTranscriptInput,
    options?: { all?: boolean; closeOpenTurns?: boolean },
  ): Promise<ConversationTranscriptResult>
}

export type ModuleActivityDeps = {
  /** Open workspaces with their agent records, read fresh on each call. */
  getWorkspaces: () => readonly ModuleActivityWorkspace[]
  runtime: ModuleActivityRuntime
  /** The session API that every follower of a chat reads through. */
  sessions: {
    subscribe: ChatFollowSource
    loadEarlier(input: ConversationLoadEarlierInput): Promise<ConversationPageResult>
    getToolDetail(input: ConversationToolDetailInput): Promise<ConversationToolDetailResult>
  }
  /** Hears when a workspace or an agent record changes, for a follow of a chat not known yet. */
  onWorkspacesChanged?: (listener: () => void) => () => void
}

type Failure = { ok: false; code: ModuleActivityErrorCode; message: string }

const DEFAULT_LIMIT = 200
const MAX_LIMIT = 1000
const MAX_PROMPT_CHARS = 8000
const REPLY_TAIL_CHARS = 400

type Chat = {
  workspaceId: string
  agent: AgentState
  root: string
  summary: ActivityChatSummary
}

const failure = (code: ModuleActivityErrorCode, message: string): Failure => ({ ok: false, code, message })

export function createModuleActivityRegistry(deps: ModuleActivityDeps): {
  registry: ModuleActivityRegistry
  /** End every follow. */
  dispose(): void
} {
  const follows = createChatFollows({
    follow: (input, listener) => deps.sessions.subscribe(input, listener),
    onWorkspacesChanged: deps.onWorkspacesChanged,
  })

  /** The chat of a ref in the open workspaces, and the folder that its log is under. */
  function find(ref: ActivityChatRef): { workingRoot: string | null } | null {
    const workspace = deps.getWorkspaces().find((candidate) => candidate.id === ref.workspaceId)
    const agent = workspace?.agents[ref.agentId]
    if (!workspace || agent?.runtimeKind !== 'conversation') return null
    return { workingRoot: conversationWorkingRoot(agent, workspace.folderPath) }
  }

  function keyOf(ref: unknown): { workspaceRoot: string; workspaceId: string; agentId: string } | Failure {
    if (!isRef(ref)) return failure('invalid_input', copy.main.moduleHost.moduleActivity.aChatRefNamesIts)
    const { workspaceId, agentId } = ref
    const chat = find(ref)
    if (!chat) return failure('not_found', copy.main.moduleHost.moduleActivity.noChatInWorkspace(agentId, workspaceId))
    if (!chat.workingRoot)
      return failure(
        'unavailable',
        copy.main.moduleHost.moduleConversationService.workspaceHasNoProjectFolder(workspaceId),
      )
    return { workspaceRoot: chat.workingRoot, workspaceId, agentId }
  }

  function liveStatus(workspaceId: string, agentId: string): { status: ActivityChatSummary['status']; model?: string } {
    const listed = deps.runtime.listSessions({ workspaceId, agentId })
    if (!listed.ok) return { status: 'absent' }
    const live = listed.sessions
      .filter((session) => session.status !== 'stopped')
      .sort((a, b) => b.createdAt - a.createdAt)[0]
    return live ? { status: live.status, model: live.modelId } : { status: 'absent' }
  }

  // Every chat with a transcript, read through the runtime's thread index (a
  // cache it keeps per workspace folder, re-reading only transcripts that
  // changed), joined with the chat's record and its live session.
  async function chats(workspaceId?: string): Promise<Chat[]> {
    const found: Chat[] = []
    for (const workspace of deps.getWorkspaces()) {
      if (workspaceId !== undefined && workspace.id !== workspaceId) continue
      const byRoot = new Map<string, AgentState[]>()
      for (const agent of Object.values(workspace.agents)) {
        if (!agent || agent.runtimeKind !== 'conversation') continue
        const root = conversationWorkingRoot(agent, workspace.folderPath)
        if (!root) continue
        byRoot.set(root, [...(byRoot.get(root) ?? []), agent])
      }
      for (const [root, agents] of byRoot) {
        const listed = await deps.runtime.listThreads({ workspaceRoot: root, workspaceId: workspace.id })
        if (!listed.ok) continue
        const threads = new Map(listed.threads.map((thread) => [thread.agentId, thread]))
        for (const agent of agents) {
          const thread = threads.get(agent.id)
          if (!thread) continue
          const live = liveStatus(workspace.id, agent.id)
          const providerId = agent.conversation?.providerId ?? thread.providerId
          found.push({
            workspaceId: workspace.id,
            agent,
            root,
            summary: {
              workspaceId: workspace.id,
              agentId: agent.id,
              title: thread.title || agent.name,
              cli: cliForConversationProvider(providerId) ?? providerId,
              providerId,
              model: live.model ?? agent.conversation?.modelId ?? thread.model,
              createdAt: thread.createdAt,
              updatedAt: thread.updatedAt,
              turnCount: thread.turnCount,
              status: live.status,
            },
          })
        }
      }
    }
    return found
  }

  const registry: ModuleActivityRegistry = {
    async listChats(_moduleId, input) {
      const invalid = invalidWindow(input?.from, input?.to, false) ?? invalidWorkspace(input?.workspaceId)
      if (invalid) return failure('invalid_input', invalid)
      try {
        const listed = (await chats(input?.workspaceId))
          .map((chat) => chat.summary)
          .filter(
            (chat) =>
              (input?.from === undefined || chat.updatedAt >= input.from) &&
              (input?.to === undefined || chat.createdAt < input.to),
          )
          .sort((a, b) => b.updatedAt - a.updatedAt)
        return { ok: true, chats: listed }
      } catch (error) {
        return failure('unavailable', errorMessage(error))
      }
    },

    async prompts(_moduleId, input) {
      const invalid =
        invalidWindow(input?.from, input?.to, true) ??
        invalidWorkspace(input?.workspaceId) ??
        invalidLimit(input?.limit)
      if (invalid) return failure('invalid_input', invalid)
      const limit = input.limit ?? DEFAULT_LIMIT
      try {
        const prompts: ActivityPrompt[] = []
        for (const chat of await chats(input.workspaceId)) {
          // A chat idle before the window, or started after it, has nothing in it.
          if (chat.summary.updatedAt < input.from || chat.summary.createdAt >= input.to) continue
          const transcript = await deps.runtime.readTranscript(
            { workspaceRoot: chat.root, workspaceId: chat.workspaceId, agentId: chat.agent.id },
            { all: true, closeOpenTurns: false },
          )
          if (!transcript.ok) continue
          prompts.push(...promptsOf(transcript.events.map(redactEvent), chat, input.from, input.to))
        }
        prompts.sort((a, b) => a.at - b.at)
        const truncated = prompts.length > limit
        return { ok: true, prompts: truncated ? prompts.slice(-limit) : prompts, truncated }
      } catch (error) {
        return failure('unavailable', errorMessage(error))
      }
    },

    async steps(_moduleId, ref, options) {
      const invalid = invalidPage(options)
      if (invalid) return failure('invalid_input', invalid)
      const key = keyOf(ref)
      if ('ok' in key) return key
      try {
        const read = await deps.sessions.loadEarlier({
          key,
          // Past the end of any log: the newest page.
          beforeCursor: options?.before ?? Number.MAX_SAFE_INTEGER,
          ...(options?.turnLimit === undefined ? {} : { turnLimit: options.turnLimit }),
        })
        if (!read.ok) return failure('unavailable', read.message)
        const events = read.page.events.map(redactEvent)
        return { ok: true, page: activityStepsPage(createActivityStepsReader(), { ...read.page, events }) }
      } catch (error) {
        return failure('unavailable', errorMessage(error))
      }
    },

    followSteps(_moduleId, ref, options, onFrame) {
      if (!isRef(ref)) throw new Error(copy.main.moduleHost.moduleActivity.aChatRefNamesIts)
      const cursor = followCursor(options)
      if (typeof cursor === 'string') throw new Error(cursor)
      const chat = { workspaceId: ref.workspaceId, agentId: ref.agentId }
      const stream = createActivityStepsStream(cursor, onFrame)
      const end = follows.open({
        ref: chat,
        // Joined without the caller's cursor, which the stream answers itself.
        cursor: cursor.turnLimit === undefined ? {} : { turnLimit: cursor.turnLimit },
        find: () => find(chat),
        gone: copy.main.moduleHost.moduleActivity.thisChatIsNoLonger,
        deliver: stream.receive,
      })
      return () => {
        end()
        stream.close()
      }
    },

    async stepDetail(_moduleId, ref, callId) {
      if (typeof callId !== 'string' || !callId.trim())
        return failure('invalid_input', copy.main.moduleHost.moduleActivity.callIdIsRequired)
      const key = keyOf(ref)
      if ('ok' in key) return key
      try {
        const read = await deps.sessions.getToolDetail({ ...key, toolUseId: callId })
        if (!read.ok)
          return read.code === 'not_found'
            ? failure('not_found', copy.main.moduleHost.moduleActivity.noDetailOfCall(callId))
            : failure(read.code, read.message)
        const { input, output, status, exitCode, mime, clipped } = read.detail
        return {
          ok: true,
          detail: {
            input,
            output,
            status,
            ...(exitCode === undefined ? {} : { exitCode }),
            ...(mime === undefined ? {} : { mime }),
            cut: clipped,
          },
        }
      } catch (error) {
        return failure('unavailable', errorMessage(error))
      }
    },
  }
  return { registry, dispose: () => follows.dispose() }
}

/**
 * The person's messages in [from, to), each with the tail of the agent's reply
 * text in the same turn: the turn's final text when the runtime recorded it on
 * `turn_completed`, else its text deltas joined. A message the app sent on the
 * person's behalf (a notice, a resume) carries an origin and is not theirs.
 */
export function promptsOf(
  events: readonly ConversationEvent[],
  chat: Pick<Chat, 'workspaceId'> & { agent: Pick<AgentState, 'id'> },
  from: number,
  to: number,
): ActivityPrompt[] {
  type Open = { prompt: ActivityPrompt; turnId: string | null; reply: string; final: string | null }
  const found: Open[] = []
  let current: Open | null = null
  for (const event of events) {
    const payload = event.payload ?? {}
    const turnId = typeof payload.turnId === 'string' ? payload.turnId : null
    if (event.type === 'user_message') {
      if (readConversationMessageOrigin(payload.origin)) continue
      // An extension reads the person's words: a quote as its passage and comment.
      const text = typeof payload.text === 'string' ? quotesToPlainText(payload.text).trim() : ''
      current = null
      if (!text || event.createdAt < from || event.createdAt >= to) continue
      current = {
        prompt: {
          at: event.createdAt,
          workspaceId: chat.workspaceId,
          agentId: chat.agent.id,
          text: text.length > MAX_PROMPT_CHARS ? `${text.slice(0, MAX_PROMPT_CHARS - 1)}…` : text,
        },
        turnId,
        reply: '',
        final: null,
      }
      found.push(current)
      continue
    }
    if (!current || (current.turnId && turnId && turnId !== current.turnId)) continue
    if (event.type === 'content_delta' && typeof payload.text === 'string') {
      // Only the tail is kept, so a long reply costs no more than a short one.
      current.reply = replyTextAfter(current.reply, payload).slice(-REPLY_TAIL_CHARS * 4)
    } else if (event.type === 'turn_completed' && typeof payload.text === 'string' && payload.text.trim()) {
      current.final = payload.text
    }
  }
  return found.map(({ prompt, reply, final }) => {
    const tail = tailOf(final ?? reply)
    return tail ? { ...prompt, replyTail: tail } : prompt
  })
}

function tailOf(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= REPLY_TAIL_CHARS) return trimmed
  return `…${trimmed.slice(-(REPLY_TAIL_CHARS - 1)).trimStart()}`
}

function invalidWindow(from: unknown, to: unknown, required: boolean): string | null {
  for (const [name, value] of [
    ['from', from],
    ['to', to],
  ] as const) {
    if (value === undefined && !required) continue
    if (typeof value !== 'number' || !Number.isFinite(value))
      return copy.main.moduleHost.moduleActivity.mustBeATimeIn(name)
  }
  if (typeof from === 'number' && typeof to === 'number' && to <= from)
    return copy.main.moduleHost.moduleActivity.toMustBeAfterFrom
  return null
}

function invalidWorkspace(workspaceId: unknown): string | null {
  if (workspaceId === undefined) return null
  return typeof workspaceId === 'string' && workspaceId.trim()
    ? null
    : copy.main.moduleHost.moduleActivity.workspaceIdMustBeAWorkspace
}

function invalidLimit(limit: unknown): string | null {
  if (limit === undefined) return null
  return typeof limit === 'number' && Number.isInteger(limit) && limit > 0 && limit <= MAX_LIMIT
    ? null
    : copy.main.moduleHost.moduleActivity.limitMustBeAWhole(MAX_LIMIT)
}

function invalidPage(options: unknown): string | null {
  const cursor = followCursor(options as ActivityStepsOptions | undefined)
  if (typeof cursor === 'string') return cursor
  const before = (options as ActivityStepsOptions | undefined)?.before
  return before === undefined || (Number.isSafeInteger(before) && before > 0)
    ? null
    : copy.main.moduleHost.moduleActivity.beforeMustBeA
}
