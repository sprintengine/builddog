// @vitest-environment jsdom
//
// The palette's rows that apply a layout template to the chat in front. Which
// rows there are is palette/layoutTemplateCommands.test.ts's; this pins that
// the palette lists them for any chat in front, a paired machine's too.
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { WorkspaceId, WorkspaceWindowId } from '../../../../shared/workspace'
import type { ModuleCommandContext } from '../../commands/types'
import type { CommandAvailabilityContext } from '../../commands/availability'

const fixtures = vi.hoisted(() => ({
  state: {
    // The window's chats are views by key (`windowChatViews.ts`); it holds none here.
    workspaces: [] as unknown[],
    chatViews: [] as unknown[],
    activeChat: null,
    workspaceWindows: [] as unknown[],
    focusedAgentByWorkspaceId: {} as Record<string, string>,
    pluginCatalogEntries: [],
    appSettings: { keybindings: {}, modules: {}, appearance: { usageLimits: false } },
    setActiveWorkspaceForWindow: () => {},
    setActiveFile: () => {},
    openExtensionsSurface: () => {},
  },
}))
vi.mock('../../store/workspaceStore', () => {
  const useWorkspaceStore = (select: (state: typeof fixtures.state) => unknown) => select(fixtures.state)
  useWorkspaceStore.getState = () => fixtures.state
  return { useWorkspaceStore }
})
vi.mock('../../modules', async () => {
  const { createRendererHost } = await import('../../modules/renderer-host')
  const host = createRendererHost()
  return { getRendererHost: () => host, selectModuleEnabled: () => true }
})
vi.mock('../../hooks/useTerminalSessions', () => ({
  useTerminalSessions: () => [],
  isLiveTerminal: () => false,
}))
vi.mock('../workspace/useConversationPullRequests', () => ({ useConversationPullRequests: () => ({}) }))

const applyLayoutTemplateToChat = vi.hoisted(() => vi.fn(async () => true))
vi.mock('../workspace/pane/layoutTemplateActions', () => ({ applyLayoutTemplateToChat }))

import CommandPalette from './CommandPalette'
vi.mock('../../studio/agentSkills', () => import('../../studio/agentSkills.double'))

// A paired machine's chat in front: its view is held by a layer id, and this
// window has no local record of it.
const PAIRED_LAYER = 'layer:paired-desktop:chat-7' as WorkspaceId

const onStartChatWith = vi.fn()
let root: Root
let host: HTMLDivElement

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  Object.assign(window, {
    api: {
      platform: 'darwin',
      builtinSkillsList: async () => [],
      workspaceSkillsList: async () => ({ ok: true, skills: [] }),
      searchFiles: async () => ({ ok: true, results: [], engine: 'ripgrep' }),
      searchContent: async () => ({ ok: true, results: [], engine: 'ripgrep' }),
      cancelContentSearch: async () => {},
      readfile: async () => '',
      listScheduledAgents: async () => [],
      onScheduledAgentsChanged: () => () => {},
      getScheduledAgentsPause: async () => null,
      onScheduledAgentsPauseChanged: () => () => {},
    },
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function render(activeWorkspaceId: WorkspaceId | null) {
  await act(async () =>
    root.render(
      <CommandPalette
        onClose={() => {}}
        onRunCommand={() => false}
        onStartChatWith={onStartChatWith}
        onOpenRemoteConnections={() => {}}
        workspaceWindowId={'window-1' as WorkspaceWindowId}
        workspaces={[]}
        activeWorkspaceId={activeWorkspaceId}
        activeScopes={[]}
        commandAvailability={{} as CommandAvailabilityContext}
        moduleCommandContext={{} as ModuleCommandContext}
      />,
    ),
  )
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

async function type(value: string) {
  const field = host.querySelector<HTMLInputElement>('input[role="combobox"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const applyRows = () =>
  Array.from(host.querySelectorAll<HTMLElement>('[role="option"]')).filter((option) =>
    option.textContent?.includes('Apply layout'),
  )

test("a paired machine's chat in front, which has no record here, has a row for each template, and a row applies it", async () => {
  await render(PAIRED_LAYER)
  await type('Apply layout')
  const rows = applyRows()
  expect(rows.length).toBe(4)
  const terminal = rows.find((row) => row.textContent?.includes('Files and terminal'))!
  await act(async () => terminal.click())
  expect(applyLayoutTemplateToChat).toHaveBeenCalledWith(PAIRED_LAYER, 'files-terminal', null)
})

test('with no chat in front there is no row to apply a template', async () => {
  await render(null)
  await type('Apply layout')
  expect(applyRows()).toEqual([])
})
