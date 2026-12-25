// Exercise the Studio protocol's, the client runtime's, the agent SDK's and the
// conversation timeline's and view's tarballs the way a third party installs them: packed,
// installed together with the conversation protocol's tarball they depend on
// (no registry, no network; React is this repository's own copy), and loaded
// from both module systems, with Node16 declarations checked by a consumer
// that imports them by name, the view's example among them.
import assert from 'node:assert/strict'
import { copyFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { withPackedPackages } from './lib/packed-packages.mjs'

const root = resolve(import.meta.dirname, '..')
const PACKAGES = [
  'conversation-protocol',
  'studio-protocol',
  'client-runtime',
  'agent-sdk',
  'conversation-timeline',
  'conversation-view',
]
// The view's peer, from this repository rather than a registry.
const REACT = ['react', 'react-dom', '@types/react', '@types/react-dom'].map((name) => join(root, 'node_modules', name))

async function check({ fixture, load, typecheck }) {
  for (const loaded of await load('studio-protocol')) {
    assert.equal(loaded.STUDIO_PROTOCOL_VERSION, 1)
    // The conversation contract arrives through the dependency, not a copy.
    assert.equal(loaded.CONVERSATION_CAPABILITY, 'conversations')
    assert.equal(
      loaded.parseConversationClientMessage({ type: 'command', commandId: 'c-0', command: { kind: 'interrupt' } }).type,
      'command',
    )
    assert.deepEqual(
      loaded.parseStudioMethodParams('conversation.send', {
        key: { workspaceId: 'w', agentId: 'a' },
        commandId: 'c-1',
        message: 'hi',
      }),
      { ok: true, params: { key: { workspaceId: 'w', agentId: 'a' }, commandId: 'c-1', message: 'hi' } },
    )
    assert.equal(loaded.STUDIO_METHODS['conversation.create'].scope, 'conversation:create')
    assert.equal(
      loaded.parseStudioServerFrame({ t: 'frame', sub: 's', frame: { type: 'synchronized', seq: 1, generation: 'g' } })
        .frame.seq,
      1,
    )
  }
  for (const loaded of await load('client-runtime')) {
    assert.equal(typeof loaded.connect, 'function')
    assert.equal(typeof loaded.ConnectionSupervisor, 'function')
    assert.equal(
      loaded.connectionRetryDelayMs(3, { baseMs: 1_000, maxMs: 60_000, jitter: 0 }, () => 0),
      4_000,
    )
    assert.equal(new loaded.StudioError('busy', 'Busy.').code, 'busy')
  }
  for (const loaded of await load('agent-sdk')) {
    assert.equal(typeof loaded.connect, 'function')
    assert.equal(typeof loaded.fromModuleConversationService, 'function')
    // The protocol arrives through the dependency, and the client's error is the class.
    assert.equal(loaded.STUDIO_PROTOCOL_VERSION, 1)
    assert.equal(new loaded.StudioError('busy', 'Busy.').code, 'busy')
    assert.equal(
      loaded.approvalRequestOf({ type: 'approval_requested', payload: { requestId: 'r', kind: 'plan', plan: 'p' } })
        .kind,
      'plan',
    )
  }
  for (const loaded of await load('agent-sdk', './node')) {
    assert.equal(typeof loaded.connectToStudio, 'function')
    assert.equal(
      loaded.studioDataDir({ env: {}, platform: 'darwin', home: '/Users/dev', exists: () => false }),
      '/Users/dev/Library/Application Support/BuildDog',
    )
  }
  for (const loaded of await load('conversation-timeline')) {
    assert.equal(typeof loaded.createConversationFollower, 'function')
    assert.equal(typeof loaded.deriveConversationTimelineRows, 'function')
    assert.equal(loaded.checkConversationTimelineProtocol({ protocolVersion: 1 }).ok, true)
    assert.equal(loaded.projectConversation([], []).entries.length, 0)
  }
  for (const loaded of await load('conversation-view')) {
    assert.equal(typeof loaded.ConversationView, 'function')
    assert.ok(loaded.SE_TOKENS.includes('bg'))
    assert.equal(loaded.themeStyle('dark')['--se-text'], '#ececec')
  }
  for (const [name, file, dependency] of [
    ['client-runtime', 'protocol.js', '@builddog/studio-protocol'],
    ['agent-sdk', 'runtime.js', '@builddog/client-runtime'],
    ['conversation-timeline', 'protocol.js', '@builddog/conversation-protocol'],
    ['conversation-view', 'timeline.js', '@builddog/conversation-timeline'],
  ]) {
    const source = readFileSync(join(fixture, 'node_modules', '@builddog', name, 'dist', 'esm', file), 'utf8')
    assert.match(source, new RegExp(dependency.replace('/', '\\/')))
  }
  const sdkSource = readFileSync(
    join(fixture, 'node_modules', '@builddog', 'agent-sdk', 'dist', 'esm', 'protocol.js'),
    'utf8',
  )
  assert.match(sdkSource, /@builddog\/studio-protocol/)
  const studioSource = readFileSync(
    join(fixture, 'node_modules', '@builddog', 'studio-protocol', 'dist', 'esm', 'conversation.js'),
    'utf8',
  )
  assert.match(studioSource, /@builddog\/conversation-protocol/)

  const consumer = `import { parseStudioServerFrame, STUDIO_METHODS, parseConversationServerFrame, type StudioMethodResult, type StudioWelcomeFrame, type ConversationEvent, type ConversationThread } from '@builddog/studio-protocol'
const listed: StudioMethodResult<'conversation.list'> = { conversations: [] as ConversationThread[] }
const welcome: StudioWelcomeFrame | null = null
const event: ConversationEvent | null = null
console.log(parseStudioServerFrame({}), STUDIO_METHODS['conversation.list'].scope, parseConversationServerFrame({}), listed, welcome, event)
import { ConnectionSupervisor, type ConnectionState, connect as connectRuntime } from '@builddog/client-runtime'
const supervised: ConnectionState | null = null
console.log(ConnectionSupervisor, supervised, connectRuntime)
import { connect, approvalRequestOf, StudioError, type StudioClient, type Conversation, type ConversationEventStream } from '@builddog/agent-sdk'
import { connectToStudio, socketTransport } from '@builddog/agent-sdk/node'
const client: StudioClient | null = null
const conversation: Conversation | null = null
const stream: ConversationEventStream | null = null
console.log(connect, approvalRequestOf, new StudioError('x', 'y').code, client, conversation, stream, connectToStudio, socketTransport)
import { createConversationFollower, type ConversationTimelineRow, type ConversationFollowSource } from '@builddog/conversation-timeline'
import { ConversationView, type ConversationViewProps } from '@builddog/conversation-view'
const row: ConversationTimelineRow | null = null
const followSource: ConversationFollowSource | null = null
const props: ConversationViewProps | null = null
console.log(createConversationFollower, row, followSource, ConversationView, props)
`
  copyFileSync(
    join(root, 'packages', 'conversation-view', 'examples', 'ReadOnlyConversation.tsx'),
    join(fixture, 'ReadOnlyConversation.tsx'),
  )
  typecheck(consumer, {
    compilerOptions: { jsx: 'react-jsx', types: ['node'], typeRoots: [join(root, 'node_modules', '@types')] },
    include: ['ReadOnlyConversation.tsx'],
  })
  console.log(
    'studio-protocol, client-runtime, agent-sdk, conversation-timeline and conversation-view pack verification passed (ESM, CommonJS, Node16 declarations)',
  )
}

await withPackedPackages('studio-packages-pack-', PACKAGES, check, ['--install-links', ...REACT])
