import { expect, test, vi } from 'vitest'

const acp = vi.hoisted(() => ({
  probeAcpConversationCommands: vi.fn(async () => [{ name: 'plan', source: 'cli' as const }]),
}))
vi.mock('../providers/acp-conversation-provider', () => ({
  ACP_PROFILES: [{ cli: 'cursor' }, { cli: 'opencode' }, { cli: 'grok' }, { cli: 'kimi-code' }],
  probeAcpConversationCommands: acp.probeAcpConversationCommands,
}))

import { setMachinePolicyForTests } from '../../server/policy/machine-policy'
import { probeConversationCommands } from './probe'
import { conversationCommandsFor } from './registry'

test('a CLI that lists its commands only inside a session is not started to ask', async () => {
  for (const cli of ['cursor', 'opencode', 'kimi-code'])
    expect(await probeConversationCommands({ cli, cwd: '/Users/dev/app' })).toBeNull()
  expect(acp.probeAcpConversationCommands).not.toHaveBeenCalled()
})

test('a CLI whose handshake carries its commands is asked', async () => {
  expect(await probeConversationCommands({ cli: 'grok', cwd: '/Users/dev/app' })).toEqual([
    { name: 'plan', source: 'cli' },
  ])
  expect(acp.probeAcpConversationCommands).toHaveBeenCalledOnce()
})

test('a CLI that the managed policy refuses is not started to list its commands', async () => {
  acp.probeAcpConversationCommands.mockClear()
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { allow: ['codex'] } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    expect(await probeConversationCommands({ cli: 'grok', cwd: '/Users/dev/managed' })).toBeNull()
    expect(acp.probeAcpConversationCommands).not.toHaveBeenCalled()
    expect(conversationCommandsFor('grok', '/Users/dev/managed').error).toMatch(/Acme manages BuildDog/u)
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})
