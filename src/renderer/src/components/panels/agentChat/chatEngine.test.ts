import { expect, test } from 'vitest'

import { agentEffortsEngineOption, agentModelsEngineOption } from './chatEngine'

const claude = {
  value: 'claude-code',
  label: 'Claude Code',
  modelSelection: { options: [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }], allowCustomId: true },
}

test("a chat whose agent names no models of its own keeps its CLI's row, as Claude and Codex chats do", () => {
  expect(agentModelsEngineOption(claude, undefined, [{ id: 'default' }, { id: 'other' }])).toBe(claude)
})

test("an agent's own models replace its CLI's catalog: a live session's as it said them, else the folder's last", () => {
  const cursor = {
    value: 'cursor',
    label: 'Cursor',
    modelSelection: { options: [{ id: 'gpt-5.3-codex-high', label: 'Codex 5.3 High' }], allowCustomId: true },
  }
  expect(
    agentModelsEngineOption(cursor, [{ id: 'composer-2.5[fast=true]', label: 'composer-2.5' }], undefined),
  ).toEqual({
    value: 'cursor',
    label: 'Cursor',
    modelSelection: { options: [{ id: 'composer-2.5[fast=true]', label: 'composer-2.5' }], allowCustomId: false },
  })
  expect(
    agentModelsEngineOption(cursor, [], undefined).modelSelection,
    'a session that said none offers none, never an older list',
  ).toEqual({ options: [], allowCustomId: false })
  expect(
    agentModelsEngineOption(
      cursor,
      [],
      [
        { id: 'default', displayName: 'CLI default' },
        { id: 'grok-4.7[fast=true]', displayName: 'grok-4.7' },
      ],
    ).modelSelection,
    'no session: what the agent last said in the folder',
  ).toEqual({ options: [{ id: 'grok-4.7[fast=true]', label: 'grok-4.7' }], allowCustomId: false })
})

test("a session's own thinking levels are offered where its CLI's row names none", () => {
  const grok = { value: 'grok', label: 'Grok Build' }
  expect(agentEffortsEngineOption(grok, ['low', 'xhigh', 'deepest']).reasoningSelection).toEqual({
    levels: [
      { id: 'low', label: 'Low' },
      { id: 'xhigh', label: 'Extra high' },
      { id: 'deepest', label: 'deepest' },
    ],
  })
  expect(agentEffortsEngineOption(grok, null)).toBe(grok)
  const own = { ...claude, reasoningSelection: { levels: [{ id: 'high', label: 'High' }] } }
  expect(agentEffortsEngineOption(own, ['low'])).toBe(own)
})
