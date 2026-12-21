import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  applyAgentLaunchSettingsPatch,
  emptyAgentLaunchSettings,
  normalizeAgentLaunchSettings,
  normalizeAgentLaunchSettingsPatch,
} from './launch-settings'

// Saved layout templates as main's launch settings keep them: by id, written
// one at a time, so two windows that change different templates do not undo
// each other.

const layout = { type: 'row', children: [{ type: 'tabset', chats: true, tools: [] }] }

test('a write sets or deletes each template by id, and leaves the others alone', () => {
  const patch = normalizeAgentLaunchSettingsPatch({
    layoutTemplates: {
      'tpl-a': { name: '  Alpha ', layout },
      'tpl-b': null,
      'not an id!': { name: 'Bad id', layout },
      'tpl-c': { name: '   ', layout },
      'tpl-d': { name: 'No chats', layout: { type: 'row', children: [] } },
    },
  })
  assert.deepEqual(patch, { layoutTemplates: { 'tpl-a': { name: 'Alpha', layout }, 'tpl-b': null } })

  const before = {
    ...emptyAgentLaunchSettings(),
    layoutTemplates: { 'tpl-b': { name: 'Beta', layout }, 'tpl-e': { name: 'Eta', layout } },
  }
  const after = applyAgentLaunchSettingsPatch(before as never, patch)
  assert.deepEqual(after.layoutTemplates, { 'tpl-a': { name: 'Alpha', layout }, 'tpl-e': { name: 'Eta', layout } })
  assert.deepEqual(before.layoutTemplates, { 'tpl-b': { name: 'Beta', layout }, 'tpl-e': { name: 'Eta', layout } })

  const emptied = applyAgentLaunchSettingsPatch(after, { layoutTemplates: { 'tpl-a': null, 'tpl-e': null } })
  assert.equal('layoutTemplates' in emptied, false, 'a record with none has no member for them')
})

test('a record read back keeps only the templates that read, and one with none has no member for them', () => {
  assert.deepEqual(
    normalizeAgentLaunchSettings({ layoutTemplates: { 'tpl-a': { name: 'Alpha', layout }, '': { name: 'X', layout } } })
      .layoutTemplates,
    { 'tpl-a': { name: 'Alpha', layout } },
  )
  assert.equal('layoutTemplates' in normalizeAgentLaunchSettings({ layoutTemplates: { 'tpl-a': 'nonsense' } }), false)
})
