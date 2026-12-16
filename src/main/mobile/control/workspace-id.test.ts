import assert from 'node:assert/strict'
import { resolve } from 'path'
import { test } from 'vitest'

import { deriveWorkspaceId } from './workspace-id'

test('a workspace key is stable and carries no local path', () => {
  // The same families of absolute path path-safety.ts redacts: a key carries none.
  const localPathProbe =
    /(?:\/Users\/|\/home\/|\/private\/|\/var\/folders\/|\/Volumes\/|\/Applications\/|\/Library\/|\/opt\/|\/srv\/|\/mnt\/|\/tmp\/|[A-Za-z]:\\|\\\\[^\\\s]+\\)/u
  const root = '/Users/example/workspace/projA'
  const key = deriveWorkspaceId(root)
  assert.match(key, /^ws_[0-9a-f]{24}$/u)
  assert.equal(localPathProbe.test(key), false, 'the key must carry no local path')
  assert.equal(deriveWorkspaceId(root), key)
  assert.equal(deriveWorkspaceId(resolve(root)), key)
  assert.notEqual(deriveWorkspaceId('/Users/example/workspace/projB'), key)
})
