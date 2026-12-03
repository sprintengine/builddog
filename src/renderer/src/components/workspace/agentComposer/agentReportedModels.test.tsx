import { JSDOM } from 'jsdom'
import React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import type { ChatProviderSource } from '../../panels/agentChat/chatServices'
import type { AgentCliCatalogOption } from '../newWorkspace/cliRuntimeOptions'
import {
  agentTakesModel,
  useAgentReportedModels,
  withAgentReportedModels,
  type AgentReportedModels,
} from './agentReportedModels'

// Cursor's row as the CLI catalog fills it: `--list-models` ids, which its agent refuses over ACP.
const cursor: AgentCliCatalogOption = {
  value: 'cursor',
  label: 'Cursor',
  modelSelection: {
    options: [
      { id: 'gpt-5.3-codex-high', label: 'Codex 5.3 High', origin: 'discovered' },
      { id: 'composer-2.5', label: 'Composer 2.5', origin: 'discovered' },
    ],
    allowCustomId: true,
  },
}
const claude: AgentCliCatalogOption = {
  value: 'claude-code',
  label: 'Claude Code',
  modelSelection: {
    options: [{ id: 'claude-opus-5-5', label: 'Opus 5.5', origin: 'discovered' }],
    allowCustomId: true,
  },
}

test("New chat offers Cursor's ACP ids, not its terminal catalog, and Claude's catalog as it is", () => {
  const reported: AgentReportedModels = { cursor: [{ id: 'composer-2.5[fast=true]', label: 'composer-2.5' }] }
  const [cursorRow, claudeRow] = withAgentReportedModels([cursor, claude], reported)
  expect(cursorRow?.modelSelection).toEqual({
    options: [{ id: 'composer-2.5[fast=true]', label: 'composer-2.5', origin: 'discovered' }],
    allowCustomId: false,
  })
  expect(claudeRow).toBe(claude)
  expect(
    withAgentReportedModels([cursor], { cursor: null })[0]?.modelSelection?.options,
    'not said yet: the default row alone',
  ).toEqual([])
})

test('a chat starts only on a model its agent takes', () => {
  const reported: AgentReportedModels = { cursor: [{ id: 'composer-2.5[fast=true]' }] }
  expect(agentTakesModel(reported, 'cursor', 'composer-2.5[fast=true]')).toBe(true)
  expect(agentTakesModel(reported, 'cursor', 'composer-2.5'), 'a remembered terminal pick').toBe(false)
  expect(agentTakesModel({ cursor: null }, 'cursor', 'composer-2.5')).toBe(false)
  expect(agentTakesModel(reported, 'cursor', undefined)).toBe(true)
  expect(agentTakesModel(reported, 'claude-code', 'claude-opus-5-5')).toBe(true)
})

let cleanup: (() => void) | null = null
afterEach(() => {
  cleanup?.()
  cleanup = null
})

test("the composer asks only the agents that name their own models, each once, on a session of the agent's own", async () => {
  const dom = new JSDOM('<!doctype html><body></body>')
  const previous = { window: globalThis.window, document: globalThis.document }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const models = vi.fn(async (input: { providerId: string; probe?: boolean }) => ({
    ok: true as const,
    models: [
      { id: 'default', displayName: 'CLI default' },
      { id: `${input.providerId}-model`, displayName: 'Agent model' },
    ],
  }))
  const source = (): ChatProviderSource =>
    ({
      list: async () => ({
        ok: true,
        providers: [
          { id: 'cursor-agent', capabilities: { models: [] } },
          { id: 'claude-agent', capabilities: {} },
        ],
      }),
      models,
    }) as unknown as ChatProviderSource
  let seen: AgentReportedModels = {}
  function Probe({ active }: { active: boolean }) {
    seen = useAgentReportedModels([cursor, claude], active, source)
    return null
  }
  const root = createRoot(dom.window.document.body)
  cleanup = () => {
    act(() => root.unmount())
    Object.assign(globalThis, previous)
  }
  await act(async () => root.render(<Probe active={false} />))
  expect(models).not.toHaveBeenCalled()
  await act(async () => root.render(<Probe active />))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  expect(models.mock.calls.map(([input]) => input)).toEqual([{ providerId: 'cursor-agent', probe: true }])
  expect(seen).toEqual({ cursor: [{ id: 'cursor-agent-model', label: 'Agent model' }] })
})
