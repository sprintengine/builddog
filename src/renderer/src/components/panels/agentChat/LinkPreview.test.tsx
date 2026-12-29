// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { StudioChatGlance } from '../../../../../../packages/studio-protocol/src/followed'
import type { EnvironmentChatSourceView } from '../../workspace/otherMachines/remoteSessionsModel'

let sources: EnvironmentChatSourceView[] = []
type Answer = { ok: true; value: StudioChatGlance } | { ok: false; code: string; message: string }
let answer: Answer = { ok: false, code: 'unavailable', message: '' }
const asked = vi.fn()
/** Whether each answer comes on its own, as a machine's do. */
let oneAtATime = false
const followed = new Set<() => void>()
vi.mock('../../../studio/environmentStudio', async (original) => ({
  ...(await original<object>()),
  chatSourcesAvailable: () => true,
  environmentClockOffset: () => 0,
  askEnvironment: async (
    target: { route: string },
    _capability: null,
    _old: unknown,
    work: (client: object) => void,
  ) => {
    work({ request: (method: string, params: object) => asked(target.route, method, params) })
    if (oneAtATime) await new Promise((resolve) => setTimeout(resolve, asked.mock.calls.length * 5))
    return answer
  },
}))
vi.mock('../../../studio/environmentChats', async (original) => ({
  ...(await original<object>()),
  onFollowedEnvironmentChats: (listener: () => void) => {
    followed.add(listener)
    return () => void followed.delete(listener)
  },
}))
vi.mock('../../workspace/otherMachines/environmentChatsNow', async (original) => ({
  ...(await original<object>()),
  environmentChatSourceViews: () => sources,
}))

import { subscribeChatLinkOpenRequest } from '../../workspace/otherMachines/environmentChatOpenRequest'
import { ArtifactOwnerContext, type ArtifactOwner } from './artifacts/openArtifact'
import { resetChatGlances } from './chatGlances'
import { ConversationMarkdown } from './conversationLinks'
import { readSubagentViews, resetSubagentViews } from './subagentViewStack'

const source = (live = true) =>
  ({
    route: 'tailnet:pair-1',
    environmentId: 'env-there',
    machineName: 'build-box',
    live,
    entry: {
      browse: { workspaces: [{ id: 'ws-1', name: 'Fix the login' }] },
      conversations: [{ workspaceId: 'ws-1', agentId: 'agent-1', title: 'x', providerId: 'codex-agent' }],
    },
  }) as unknown as EnvironmentChatSourceView

const CHAT = 'builddog://chat/env-there/ws-1'
const CHILD = `${CHAT}?agent=agent-2&under=agent-1`
const glance = (more: Partial<StudioChatGlance> = {}): StudioChatGlance => ({
  agentId: 'agent-1',
  title: 'Fix the login',
  providerId: 'codex-agent',
  state: 'working',
  ...more,
})

let root: Root
let host: HTMLDivElement
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  sources = [source()]
  asked.mockClear()
  oneAtATime = false
  resetChatGlances()
  resetSubagentViews()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
})
const draw = (text: string, owner: ArtifactOwner | null = null) =>
  act(async () =>
    root.render(
      <ArtifactOwnerContext.Provider value={owner}>
        <ConversationMarkdown text={text} />
      </ArtifactOwnerContext.Provider>,
    ),
  )
const rest = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const hover = async () => {
  await act(
    async () => void host.querySelector('button')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })),
  )
  await rest(250)
}
const preview = () => document.querySelector('[role=tooltip]')?.textContent

test('a link to a chat shows its title, state, tasks and when it was last active, and follows them while it is open', async () => {
  await draw(`[that one](${CHAT})`)
  expect(asked).not.toHaveBeenCalled()
  answer = { ok: true, value: glance({ tasks: { completed: 2, total: 4 }, activityAt: Date.now() }) }
  await hover()
  expect(preview()).toBe('Fix the loginWorking · 2 of 4 tasks · active just now')
  expect(asked).toHaveBeenLastCalledWith('tailnet:pair-1', 'conversation.glance', { workspaceId: 'ws-1' })
  answer = { ok: true, value: glance({ state: 'needs_input', activityAt: Date.now() - 5 * 60_000 }) }
  await rest(2_600)
  expect(preview()).toBe('Fix the loginNeeds you · active 5m ago')
  const before = asked.mock.calls.length
  await act(async () => void host.querySelector('button')!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })))
  expect(preview()).toBeUndefined()
  await rest(10_000)
  expect(asked.mock.calls.length).toBe(before)
})

test('the keyboard shows it too, and a chat that is gone or out of reach says so', async () => {
  await draw(`[that one](${CHAT})`)
  answer = { ok: false, code: 'not_found', message: '' }
  await act(async () => host.querySelector('button')!.focus())
  await rest(0)
  expect(preview()).toBe('Fix the loginThis chat was deleted')
  resetChatGlances()
  sources = [source(false)]
  await rest(2_600)
  expect(preview()).toBe('Fix the loginCan’t check on it right now')
})

test('a sub-agent is on no list, so its machine is asked once for whose logo the link wears', async () => {
  answer = { ok: true, value: glance({ agentId: 'agent-2', title: 'Check the tax', providerId: 'opencode-agent' }) }
  await draw(`[Check the tax](${CHILD}) and [again](${CHILD})`)
  expect(asked.mock.calls).toEqual([
    ['tailnet:pair-1', 'conversation.glance', { workspaceId: 'ws-1', agentId: 'agent-2' }],
  ])
  expect([...host.querySelectorAll('button svg')].map((svg) => svg.getAttribute('viewBox'))).toEqual([
    '112 80 288 352',
    '112 80 288 352',
  ])
})

test('a sub-agent of the chat that the link is in opens in that chat, and any other is asked for as a chat', async () => {
  const opened = vi.fn()
  const stop = subscribeChatLinkOpenRequest(opened)
  const owner = (rootAgentId: string): ArtifactOwner => ({
    workspaceId: 'layer-1',
    rootAgentId,
    chat: { environment: { route: 'tailnet:pair-1', name: 'build-box' }, chatId: 'ws-1' },
  })
  await draw(`[Check the tax](${CHILD})`, owner('agent-1'))
  await act(async () => host.querySelector('button')!.click())
  expect(opened).not.toHaveBeenCalled()
  expect(readSubagentViews('layer-1', 'agent-1')).toEqual([{ kind: 'chat', agentId: 'agent-2' }])
  await draw(`[Check the tax](${CHILD})`, owner('agent-9'))
  await act(async () => host.querySelector('button')!.click())
  stop()
  expect(opened).toHaveBeenCalledWith({
    kind: 'chat',
    environmentId: 'env-there',
    chatId: 'ws-1',
    agentId: 'agent-2',
    under: ['agent-1'],
  })
})

test('a message with more sub-agents than are kept asks about each once', async () => {
  answer = { ok: true, value: glance({ providerId: 'opencode-agent' }) }
  oneAtATime = true
  const links = Array.from({ length: 260 }, (_, n) => `[a${n}](${CHAT}?agent=sub-${n}&under=agent-1)`)
  await draw(links.join(' '))
  // A frame at a time, so that the page draws between the answers.
  for (let n = 0; n < 200; n += 1) await rest(16)
  expect(asked).toHaveBeenCalledTimes(260)
})

test('a link that was looked at while its machine was away gets its logo when the machine is back', async () => {
  sources = [source(false)]
  answer = { ok: true, value: glance({ agentId: 'agent-2', providerId: 'opencode-agent' }) }
  await draw(`[Check the tax](${CHILD})`)
  await hover()
  await act(async () => void host.querySelector('button')!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })))
  expect(asked).not.toHaveBeenCalled()
  sources = [source()]
  await act(async () => followed.forEach((listener) => listener()))
  await rest(0)
  expect(asked).toHaveBeenCalledTimes(1)
  expect(host.querySelector('button svg')?.getAttribute('viewBox')).toBe('112 80 288 352')
})
