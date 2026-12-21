import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ChatLayoutRow } from '../../../../shared/workspace'
import { layoutTemplatePaletteCommands } from './layoutTemplateCommands'

const layout: ChatLayoutRow = {
  type: 'row',
  children: [
    { type: 'tabset', dock: 'left', tools: ['git'] },
    { type: 'tabset', chats: true, tools: [] },
  ],
}

test('the palette offers each layout template to apply, those that ship first, then the saved ones', () => {
  const applied: string[] = []
  const rows = layoutTemplatePaletteCommands([{ id: 'review', name: 'Review', layout }], (id) => applied.push(id))
  assert.deepEqual(
    rows.map((row) => row.label),
    [
      'Apply layout: Conversation only',
      'Apply layout: Files on the left',
      'Apply layout: Files and terminal',
      'Apply layout: Files, browser and terminal',
      'Apply layout: Review',
    ],
  )
  rows.at(-1)!.run()
  assert.deepEqual(applied, ['review'])
})
