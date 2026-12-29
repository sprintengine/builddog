// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'

import type { ConversationTransport } from '../../../panels/agentChat/conversationTransport'
import { closeArtifact, lendToArtifacts, useOpenedArtifact } from '../../../panels/agentChat/artifacts/openArtifact'
import { ChatPanelArtifacts } from './ChatPanelArtifacts'

test('the card lists what the agent saved, folds a long list, and opens one with its chat', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const saved = Array.from({ length: 8 }, (_, n) => ({
    id: `page-${n}`,
    title: `Page ${n}`,
    format: 'html',
    versions: [{ version: n + 1, at: n }],
  }))
  const transport = {
    followArtifacts: (_: unknown, follower: { onArtifacts(list: unknown): void }) => {
      follower.onArtifacts(saved)
      return () => undefined
    },
  } as unknown as ConversationTransport
  let opened: ReturnType<typeof useOpenedArtifact> = null
  function Opened() {
    opened = useOpenedArtifact()
    return null
  }
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const giveBack = lendToArtifacts({
    transport,
    key: { workspaceId: 'w1', agentId: 'sub', workspaceRoot: '/repo' },
    name: 'Sub',
    cwd: '/repo',
    comments: null,
  })
  await act(async () =>
    root.render(
      <>
        <ChatPanelArtifacts workspaceId="w1" rootAgentId="main" agentId="sub" />
        <Opened />
      </>,
    ),
  )
  const rows = () => [...host.querySelectorAll<HTMLElement>('[data-panel-row=action]')]
  expect(rows().map((row) => row.getAttribute('aria-label'))).toEqual(
    [0, 1, 2, 3, 4].map((n) => `Open Page ${n}, version ${n + 1}`),
  )
  await act(async () => [...host.querySelectorAll('button')].find((each) => each.textContent === 'Show all 8')!.click())
  expect(rows()).toHaveLength(8)
  await act(async () => rows()[7]!.click())
  expect(opened).toMatchObject({
    agentId: 'sub',
    artifactId: 'page-7',
    owner: { workspaceId: 'w1', rootAgentId: 'main' },
  })
  act(() => {
    closeArtifact()
    giveBack()
    root.unmount()
  })
  host.remove()
})
