import assert from 'node:assert/strict'

import { composePaneKinds, paneKindRetainsPanel } from './paneKinds'
import { expect, test } from 'vitest'

test('paneKinds', async () => {
  // A module that is off drops its rows: they are absent, never greyed.
  {
    const withoutGit = composePaneKinds((moduleId) => moduleId !== 'git')
    assert.ok(
      withoutGit.some((kind) => kind.kind === 'browser'),
      'the shell’s own kinds are untouched',
    )
    assert.deepEqual(
      withoutGit.filter((kind) => kind.moduleId === 'git'),
      [],
      'a disabled module’s rows leave the list',
    )
  }

  // --- Which kinds keep their panel -------------------------------------------
  // A terminal's buffer and a browser's page survive a tab switch; the panel
  // kinds mount only while showing.
  {
    assert.equal(paneKindRetainsPanel('terminal'), true)
    assert.equal(paneKindRetainsPanel('browser'), true)
    assert.equal(paneKindRetainsPanel('files'), false, 'and the panel kinds still mount only while showing')
    assert.equal(paneKindRetainsPanel('git'), false)
    assert.equal(paneKindRetainsPanel('diff'), false)
  }

  console.log('pane kinds composition tests passed')
})

test('only a project’s chat offers the Work tab', () => {
  expect(composePaneKinds(() => true).map((kind) => kind.kind)).not.toContain('work')
  expect(composePaneKinds(() => true, [], true)[0]).toMatchObject({ kind: 'work', label: 'Work' })
})
