// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'

import type { ArtifactLink } from '../../../../../../packages/studio-protocol/src/chat-link'
import type { ChatLink } from '../../../../../shared/deep-link'

// The computer that the dog bots share is left out of every list of chats, so
// a link in a bot's chat to something of its own is known by the chat that it
// stands in. A link to a chat that no list has still says so.

const bots = vi.hoisted(() => ({
  route: 'ssh:agents',
  toasts: vi.fn(),
  source: {
    route: 'ssh:agents',
    environmentId: () => 'env-bots',
    snapshot: () => ({
      state: 'live',
      stale: false,
      environmentId: 'env-bots',
      rows: { browse: null, conversations: [] },
    }),
  },
}))
vi.mock('../../../hooks/useEnvironments', async (original) => ({
  ...(await original<object>()),
  currentEnvironments: () => [
    {
      environmentId: 'env-bots',
      displayName: 'Dog bots',
      routes: [{ kind: 'ssh', machine: 'agents' }],
      connection: { state: 'up' },
      chatContainer: { stopped: false, residents: true },
    },
  ],
}))
vi.mock('../../../studio/environmentChats', async (original) => ({
  ...(await original<object>()),
  followedEnvironmentChats: () => [bots.source],
  followedEnvironmentTargets: () => [{ route: bots.route, name: 'Dog bots' }],
  environmentResting: () => false,
}))
vi.mock('../../../studio/environmentStudio', async (original) => ({
  ...(await original<object>()),
  chatSourcesAvailable: () => true,
}))
vi.mock('../../../store/toastStore', async (original) => ({
  ...(await original<object>()),
  showToast: bots.toasts,
}))

import { environmentChatSourceViews } from '../../workspace/otherMachines/environmentChatsNow'
import { subscribeChatLinkOpenRequest } from '../../workspace/otherMachines/environmentChatOpenRequest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import {
  closeArtifactAlone,
  openArtifactLink,
  useArtifactAlone,
  type ArtifactOwner,
  type OpenedArtifact,
} from './artifacts/openArtifact'
import { openChatLinkFrom } from './ChatLinkText'
import { readSubagentViews, resetSubagentViews } from './subagentViewStack'

const from: ArtifactOwner = {
  workspaceId: 'chat-1',
  rootAgentId: 'biscuit',
  chat: { environment: { route: bots.route, name: 'Dog bots' }, chatId: 'chat-1', listed: {} },
}
const artifact = (over: Partial<ArtifactLink> = {}): ArtifactLink => ({
  environmentId: 'env-bots',
  chatId: 'chat-1',
  agentId: 'biscuit',
  artifactId: 'plan',
  under: [],
  ...over,
})
const subagent = (over: Partial<ChatLink> = {}): ChatLink => ({
  kind: 'chat',
  environmentId: 'env-bots',
  chatId: 'chat-1',
  agentId: 'helper',
  under: ['biscuit'],
  ...over,
})
/** The artifact that the bot's page shows. */
function openOnPage(): OpenedArtifact | null {
  let open: OpenedArtifact | null = null
  const Page = () => ((open = useArtifactAlone('chat-1')), null)
  const root = createRoot(document.createElement('div'))
  act(() => root.render(createElement(Page)))
  act(() => root.unmount())
  return open
}
const shown = () => readSubagentViews('chat-1', 'biscuit')

afterEach(() => {
  closeArtifactAlone()
  resetSubagentViews()
  bots.toasts.mockClear()
})

test('no list has the chat of a dog bot', () => {
  expect(environmentChatSourceViews()).toEqual([])
})

test('a link to an artifact opens it beside the bot’s chat that the link stands in', () => {
  openArtifactLink(artifact(), from)
  expect(bots.toasts).not.toHaveBeenCalled()
  expect(openOnPage()).toMatchObject({ rootAgentId: 'biscuit', agentId: 'biscuit', artifactId: 'plan' })
})

test('a link to what the bot’s sub-agent made opens it, and leaves what the chat shows alone', () => {
  openArtifactLink(artifact({ agentId: 'helper', under: ['biscuit'] }), from)
  expect(bots.toasts).not.toHaveBeenCalled()
  expect(openOnPage()).toMatchObject({ rootAgentId: 'biscuit', under: [], agentId: 'helper', artifactId: 'plan' })
  expect(shown()).toEqual([])
})

test('a link to the bot’s sub-agent opens it beside the chat, and is not looked for in the lists', () => {
  const asked = vi.fn()
  const stop = subscribeChatLinkOpenRequest(asked)
  openChatLinkFrom(subagent(), from)
  stop()
  expect(asked).not.toHaveBeenCalled()
  expect(shown()).toEqual([{ kind: 'chat', agentId: 'helper' }])
})

test('a link to a chat that this window does not reach still says so', () => {
  const asked = vi.fn()
  const stop = subscribeChatLinkOpenRequest(asked)
  // Another machine whose chat has the same id, another chat on the bots' computer, and a link outside any chat.
  openArtifactLink(artifact({ environmentId: 'env-away' }), from)
  openArtifactLink(artifact({ chatId: 'chat-2' }), from)
  openArtifactLink(artifact(), null)
  expect(bots.toasts).toHaveBeenCalledTimes(3)
  expect(bots.toasts.mock.calls[0]![0]).toMatchObject({ tone: 'error' })
  expect(openOnPage()).toBeNull()
  openChatLinkFrom(subagent({ environmentId: 'env-away' }), from)
  stop()
  expect(asked).toHaveBeenCalledTimes(1)
  expect(shown()).toEqual([])
})
