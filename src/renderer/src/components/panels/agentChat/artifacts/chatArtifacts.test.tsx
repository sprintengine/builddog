// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'
import type { ConversationTransport } from '../conversationTransport'
import { useArtifactContent, useChatArtifacts } from './chatArtifacts'

const plan = { id: 'plan', title: 'Plan', format: 'document', versions: [{ version: 1, at: 1 }] } as StudioArtifact
const key = { workspaceId: 'w', agentId: 'a', workspaceRoot: '/repo' }

/** A paired chat's transport, which each view of the chat makes again over the one way to its machine. */
function pairedTransport(machine: object, followed: () => void, read: () => void): ConversationTransport {
  return {
    keptUnder: machine,
    followArtifacts: (_: unknown, follower: { onArtifacts(list: readonly StudioArtifact[]): void }) => {
      followed()
      queueMicrotask(() => follower.onArtifacts([plan]))
      return () => undefined
    },
    readArtifact: async () => {
      read()
      return { ok: true, read: { version: 1, content: 'The plan' } }
    },
  } as unknown as ConversationTransport
}

function Reader({ transport }: { transport: ConversationTransport }) {
  const artifacts = useChatArtifacts(transport, key)
  const { read } = useArtifactContent(transport, key, 'plan', 1)
  return (
    <p>
      {artifacts?.length ?? 'none yet'} {read?.ok ? read.read.content : ''}
    </p>
  )
}

const draw = async (transport: ConversationTransport) => {
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => {
    root.render(<Reader transport={transport} />)
  })
  return { host, close: () => act(() => root.unmount()) }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

test("a paired chat that is drawn again reads its artifacts once, whichever view's transport asks", async () => {
  const machine = {}
  const followed = vi.fn()
  const read = vi.fn()
  const first = await draw(pairedTransport(machine, followed, read))
  const second = await draw(pairedTransport(machine, followed, read))
  expect(second.host.textContent).toBe('1 The plan')
  expect(followed).toHaveBeenCalledTimes(1)
  expect(read).toHaveBeenCalledTimes(1)
  first.close()
  second.close()
})

test('a version that was read stays read long after the last view of the chat closed', async () => {
  const machine = {}
  const followed = vi.fn()
  const read = vi.fn()
  const first = await draw(pairedTransport(machine, followed, read))
  first.close()
  await act(async () => vi.advanceTimersByTime(600_000))
  const again = await draw(pairedTransport(machine, followed, read))
  expect(again.host.textContent).toBe('1 The plan')
  // What the chat has now is asked again; a version, which never changes, is not.
  expect(followed).toHaveBeenCalledTimes(2)
  expect(read).toHaveBeenCalledTimes(1)
  again.close()
})
