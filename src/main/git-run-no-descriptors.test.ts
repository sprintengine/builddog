import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { expect, test, vi } from 'vitest'

import { runGitCommand } from './git-run'

// A machine with no file descriptors left: `spawn` answers a child that has no
// pipes and no pid, and says why in an 'error' a moment later.
const spawned = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async (original) => ({ ...(await original<object>()), spawn: spawned }))
vi.mock('child_process', async (original) => ({ ...(await original<object>()), spawn: spawned }))

test.skipIf(process.platform === 'win32')(
  'a git that cannot start for want of file descriptors fails that one call',
  async () => {
    spawned.mockImplementation(() => {
      const child = Object.assign(new EventEmitter(), { kill: () => false })
      process.nextTick(() => child.emit('error', Object.assign(new Error('spawn EMFILE'), { code: 'EMFILE' })))
      return child
    })
    const result = await runGitCommand('/Users/dev/app', ['status'])
    expect(spawned).toHaveBeenCalledOnce()
    assert.equal(result.ok, false)
    assert.match(result.message ?? '', /EMFILE/)
  },
)
