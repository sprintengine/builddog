import { test } from 'vitest'
import assert from 'node:assert/strict'
import { combinedAgentActivity } from '../../../../../shared/conversation/activity'
import type { ConversationSessionSummary } from '../../../../../shared/conversation-runtime'
import {
  conversationFinishedAt,
  conversationLastInputAt,
  conversationLineMark,
  conversationLineText,
  conversationsWithTabs,
  workspaceIsWorking,
} from './conversationLines'
import type { TerminalSessionSnapshot } from '../../../../../shared/ipc/terminal'

const session = (
  status: ConversationSessionSummary['status'],
  lastAssistantText?: string,
): ConversationSessionSummary => ({
  sessionId: 'conversation-1',
  workspaceId: 'workspace-1',
  agentId: 'agent-1',
  providerId: 'provider-1',
  modelId: 'model-1',
  status,
  createdAt: 1,
  updatedAt: 2,
  lastAssistantText,
})

test('conversation lines use the sidebar status idiom', () => {
  assert.equal(conversationLineText(session('awaiting_approval')), 'Needs approval')
  assert.equal(conversationLineText(session('active')), 'Thinking')
  assert.equal(conversationLineText({ ...session('active'), currentToolTitle: 'Reading files' }), 'Reading files')
  assert.equal(conversationLineText(session('failed')), 'Failed')
  assert.equal(conversationLineText(session('ready', 'The checks pass.')), 'The checks pass.')
  assert.equal(combinedAgentActivity('working', [session('awaiting_approval')]), 'needs-input')
  assert.equal(combinedAgentActivity('idle', [session('active')]), 'working')
  assert.equal(combinedAgentActivity('failed', [session('ready')]), 'failed')
})

test('a chat that is still working does not read as failed', () => {
  const reviewer = { ...session('failed'), sessionId: 'conversation-2', agentId: 'agent-reviewer' }
  // Another agent in the chat failed, but this one is still at work.
  assert.equal(combinedAgentActivity('idle', [session('active'), reviewer]), 'working')
  assert.equal(combinedAgentActivity('failed', [session('active')]), 'working')
  // Once nothing is running, the chat's own failure shows.
  assert.equal(combinedAgentActivity('idle', [session('failed')]), 'failed')
  // A sub-agent's failure is its parent's to handle, so it never marks the chat.
  const subagents = new Set(['agent-reviewer'])
  assert.equal(combinedAgentActivity('idle', [session('ready'), reviewer], subagents), 'idle')
  assert.equal(combinedAgentActivity('idle', [session('failed'), reviewer], subagents), 'failed')
})

test('a chat line names the CLI it rides, the way a terminal line does', () => {
  const claude = conversationLineMark({ providerId: 'claude-agent', modelId: 'default', displayName: 'Mara Quill' })
  assert.equal(claude.cli, 'claude-code')
  assert.equal(claude.runtimeLabel, 'Claude Code chat')
  assert.equal(claude.tooltip, 'Mara Quill · Claude Code chat · default')
  assert.equal(conversationLineMark({ providerId: 'codex-agent', modelId: 'gpt-5' }).cli, 'codex')
  const api = conversationLineMark({ providerId: 'openai-compatible-api', modelId: 'model-1' })
  assert.equal(api.cli, null)
  assert.equal(api.tooltip, 'Chat · model-1')
})

test('a resting chat counts from when its last turn ended, not from its last update', () => {
  const finished = { ...session('ready', 'Done.'), updatedAt: 900, lastTurnEndedAt: 500 }
  assert.equal(conversationFinishedAt(finished), 500)
  assert.equal(conversationFinishedAt({ ...session('failed'), lastTurnEndedAt: 400 }), 400)
  // A turn in flight or waiting on a person has no finished time to show.
  assert.equal(conversationFinishedAt({ ...session('active'), lastTurnEndedAt: 500 }), null)
  assert.equal(conversationFinishedAt({ ...session('awaiting_approval'), lastTurnEndedAt: 500 }), null)
  // Nothing has finished yet.
  assert.equal(conversationFinishedAt(session('ready')), null)
})

test("a chat's last input is the person's last message, not a model or permission change", () => {
  // `updatedAt` (2) moved on a setting change after the message at 1.5.
  assert.equal(conversationLastInputAt({ ...session('ready'), lastUserMessageAt: 1.5 }), 1.5)
  // Nothing sent yet: opening the chat is the last thing the person did.
  assert.equal(conversationLastInputAt(session('ready')), 1)
})

test('the last-reply line reads as prose, not as the markdown it was written in', () => {
  assert.equal(
    conversationLineText(session('ready', '## Summary\n\nThe **build** passes and `npm test` is *green*.')),
    'Summary The build passes and npm test is green.',
  )
})

test('a chat line names the CLI it rides, the way a terminal line does', () => {
  const claude = conversationLineMark({ providerId: 'claude-agent', modelId: 'default', displayName: 'Mara Quill' })
  assert.equal(claude.cli, 'claude-code')
  assert.equal(claude.runtimeLabel, 'Claude Code chat')
  assert.equal(claude.tooltip, 'Mara Quill · Claude Code chat · default')
  assert.equal(conversationLineMark({ providerId: 'codex-agent', modelId: 'gpt-5' }).cli, 'codex')
  const api = conversationLineMark({ providerId: 'openai-compatible-api', modelId: 'model-1' })
  assert.equal(api.cli, null)
  assert.equal(api.tooltip, 'Chat · model-1')
})

test('a resting chat counts from when its last turn ended, not from its last update', () => {
  const finished = { ...session('ready', 'Done.'), updatedAt: 900, lastTurnEndedAt: 500 }
  assert.equal(conversationFinishedAt(finished), 500)
  assert.equal(conversationFinishedAt({ ...session('failed'), lastTurnEndedAt: 400 }), 400)
  // A turn in flight or waiting on a person has no finished time to show.
  assert.equal(conversationFinishedAt({ ...session('active'), lastTurnEndedAt: 500 }), null)
  assert.equal(conversationFinishedAt({ ...session('awaiting_approval'), lastTurnEndedAt: 500 }), null)
  // Nothing has finished yet.
  assert.equal(conversationFinishedAt(session('ready')), null)
})

test('a row draws one chat line per chat tab', () => {
  const layout = {
    layout: {
      type: 'row',
      children: [
        {
          type: 'tabset',
          children: [
            { type: 'tab', component: 'agent', config: { agentId: 'agent-1' } },
            { type: 'tab', component: 'agent', config: { agentId: 'agent-2' } },
          ],
        },
      ],
    },
  }
  const tabbed = { ...session('ready'), sessionId: 'current', updatedAt: 5 }
  const superseded = { ...session('failed'), sessionId: 'superseded', updatedAt: 3 }
  const second = { ...session('active'), sessionId: 'second', agentId: 'agent-2' }
  const untabbed = { ...session('failed'), sessionId: 'untabbed', agentId: 'agent-closed' }
  assert.deepEqual(
    conversationsWithTabs([superseded, untabbed, tabbed, second], layout).map((entry) => entry.sessionId),
    ['current', 'second'],
  )
  assert.deepEqual(conversationsWithTabs([tabbed], null), [])
})

test('a terminal agent mid-turn holds Settle while another waits at a prompt', () => {
  const terminal = (kind: 'working' | 'idle', processAlive = true) =>
    ({ sessionId: `pty-${kind}`, kind: 'agent', processAlive, activity: { kind, since: 1 } }) as TerminalSessionSnapshot
  // The row reads `needs-input` (the prompt outranks working), and the working
  // agent beside it still counts.
  assert.equal(workspaceIsWorking('needs-input', [], [terminal('idle'), terminal('working')]), true)
  assert.equal(workspaceIsWorking('needs-input', [], [terminal('idle')]), false)
  // One waiting at an empty prompt can be put away; one whose first message has
  // not reached it yet cannot, as the server says (`terminalAgentWorking`).
  const starting = { ...terminal('idle'), agentState: { phase: 'starting', since: 1, source: 'hook' } } as const
  assert.equal(workspaceIsWorking('idle', [], [starting]), false)
  assert.equal(workspaceIsWorking('idle', [], [{ ...starting, firstMessagePending: true }]), true)
  // A paused process runs no turn, whatever it last said.
  assert.equal(workspaceIsWorking('idle', [], [terminal('working', false)]), false)
})

test('a plain shell printing holds neither Settle nor the rest of the chat', () => {
  const session = (kind: 'agent' | 'terminal', activity: 'working' | 'idle') =>
    ({
      sessionId: `${kind}-${activity}`,
      kind,
      processAlive: true,
      activity: { kind: activity, since: 1 },
    }) as TerminalSessionSnapshot
  // A chat holding only a shell: the row's activity reads working off the
  // shell's output, and the chat settles all the same.
  assert.equal(workspaceIsWorking('working', [], [session('terminal', 'working')]), false)
  assert.equal(workspaceIsWorking('idle', [], [session('terminal', 'working')]), false)
  // A shell beside an agent mid-turn: the agent still holds it.
  assert.equal(workspaceIsWorking('working', [], [session('terminal', 'working'), session('agent', 'working')]), true)
  // And the row's activity alone, with no shell printing, is still believed.
  assert.equal(workspaceIsWorking('working', [], [session('terminal', 'idle')]), true)
})
