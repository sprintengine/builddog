import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { connect } from '../../../packages/client-runtime/src/public'
import {
  STUDIO_AGENT_RUNTIMES_CAPABILITY,
  STUDIO_AGENT_SETUP_CAPABILITY,
  STUDIO_EXTENSIONS_CAPABILITY,
} from '../../../packages/studio-protocol/src/public'
import { createNodeStudioPlatform, resetStudioPlatform } from '../platform/platform'
import { createStudioCore } from './studio-core'
import { createStudioGateway } from './studio-gateway'
import { createStudioRpc } from './studio-rpc'

// The agent CLIs and their setup are the core's (studio-agent-services.ts), so
// a core composed under plain Node, as the desktop's server out of process and
// a server on a WSL or SSH machine compose it, serves `agent-runtimes` and
// `agent-setup` without anything the desktop's shell hands it.

/** A program that answers the protocol's first question, which is what adding an agent asks of it. */
const TINY_AGENT = `#!${process.execPath}
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line)
  const answer = method === 'initialize'
    ? { result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } }
    : { error: { code: -32601, message: 'Method not found' } }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...answer }) + '\\n')
})
`

let scratch = ''
let savedHome: string | undefined

beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'se-studio-agent-services-')))
  savedHome = process.env.HOME
  process.env.HOME = join(scratch, 'home')
  await mkdir(process.env.HOME, { recursive: true })
})

afterAll(async () => {
  if (savedHome === undefined) delete process.env.HOME
  else process.env.HOME = savedHome
  resetStudioPlatform()
  if (scratch) await rm(scratch, { recursive: true, force: true })
})

test('a server core serves the agent CLIs and their setup, over the files in its own data directory', async () => {
  const dataDir = join(scratch, 'data')
  const core = createStudioCore(createNodeStudioPlatform({ dataDir, packaged: false, version: '0.0.0-test' }), {
    role: 'server',
  })
  const gateway = createStudioGateway(core)
  const rpc = createStudioRpc(core, gateway)
  const client = await connect({
    transport: rpc.shellTransport(),
    client: { name: 'Studio desktop', kind: 'desktop' },
    heartbeat: false,
  })
  try {
    assert.ok(client.supports(STUDIO_AGENT_RUNTIMES_CAPABILITY), 'agent-runtimes is advertised')
    assert.ok(client.supports(STUDIO_AGENT_SETUP_CAPABILITY), 'agent-setup is advertised')

    const builtin = await client.request('builtinSkills.list', {})
    assert.ok(Array.isArray(builtin.skills))
    // An agent that the person added is in the list that the pickers read, though this server holds no extensions.
    const command = join(scratch, 'tiny.cjs')
    await writeFile(command, TINY_AGENT, { mode: 0o755 })
    const saved = await client.request('customAgents.save', {
      commandId: 'add-tiny',
      agent: { name: 'Tiny', command, args: [], env: [] },
    })
    assert.ok(saved.ok, JSON.stringify(saved))
    assert.equal(client.supports(STUDIO_EXTENSIONS_CAPABILITY), false)
    const listed = await client.request('cliPlugins.list', {})
    assert.ok(listed.ok && listed.plugins.some((plugin) => plugin.id === saved.agent.id))
    // The version check is this core's: its switch answers here.
    assert.deepEqual(await client.request('cliVersions.setEnabled', { commandId: 'checks-off', enabled: false }), {
      enabled: false,
    })
  } finally {
    client.close()
    await rpc.stop().catch(() => undefined)
    await gateway.shutdown()
    await core.shutdown()
  }
})
