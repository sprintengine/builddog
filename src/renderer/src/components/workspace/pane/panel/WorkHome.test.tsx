// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import { copy } from '../../../../../../shared/copy'
import { publishChatPanelFacts, type ChatPanelFacts } from '../../../panels/agentChat/chatPanelStore'
import { WorkHome } from './WorkHome'

vi.mock('./ProjectDetails', () => ({ ProjectDetails: () => null }))

test("a project's home says what its agent used, and leaves permissions to the message box", () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const facts = {
    machine: null,
    tokens: 12_000,
    permissions: null,
    permissionLabel: 'Bypass',
  } as unknown as ChatPanelFacts
  publishChatPanelFacts('w', 'main', facts)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  act(() => root.render(<WorkHome workspaceId="w" rootAgentId="main" shows />))
  expect(host.textContent).toMatch(/12/u)
  expect(host.textContent).not.toContain(copy.workspace.pane.panel.chatPanelFactRows.permissions)
  expect(host.textContent).not.toContain('Bypass')
  act(() => root.unmount())
})
