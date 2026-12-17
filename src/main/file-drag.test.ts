import assert from 'node:assert/strict'

import { test, vi } from 'vitest'

vi.mock('electron', () => ({ nativeImage: { createFromPath: () => ({}), createEmpty: () => ({}) } }))
vi.mock('./background-tray-electron', () => ({ resolveTrayIconPath: () => null }))

const { draggableFilePaths, MAX_DRAGGED_FILES } = await import('./file-drag')

const onDisk = new Set(['/Users/dev/app/README.md', '/Users/dev/app/src'])
const exists = (path: string) => onDisk.has(path)

test('a drag carries the absolute paths that are on this disk now', () => {
  assert.deepEqual(draggableFilePaths(['/Users/dev/app/README.md', '/Users/dev/app/src'], exists), [
    '/Users/dev/app/README.md',
    '/Users/dev/app/src',
  ])
})

test('a drag leaves out what is not a file of this computer', () => {
  assert.deepEqual(
    draggableFilePaths(
      ['ssh://build-box/home/dev/a.ts', 'relative/a.ts', '/Users/dev/app/gone.ts', 7, '/Users/dev/app/README.md'],
      exists,
    ),
    ['/Users/dev/app/README.md'],
  )
  assert.deepEqual(draggableFilePaths('/Users/dev/app/README.md', exists), [])
  assert.deepEqual(draggableFilePaths(undefined, exists), [])
})

test('a drag carries at most the bound it allows', () => {
  const many = Array.from({ length: MAX_DRAGGED_FILES + 10 }, () => '/Users/dev/app/README.md')
  assert.equal(draggableFilePaths(many, exists).length, MAX_DRAGGED_FILES)
})
