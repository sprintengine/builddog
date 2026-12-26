import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { ConversationEvent, ConversationEventType } from '../src/protocol.js'
import { readAgentFailure } from '../src/protocol.js'
import { inferAgentFailure, MACOS_PRIVACY_FOLDER_MARK, presentAgentFailure } from '../src/agentFailure.js'
import { projectConversation } from '../src/conversationProjection.js'
import { deriveConversationRows } from '../src/conversationRows.js'

// One failure, read the same way by every client: its kind (from the event,
// or from its words for an event from before kinds), a title, one sentence of
// what to do, and the actions that help.

const context = { agentName: 'Codex', formatTime: () => '4:30 PM' }

test('each kind says what it is and what to do, with the actions that help', () => {
  const cases = [
    ['auth_expired', 'Codex needs you to sign in', ['sign_in', 'retry']],
    ['cli_missing', 'Codex is not installed', ['install_cli', 'open_settings:agents']],
    ['cli_outdated', 'Codex needs an update', ['update_cli', 'retry']],
    ['context_full', 'The conversation is too long', ['compact', 'retry']],
    ['rate_limited', 'Too many requests', ['retry']],
    ['overloaded', "Codex's service is overloaded", ['retry']],
    ['model_unavailable', 'This model is not available', ['retry']],
    ['unreachable', 'Codex couldn’t reach its service', ['retry']],
    ['auto_mode_unchecked', 'Auto mode couldn’t check some actions', ['retry']],
    ['unknown', "Codex couldn't finish this turn", ['retry']],
  ] as const
  for (const [kind, title, actions] of cases) {
    const presented = presentAgentFailure({ failure: { kind, retryable: true } }, context)
    assert.equal(presented.title, title, kind)
    assert.deepEqual(presented.actions, actions, kind)
    assert.ok(/[.!?]$/.test(presented.sentence), `${kind} ends its sentence`)
  }
})

test('a usage limit says when it lifts, and offers to resume then', () => {
  const lifts = presentAgentFailure({ failure: { kind: 'usage_limit', retryable: false, resetAt: 1 } }, context)
  assert.match(lifts.sentence, /lifts at 4:30 PM/)
  assert.deepEqual(lifts.actions, ['resume_at_reset', 'retry'])
  const unknown = presentAgentFailure({ failure: { kind: 'usage_limit', retryable: false } }, context)
  assert.deepEqual(unknown.actions, ['retry'])
})

test('a config it could not read names the file and offers to open it', () => {
  const presented = presentAgentFailure(
    { failure: { kind: 'config_unreadable', retryable: false, path: '/Users/dev/app/.codex/config.toml' } },
    context,
  )
  assert.match(presented.sentence, /\/Users\/dev\/app\/\.codex\/config\.toml/)
  assert.deepEqual(presented.actions, ['open_file', 'retry'])
})

test('the kind on the event wins over what its words would suggest', () => {
  const presented = presentAgentFailure(
    { failure: { kind: 'rate_limited', retryable: true }, detail: 'Failed to authenticate: token expired' },
    context,
  )
  assert.equal(presented.kind, 'rate_limited')
})

test('an event from before kinds is read from its words, as the desktop card always did', () => {
  assert.equal(inferAgentFailure('provider', 'OAuth session expired and could not be refreshed').kind, 'auth_expired')
  assert.equal(
    inferAgentFailure('provider', 'API Error: 403 Your organization does not have access').kind,
    'access_refused',
  )
  assert.equal(
    inferAgentFailure(
      'provider',
      "The 'x' model requires a newer version of Codex. Please upgrade to the latest app or CLI.",
    ).kind,
    'cli_outdated',
  )
  assert.equal(inferAgentFailure(undefined, `EPERM. ${MACOS_PRIVACY_FOLDER_MARK}`).kind, 'permission_folder')
  assert.equal(inferAgentFailure('provider', 'Stream disconnected').kind, 'unknown')
})

test('a kind this build does not know reads as unknown', () => {
  assert.deepEqual(readAgentFailure({ kind: 'quantum_flux', retryable: true }), { kind: 'unknown', retryable: true })
  assert.equal(readAgentFailure('rate_limited'), null)
})

function event(type: ConversationEventType, index: number, payload: Record<string, unknown> = {}): ConversationEvent {
  return {
    id: `event-${index}`,
    seq: index,
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'provider',
    modelId: 'model',
    type,
    createdAt: index * 10,
    payload,
  }
}

test('a failed turn carries its kind to the transcript and to the narrow screen’s row', () => {
  const projection = projectConversation([
    event('user_message', 1, { text: 'go' }),
    event('turn_started', 2, { turnId: 't' }),
    event('turn_failed', 3, {
      turnId: 't',
      reason: 'provider_error',
      message: 'Your context window is full.',
      failure: { kind: 'context_full', retryable: false, cli: 'codex' },
    }),
  ])
  const assistant = projection.entries.find((entry) => entry.kind === 'assistant')
  assert.deepEqual(assistant?.kind === 'assistant' && assistant.failure, {
    kind: 'context_full',
    retryable: false,
    cli: 'codex',
  })
  const rows = deriveConversationRows(projection, { agentName: 'Codex' }).rows
  const failed = rows.find((row) => row.id === 'failed:t')
  assert.ok(failed?.kind === 'message')
  assert.equal(failed.kind === 'message' && failed.failure?.title, 'The conversation is too long')
  assert.equal(failed.kind === 'message' && failed.failure?.detail, 'Your context window is full.')
  assert.equal(
    failed.kind === 'message' && failed.text,
    'The conversation is too long. Compact it to make room, then try again.',
    'not the raw words dressed as a reply',
  )
})

test('a CLI that does not know an option it was started with needs an update', () => {
  // As Claude Code 2.1.80 and 2.0.0 end a chat's first turn.
  for (const detail of [
    "Claude Code exited unexpectedly. (error: unknown option '--await-initialize')",
    "Claude Code process exited with code 1 (error: option '--permission-mode <mode>' argument 'auto' is invalid. Allowed choices are acceptEdits, bypassPermissions, default, plan.)",
  ]) {
    assert.equal(inferAgentFailure('provider', detail).kind, 'cli_outdated', detail)
  }
  assert.equal(inferAgentFailure('provider', "error: unknown option '--fast'").kind, 'unknown', 'a command it ran')
  assert.equal(inferAgentFailure('provider', 'Claude Code process exited with code 1').kind, 'unknown')
})

test('a model whose long context wants usage credits says so in the provider’s words', () => {
  const detail = 'API Error: Usage credits required for 1M context · switch models with /model'
  const expected = {
    kind: 'model_unavailable',
    title: 'This model needs usage credits',
    sentence:
      'Claude says: Usage credits required for 1M context · switch models with /model. Pick another model for this chat, then try again.',
    actions: ['retry'],
  }
  const claude = { agentName: 'Claude' }
  assert.deepEqual(
    presentAgentFailure({ failure: { kind: 'model_unavailable', retryable: false }, detail }, claude),
    expected,
  )
  // An event from before the kind was named is read from its words.
  assert.deepEqual(presentAgentFailure({ detail }, claude), expected)
  // A plan that is spent is something else.
  assert.equal(inferAgentFailure(undefined, "You're out of usage credits · resets 3pm").kind, 'unknown')
})
