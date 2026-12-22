import { expect, test, vi } from 'vitest'

import {
  liveConversationTransport,
  readOnlyConversationTransport,
  type ConversationTransport,
} from './conversationTransport'

// A chat drawn from what it last said is read only: one transport stands in
// for the live one, offering nothing that changes the chat and refusing every
// call that would, while its reads go through.

const READS = [
  'subscribe',
  'loadEarlier',
  'toolDetail',
  'readEvent',
  'turnDiff',
  'attachment',
  'toolImage',
  'readContextBreakdown',
  'readFileView',
  'searchMentions',
  'listCommands',
]
const WRITES = [
  'send',
  'queue',
  'interrupt',
  'respond',
  'setPermissionPreset',
  'setModel',
  'setReasoningEffort',
  'cancelQueued',
  'sendQueuedNow',
  'moveQueued',
  'resumeQueued',
  'unwatchPullRequest',
  'scheduleSend',
  'sendScheduledNow',
  'cancelScheduled',
  'usageLimitResume',
  'rewind',
  'handoff',
  'fork',
  'startSession',
  'revert',
  'stopSubagent',
  'messageSubagent',
  'restartSession',
  'mcpServerAction',
  'askSideQuestion',
  'cancelSideQuestion',
  'writeFileView',
]

function liveTransport() {
  const calls = Object.fromEntries([...READS, ...WRITES].map((name) => [name, vi.fn(async () => ({ ok: true }))]))
  const services = {
    providers: { list: vi.fn(), signIn: vi.fn(), setSecret: vi.fn(), clearSecret: vi.fn() },
    sessions: { list: vi.fn(), stop: vi.fn(), suspend: vi.fn(), terminalHandoff: vi.fn() },
    approvalRules: { list: vi.fn(), revoke: vi.fn() },
  }
  const capabilities = {
    operate: true,
    restartSession: true,
    modelSwitch: true,
    hostChanges: true,
    transcriptExport: true,
  }
  const transport = {
    ...calls,
    services,
    capabilities,
    environment: { id: 'env-1', label: 'build-box', route: 'ssh:build-box' },
    pullRequestHost: vi.fn(),
  } as unknown as ConversationTransport
  return { transport, calls, services }
}

test('every call that would change the chat is refused in words, and none reaches it', async () => {
  const { transport, calls } = liveTransport()
  const readOnly = readOnlyConversationTransport(transport)
  for (const name of WRITES) {
    const call = (readOnly as unknown as Record<string, (input?: unknown) => Promise<unknown>>)[name]!
    await expect(call({}), name).resolves.toMatchObject({
      ok: false,
      message: 'Read only until build-box is connected.',
    })
    expect(calls[name], name).not.toHaveBeenCalled()
  }
  expect(readOnly.pullRequestHost).toBeUndefined()
})

test('reads go through, and only capabilities that read stay on', async () => {
  const { transport, calls } = liveTransport()
  const readOnly = readOnlyConversationTransport(transport)
  for (const name of READS) {
    await (readOnly as unknown as Record<string, (input?: unknown) => Promise<unknown>>)[name]!({})
    expect(calls[name], name).toHaveBeenCalledOnce()
  }
  expect(readOnly.capabilities).toMatchObject({
    operate: false,
    restartSession: false,
    modelSwitch: false,
    hostChanges: true,
    transcriptExport: true,
  })
  expect(readOnly.environment).toBe(transport.environment)
})

test('the services that change something on the chat’s server are refused too', async () => {
  const { transport, services } = liveTransport()
  const readOnly = readOnlyConversationTransport(transport)
  await readOnly.services.sessions.stop({ sessionId: 's' })
  await readOnly.services.approvalRules.revoke('rule')
  await readOnly.services.providers.signIn({} as never)
  expect(services.sessions.stop).not.toHaveBeenCalled()
  expect(services.approvalRules.revoke).not.toHaveBeenCalled()
  expect(services.providers.signIn).not.toHaveBeenCalled()
  void readOnly.services.sessions.list()
  expect(services.sessions.list).toHaveBeenCalledOnce()
})

test('a service call not named as a read is refused, a service added later among them', async () => {
  const { transport } = liveTransport()
  const added = { list: vi.fn(), purge: vi.fn() }
  const later = vi.fn()
  Object.assign(transport.services, { trash: added, wipe: later })
  const readOnly = readOnlyConversationTransport(transport)
  const services = readOnly.services as unknown as Record<string, unknown>
  await (services.trash as typeof added).purge()
  await (services.trash as typeof added).list()
  await (services.wipe as typeof later)()
  expect(added.purge).not.toHaveBeenCalled()
  expect(added.list).not.toHaveBeenCalled()
  expect(later).not.toHaveBeenCalled()
})

test('one read-only transport per live one, and the session it reads is the live one’s', () => {
  const { transport } = liveTransport()
  const readOnly = readOnlyConversationTransport(transport)
  expect(readOnlyConversationTransport(transport)).toBe(readOnly)
  expect(liveConversationTransport(readOnly)).toBe(transport)
  expect(liveConversationTransport(transport)).toBe(transport)
})

test('a refusal names the machine as it is called when it refuses', async () => {
  const { transport } = liveTransport()
  const readOnly = readOnlyConversationTransport(transport)
  await expect(readOnly.send({} as never)).resolves.toMatchObject({
    message: 'Read only until build-box is connected.',
  })
  // Renamed in Settings meanwhile: the same read-only transport says the new name.
  ;(transport as { environment: { label: string } }).environment.label = 'render-box'
  await expect(readOnlyConversationTransport(transport).send({} as never)).resolves.toMatchObject({
    message: 'Read only until render-box is connected.',
  })
})
