import assert from 'node:assert/strict'
import { test } from 'vitest'

import { isDogFolder } from './dog-folder'

test('only the folder that Dog ran in is his, on any system', () => {
  for (const path of ['/Users/dev/.builddog/dog', '/home/dev/.builddog/dog/', 'C:\\Users\\dev\\.builddog\\dog'])
    assert.equal(isDogFolder(path), true, path)
  for (const path of [
    '',
    '.builddog/dog',
    '/Users/dev/dog',
    '/Users/dev/.builddog',
    '/Users/dev/.builddog/dogs',
    '/Users/dev/.builddog/dog/site',
  ])
    assert.equal(isDogFolder(path), false, path)
})
