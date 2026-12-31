import assert from 'node:assert/strict'
import { test } from 'vitest'

import { combinedAgentActivity } from '../../../../../shared/conversation/activity'
import { WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import { withListedAgents } from '../sidebar/restingChats'
import type { EnvironmentChatSourceView } from './remoteSessionsModel'
import { chatsAskingAtRest } from './useChatsAskingAtRest'

const source = (route: string, phases: Record<string, string>) =>
  ({
    route,
    entry: {
      conversations: Object.entries(phases).map(([workspaceId, phase]) => ({
        workspaceId,
        agentId: 'agent-1',
        providerId: 'claude',
        modelId: 'opus',
        phase,
        updatedAt: 5,
      })),
    },
  }) as unknown as EnvironmentChatSourceView

test('a chat here whose question outlived its session needs the person, until a session says otherwise', () => {
  const asking = chatsAskingAtRest([
    source('ssh:build-box', { elsewhere: 'waiting_for_input' }),
    source(WINDOW_STUDIO_ROUTE, { asked: 'waiting_for_input', done: 'completed' }),
  ])
  assert.deepEqual(Object.keys(asking), ['asked'])
  assert.equal(combinedAgentActivity('idle', withListedAgents([], asking.asked!)), 'needs-input')
  const answered = { ...asking.asked![0]!, sessionId: 'live', status: 'active' as const, phase: 'running' as const }
  assert.equal(combinedAgentActivity('idle', withListedAgents([answered], asking.asked!)), 'working')
})
