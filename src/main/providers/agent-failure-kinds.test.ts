import assert from 'node:assert/strict'
import { test } from 'vitest'

import { claudeTurnFailure } from './claude-agent-provider'
import { codexTurnFailure } from './codex-conversation-provider'
import { agentFailureOf, AgentFailureError } from './agent-failure-error'
import { cliRunFailure } from '../cli-runtime-install'

// The codes the CLIs give for a failed turn, kept as a kind instead of being
// dropped on the way to the transcript.

const claude = (over: Partial<Parameters<typeof claudeTurnFailure>[0]>) =>
  claudeTurnFailure({
    authFailed: false,
    usageLimited: false,
    rateLimited: false,
    resetAt: null,
    reported: '',
    ...over,
  })

test("Claude Code's own codes become kinds", () => {
  assert.equal(claude({ authFailed: true, reported: 'OAuth token expired' })?.kind, 'auth_expired')
  assert.equal(
    claude({ authFailed: true, reported: 'API Error: 403 Your organization does not have access' })?.kind,
    'access_refused',
    'a 403 filed under authentication is a refusal, not a lapsed login',
  )
  assert.deepEqual(claude({ usageLimited: true, resetAt: 1_700_000_000_000 }), {
    kind: 'usage_limit',
    retryable: false,
    cli: 'claude-code',
    resetAt: 1_700_000_000_000,
  })
  assert.equal(claude({ rateLimited: true })?.kind, 'rate_limited')
  assert.equal(claude({ reported: 'API Error: 529 Overloaded' })?.kind, 'overloaded')
  assert.equal(claude({ reported: 'Prompt is too long' })?.kind, 'context_full')
  assert.deepEqual(claude({ autoModeUnchecked: true, reported: 'Done what I could.' }), {
    kind: 'auto_mode_unchecked',
    retryable: true,
    cli: 'claude-code',
  })
  assert.equal(
    claude({ autoModeUnchecked: true, usageLimited: true })?.kind,
    'usage_limit',
    'an unchecked call only explains the error when nothing else does',
  )
  assert.equal(claude({ autoModeUnchecked: true, authFailed: true })?.kind, 'auth_expired')
  assert.equal(claude({ reported: 'Something else' }), null, 'no code, no guess: the words stay the detail')
})

test("Codex's codexErrorInfo becomes a kind, the objects among them too", () => {
  assert.equal(codexTurnFailure({ codexErrorInfo: 'contextWindowExceeded' })?.kind, 'context_full')
  assert.equal(codexTurnFailure({ codexErrorInfo: 'usageLimitExceeded' })?.kind, 'usage_limit')
  assert.equal(codexTurnFailure({ codexErrorInfo: 'rateLimitExceeded' })?.kind, 'rate_limited')
  assert.equal(codexTurnFailure({ codexErrorInfo: 'serverOverloaded' })?.kind, 'overloaded')
  assert.equal(codexTurnFailure({ codexErrorInfo: 'unauthorized' })?.kind, 'auth_expired')
  assert.equal(
    codexTurnFailure({ codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } } })?.kind,
    'auth_expired',
    'a Codex that was never signed in reports the refused connection, not `unauthorized`',
  )
  assert.equal(
    codexTurnFailure({ codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: null } } })?.kind,
    'unreachable',
  )
  assert.equal(codexTurnFailure({ codexErrorInfo: 'other' }), null)
  assert.equal(codexTurnFailure(undefined, true)?.kind, 'usage_limit', 'a limit heard earlier in the turn counts')
})

test("Codex's spending caps, hook refusals and missing models become kinds a person can act on", () => {
  const kinds = {
    apiKeySpendLimitExceeded: 'access_refused',
    projectSpendLimitExceeded: 'access_refused',
    organizationSpendLimitExceeded: 'access_refused',
    sessionBudgetExceeded: 'access_refused',
    inferenceHookDenied: 'access_refused',
    modelNotFound: 'model_unavailable',
    flexUnavailable: 'overloaded',
    policyCapacityUnavailable: 'overloaded',
  }
  for (const [code, kind] of Object.entries(kinds))
    assert.equal(codexTurnFailure({ codexErrorInfo: code })?.kind, kind, code)
  assert.equal(codexTurnFailure({ codexErrorInfo: 'flexUnavailable' })?.retryable, true)
  assert.equal(codexTurnFailure({ codexErrorInfo: 'inferenceHookDenied' })?.retryable, false)
  // A content policy refusing the request, or too many denied steps, ends the
  // turn, but no kind names its next step: Codex's words stay the detail.
  for (const code of ['cyberPolicy', 'bioPolicy', 'misalignmentPolicyViolation', 'tooManyDenials'])
    assert.equal(codexTurnFailure({ codexErrorInfo: code }), null, code)
})

test('an error that knows its kind hands it to the catch that reports it', () => {
  const error = new AgentFailureError('Codex CLI is not installed.', {
    kind: 'cli_missing',
    retryable: false,
    cli: 'codex',
  })
  assert.equal(agentFailureOf(error)?.kind, 'cli_missing')
  assert.equal(agentFailureOf(new Error('plain')), null)
})

test('an install or update that could not reach the network says so', () => {
  assert.equal(cliRunFailure('codex', 'npm ERR! code ENOTFOUND registry.npmjs.org').kind, 'unreachable')
  assert.equal(cliRunFailure('codex', 'Error: permission denied').kind, 'unknown')
})
