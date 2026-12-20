import assert from 'node:assert/strict'
import React from 'react'

import { contentAcrossTargetChange, DiffBody } from './DiffViewer'
import { DEFAULT_DIFF_EDITOR_PREFS, diffEditorOptions } from './diffToolbarModel'
import type { DiffFileItem } from './diffFileList'
import { test } from 'vitest'

test('DiffViewerRemount', async () => {
  // "Changing a preference other than the view does not remount the editor",
  // asserted where React actually decides it. The view itself does change the
  // editor: side by side is the ribbon editor and unified is Monaco's own.
  //
  // React remounts a child when the ELEMENT's `type` or `key` changes, and for
  // nothing else — new props on the same type are an update. `DiffBody` holds no
  // hooks precisely so this suite can call it as a plain function and read the
  // element it returns, rather than driving a real Monaco (which needs a DOM, a
  // canvas and web workers, none of which exist in a unit test). The
  // companion assertion lives in `diffToolbarModel.test.ts`: every preference is
  // in the live option set, so a change to one is always an `updateOptions` call.

  let failures = 0
  function run(name: string, fn: () => void): void {
    try {
      fn()
      console.log(`ok - ${name}`)
    } catch (error) {
      failures += 1
      console.error(`not ok - ${name}`)
      console.error(error)
    }
  }

  const item: DiffFileItem = {
    path: '/repo/src/a.ts',
    relativePath: 'src/a.ts',
    status: 'modified',
    kind: 'unstaged',
  }

  const READY = { state: 'ready' as const, original: 'a\n', modified: 'b\n', language: 'typescript' }

  function bodyFor(
    diffView: 'side-by-side' | 'unified',
    hideUnchanged = false,
    prefs: Partial<typeof DEFAULT_DIFF_EDITOR_PREFS> = {},
  ): React.ReactElement {
    const element = DiffBody({
      content: READY,
      repoState: 'ready',
      currentItem: item,
      view: diffView,
      onMount: () => {},
      onRibbonMount: () => {},
      monacoTheme: 'vs',
      options: diffEditorOptions({ diffView, ...DEFAULT_DIFF_EDITOR_PREFS, hideUnchanged, ...prefs }, 'mono'),
    })
    assert.ok(React.isValidElement(element), 'a ready diff renders an element')
    return element as React.ReactElement
  }

  run('the view picks the editor: the ribbon editor side by side, Monaco unified', () => {
    const side = bodyFor('side-by-side')
    const unified = bodyFor('unified')
    assert.notEqual(side.type, unified.type)
    assert.equal(side.key, null, 'no key at all, so no key can change under the editor')
    assert.equal(unified.key, null)
  })

  run('every other preference changes props, not the element identity', () => {
    for (const view of ['side-by-side', 'unified'] as const) {
      const plain = bodyFor(view)
      for (const changed of [
        bodyFor(view, true),
        bodyFor(view, false, { wordWrap: true }),
        bodyFor(view, false, { ignoreTrimWhitespace: false }),
      ]) {
        assert.equal(changed.type, plain.type, 'the same component type — anything else is a remount')
        assert.equal(changed.key, null)
      }
    }
  })

  run('the content the editor is showing is the same in either view', () => {
    const side = bodyFor('side-by-side')
    const unified = bodyFor('unified')
    // The wrapper creates new models when these change, so a toggle that altered
    // one would be a remount by another name.
    for (const prop of ['original', 'modified', 'language'] as const) {
      assert.equal(
        (side.props as Record<string, unknown>)[prop],
        (unified.props as Record<string, unknown>)[prop],
        `${prop} must not move with the view`,
      )
    }
    assert.equal((unified.props as Record<string, unknown>).keepCurrentOriginalModel, true)
    assert.equal((unified.props as Record<string, unknown>).keepCurrentModifiedModel, true)
  })

  run('the preferences reach the editor — the options carry them', () => {
    const options = (element: React.ReactElement): Record<string, unknown> =>
      (element.props as Record<string, unknown>).options as Record<string, unknown>
    assert.deepEqual(options(bodyFor('unified', true)).hideUnchangedRegions, { enabled: true })
    assert.deepEqual(options(bodyFor('side-by-side', true)).hideUnchangedRegions, { enabled: true })
  })

  run('the states before a diff are still plain messages, with no editor at all', () => {
    const loading = DiffBody({
      content: { state: 'loading' },
      repoState: 'ready',
      currentItem: item,
      view: 'side-by-side',
      onMount: () => {},
      onRibbonMount: () => {},
      monacoTheme: 'vs',
      options: diffEditorOptions({ diffView: 'side-by-side', ...DEFAULT_DIFF_EDITOR_PREFS }, 'mono'),
    })
    assert.ok(React.isValidElement(loading))
    assert.notEqual((loading as React.ReactElement).type, bodyFor('side-by-side').type)
  })

  run('a file step keeps the editor mounted — same element, same content', () => {
    // Finding 13: the target effect routed every step through `{state:'loading'}`,
    // so `DiffBody` returned the message component and React unmounted Monaco on
    // every press of ↓. Within one repository the previous diff stays on screen
    // until the next one lands, exactly as the live re-read path already does.
    const kept = contentAcrossTargetChange(READY, true)
    assert.equal(kept, READY, 'the very same object — nothing for React to diff')

    const next: DiffFileItem = { ...item, path: '/repo/src/b.ts', relativePath: 'src/b.ts' }
    const before = bodyFor('side-by-side')
    const after = DiffBody({
      content: kept,
      repoState: 'ready',
      currentItem: next,
      view: 'side-by-side',
      onMount: () => {},
      onRibbonMount: () => {},
      monacoTheme: 'vs',
      options: diffEditorOptions({ diffView: 'side-by-side', ...DEFAULT_DIFF_EDITOR_PREFS }, 'mono'),
    }) as React.ReactElement
    assert.equal(after.type, before.type, 'the same component type — anything else is a remount')
    assert.equal(after.key, null)
    for (const prop of ['original', 'modified'] as const) {
      assert.equal(
        (after.props as Record<string, unknown>)[prop],
        (before.props as Record<string, unknown>)[prop],
        `${prop} must not change until the new read lands`,
      )
    }
  })

  run('a step into another repository, or a first read, still shows the message', () => {
    // Nothing to keep: the diff on screen is not stale, it is about somewhere
    // else — and on the first read there is no editor to keep mounted at all.
    assert.deepEqual(contentAcrossTargetChange(READY, false), { state: 'loading' })
    assert.deepEqual(contentAcrossTargetChange({ state: 'loading' }, true), { state: 'loading' })
    assert.deepEqual(contentAcrossTargetChange({ state: 'binary' }, true), { state: 'loading' })
    assert.deepEqual(contentAcrossTargetChange({ state: 'error', message: 'no' }, true), { state: 'loading' })
  })

  if (failures > 0) {
    console.error(`${failures} failing`)
    process.exit(1)
  }
  console.log('DiffViewerRemount.test.tsx: ok')
})
