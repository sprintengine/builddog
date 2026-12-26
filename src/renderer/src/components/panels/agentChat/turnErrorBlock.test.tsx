import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, test, vi } from 'vitest'
import type { TranscriptEntry } from './conversationProjection'
import {
  isAuthShapedFailure,
  isUpdateShapedFailure,
  permissionDeniedReason,
} from '../../../../../../packages/conversation-timeline/src/agentFailure'
import { TurnErrorBlock, type TimelineChrome } from './timelineRows'
import { ConversationLinkProvider } from './conversationLinks'

// Whether the window's own Studio is the chat's, so a path in it is this window's to open.
const reach = vi.hoisted(() => ({ openDocument: true }))
vi.mock('./shellReach', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./shellReach')>()),
  useShellReach: () => ({
    openDocument: reach.openDocument,
    sameDisk: reach.openDocument,
    dragPaths: false,
    revealInFolder: false,
  }),
}))
beforeEach(() => {
  reach.openDocument = true
})

type AssistantEntry = Extract<TranscriptEntry, { kind: 'assistant' }>

// The failure Claude Code reports when its login lapsed and could not refresh.
const EXPIRED = 'Failed to authenticate: OAuth session expired and could not be refreshed'
// What it reports for a 403, filed under the same authentication failure.
const REFUSED = 'Failed to authenticate. API Error: 403 Your organization does not have access to this model.'

const failedTurn = (failureDetail: string): AssistantEntry =>
  ({
    kind: 'assistant',
    id: 'a1',
    turnId: 'turn-1',
    text: '',
    reasoning: '',
    tools: [],
    status: 'failed',
    failureReason: 'provider',
    failureDetail,
  }) as unknown as AssistantEntry

const chrome = (extra: Partial<TimelineChrome> = {}): TimelineChrome => ({
  assistantName: 'Claude Code',
  retryTurnId: 'turn-1',
  latestTurnId: 'turn-1',
  onRetry: () => undefined,
  retryDisabled: false,
  ...extra,
})

const render = (entry: AssistantEntry, timelineChrome: TimelineChrome) =>
  renderToStaticMarkup(<TurnErrorBlock entry={entry} chrome={timelineChrome} />)

const flow = {
  name: 'Claude Code',
  start: async () => ({ ok: false as const, message: 'not started' }),
  paste: async () => false,
  wait: async () => ({ ok: true as const }),
  cancel: async () => undefined,
}

test('a chat whose agent is not signed in shows one sign-in button in place of the failure', () => {
  const html = render(failedTurn(EXPIRED), chrome({ signInFlow: flow }))
  expect(html).toContain('Sign in to Claude Code</span></button>')
  // No heading, no sentence and no Retry: the message goes again once the sign-in finishes.
  expect(html).not.toContain('needs you to sign in')
  expect(html).not.toContain('then retry')
  expect(html).not.toContain('Try again</span></button>')
  expect(html).toContain('Show details')
})

test('an older failure in the history is drawn as before, with no sign-in button', () => {
  const html = render(failedTurn(EXPIRED), chrome({ signInFlow: flow, latestTurnId: 'turn-2', retryTurnId: undefined }))
  expect(html).not.toContain('Sign in to Claude Code</span></button>')
  expect(html).toContain('needs you to sign in')
})

test('a sign-in that runs some other way names the agent, with Retry beside it', () => {
  const html = render(failedTurn(EXPIRED), chrome({ onSignIn: async () => undefined, signInName: 'Antigravity' }))
  expect(html).toContain('Sign in to Antigravity</span></button>')
  expect(html).toContain('Try again</span></button>')
  expect(html).not.toContain('then retry')
})

test('where Studio cannot sign in, the copy names the chat CLI’s own command, set as code', () => {
  const claude = render(failedTurn(EXPIRED), chrome({ cli: 'claude-code' }))
  expect(claude).not.toContain('Sign in to')
  expect(claude).toMatch(/<code[^>]*>claude auth login<\/code>/)
  expect(claude).not.toContain('`')

  const codex = render(failedTurn(EXPIRED), chrome({ assistantName: 'Codex', cli: 'codex' }))
  expect(codex).toMatch(/<code[^>]*>codex login<\/code>/)
  expect(codex).not.toContain('claude')
})

test('a chat whose CLI has no known sign-in command is told to sign in, not handed another CLI’s', () => {
  const html = render(failedTurn(EXPIRED), chrome({ assistantName: 'Acme Agent' }))
  expect(html).toContain('Sign in to Acme Agent in a terminal, then try again.')
  expect(html).not.toContain('<code')
  expect(html).not.toContain('claude')
})

test('an agent that the person added is shown by its own words, and by a button once it said it signs in in a terminal', () => {
  const own = 'Tiny is not signed in. Put your key in ~/.tiny/key.'
  const chat = chrome({ assistantName: 'Tiny', cli: 'acp-tiny', signInName: 'Tiny', onSignIn: async () => undefined })
  const failed = (failure: object) =>
    ({ ...failedTurn(own), failure: { kind: 'auth_expired', retryable: false, ...failure } }) as AssistantEntry
  const words = render(failed({}), chat)
  expect(words).toContain(own)
  expect(words).not.toContain('Sign in to Tiny')
  expect(render(failed({ terminalSignIn: true }), chat)).toContain('Sign in to Tiny</span></button>')
})

test('a failure that is not about signing in offers no sign-in', () => {
  const html = render(failedTurn('network timeout'), chrome({ onSignIn: async () => undefined }))
  expect(html).not.toContain('Sign in')
  // The reason is known, so the card says it rather than only the toast.
  expect(html).toContain('Network timeout.')
  expect(html).not.toContain('Something went wrong while responding.')
  // Code is no sentence: that stays under the details.
  expect(render(failedTurn('{"error":{"type":"api_error"}}'), chrome())).toContain(
    'Something went wrong while responding.',
  )
})

test('the auth matcher reads real login failures and not words that merely contain "auth"', () => {
  expect(isAuthShapedFailure(EXPIRED)).toBe(true)
  expect(isAuthShapedFailure('HTTP 401 Unauthorized')).toBe(true)
  expect(isAuthShapedFailure('Invalid API key · Please run /login')).toBe(true)
  expect(isAuthShapedFailure('Could not read src/authors.ts')).toBe(false)
  expect(isAuthShapedFailure('author')).toBe(false)
  expect(isAuthShapedFailure('Request 14010 timed out')).toBe(false)
})

test('a refusal of access says the provider’s reason and offers Retry, not Sign in', () => {
  const html = render(failedTurn(REFUSED), chrome({ onSignIn: async () => undefined, cli: 'claude-code' }))
  expect(html).not.toContain('Sign in')
  expect(html).not.toContain('claude auth login')
  expect(html).not.toContain('sign-in expired')
  expect(html).toContain('Claude Code was refused access: Your organization does not have access to this model.')
  expect(html).toContain('Try again</span></button>')
  expect(html).toContain('Show details')

  const json = render(
    failedTurn('API Error: 403 {"type":"error","error":{"type":"permission_error","message":"Request not allowed"}}'),
    chrome({ onSignIn: async () => undefined }),
  )
  expect(json).toContain('Claude Code was refused access: Request not allowed.')
  expect(json).not.toContain('Sign in to')
})

test('a 401 and a lapsed login stay sign-in failures; a 403 needs the API error or refusal wording', () => {
  const unauthorized = 'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error"}}'
  expect(isAuthShapedFailure(unauthorized)).toBe(true)
  expect(permissionDeniedReason(unauthorized)).toBeUndefined()
  expect(render(failedTurn(unauthorized), chrome({ onSignIn: async () => undefined }))).toContain(
    'Sign in to Claude Code</span></button>',
  )
  expect(isAuthShapedFailure(EXPIRED)).toBe(true)
  expect(permissionDeniedReason(EXPIRED)).toBeUndefined()

  expect(isAuthShapedFailure(REFUSED)).toBe(false)
  expect(permissionDeniedReason('HTTP 403 Forbidden: permission denied for project acme')).toBe(
    'permission denied for project acme',
  )
  expect(permissionDeniedReason('API Error: 403')).toBe('')
  expect(permissionDeniedReason('Request 403 timed out')).toBeUndefined()
})

// What a Codex start refused its folder by macOS reads as, hint and all.
const PRIVACY =
  'Codex process exited (1): Error: EPERM: operation not permitted, uv_cwd. macOS may be blocking access to this folder. Allow it in System Settings › Privacy & Security › Files and Folders.'

test('a start macOS kept out of its folder leads with where to allow it, and offers the setting', () => {
  const html = render(failedTurn(PRIVACY), chrome({ onOpenPrivacySettings: () => undefined, platform: 'darwin' }))
  expect(html).toContain('macOS may be blocking access to this folder.')
  expect(html).toContain('Open Privacy settings</span></button>')
  expect(html).toContain('Try again</span></button>')
  expect(html).not.toContain('Something went wrong while responding.')
})

test('where the setting is not this Mac’s to open, the hint stands without the button', () => {
  const html = render(failedTurn(PRIVACY), chrome())
  expect(html).toContain('macOS may be blocking access to this folder.')
  expect(html).not.toContain('Open Privacy settings')
})

test('a privacy refusal is not mistaken for a lapsed login', () => {
  const html = render(failedTurn(`${PRIVACY} Please run /login`), chrome({ onSignIn: async () => undefined }))
  expect(html).not.toContain('Sign in to')
})

test('any other failure offers no Privacy settings', () => {
  const html = render(failedTurn('network timeout'), chrome({ onOpenPrivacySettings: () => undefined }))
  expect(html).not.toContain('Open Privacy settings')
})

test('a CLI too old for the model says to update it, up front', () => {
  const failure = "The 'gpt-6.1-sol' model requires a newer version of Codex. Please upgrade to the latest app or CLI."
  expect(isUpdateShapedFailure(failure)).toBe(true)
  const html = renderToStaticMarkup(
    <TurnErrorBlock entry={failedTurn(failure)} chrome={chrome({ assistantName: 'Codex' })} />,
  )
  expect(html).toContain('Codex needs an update')
  expect(html).toContain('Update it in Settings › Agents, then try again.')
  expect(html).not.toContain('Something went wrong')
})

test('an ordinary failure is not read as an update', () => {
  expect(isUpdateShapedFailure('Stream disconnected before completion.')).toBe(false)
  expect(isUpdateShapedFailure(undefined)).toBe(false)
  expect(isUpdateShapedFailure(EXPIRED)).toBe(false)
})

const failedWith = (failure: AssistantEntry['failure'], failureDetail = 'raw words'): AssistantEntry =>
  ({ ...failedTurn(failureDetail), failure }) as AssistantEntry

test('a kind the provider gave is said as it is, whatever the words', () => {
  const html = render(
    failedWith({ kind: 'context_full', retryable: false }, 'Failed to authenticate: but really the context'),
    chrome({ onSignIn: async () => undefined, onCompact: () => undefined }),
  )
  expect(html).toContain('The conversation is too long')
  expect(html).toContain('Compact</span></button>')
  expect(html).not.toContain('Sign in to')
})

test('a CLI to install or update opens Settings › Agents where this window can', () => {
  const missing = render(
    failedWith({ kind: 'cli_missing', retryable: false, cli: 'codex' }),
    chrome({ assistantName: 'Codex', onOpenAgentSettings: () => undefined }),
  )
  expect(missing).toContain('Codex is not installed')
  expect(missing).toContain('Install</span></button>')
  const outdated = render(
    failedWith({ kind: 'cli_outdated', retryable: false }),
    chrome({ assistantName: 'Codex', onOpenAgentSettings: () => undefined }),
  )
  expect(outdated).toContain('Update</span></button>')
  // Another machine's chat has no Settings here to open; the words still say where.
  expect(render(failedWith({ kind: 'cli_outdated', retryable: false }), chrome())).not.toContain(
    'Update</span></button>',
  )
})

test('a usage limit names when it lifts', () => {
  const html = render(
    failedWith({ kind: 'usage_limit', retryable: false, resetAt: Date.UTC(2026, 10, 30, 16, 30) }),
    chrome(),
  )
  expect(html).toContain('Usage limit reached')
  expect(html).toContain('lifts at')
})

test('a config file the CLI could not read is named, and opens where the chat can open files', () => {
  const failure = { kind: 'config_unreadable' as const, retryable: false, path: '/Users/dev/app/.codex/config.toml' }
  const html = renderToStaticMarkup(
    <ConversationLinkProvider viewKey="view" workspaceId="w" cwd="/Users/dev/app" workspaceRoot="/Users/dev/app">
      <TurnErrorBlock entry={failedWith(failure)} chrome={chrome({ assistantName: 'Codex' })} />
    </ConversationLinkProvider>,
  )
  expect(html).toContain('Codex couldn’t read its config')
  expect(html).toContain('/Users/dev/app/.codex/config.toml')
  expect(html).toContain('Open the file</span></button>')
  // With nowhere to open it, the words still name it.
  expect(render(failedWith(failure), chrome())).not.toContain('Open the file')
})

test('another machine’s config file is named but never opened here, where a same-named file could open', () => {
  reach.openDocument = false
  const failure = { kind: 'config_unreadable' as const, retryable: false, path: '/Users/dev/app/.codex/config.toml' }
  const html = renderToStaticMarkup(
    <ConversationLinkProvider viewKey="view" workspaceId="w" cwd="/Users/dev/app" workspaceRoot="/Users/dev/app">
      <TurnErrorBlock entry={failedWith(failure)} chrome={chrome({ assistantName: 'Codex' })} />
    </ConversationLinkProvider>,
  )
  expect(html).toContain('/Users/dev/app/.codex/config.toml')
  expect(html).not.toContain('Open the file')
})
