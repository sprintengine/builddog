import type { ConversationEvent, ConversationCapabilities } from '../../shared/conversation-runtime'
import type { ConversationProviderAdapter, MockAdapterSessionInput } from './conversation-provider-adapter'
import { inferConversationToolKind } from '../../shared/conversation/toolKind'
import { MOCK_REPLAY_NAMES, mockReplayRecording, parseMockReplay, playMockReplay } from './mock-replay'
export type * from './conversation-provider-adapter'

export const MOCK_CONVERSATION_CAPABILITIES: ConversationCapabilities = {
  tools: true,
  approvals: true,
  questions: true,
  planMode: true,
  images: true,
  skills: 'native',
  reasoningEfforts: null,
  interrupt: true,
  resume: false,
  subagents: true,
  messageSubagent: true,
  cost: false,
  contextMeter: false,
  liveModelSwitch: false,
}

export function createMockConversationProvider(
  capabilities: Partial<ConversationCapabilities> = {},
): ConversationProviderAdapter {
  return {
    id: 'mock-provider',
    // not-copy: the mock provider is a test double, and only tests read what it says.
    displayName: 'Mock provider',
    capabilities: { ...MOCK_CONVERSATION_CAPABILITIES, ...capabilities },
    listModels: () => ['mock-model'],
    startSession(input) {
      return [event(input, 'session_started'), event(input, 'session_ready')]
    },
    // The person's words for a sub-agent come back as an ordinary turn (the
    // runtime asks the chat's model to pass them on), so there is nothing to
    // arm here.
    expectSubagentMessage() {},
    sendTurn(input) {
      // A recorded turn, played at its own pace (`/replay <name> <speed>`,
      // mock-replay.ts): through this same stream, so that everything after
      // the provider sees a normal turn.
      const replay = parseMockReplay(input.message)
      if (replay) {
        const steps = mockReplayRecording(replay.name)
        if (!steps)
          return [
            event(input, 'turn_started', { turnId: input.turnId }),
            event(input, 'turn_failed', {
              turnId: input.turnId,
              reason: 'provider',
              // not-copy: the mock provider is a test double, and only tests read what it says.
              message: `No recording is named ${replay.name}. The recordings are ${MOCK_REPLAY_NAMES.join(', ')}.`,
            }),
          ]
        return playMockReplay(steps, {
          speed: replay.speed,
          turnId: input.turnId,
          signal: input.signal,
          toEvent: (step) => event(input, step.type, step.payload),
        })
      }
      // A background sub-agent, started and left running: the lane a message
      // to one agent is addressed by (its task id, under the tool call that
      // started it). The turn ends while the agent works on.
      if (input.message === '/subagent') {
        const toolUseId = `${input.turnId}_agent`
        return [
          event(input, 'turn_started', { turnId: input.turnId }),
          event(input, 'tool_started', {
            turnId: input.turnId,
            toolUseId,
            toolCallId: toolUseId,
            // not-copy: the name of the CLI's tool for agents, which the chat's rows compare.
            name: 'Agent',
            // not-copy: the name of the CLI's tool for agents, which the chat's rows compare.
            tool: 'Agent',
            // not-copy: the name of the CLI's tool for agents, which code compares.
            kind: inferConversationToolKind('Agent'),
            // not-copy: the mock provider is a test double, and only tests read what it says.
            input: { description: 'Mock sub-agent', prompt: 'Look around', run_in_background: true },
            // not-copy: the mock provider is a test double, and only tests read what it says.
            summary: 'Mock sub-agent',
          }),
          event(input, 'tool_output', {
            turnId: input.turnId,
            toolUseId,
            toolCallId: toolUseId,
            // not-copy: the mock provider is a test double, and only tests read what it says.
            output: 'Started in the background.',
            isError: false,
            status: 'ok',
          }),
          event(input, 'subagent_status', {
            toolUseId,
            taskId: `${input.turnId}_task`,
            status: 'running',
            background: true,
            subagentType: 'general-purpose',
            // not-copy: the mock provider is a test double, and only tests read what it says.
            description: 'Mock sub-agent',
          }),
          event(input, 'turn_completed', { turnId: input.turnId }),
        ]
      }
      if (input.message === '/tools') {
        return [
          event(input, 'turn_started', { turnId: input.turnId }),
          // not-copy-block: the names of the CLI's tools, which the chat's rows compare.
          ...[
            'Bash',
            'Edit',
            'Read',
            'Write',
            'Grep',
            'Glob',
            'WebFetch',
            'mcp__demo__call',
            'Agent',
            'TodoWrite',
            'CustomTool',
          ].flatMap((name, index) => {
            const toolUseId = `${input.turnId}_tool_${index}`
            return [
              event(input, 'tool_started', {
                turnId: input.turnId,
                toolUseId,
                toolCallId: toolUseId,
                name,
                tool: name,
                kind: inferConversationToolKind(name),
                input: { path: 'example.txt', oldText: 'before', newText: 'after' },
                summary: name,
              }),
              event(input, 'tool_output', {
                turnId: input.turnId,
                toolUseId,
                toolCallId: toolUseId,
                output: 'done',
                isError: false,
                status: 'ok',
              }),
            ]
          }),
          event(input, 'turn_completed', { turnId: input.turnId }),
        ]
      }
      return [
        event(input, 'turn_started', { turnId: input.turnId }),
        // not-copy: the mock provider is a test double, and only tests read what it says.
        event(input, 'content_delta', { turnId: input.turnId, text: `Mock response for: ${input.message}` }),
        event(input, 'approval_requested', {
          turnId: input.turnId,
          requestId: input.requestId,
          action: 'mock_approval',
          // not-copy: the mock provider is a test double, and only tests read what it says.
          summary: 'Mock provider requests approval to complete the turn.',
        }),
      ]
    },
    resolveApproval(input) {
      if (!input.approved) {
        return [
          event(input, 'approval_resolved', { turnId: input.turnId, requestId: input.requestId, approved: false }),
          event(input, 'turn_failed', { turnId: input.turnId, reason: 'approval_denied' }),
        ]
      }
      return [
        event(input, 'approval_resolved', { turnId: input.turnId, requestId: input.requestId, approved: true }),
        event(input, 'usage_updated', { turnId: input.turnId, inputTokens: 4, outputTokens: 8 }),
        event(input, 'turn_completed', { turnId: input.turnId }),
      ]
    },
    interrupt(input) {
      return [event(input, 'turn_failed', { reason: 'interrupted' })]
    },
    stopSession(input) {
      return [event(input, 'session_closed')]
    },
  }
}

function event(
  input: MockAdapterSessionInput,
  type: ConversationEvent['type'],
  payload?: Record<string, unknown>,
): ConversationEvent {
  return {
    id: '',
    sessionId: input.sessionId,
    workspaceId: input.workspaceId,
    agentId: input.agentId,
    providerId: input.providerId,
    modelId: input.modelId,
    type,
    createdAt: 0,
    payload,
  }
}
