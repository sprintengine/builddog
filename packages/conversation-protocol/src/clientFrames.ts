import {
  CONVERSATION_MAX_MESSAGE_CHARS,
  explainRejectedConversationFrame,
  parseConversationClientFrame,
  type ConversationFrameRejection,
  type ConversationWireCommand,
} from './index.js'
import {
  CONVERSATION_MAX_REVERT_FILES,
  CONVERSATION_MAX_REVERT_PATH_CHARS,
  CONVERSATION_MAX_SEND_SKILLS,
  CONVERSATION_MAX_CALLBACK_URL_CHARS,
  CONVERSATION_MCP_SERVER_ACTIONS,
  CONVERSATION_SEND_MODES,
  CONVERSATION_USAGE_LIMIT_RESUME_ACTIONS,
  isConversationPermissionModeId,
  parseConversationWireMentions,
  isConversationReasoningEffortId,
  type ConversationCommand,
  type ConversationSendMode,
  type ConversationUsageLimitResumeAction,
  type ConversationWireMcpServerAction,
} from './commands.js'
import { id, integer, record, text } from './wireValues.js'

// The server half of the full contract: what a Studio accepts from a client.
// `parseConversationClientFrame` (index.ts) is the contract as it first
// shipped; this reads the same frames plus the commands in commands.ts, each
// of which a client sends only to a Studio that advertised it.

/** A client frame under the full contract. */
export type ConversationClientMessage = { type: 'command'; commandId: string; command: ConversationCommand }

// A skill's directory name, as the desktop's chat runtime accepts one.
const SKILL_ID = /^[\w.-]{1,200}(?::[\w.-]{1,200})?$/
// A user message's `seq`: the first event of a chat is 1.
function turnSeq(value: unknown): value is number {
  return integer(value) && value >= 1
}
function revertPaths(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= CONVERSATION_MAX_REVERT_FILES &&
    value.every(
      (path) => typeof path === 'string' && path.length > 0 && path.length <= CONVERSATION_MAX_REVERT_PATH_CHARS,
    )
  )
}

// A question's text is its answer's key, because the CLI reads the answers
// back by question, so a key is as long as the question it answers. The first
// version capped a key at 200 characters, and a long question (a two-part one
// most often) had its answer refused as an unsupported frame. A key may now be
// as long as an answer; the frame's total stays the message limit.
const MAX_QUESTION_CHARS = 20_000
const MAX_ANSWER_CHARS = 20_000
const MAX_ANSWERS = 64
function questionAnswers(value: unknown): value is Record<string, string> {
  if (!record(value)) return false
  const entries = Object.entries(value)
  if (entries.length > MAX_ANSWERS) return false
  let chars = 0
  for (const [key, answer] of entries) {
    if (key.length > MAX_QUESTION_CHARS || typeof answer !== 'string' || answer.length > MAX_ANSWER_CHARS) return false
    chars += key.length + answer.length
  }
  return chars <= CONVERSATION_MAX_MESSAGE_CHARS
}

/** Validate supported fields and strip unknown members, as `parseConversationClientFrame` does for the first version. */
export function parseConversationClientMessage(value: unknown): ConversationClientMessage | null {
  if (!record(value) || value.type !== 'command' || !id(value.commandId) || !record(value.command)) return null
  const command = parseCommand(value.command)
  return command ? { type: 'command', commandId: value.commandId, command } : null
}

/** A command of the contract's first version, as that version reads it. */
function firstVersion(command: Record<string, unknown>): ConversationWireCommand | null {
  return parseConversationClientFrame({ type: 'command', commandId: 'c', command })?.command ?? null
}

/** The first version's send, and every part of a request that rides on it behind a capability of its own. */
function parseSend(command: Record<string, unknown>): ConversationCommand | null {
  const { queue, steer, declines, mode, composedAt, confirmedStale, localTurnId, skills } = command
  if ((queue !== undefined && queue !== true) || (steer !== undefined && steer !== true)) return null
  // A steer is never held for later: the two ask for opposite things. Nor is
  // a mode: a held message goes in the default one.
  if (queue && (steer || mode !== undefined)) return null
  if ((steer || queue) && declines !== undefined && !id(declines)) return null
  if (mode !== undefined && !CONVERSATION_SEND_MODES.includes(mode as never)) return null
  // When the message was written, and whether the person confirmed one
  // written long ago.
  if (composedAt !== undefined && !integer(composedAt)) return null
  if (confirmedStale !== undefined && confirmedStale !== true) return null
  // The client's id for its optimistic bubble, echoed on the `user_message`
  // the send becomes, so the bubble is replaced rather than drawn twice.
  if (localTurnId !== undefined && !id(localTurnId)) return null
  const mentions = command.mentions === undefined ? [] : parseConversationWireMentions(command.mentions)
  if (!mentions) return null
  if (
    skills !== undefined &&
    !(
      Array.isArray(skills) &&
      skills.length <= CONVERSATION_MAX_SEND_SKILLS &&
      skills.every((skill) => typeof skill === 'string' && SKILL_ID.test(skill))
    )
  )
    return null
  const sent = firstVersion(command)
  if (sent?.kind !== 'send') return null
  return {
    ...sent,
    ...(queue ? { queue } : {}),
    ...(steer ? { steer } : {}),
    ...((steer || queue) && declines !== undefined ? { declines: declines as string } : {}),
    // `default` is the same as naming none, and is read as none.
    ...(mode === undefined || mode === 'default' ? {} : { mode: mode as ConversationSendMode }),
    ...(mentions.length ? { mentions } : {}),
    ...(skills === undefined ? {} : { skills: [...(skills as string[])] }),
    ...(localTurnId === undefined ? {} : { localTurnId }),
    ...(composedAt === undefined ? {} : { composedAt }),
    ...(confirmedStale ? { confirmedStale } : {}),
  }
}

function parseCommand(command: Record<string, unknown>): ConversationCommand | null {
  switch (command.kind) {
    case 'send':
      return parseSend(command)
    case 'setReasoningEffort': {
      const { effort } = command
      if (effort === undefined) return { kind: 'setReasoningEffort' }
      return isConversationReasoningEffortId(effort) ? { kind: 'setReasoningEffort', effort } : null
    }
    case 'setFastMode':
      return typeof command.on === 'boolean' ? { kind: 'setFastMode', on: command.on } : null
    case 'mcpServerAction': {
      const { serverId, callbackUrl } = command
      const action = command.action as ConversationWireMcpServerAction
      if (!id(serverId) || !CONVERSATION_MCP_SERVER_ACTIONS.includes(action)) return null
      if (callbackUrl === undefined) return { kind: 'mcpServerAction', serverId, action }
      return action === 'sign-in' && text(callbackUrl, CONVERSATION_MAX_CALLBACK_URL_CHARS) && callbackUrl
        ? { kind: 'mcpServerAction', serverId, action, callbackUrl }
        : null
    }
    case 'restartSession':
    case 'resumeQueued':
    case 'handoff':
      return { kind: command.kind }
    case 'cancelQueued':
    case 'sendQueuedNow':
      return id(command.queuedId) ? { kind: command.kind, queuedId: command.queuedId } : null
    case 'moveQueued': {
      const { queuedId, beforeId } = command
      if (!id(queuedId) || (beforeId !== undefined && !id(beforeId))) return null
      return { kind: 'moveQueued', queuedId, ...(beforeId === undefined ? {} : { beforeId }) }
    }
    case 'stopSubagent':
      return id(command.toolUseId) ? { kind: 'stopSubagent', toolUseId: command.toolUseId } : null
    case 'messageSubagent':
      return id(command.toolUseId) && typeof command.message === 'string' && command.message.trim()
        ? { kind: 'messageSubagent', toolUseId: command.toolUseId, message: command.message }
        : null
    case 'rewind':
      return turnSeq(command.turnSeq) ? { kind: 'rewind', turnSeq: command.turnSeq } : null
    case 'revert': {
      const { undo, confirmed, files } = command
      if (!turnSeq(command.turnSeq)) return null
      if ((undo !== undefined && undo !== true) || (confirmed !== undefined && confirmed !== true)) return null
      // The paths a confirmed revert acts on are the ones its preview listed,
      // and a preview names none.
      if (confirmed ? !revertPaths(files) : files !== undefined) return null
      return {
        kind: 'revert',
        turnSeq: command.turnSeq,
        ...(undo ? { undo } : {}),
        ...(confirmed ? { confirmed, files: [...(files as string[])] } : {}),
      }
    }
    case 'fork': {
      const { newAgentId, side, turnId } = command
      if (!id(newAgentId)) return null
      if (side === 'assistant') return id(turnId) ? { kind: 'fork', newAgentId, side, turnId } : null
      return side === 'user' && turnSeq(command.turnSeq)
        ? { kind: 'fork', newAgentId, side, turnSeq: command.turnSeq }
        : null
    }
    // A scheduled message is its words and its time, nothing else: what a
    // send stages beside its words is the moment's, and would be gone by then.
    case 'scheduleSend': {
      const { message, sendAt, untilLimitReset } = command
      if (!text(message, CONVERSATION_MAX_MESSAGE_CHARS) || !message.trim()) return null
      if (!integer(sendAt) || sendAt === 0 || (untilLimitReset !== undefined && !id(untilLimitReset))) return null
      return { kind: 'scheduleSend', message, sendAt, ...(untilLimitReset === undefined ? {} : { untilLimitReset }) }
    }
    case 'sendScheduledNow':
    case 'cancelScheduled':
      return id(command.scheduledId) ? { kind: command.kind, scheduledId: command.scheduledId } : null
    case 'usageLimitResume': {
      const { always } = command
      const action = command.action as ConversationUsageLimitResumeAction
      if (!CONVERSATION_USAGE_LIMIT_RESUME_ACTIONS.includes(action)) return null
      // "Always" is a way to schedule, and only that.
      if (always !== undefined && (always !== true || action !== 'schedule')) return null
      return { kind: 'usageLimitResume', action, ...(always ? { always } : {}) }
    }
    case 'resolveApproval':
      // A rule that outlives the conversation, saved on the desktop for the
      // chat's workspace (`conversation-permanent-approvals`). The first
      // version refuses the decision as unsafe.
      return command.decision === 'always' && id(command.requestId)
        ? { kind: 'resolveApproval', requestId: command.requestId, decision: 'always' }
        : firstVersion(command)
    case 'resolvePlan':
      return id(command.requestId) && (command.decision === 'approve' || command.decision === 'reject')
        ? { kind: 'resolvePlan', requestId: command.requestId, decision: command.decision }
        : null
    case 'answerQuestion':
      return id(command.requestId) && questionAnswers(command.answers)
        ? { kind: 'answerQuestion', requestId: command.requestId, answers: { ...command.answers } }
        : null
    case 'setModel': {
      const { cli } = command
      const model = firstVersion(command)
      if (cli === undefined || model?.kind !== 'setModel') return model
      return id(cli) ? { ...model, cli } : null
    }
    case 'setPermissionPreset': {
      const { permissionMode } = command
      const preset = firstVersion(command)
      if (permissionMode === undefined || preset?.kind !== 'setPermissionPreset') return preset
      return isConversationPermissionModeId(permissionMode) ? { ...preset, permissionMode } : null
    }
    default:
      return firstVersion(command)
  }
}

/**
 * The typed refusal for a frame `parseConversationClientMessage` rejected,
 * answered under the id it carries, as `explainRejectedConversationFrame`
 * answers the first version's frames.
 */
export function explainRejectedConversationMessage(value: unknown): ConversationFrameRejection {
  const rejection = explainRejectedConversationFrame(value)
  // A question or an answer past its own limit is too large, not malformed.
  const command = record(value) && value.type === 'command' && record(value.command) ? value.command : null
  if (
    rejection.code === 'invalid_frame' &&
    command?.kind === 'answerQuestion' &&
    record(command.answers) &&
    Object.entries(command.answers).some(
      ([key, answer]) =>
        key.length > MAX_QUESTION_CHARS || (typeof answer === 'string' && answer.length > MAX_ANSWER_CHARS),
    )
  )
    return {
      ...rejection,
      code: 'too_large',
      message: `A question and its answer may each hold at most ${MAX_ANSWER_CHARS} characters.`,
    }
  // A malformed command of a kind this contract added is a bad frame, not one
  // the desktop does not know.
  return rejection.code === 'unsupported_command' &&
    (rejection.commandKind === 'resolvePlan' ||
      rejection.commandKind === 'cancelQueued' ||
      rejection.commandKind === 'sendQueuedNow' ||
      rejection.commandKind === 'moveQueued' ||
      rejection.commandKind === 'resumeQueued' ||
      rejection.commandKind === 'stopSubagent' ||
      rejection.commandKind === 'messageSubagent' ||
      rejection.commandKind === 'handoff' ||
      rejection.commandKind === 'rewind' ||
      rejection.commandKind === 'revert' ||
      rejection.commandKind === 'fork' ||
      rejection.commandKind === 'setReasoningEffort' ||
      rejection.commandKind === 'setFastMode' ||
      rejection.commandKind === 'mcpServerAction' ||
      rejection.commandKind === 'restartSession' ||
      rejection.commandKind === 'scheduleSend' ||
      rejection.commandKind === 'sendScheduledNow' ||
      rejection.commandKind === 'cancelScheduled' ||
      rejection.commandKind === 'usageLimitResume')
    ? { ...rejection, code: 'invalid_frame', message: 'Unsupported conversation frame.' }
    : rejection
}
