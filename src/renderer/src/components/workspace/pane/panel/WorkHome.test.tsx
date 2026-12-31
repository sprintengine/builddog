// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import { publishChatPanelFacts } from '../../../panels/agentChat/chatPanelStore'
import { panelFacts } from './panelFactsFixture'
import { WorkHome } from './WorkHome'

test('the home page says what the agent used', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  publishChatPanelFacts('w', 'main', panelFacts({ tokens: 12_000 }))
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  act(() => root.render(<WorkHome workspaceId="w" rootAgentId="main" shows />))
  expect(host.textContent).toMatch(/12/u)
  act(() => root.unmount())
})
