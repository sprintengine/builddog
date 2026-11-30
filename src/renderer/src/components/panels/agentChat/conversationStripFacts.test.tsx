// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'

import { useConversationStripFacts } from './conversationStripFacts'
import type { ChatEnvironment } from './conversationTransport'

// The strip under the composer marks the machine a chat runs on, read off the
// chat's address (its transport's environment), never off the record this
// window keeps of it: the same for an SSH machine's chat, a WSL
// distribution's and a paired desktop's, and nothing for this computer's.

;(window as unknown as { api: unknown }).api = {
  platform: 'darwin',
  sshEnvironmentsList: async () => [
    { id: 'm1', label: 'build-box', destination: 'dev@build-box', resolved: { hostname: 'build-box.lan', port: 22 } },
  ],
  onSshEnvironmentsChanged: () => () => {},
}

const roots: Array<() => void> = []
afterEach(() => {
  for (const unmount of roots.splice(0)) act(() => unmount())
})

async function machineOf(environment: ChatEnvironment) {
  let seen: ReturnType<typeof useConversationStripFacts>['machine'] = null
  function Probe() {
    seen = useConversationStripFacts({
      workspaceId: 'w1',
      agentId: 'agent-1',
      // A record that says nothing of where it runs: the address does.
      workspace: { id: 'w1', name: 'Chat', folderPath: '/srv/app' } as never,
      workspaceRoot: null,
      transport: { environment },
    }).machine
    return null
  }
  const host = document.createElement('div')
  const root = createRoot(host)
  roots.push(() => root.unmount())
  await act(async () => {
    root.render(React.createElement(Probe))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return seen as { name: string; identity: { id: string } } | null
}

test("an SSH machine's chat is marked by that machine, named as it is saved here", async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const machine = await machineOf({ id: null, label: 'build-box', route: 'ssh:m1' })
  expect(machine?.name).toBe('build-box')
  expect(machine?.identity.id).toContain('build-box.lan')
})

test("a WSL distribution's chat is marked by the distribution", async () => {
  const machine = await machineOf({ id: null, label: 'WSL: Ubuntu', route: 'wsl:Ubuntu' })
  expect(machine?.name).toBe('Ubuntu')
})

test("a paired desktop's chat is marked by that desktop's name", async () => {
  const machine = await machineOf({ id: null, label: 'desk-a', route: 'tailnet:c1' })
  expect(machine?.name).toBe('desk-a')
})

test("this computer's chat wears no mark", async () => {
  expect(await machineOf({ id: null, label: null, route: null })).toBeNull()
})
