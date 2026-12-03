import { expect, test } from 'vitest'

import { agentModelsEngineOption } from './chatEngine'

const claude = {
  value: 'claude-code',
  label: 'Claude Code',
  modelSelection: { options: [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }], allowCustomId: true },
}

test("a chat whose agent names no models of its own keeps its CLI's row, as Claude and Codex chats do", () => {
  expect(agentModelsEngineOption(claude, undefined, [{ id: 'default' }, { id: 'other' }])).toBe(claude)
})

test("an agent's own models replace its CLI's catalog, and none reported yet falls back to the last it gave", () => {
  const cursor = {
    value: 'cursor',
    label: 'Cursor',
    modelSelection: { options: [{ id: 'gpt-5.3-codex-high', label: 'Codex 5.3 High' }], allowCustomId: true },
  }
  expect(agentModelsEngineOption(cursor, [{ id: 'composer-2.5[fast=true]', label: 'composer-2.5' }], [])).toEqual({
    value: 'cursor',
    label: 'Cursor',
    modelSelection: { options: [{ id: 'composer-2.5[fast=true]', label: 'composer-2.5' }], allowCustomId: false },
  })
  expect(
    agentModelsEngineOption(
      cursor,
      [],
      [
        { id: 'default', displayName: 'CLI default' },
        { id: 'grok-4.7[fast=true]', displayName: 'grok-4.7' },
      ],
    ).modelSelection,
  ).toEqual({ options: [{ id: 'grok-4.7[fast=true]', label: 'grok-4.7' }], allowCustomId: false })
  expect(agentModelsEngineOption(cursor, [], undefined).modelSelection, 'nothing known: only the default row').toEqual({
    options: [],
    allowCustomId: false,
  })
})
