import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import type { ContainerAgentSetups as Upload } from '../../../../packages/studio-protocol/src/agent-sync'
import type { DesktopAgentSetup } from '../../../server/agent-sync/container-setups'
import { ContainerAgentSetups } from './container-agent-setups'

// The desktop sends its agents' setups into each chat's container: all of
// them when the container connects, and afterwards only those whose checksum
// changed since that container was last sent them. The container's server is
// a stand-in that records what each upload held.

function setup(item: string, checksum: string): DesktopAgentSetup {
  return {
    item,
    folder: '/Users/dev/.builddog/agents/claude',
    files: [{ path: 'CLAUDE.md', bytes: Buffer.from('hi'), executable: false }],
    checksum: checksum.repeat(64),
  }
}

function harness(options: { serves?: boolean; running?: string[] } = {}) {
  let desktop: DesktopAgentSetup[] = [setup('setup:claude-code', 'a'), setup('setup:codex', 'b')]
  const received = new Map<string, string[][]>()
  const bytes = new Map<string, Buffer>()
  const client = (id: string): StudioClient =>
    ({
      supports: (capability: string) => capability === 'container-agent-setups' && options.serves !== false,
      request: async (method: string, params: Record<string, unknown>) => {
        if (method === 'uploads.begin') return { uploadId: `u-${id}`, chunkBytes: 1 << 20 }
        if (method === 'uploads.append') {
          const data = Buffer.from(params.dataBase64 as string, 'base64')
          bytes.set(
            params.uploadId as string,
            Buffer.concat([bytes.get(params.uploadId as string) ?? Buffer.alloc(0), data]),
          )
          return { received: data.length }
        }
        if (method === 'agentSync.receiveSetups') {
          const upload = JSON.parse(bytes.get(params.uploadId as string)!.toString('utf8')) as Upload
          bytes.delete(params.uploadId as string)
          const items = upload.setups.map((each) => each.item)
          received.set(id, [...(received.get(id) ?? []), items])
          return { applied: items, failed: [] }
        }
        throw new Error(`unexpected ${method}`)
      },
    }) as unknown as StudioClient
  const setups = new ContainerAgentSetups({
    machines: {
      get: (id) => ({ container: { name: id } }),
      ownerClient: async (id) => ({ ok: true, client: client(id) }),
    },
    running: () => options.running ?? ['one'],
    context: () => ({ home: '/Users/dev', env: {}, platform: 'darwin', setup: 'builddog' }),
    read: async () => ({ setups: desktop, tooLarge: [] }),
  })
  return {
    setups,
    received,
    change: (next: DesktopAgentSetup[]) => void (desktop = next),
  }
}

test('a container that connects is sent every setup, and afterwards only the ones that changed', async () => {
  const { setups, received, change } = harness()
  await setups.carry('one')
  await setups.carryChanged()
  change([setup('setup:claude-code', 'c'), setup('setup:codex', 'b')])
  await setups.carryChanged()
  // Connected again after a rest, it is sent all of them, since its volume may have changed meanwhile.
  await setups.carry('one')
  assert.deepEqual(received.get('one'), [
    ['setup:claude-code', 'setup:codex'],
    ['setup:claude-code'],
    ['setup:claude-code', 'setup:codex'],
  ])
})

test('a change is sent into every running chat’s container, and a container from before it is sent nothing', async () => {
  const running = harness({ running: ['one', 'two'] })
  await running.setups.carryChanged()
  assert.deepEqual([...running.received.keys()].sort(), ['one', 'two'])

  const old = harness({ serves: false })
  await old.setups.carry('one')
  assert.equal(old.received.size, 0)
})
