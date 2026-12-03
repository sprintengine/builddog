import { JSDOM } from 'jsdom'
import React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'

import type { AgentCliCatalogOption } from '../newWorkspace/cliRuntimeOptions'
import {
  agentTakesModel,
  useAgentReportedModels,
  withAgentReportedModels,
  type AgentModelScope,
  type AgentModelSource,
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

test('the composer asks only the agents that name their own models, on the launch machine and in its folder', async () => {
  const dom = new JSDOM('<!doctype html><body></body>')
  const previous = { window: globalThis.window, document: globalThis.document }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const asked: Array<{ machine: string; input: Record<string, unknown> }> = []
  const machine = (name: string): AgentModelSource =>
    ({
      list: async () => ({
        ok: true,
        providers: [
          { id: 'cursor-agent', capabilities: { models: [] } },
          { id: 'claude-agent', capabilities: {} },
        ],
      }),
      models: async (input: Record<string, unknown>) => {
        asked.push({ machine: name, input })
        return {
          ok: true,
          models: [
            { id: 'default', displayName: 'CLI default' },
            { id: `${name}:${String(input.cwd ?? 'scratch')}`, displayName: 'Agent model' },
          ],
        }
      },
    }) as unknown as AgentModelSource
  const here = machine('here')
  const there = machine('there')
  let seen: AgentReportedModels = {}
  function Probe({ active, scope }: { active: boolean; scope: AgentModelScope }) {
    seen = useAgentReportedModels([cursor, claude], active, scope)
    return null
  }
  const root = createRoot(dom.window.document.body)
  cleanup = () => {
    act(() => root.unmount())
    Object.assign(globalThis, previous)
  }
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  const local = (cwd: string): AgentModelScope => ({ key: 'local', source: () => here, cwd })
  await act(async () => root.render(<Probe active={false} scope={local('/work/app')} />))
  expect(asked).toEqual([])
  await act(async () => root.render(<Probe active scope={local('/work/app')} />))
  await settle()
  expect(asked).toEqual([{ machine: 'here', input: { providerId: 'cursor-agent', probe: true, cwd: '/work/app' } }])
  expect(seen).toEqual({ cursor: [{ id: 'here:/work/app', label: 'Agent model' }] })

  // Another folder: asked again there, and offered that list.
  await act(async () => root.render(<Probe active scope={local('/work/site')} />))
  await settle()
  expect(asked.at(-1)).toEqual({
    machine: 'here',
    input: { providerId: 'cursor-agent', probe: true, cwd: '/work/site' },
  })
  expect(seen).toEqual({ cursor: [{ id: 'here:/work/site', label: 'Agent model' }] })

  // Another machine: asked over there, never here.
  const far: AgentModelScope = { key: 'ssh://build-box', source: () => there, cwd: '/srv/app' }
  await act(async () => root.render(<Probe active scope={far} />))
  await settle()
  expect(asked.at(-1)).toEqual({
    machine: 'there',
    input: { providerId: 'cursor-agent', probe: true, cwd: '/srv/app' },
  })
  expect(seen).toEqual({ cursor: [{ id: 'there:/srv/app', label: 'Agent model' }] })
})
