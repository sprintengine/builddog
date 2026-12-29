import { randomUUID } from 'node:crypto'

import {
  toolError,
  toolSuccess,
  type McpConnectionContext,
  type McpToolRegistration,
} from '../../shared/modules/mcp-tools'
import type {
  ConversationEvent,
  ConversationKey,
  ConversationPermissionPreset,
  ConversationSessionSummary,
} from '../../shared/conversation-runtime'
import {
  conversationSummaryPhase,
  conversationPhaseWorking,
  type ConversationPhase,
} from '../../shared/conversation/phase'
import type { ConversationCommand } from '../../../packages/conversation-protocol/src/public'
import type { ConversationGatewayCommandResult } from '../../server/core/conversation-host'
import { parseChatLink } from '../../../packages/studio-protocol/src/chat-link'
import { parseChatAddress } from '../../../packages/studio-protocol/src/environment'
import { dogBotOf, launchPermissionCeiling, type AgentPermissionResolver } from './launch-permission-cap'
import { beginGatewayWait } from '../../server/tools/client-tool-gateway'
import { isMostPermissiveCliPermissionPreset } from '../../shared/cli-permission-preset'
import { copy } from '../../shared/copy'
import type { ConversationImageAttachment } from '../../../packages/conversation-timeline/src/attachments'
import { readImages } from './conversation-images'
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_TURN } from '../../shared/conversation-attachments'

// One chat's agent driving another chat on this machine: sending it a message,
// reading what was said in it, waiting on it, and stopping it. The person does
// the same by hand, moving between chats; an agent orchestrating several
// pieces of work needs it without a person in between.
//
// A chat is named by its address or its link, wherever it is: this Studio's
// own, or one on an SSH machine, a WSL distribution or a paired desktop this
// computer reaches, asked of that environment's Studio (`find`); or, on this
// machine, by its workspace id. A paired desktop is asked over this
// computer's pairing with it, so it holds each call to what it granted this
// computer (`src/server/core/environment-chat-calls.ts`).
//
// A send goes through the chat's normal send path, the one a paired device's
// send takes (src/server/core/conversation-host.ts): it resumes a chat at rest, holds
// a queued message here until the chat's turn ends (so it outlives a restart,
// as a paired machine's queued message does), and takes a steer into the
// running turn where the chat's CLI can, holding it for the turn's end where
// it cannot. A read is the chat as Export chat writes it, the words alone,
// a few turns at a time and inside a size budget, since it lands in the
// caller's context.
//
// An agent may only drive a chat that runs no looser than it does itself
// (owner ruling 2026-09-29, launch-permission-cap.ts): otherwise an agent on
// `manual` could hand any prompt to a chat on `bypass`, which is the same
// escape the cap closes for a launch. Reading and waiting drive nothing, and
// stopping a turn gives the caller nothing it did not have, so only a send is
// held to it. None of these is served to a paired device, which follows and
// drives this machine's chats on the Studio protocol.

/** As much as one message an agent sends may hold; a paired device's send holds no more. */
export const CHAT_SEND_MAX_CHARS = 100_000
/** Turns a read returns by default, and at most. */
export const CHAT_READ_DEFAULT_TURNS = 3
export const CHAT_READ_MAX_TURNS = 20
/** Characters a read returns by default, and at most: it lands in the caller's context. */
export const CHAT_READ_DEFAULT_CHARS = 20_000
export const CHAT_READ_MAX_CHARS = 100_000
/** How long a wait waits by default, and at most. An MCP client may give up on a call before the longest. */
export const CHAT_WAIT_DEFAULT_MS = 45_000
export const CHAT_WAIT_MAX_MS = 600_000
const CHAT_WAIT_POLL_MS = 500
/** How much of the chat's last reply a wait's answer quotes. */
const REPLY_TAIL_CHARS = 2_000

const ID = /^[\w.:-]{1,200}$/
const WAIT_CONDITIONS = ['idle', 'needs_input', 'finished'] as const
type WaitCondition = (typeof WAIT_CONDITIONS)[number]

/**
 * A chat a tool names: the environment that holds it (null for this Studio's
 * own) and its id there, the one its address and its link carry.
 */
export type ChatRef = { environmentId: string | null; chatId: string }

/** A chat, found on the environment that holds it. */
export type FoundChat = {
  /** The route of the environment that holds it, or null for this Studio's own. */
  route: string | null
  workspaceId: string
  /** Its chat agents. */
  agents: string[]
  /**
   * Those of them that are not sub-agents, where the two differ: a chat that
   * is named with no agent is its own agent's, however many it has sent off.
   */
  ownAgents?: string[]
  /** Its name, as its row shows it. */
  title: string | null
  /** One agent's folder-qualified key there, or null when the chat has no folder. */
  keyOf(agentId: string): ConversationKey | null
}

/** One agent's conversation, where it lives: every call on it goes to that environment. */
export type ChatTarget = { route: string | null; key: ConversationKey }

/** What the tools need of the chats this machine holds or reaches. */
export type ConversationChatControl = {
  /**
   * The chat a ref names, asked of the environment that holds it: this
   * Studio's own, or another this computer reaches. Refused in words for one
   * not there, or on an environment it cannot reach.
   */
  find(
    chat: ChatRef,
    options?: {
      /**
       * The call has to reach the chat (a send, a read): a chat's container
       * that rests is started first. Without it, such a chat is found from
       * its last-known row, and its session reads as at rest.
       */
      wake?: boolean
      /** Who asks: an agent whose chat another device started is not carried to a paired desktop. */
      caller?: McpConnectionContext
    },
  ): Promise<{ ok: true; chat: FoundChat } | { ok: false; code: string; message: string }>
  /** The name of a chat this Studio holds, as its sidebar row shows it: the caller's own. */
  chatTitle(workspaceId: string): string | undefined
  /** The chat's live (or resting) session, if it has one, asked of the environment that holds it. */
  session(target: ChatTarget): ConversationSessionSummary | undefined | Promise<ConversationSessionSummary | undefined>
  /**
   * Carry out one command as a paired device's would be: resuming, holding,
   * steering. `limit` is the caller's ceiling: the Studio that holds the chat
   * refuses a command that drives one running looser (`ceiling_exceeded`),
   * as the command runs, and one too old to hold a call to it is never sent
   * it.
   */
  command(
    target: ChatTarget,
    clientId: string,
    commandId: string,
    command: ConversationCommand,
    limit?: ConversationPermissionPreset,
    /** Beside `limit`: a chat on `none` is refused too (`isBeyondLimit`). */
    strictLimit?: true,
  ): Promise<ConversationGatewayCommandResult>
  /**
   * Pictures put where the chat lives for its next send, as a person's are:
   * the ids of the uploads that hold them there, which a `send` names as
   * `uploadIds` under the same `clientId`. Absent where this process takes
   * no pictures.
   */
  stageImages?(
    target: ChatTarget,
    clientId: string,
    images: ConversationImageAttachment[],
  ): Promise<{ ok: true; uploadIds: string[] } | { ok: false; code: string; message: string }>
  /** The newest `turns` turns, or the ones that end just before `before`. */
  readPage(
    target: ChatTarget,
    page: { before?: number; turns: number },
  ): Promise<
    { ok: true; events: ConversationEvent[]; hasMore: boolean; before: number | null } | { ok: false; message: string }
  >
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export type ConversationChatToolsDeps = {
  /** The calling agent's own preset, which a chat it drives may not exceed. */
  resolveAgentPermissionPreset: AgentPermissionResolver
  /** Absent where this process has no chats to drive. */
  chats?: ConversationChatControl
  /**
   * Extensions' `agent.prompt.before` hooks on a message one agent sends
   * another chat, run as the caller: the message to send, or a refusal naming
   * the extension; null at once when no extension hooks the point.
   */
  promptHook?: (input: {
    workspaceId: string
    agentId: string
    message: string
    context: McpConnectionContext | undefined
  }) => Promise<{ ok: true; message: string } | { ok: false; message: string }> | null
}

type Target = ChatTarget & { workspaceId: string; agentId: string; title: string | null }

/** The `chat` and `workspaceId` members every tool that names one chat takes (`chatRefOf` reads them). */
export function chatRefSchema(): Record<string, unknown> {
  return {
    chat: {
      type: 'string',
      description:
        "The chat's address, `<environmentId>:<chatId>`, or its link, `builddog://chat/<environmentId>/<chatId>` " +
        '(what dragging a chat into the composer writes). It may be on this machine or on another machine that ' +
        'this computer reaches: a paired desktop, an SSH machine or a WSL distribution. machine.list gives the ' +
        'address of every chat on those machines. Give this or `workspaceId`.',
    },
    workspaceId: {
      type: 'string',
      description: 'A chat on this machine, by its workspace id from workspace.list. Give this or `chat`.',
    },
  }
}

/** The schema of the `images` member that both tools take. */
export function imagesSchema(): Record<string, unknown> {
  return {
    type: 'array',
    maxItems: MAX_ATTACHMENTS_PER_TURN,
    items: { type: 'string' },
    description:
      'Pictures sent with the message: absolute paths of PNG, JPEG, WebP or GIF files on this machine, each at ' +
      `most ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB, and at most ${MAX_ATTACHMENTS_PER_TURN} of them. They reach ` +
      'the chat wherever it runs. A chat whose agent cannot see pictures refuses them.',
  }
}

function targetSchema(): Record<string, unknown> {
  return {
    ...chatRefSchema(),
    agentId: {
      type: 'string',
      description: "Which of the chat's agents; may be left out when it has only one, or when a link names one.",
    },
  }
}

/** The chat the arguments name, by `chat` (an address or a link) or by `workspaceId` (one on this machine). */
export function chatRefOf(
  args: Record<string, unknown>,
): { ok: true; ref: ChatRef; agentId: string | null } | { ok: false; code: string; message: string } {
  const invalid = (message: string) => ({ ok: false as const, code: 'invalid_arguments', message })
  if (args.chat !== undefined && args.workspaceId !== undefined)
    return invalid(copy.server.conversationChatTools.nameTheChatByChat)
  if (args.chat !== undefined) {
    const chat = typeof args.chat === 'string' ? args.chat.trim() : ''
    const link = parseChatLink(chat)
    if (link)
      return { ok: true, ref: { environmentId: link.environmentId, chatId: link.chatId }, agentId: link.agentId }
    const address = parseChatAddress(chat)
    if (address) return { ok: true, ref: address, agentId: null }
    return invalid(copy.server.conversationChatTools.chatMustBeAChats)
  }
  const workspaceId = typeof args.workspaceId === 'string' ? args.workspaceId.trim() : ''
  if (!ID.test(workspaceId)) return invalid(copy.server.conversationChatTools.chatOrWorkspaceIdIsRequired)
  return { ok: true, ref: { environmentId: null, chatId: workspaceId }, agentId: null }
}

async function resolveTarget(
  chats: ConversationChatControl,
  args: Record<string, unknown>,
  options: { wake?: boolean; caller?: McpConnectionContext | undefined } = {},
): Promise<{ ok: true; target: Target } | { ok: false; code: string; message: string }> {
  const named = chatRefOf(args)
  if (!named.ok) return named
  if (args.agentId !== undefined && (typeof args.agentId !== 'string' || !ID.test(args.agentId.trim())))
    return { ok: false, code: 'invalid_arguments', message: copy.server.conversationChatTools.agentIdMustBeAnAgent }
  const found = await chats.find(named.ref, options)
  if (!found.ok) return found
  const { chat } = found
  const { workspaceId, agents, ownAgents = agents } = chat
  let agentId = typeof args.agentId === 'string' ? args.agentId.trim() : (named.agentId ?? undefined)
  if (agentId === undefined) {
    if (ownAgents.length === 0)
      return {
        ok: false,
        code: 'unknown_agent',
        message: copy.server.conversationChatTools.chatHasNoChatAgent(workspaceId),
      }
    if (ownAgents.length > 1)
      return {
        ok: false,
        code: 'ambiguous',
        message: copy.server.conversationChatTools.chatHasChatAgentsName(
          workspaceId,
          ownAgents.length,
          ownAgents.join(', '),
        ),
      }
    agentId = ownAgents[0]!
  } else if (!agents.includes(agentId)) {
    return {
      ok: false,
      code: 'unknown_agent',
      message: copy.server.conversationChatTools.chatHasNoChatAgentNamed(workspaceId, agentId),
    }
  }
  const key = chat.keyOf(agentId)
  if (!key) return { ok: false, code: 'unavailable', message: copy.server.conversationChatTools.theChatHasNoFolder }
  return { ok: true, target: { route: chat.route, key, workspaceId, agentId, title: chat.title } }
}

/** Whether the call comes from the agent of the chat it names: it cannot wait on or message its own turn. */
function isCallersOwnChat(context: McpConnectionContext | undefined, target: Target): boolean {
  const metadata = context?.metadata
  return (
    metadata?.kind === 'studio-agent' &&
    metadata.agentId === target.agentId &&
    metadata.workspaceId === target.workspaceId &&
    target.route === null
  )
}

/** Who a command is carried out for, so its receipts are kept apart from a paired device's. */
function clientIdOf(context: McpConnectionContext | undefined): string {
  const metadata = context?.metadata
  return metadata?.kind === 'studio-agent' && metadata.agentId
    ? `studio-agent:${metadata.workspaceId ?? ''}:${metadata.agentId}`
    : 'studio-local-gateway'
}

/** A chat's state, as the tools answer with it. */
export function chatStateOf(summary: ConversationSessionSummary | undefined): {
  phase: ConversationPhase | 'at_rest'
  working: boolean
  needsInput: boolean
  lastTurnEndedAt: number | null
} {
  if (!summary || summary.status === 'stopped')
    return { phase: 'at_rest', working: false, needsInput: false, lastTurnEndedAt: summary?.lastTurnEndedAt ?? null }
  const phase = conversationSummaryPhase(summary)
  return {
    phase,
    working: conversationPhaseWorking(phase),
    needsInput: phase === 'waiting_for_approval' || phase === 'waiting_for_input',
    lastTurnEndedAt: summary.lastTurnEndedAt ?? null,
  }
}

function waitReached(
  conditions: readonly WaitCondition[],
  state: ReturnType<typeof chatStateOf>,
  since: number,
): WaitCondition | null {
  for (const condition of conditions) {
    if (condition === 'needs_input' && state.needsInput) return condition
    if (condition === 'idle' && !state.working && !state.needsInput) return condition
    if (
      condition === 'finished' &&
      !state.working &&
      !state.needsInput &&
      state.lastTurnEndedAt !== null &&
      state.lastTurnEndedAt >= since
    )
      return condition
  }
  return null
}

/** The end of a text, at most `chars` long, cut at a line where one is near. */
function tailOf(text: string, chars: number): string {
  if (text.length <= chars) return text
  const cut = text.slice(text.length - chars)
  const newline = cut.indexOf('\n')
  return newline >= 0 && newline < chars / 4 ? cut.slice(newline + 1) : cut
}

function boundedInteger(value: unknown, fallback: number, min: number, max: number): number | null {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) return null
  return value
}

export function createConversationChatTools(deps: ConversationChatToolsDeps): McpToolRegistration[] {
  const unavailable = () => toolError('unavailable', copy.server.conversationChatTools.thisProcessHasNoChats)
  return [
    {
      name: 'conversation.send',
      description:
        "Send a message to another chat, on this machine or one it reaches, as if it were typed into that chat's composer. " +
        '`mode` "queue" (the default) sends it now when the chat is not in a turn, and otherwise holds it here ' +
        'and sends it the moment the turn ends (kept across a restart). "steer" delivers it into the running ' +
        "turn where the chat's CLI takes a message mid-turn, and is queued otherwise. `images` sends pictures with " +
        'the message, by their paths on this machine. A chat at rest is resumed ' +
        'for it, and a chat whose container rests has its container started first. Called by an agent of this app, the message is headed with which chat it came from, and the ' +
        "chat may run no looser than the caller's own permission preset: one that does is refused with " +
        '"permission_escalation". Answers `queued` (held for the turn\'s end) and `sentAt`, which ' +
        'conversation.wait takes as `since`. An agent cannot send to its own chat.',
      inputSchema: {
        type: 'object',
        properties: {
          ...targetSchema(),
          message: { type: 'string', description: `The message, at most ${CHAT_SEND_MAX_CHARS} characters.` },
          mode: { type: 'string', enum: ['queue', 'steer'], description: 'How a message to a chat mid-turn goes.' },
          images: imagesSchema(),
        },
        required: ['message'],
        additionalProperties: false,
      },
      handler: async (args, context) => {
        const chats = deps.chats
        if (!chats) return unavailable()
        if (typeof args.message !== 'string' || !args.message.trim() || args.message.length > CHAT_SEND_MAX_CHARS)
          return toolError('invalid_arguments', copy.server.conversationChatTools.messageMustBe1To(CHAT_SEND_MAX_CHARS))
        if (args.mode !== undefined && args.mode !== 'queue' && args.mode !== 'steer')
          return toolError('invalid_arguments', copy.server.conversationChatTools.modeMustBeQueueOr)
        const read = args.images === undefined ? null : await readImages(args.images)
        if (read && !read.ok) return toolError('invalid_arguments', read.message)
        const images = read?.ok ? read.images : []
        if (images.length && !chats.stageImages) return unavailable()
        const resolved = await resolveTarget(chats, args, { wake: true, caller: context })
        if (!resolved.ok) return toolError(resolved.code, resolved.message)
        const { target } = resolved
        if (isCallersOwnChat(context, target))
          return toolError('own_chat', copy.server.conversationChatTools.thisIsYourOwnChat)
        // Held there, where the chat is, as the message goes: read here first,
        // a preset raised in between would pass.
        const ceiling = launchPermissionCeiling(context, deps.resolveAgentPermissionPreset)
        const limit = ceiling && !isMostPermissiveCliPermissionPreset(ceiling) ? ceiling : undefined
        let message = headedMessage(chats, context, args.message)
        const hooked = deps.promptHook?.({
          workspaceId: target.workspaceId,
          agentId: target.agentId,
          message,
          context,
        })
        if (hooked) {
          const decided = await hooked
          if (!decided.ok) return toolError('refused_by_extension', decided.message)
          message = decided.message
        }
        const working = chatStateOf(await chats.session(target))
        const steer = args.mode === 'steer'
        const sentAt = (chats.now ?? Date.now)()
        const clientId = clientIdOf(context)
        // The pictures are put there afresh for each try, since a send that
        // the chat refuses may have spent them.
        const send = async (hold: boolean): Promise<ConversationGatewayCommandResult> => {
          const staged = images.length ? await chats.stageImages!(target, clientId, images) : null
          if (staged && !staged.ok)
            return { ok: false, code: staged.code as ConversationGatewayCommandResult['code'], message: staged.message }
          return chats.command(
            target,
            clientId,
            randomUUID(),
            {
              kind: 'send',
              message,
              ...(staged?.ok ? { uploadIds: staged.uploadIds } : {}),
              ...(steer ? { steer: true as const } : hold ? { queue: true as const } : {}),
            },
            limit,
            // A chat left to its CLI's own configuration may have full access.
            limit && dogBotOf(context) ? true : undefined,
          )
        }
        // A chat free now takes the message at once, as the agent's own (the
        // held queue sends what it holds as the person's words). One in a turn
        // holds it for the turn's end; so does one whose turn began between
        // the look and the send, which refuses it `busy`.
        let queued = !steer && (working.working || working.needsInput)
        let result = await send(queued)
        if (!result.ok && result.code === 'busy' && !steer && !queued) {
          queued = true
          result = await send(true)
        }
        // The chat runs looser than this agent: refused as a launch above it is.
        if (!result.ok && result.code === 'ceiling_exceeded' && ceiling)
          return toolError(
            'permission_escalation',
            copy.server.conversationChatTools.agentMayNotDriveLooserChat(ceiling, result.message ?? ''),
          )
        if (!result.ok)
          return toolError(
            result.code ?? 'refused',
            result.message ?? copy.server.conversationChatTools.theChatDidNotTake,
          )
        // A steer whose CLI could not take it mid-turn is held, and the host says so.
        if (steer && result.notice) queued = true
        return toolSuccess({
          ok: true,
          workspaceId: target.workspaceId,
          agentId: target.agentId,
          mode: steer ? 'steer' : 'queue',
          queued,
          sentAt,
          ...(result.notice ? { notice: result.notice } : {}),
        })
      },
    },
    {
      name: 'conversation.read',
      description:
        "Read what was said in a chat, on this machine or one it reaches: the person's messages and the agent's replies as Export " +
        'chat writes them (no tool calls or their output), oldest first, each with `from` ("person" or ' +
        '"agent") and `at`. The newest `turns` turns by default; pass the answer\'s `before` back to page to ' +
        'earlier ones while `hasMore` is true. Inside `maxChars`, the newest messages are kept whole, one that ' +
        'does not fit is cut to its end (`cut`), and older ones are counted in `omitted`; ask for fewer turns ' +
        'to see them. `state` says whether the chat is working or waiting on a person. A chat link in a message ' +
        '(`builddog://chat/<environmentId>/<id>`, what dragging a chat into the composer writes) is passed ' +
        'as `chat` as it is. A chat whose container rests has its container started for the read; nothing ' +
        'else changes.',
      inputSchema: {
        type: 'object',
        properties: {
          ...targetSchema(),
          turns: {
            type: 'integer',
            minimum: 1,
            maximum: CHAT_READ_MAX_TURNS,
            description: `How many turns, ${CHAT_READ_DEFAULT_TURNS} by default.`,
          },
          before: { type: 'integer', minimum: 0, description: 'A previous answer\'s "before", to read earlier turns.' },
          maxChars: {
            type: 'integer',
            minimum: 500,
            maximum: CHAT_READ_MAX_CHARS,
            description: `How much text at most, ${CHAT_READ_DEFAULT_CHARS} by default.`,
          },
        },
        additionalProperties: false,
      },
      handler: async (args, context) => {
        const chats = deps.chats
        if (!chats) return unavailable()
        const turns = boundedInteger(args.turns, CHAT_READ_DEFAULT_TURNS, 1, CHAT_READ_MAX_TURNS)
        const maxChars = boundedInteger(args.maxChars, CHAT_READ_DEFAULT_CHARS, 500, CHAT_READ_MAX_CHARS)
        const before = boundedInteger(args.before, -1, 0, Number.MAX_SAFE_INTEGER)
        if (turns === null)
          return toolError('invalid_arguments', copy.server.conversationChatTools.turnsMustBe1To(CHAT_READ_MAX_TURNS))
        if (maxChars === null)
          return toolError(
            'invalid_arguments',
            copy.server.conversationChatTools.maxCharsMustBe500To(CHAT_READ_MAX_CHARS),
          )
        if (before === null)
          return toolError('invalid_arguments', copy.server.conversationChatTools.beforeMustBeACursor)
        const resolved = await resolveTarget(chats, args, { wake: true, caller: context })
        if (!resolved.ok) return toolError(resolved.code, resolved.message)
        const { target } = resolved
        const page = await chats.readPage(target, { turns, ...(before >= 0 ? { before } : {}) })
        if (!page.ok) return toolError('unavailable', page.message)
        // Loaded with the read: the export's Markdown parser is not part of
        // every process that serves these tools (the server bundle's start).
        const { chatMessagesOf } = await import('./conversation-chat-read')
        const { messages, omitted } = chatMessagesOf(page.events, maxChars)
        return toolSuccess({
          ok: true,
          workspaceId: target.workspaceId,
          agentId: target.agentId,
          title: target.title,
          state: chatStateOf(await chats.session(target)),
          messages,
          omitted,
          hasMore: page.hasMore,
          before: page.hasMore ? page.before : null,
        })
      },
    },
    {
      name: 'conversation.wait',
      description:
        'Wait on a chat, on this machine or one it reaches, until it reaches one of `until`: "idle" (not in a turn: it finished, ' +
        'failed or is at rest), "needs_input" (stopped on an approval or a question for the person), or ' +
        '"finished" (a turn ended at or after `since`, the `sentAt` conversation.send answered; the call\'s ' +
        'own start when omitted). Defaults to ["idle", "needs_input"]. Answers at once when the chat is ' +
        `already there, or after \`timeoutMs\` (${CHAT_WAIT_DEFAULT_MS} by default, at most ${CHAT_WAIT_MAX_MS}) ` +
        "with `reached: null`. The answer carries the chat's `state` and the end of its last reply. A client " +
        'may give up on a long call first: wait again rather than asking for the longest. An agent cannot wait on ' +
        'its own chat.',
      inputSchema: {
        type: 'object',
        properties: {
          ...targetSchema(),
          until: {
            type: 'array',
            items: { type: 'string', enum: [...WAIT_CONDITIONS] },
            description: 'What to wait for; the first reached answers.',
          },
          since: { type: 'integer', minimum: 0, description: 'For "finished": epoch ms a turn must end at or after.' },
          timeoutMs: { type: 'integer', minimum: 0, maximum: CHAT_WAIT_MAX_MS },
        },
        additionalProperties: false,
      },
      handler: async (args, context) => {
        const chats = deps.chats
        if (!chats) return unavailable()
        const until =
          args.until === undefined
            ? (['idle', 'needs_input'] as WaitCondition[])
            : Array.isArray(args.until) &&
                args.until.length > 0 &&
                args.until.every((item) => WAIT_CONDITIONS.includes(item as WaitCondition))
              ? (args.until as WaitCondition[])
              : null
        if (!until)
          return toolError(
            'invalid_arguments',
            copy.server.conversationChatTools.untilMustListSomeOf(WAIT_CONDITIONS.join(', ')),
          )
        const timeoutMs = boundedInteger(args.timeoutMs, CHAT_WAIT_DEFAULT_MS, 0, CHAT_WAIT_MAX_MS)
        if (timeoutMs === null)
          return toolError('invalid_arguments', copy.server.conversationChatTools.timeoutMsMustBe0To(CHAT_WAIT_MAX_MS))
        const now = chats.now ?? Date.now
        const sleep = chats.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
        const started = now()
        const { waitMs, signal } = beginGatewayWait(timeoutMs)
        const since = boundedInteger(args.since, started, 0, Number.MAX_SAFE_INTEGER)
        if (since === null)
          return toolError('invalid_arguments', copy.server.conversationChatTools.sinceMustBeEpochMilliseconds)
        const resolved = await resolveTarget(chats, args, { caller: context })
        if (!resolved.ok) return toolError(resolved.code, resolved.message)
        const { target } = resolved
        if (isCallersOwnChat(context, target))
          return toolError('own_chat', copy.server.conversationChatTools.thisIsYourOwnChat2)
        for (;;) {
          const summary = await chats.session(target)
          const state = chatStateOf(summary)
          const reached = waitReached(until, state, since)
          const elapsed = now() - started
          if (reached || elapsed >= waitMs || signal?.aborted)
            return toolSuccess({
              ok: true,
              workspaceId: target.workspaceId,
              agentId: target.agentId,
              reached,
              waitedMs: elapsed,
              state,
              ...(summary?.lastAssistantTail ? { lastReply: tailOf(summary.lastAssistantTail, REPLY_TAIL_CHARS) } : {}),
            })
          await sleep(Math.min(CHAT_WAIT_POLL_MS, waitMs - elapsed))
        }
      },
    },
    {
      name: 'conversation.interrupt',
      description:
        'Stop the turn a chat, on this machine or one it reaches, is running, as its Stop button does. The chat keeps what was ' +
        "said and takes its next message as usual; a message queued for the turn's end then goes. A chat not " +
        'in a turn is left alone, with `interrupted: false`.',
      inputSchema: {
        type: 'object',
        properties: targetSchema(),
        additionalProperties: false,
      },
      handler: async (args, context) => {
        const chats = deps.chats
        if (!chats) return unavailable()
        const resolved = await resolveTarget(chats, args, { caller: context })
        if (!resolved.ok) return toolError(resolved.code, resolved.message)
        const { target } = resolved
        if (isCallersOwnChat(context, target))
          return toolError('own_chat', copy.server.conversationChatTools.thisIsYourOwnChat3)
        const state = chatStateOf(await chats.session(target))
        if (!state.working && !state.needsInput)
          return toolSuccess({
            ok: true,
            workspaceId: target.workspaceId,
            agentId: target.agentId,
            interrupted: false,
            state,
          })
        const result = await chats.command(target, clientIdOf(context), randomUUID(), { kind: 'interrupt' })
        if (!result.ok)
          return toolError(
            result.code ?? 'refused',
            result.message ?? copy.server.conversationChatTools.theChatWasNotStopped,
          )
        return toolSuccess({ ok: true, workspaceId: target.workspaceId, agentId: target.agentId, interrupted: true })
      },
    },
  ]
}

/**
 * The message as the chat receives it: from an agent, headed with the chat it
 * came from, so the agent reading it knows it is not the person and where an
 * answer would go.
 */
function headedMessage(chats: ConversationChatControl, context: McpConnectionContext | undefined, message: string) {
  const bot = dogBotOf(context)
  if (bot) return `${dogBotMark(bot.name)}\n\n${message}`
  const metadata = context?.metadata
  if (metadata?.kind !== 'studio-agent' || !metadata.agentId) return message
  const title = metadata.workspaceId ? chats.chatTitle(metadata.workspaceId) : undefined
  // not-copy: this heads the message that the receiving agent takes as its input, so it is part of a prompt.
  const from = [
    title ? `"${title}"` : 'another chat',
    `(workspaceId ${metadata.workspaceId ?? 'unknown'}, agentId ${metadata.agentId})`,
  ].join(' ')
  // not-copy: this heads the message that the receiving agent takes as its input, so it is part of a prompt.
  return `[Sent by the agent in ${from} through BuildDog, not by the person.]\n\n${message}`
}

/** What marks a message or a first prompt as one of the person's dog bots' own. */
export function dogBotMark(name: string): string {
  // not-copy: this marks the message that the receiving agent takes as its input, so it is part of a prompt.
  return `[Sent by the person's dog bot "${name.replace(/\s+/gu, ' ')}" through BuildDog, not by the person.]`
}
