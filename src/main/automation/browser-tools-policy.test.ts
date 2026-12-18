import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../../server/policy/machine-policy'
import { createBrowserTools, type BrowserToolsDeps } from './browser-tools'

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

// Nothing behind the tools is reached when the policy refuses them, so every
// dependency throws if it is touched.
const untouchable = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error('a refused tool reached the browser')
    },
  },
)

test('a policy that turns the browser off refuses every browser tool in words', async () => {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { browser: { enabled: false } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  const tools = createBrowserTools({
    manager: untouchable,
    control: untouchable,
    recorder: untouchable,
    hasWorkspace: () => true,
  } as unknown as BrowserToolsDeps)
  assert.ok(tools.length > 0)
  for (const tool of tools) {
    const result = await tool.handler({ workspaceId: 'ws-1', url: 'https://example.com' })
    assert.equal(result.isError, true, tool.name)
    assert.match(JSON.stringify(result), /policy_blocked/u, tool.name)
    assert.match(JSON.stringify(result), /Acme manages BuildDog/u, tool.name)
  }
})
