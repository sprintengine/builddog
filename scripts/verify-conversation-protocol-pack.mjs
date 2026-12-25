// Exercise the actual tarball in both module systems, including its portable
// presentation helpers. No registry publication or network dependency is needed.
import assert from 'node:assert/strict'

import { withPackedPackages } from './lib/packed-packages.mjs'

const NAME = 'conversation-protocol'
await withPackedPackages('conversation-protocol-pack-', [NAME], async ({ load, typecheck }) => {
  for (const loaded of await load(NAME)) {
    assert.equal(loaded.CONVERSATION_CAPABILITY, 'conversations')
    assert.equal(
      loaded.parseConversationClientFrame({ type: 'command', commandId: 'c-0', command: { kind: 'interrupt' } })
        .commandId,
      'c-0',
    )
    assert.equal(loaded.inferConversationToolKind('Read'), 'file_read')
    assert.equal(
      loaded.presentToolItem({ name: 'Read', input: { path: '/workspace/notes.md' } }).title,
      'Read notes.md',
    )
    assert.equal(loaded.summarizeToolGroup([{ name: 'Read' }]), 'Read 1 file')
    assert.equal(loaded.CONVERSATION_MODELS_CAPABILITY, 'conversation-models')
    assert.deepEqual(
      loaded.parseConversationClientFrame({
        type: 'command',
        commandId: 'c-1',
        command: { kind: 'setModel', modelId: 'm' },
      }).command,
      { kind: 'setModel', modelId: 'm' },
    )
    assert.deepEqual(
      loaded.parseConversationWireModels({
        cli: 'claude-code',
        cliLabel: 'Claude Code',
        liveModelSwitch: true,
        options: [{ id: 'm', label: 'Model M' }],
      }).options,
      [{ id: 'm', label: 'Model M' }],
    )
    // The event layer and the client's server-frame validator ship from the entry too.
    assert.equal(loaded.CONVERSATION_EVENT_TYPES.includes('approval_requested'), true)
    assert.equal(loaded.isConversationEventType('tool_started'), true)
    assert.equal(loaded.isConversationEventType('provider_native'), false)
    assert.equal(
      loaded.parseConversationServerFrame({ type: 'synchronized', seq: 4, generation: 'log-1' }).generation,
      'log-1',
    )
    // The full contract's commands.
    assert.equal(loaded.CONVERSATION_PROTOCOL_VERSION, 1)
    assert.equal(
      loaded.parseConversationClientMessage({
        type: 'command',
        commandId: 'c-2',
        command: { kind: 'resolvePlan', requestId: 'r-1', decision: 'approve' },
      }).command.decision,
      'approve',
    )
    assert.deepEqual(loaded.parseConversationCreateRequest({ workspaceId: 'w', allowedTools: ['Write'] }).request, {
      workspaceId: 'w',
      allowedTools: ['Write'],
    })
  }
  const consumer = `import { presentToolItem, parseConversationClientFrame, parseConversationWireModels, isConversationEventType, parseConversationClientMessage, type ConversationClientFrame, type ConversationClientMessage, type ConversationCreateRequest, type ConversationEvent, type ConversationStreamFrame, type ConversationToolKind, type ConversationWireModels } from '@builddog/conversation-protocol'
const kind: ConversationToolKind = 'file_read'
const frame: ConversationClientFrame | null = parseConversationClientFrame({ type: 'command', commandId: 'c-0', command: { kind: 'interrupt' } })
const models: ConversationWireModels | null = parseConversationWireModels(null)
const event: ConversationEvent = { id: 'e', seq: 1, sessionId: 's', workspaceId: 'w', agentId: 'a', providerId: 'p', modelId: 'm', type: 'turn_started', createdAt: 0 }
const streamed: ConversationStreamFrame = { type: 'event', event }
const message: ConversationClientMessage | null = parseConversationClientMessage({ type: 'command', commandId: 'c-1', command: { kind: 'interrupt' } })
const create: ConversationCreateRequest = { workspaceId: 'w', allowedTools: ['Write'] }
console.log(presentToolItem({ name: 'Read', kind }), frame, models, streamed, isConversationEventType(event.type), message, create)
`
  typecheck(consumer, { compilerOptions: { types: [] } })
  console.log('conversation-protocol pack verification passed (ESM, CommonJS, Node16 declarations)')
})
