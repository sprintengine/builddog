import assert from 'node:assert/strict'

import { test } from 'vitest'

import { createExtensionShotTool, type ExtensionShotInput } from './extension-shot-tool'

// `visual.extension_shot` checks what it is asked for before the hidden
// window draws anything, and hands the surface on to the shot as data.

function shotTool() {
  const shots: ExtensionShotInput[] = []
  const tool = createExtensionShotTool(async (input) => {
    shots.push(input)
    return { path: input.out, width: 1, height: 1, theme: input.theme, settled: true, pendingRequests: 0, errors: [] }
  })
  return { tool, shots }
}

const base = { moduleId: 'local.notes', point: 'panels', id: 'notes', out: '/Users/dev/a.png' }
const code = (answer: { structuredContent?: unknown }) =>
  (answer.structuredContent as { error?: { code: string; message: string } }).error

test('a surface is handed to the shot with its size and theme', async () => {
  const { tool, shots } = shotTool()
  const answer = await tool.handler({ ...base, theme: 'light', width: 5000 })
  assert.notEqual(answer.isError, true)
  assert.equal(shots[0]?.moduleId, 'local.notes')
  assert.equal(shots[0]?.theme, 'light')
  assert.equal(shots[0]?.width, 2000)
})

test('a point that is not a surface, or a path that is not an absolute PNG, is refused', async () => {
  const { tool, shots } = shotTool()
  assert.equal(code(await tool.handler({ ...base, point: 'commands' }))?.code, 'invalid_arguments')
  assert.equal(code(await tool.handler({ ...base, out: 'a.png' }))?.code, 'invalid_arguments')
  assert.equal(code(await tool.handler({ ...base, out: '/Users/dev/a.jpg' }))?.code, 'invalid_arguments')
  assert.equal(shots.length, 0)
})
