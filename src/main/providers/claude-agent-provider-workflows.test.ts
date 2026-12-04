import { expect, test } from 'vitest'

import type { ConversationEvent } from '../../shared/conversation-runtime'
import { CLAUDE_AGENT_PROVIDER_ID, createClaudeAgentProvider } from './claude-agent-provider'
import type { MockAdapterTurnInput } from './conversation-provider-adapter'
import { workflowLaneId } from '../../../packages/conversation-timeline/src/workflows'

// A workflow, as Claude Code reports it: the Workflow call, its one
// `local_workflow` task, and the phases and agents on that task's progress
// frames. The chat hears the workflow as a whole, each started agent as a
// lane under the call, and Stop on the call stops the workflow's task.

const TURN: MockAdapterTurnInput = {
  sessionId: 'conv_1',
  workspaceId: 'ws-1',
  agentId: 'agent-1',
  providerId: CLAUDE_AGENT_PROVIDER_ID,
  modelId: 'sonnet',
  workspaceRoot: '/Users/dev/app',
  turnId: 'turn_1',
  requestId: 'approval_1',
  message: 'Build the items with a workflow',
}

function harness() {
  const stopped: string[] = []
  const query = (params: { prompt: AsyncIterable<Record<string, unknown>> }) => {
    const pending: Record<string, unknown>[] = []
    let wake = null as (() => void) | null
    const push = (...messages: Record<string, unknown>[]) => {
      pending.push(...messages)
      wake?.()
    }
    void (async () => {
      for await (const _message of params.prompt)
        push(
          {
            type: 'assistant',
            parent_tool_use_id: null,
            message: {
              content: [
                { type: 'tool_use', id: 'toolu_flow', name: 'Workflow', input: { script: 'export const meta = {}' } },
              ],
            },
          },
          {
            type: 'system',
            subtype: 'task_started',
            task_id: 'task_flow',
            tool_use_id: 'toolu_flow',
            task_type: 'local_workflow',
            workflow_name: 'build-items',
            description: 'Build the items',
          },
          {
            type: 'user',
            parent_tool_use_id: null,
            message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_flow', content: 'Workflow launched' }] },
            tool_use_result: {
              status: 'async_launched',
              taskId: 'task_flow',
              taskType: 'local_workflow',
              runId: 'wf_1',
              transcriptDir: '/Users/dev/.claude/projects/app/s/subagents/workflows/wf_1',
            },
          },
          {
            type: 'system',
            subtype: 'task_progress',
            task_id: 'task_flow',
            tool_use_id: 'toolu_flow',
            usage: { total_tokens: 100, tool_uses: 1, duration_ms: 1000 },
            workflow_progress: [
              { type: 'workflow_phase', index: 1, title: 'Build' },
              { type: 'workflow_agent', index: 0, label: 'item-a', phaseIndex: 1, state: 'progress', startedAt: 5 },
              { type: 'workflow_agent', index: 1, label: 'item-b', phaseIndex: 1, state: 'start', queuedAt: 5 },
            ],
          },
          { type: 'result', subtype: 'success', is_error: false, result: 'Started the workflow.', session_id: 'n' },
        )
    })()
    return {
      async *[Symbol.asyncIterator]() {
        for (;;) {
          if (!pending.length) await new Promise<void>((resolve) => (wake = resolve))
          while (pending.length) yield pending.shift()!
        }
      },
      interrupt: async () => undefined,
      setPermissionMode: async () => undefined,
      stopTask: (taskId: string) => {
        stopped.push(taskId)
        return Promise.resolve()
      },
    }
  }
  const adapter = createClaudeAgentProvider({
    loadQuery: (async () => query) as never,
    resolveExecutable: async () => '/fake/bin/claude',
    buildEnv: () => ({ PATH: '/usr/bin' }),
    childAnswerTimeoutMs: 20,
  })
  return { adapter, stopped }
}

test('a workflow is reported whole, its running agent gets a lane under the call, and Stop on the call stops it', async () => {
  const { adapter, stopped } = harness()
  await adapter.startSession(TURN)
  const events: ConversationEvent[] = []
  for await (const event of (await adapter.sendTurn(TURN)) as AsyncIterable<ConversationEvent>) events.push(event)
  const reports = events.filter((event) => event.type === 'workflow_updated')
  expect(reports.length).toBeGreaterThan(0)
  const last = reports.at(-1)!.payload as Record<string, unknown>
  expect(last.name).toBe('build-items')
  expect(last.toolUseId).toBe('toolu_flow')
  expect((last.agents as { state: string }[]).map((agent) => agent.state)).toEqual(['running', 'queued'])
  const lanes = events.filter((event) => event.type === 'tool_started' && event.payload?.subagentLane === true)
  expect(lanes.map((event) => event.payload?.toolUseId)).toEqual([workflowLaneId('task_flow', 0)])
  expect(lanes[0].payload?.parentToolUseId).toBe('toolu_flow')
  expect(await adapter.stopSubagent('conv_1', 'toolu_flow')).toBe(true)
  expect(stopped).toEqual(['task_flow'])
  await adapter.disposeAll()
})
