// A server sweeps the retired skill copies out of its own workspaces, which the
// desktop's workspace pass never sees.

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { startRetiredSkillSweep } from './retired-skill-sweep'

async function workspaceWithAreaSkill(base: string, name: string): Promise<{ root: string; copy: string }> {
  const root = join(base, name)
  const copy = join(root, '.agents', 'skills', 'studio-ship')
  await mkdir(copy, { recursive: true })
  await writeFile(join(copy, 'SKILL.md'), '# studio-ship\n', 'utf8')
  await writeFile(
    join(copy, '.sprintengine-skill.json'),
    JSON.stringify({ sourceId: 'sprintengine-studio', skillId: 'studio-ship', commitSha: '1.6.0' }),
    'utf8',
  )
  return { root, copy }
}

test('a server sweeps its own workspaces at start and each one that opens later, once each', async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'sprintengine-retired-sweep-')))
  try {
    const first = await workspaceWithAreaSkill(base, 'first')
    const later = await workspaceWithAreaSkill(base, 'later')
    const roots: string[] = [first.root, '', first.root]
    let notify: () => void = () => undefined
    const logs: string[] = []
    const sweep = startRetiredSkillSweep({
      roots: () => roots,
      subscribe: (listener) => {
        notify = listener
        return () => {
          notify = () => undefined
        }
      },
      log: (diagnostic) => logs.push(`${diagnostic.title}: ${diagnostic.details ?? diagnostic.message}`),
    })
    await sweep.settled()
    assert.equal(existsSync(first.copy), false, 'the copy in a workspace known at start is removed')
    assert.equal(existsSync(later.copy), true, 'a workspace that is not open yet is not touched')
    assert.deepEqual(logs, [`Workspace tidied: ${first.copy}`])

    // A workspace opens on this server.
    roots.push(later.root)
    notify()
    await sweep.settled()
    assert.equal(existsSync(later.copy), false, 'the copy in a workspace opened later is removed')

    // Each folder is swept once per process.
    await workspaceWithAreaSkill(base, 'first')
    notify()
    await sweep.settled()
    assert.equal(existsSync(first.copy), true, 'a folder already swept is not swept again')
    assert.equal(logs.length, 2)

    sweep.stop()
    roots.push(join(base, 'after-stop'))
    notify()
    await sweep.settled()
    assert.equal(logs.length, 2, 'nothing runs after the server stops')
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('a prune that fails never escapes the sweep', async () => {
  const logs: string[] = []
  const sweep = startRetiredSkillSweep({
    roots: () => ['/does-not-matter'],
    subscribe: () => () => undefined,
    log: (diagnostic) => logs.push(diagnostic.title),
    prune: async () => {
      throw new Error('disk gone')
    },
  })
  await sweep.settled()
  assert.deepEqual(logs, [])
})
