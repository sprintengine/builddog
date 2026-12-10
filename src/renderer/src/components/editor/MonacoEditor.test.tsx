// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { copy } from '../../../../shared/copy'
import { createMonacoLoader } from '../../utils/monacoLoader'
import { DiffEditor, MonacoEditor } from './MonacoEditor'

// An editor that opens before Monaco has arrived holds its place on the
// editor's ground, at the editor's size, and becomes the editor once Monaco is
// here, with the props it has by then. If Monaco did not load, it says so and
// offers to try again.

// The package's editors, which would need Monaco itself: each draws a marker
// that says which it is and what theme it was created with.
vi.mock('@monaco-editor/react', () => ({
  Editor: (props: { theme?: string }) => <div data-editor="code" data-theme={props.theme} />,
  DiffEditor: (props: { theme?: string }) => <div data-editor="diff" data-theme={props.theme} />,
}))

// The runtime import, one held promise per attempt, so a test decides when
// Monaco arrives and whether it fails. Each test starts with a loader that has
// not loaded anything yet.
const imports = vi.hoisted(() => ({
  attempts: [] as Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }>,
  loader: null as null | import('../../utils/monacoLoader').MonacoLoader,
}))
vi.mock('../../utils/monacoLoader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/monacoLoader')>()
  return {
    ...actual,
    monacoLoader: {
      load: () => imports.loader!.load(),
      state: () => imports.loader!.state(),
      subscribe: (listener: () => void) => imports.loader!.subscribe(listener),
    },
  }
})

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  imports.attempts.length = 0
  imports.loader = createMonacoLoader(
    () =>
      new Promise((resolve, reject) => {
        imports.attempts.push({ resolve: resolve as (value: unknown) => void, reject })
      }),
    () => undefined,
  )
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const arrive = async (attempt: number) =>
  act(async () => imports.attempts[attempt]!.resolve({ monacoReady: Promise.resolve({}) }))

test('an early editor holds its size on the editor ground, then mounts with the theme it has by then', async () => {
  act(() => root.render(<MonacoEditor height={240} theme="vs" />))
  const box = container.querySelector('section')!
  expect(box.style.height).toBe('240px')
  expect(box.style.width).toBe('100%')
  expect(box.innerHTML).toContain('bg-[color:var(--bg-surface)]')
  expect(container.querySelector('[data-editor]')).toBeNull()
  // A second editor waits on the same import.
  act(() =>
    root.render(
      <>
        <MonacoEditor height={240} theme="vs-dark" />
        <DiffEditor height="100%" theme="vs-dark" />
      </>,
    ),
  )
  expect(imports.attempts).toHaveLength(1)

  // The theme changed while it waited, and the editor is created with the new one.
  await arrive(0)
  const editors = [...container.querySelectorAll('[data-editor]')].map((node) => [
    node.getAttribute('data-editor'),
    node.getAttribute('data-theme'),
  ])
  expect(editors).toEqual([
    ['code', 'vs-dark'],
    ['diff', 'vs-dark'],
  ])

  // Once here, a new editor mounts at once, with no import and no placeholder.
  act(() => root.render(<MonacoEditor theme="vs" />))
  expect(container.querySelector('[data-editor="code"]')?.getAttribute('data-theme')).toBe('vs')
  expect(imports.attempts).toHaveLength(1)
})

test('an editor whose Monaco did not load says so, and trying again brings the editor', async () => {
  act(() => root.render(<DiffEditor height={300} theme="vs" />))
  await act(async () => imports.attempts[0]!.reject(new Error('chunk not found')))
  const t = copy.editor.monacoEditor
  expect(container.textContent).toContain(t.theEditorCouldNotLoad)
  expect(container.querySelector('section')!.style.height).toBe('300px')

  const retry = [...container.querySelectorAll('button')].find((button) => button.textContent === t.tryAgain)!
  act(() => retry.click())
  expect(imports.attempts).toHaveLength(2)
  expect(container.textContent).not.toContain(t.theEditorCouldNotLoad)
  await arrive(1)
  expect(container.querySelector('[data-editor="diff"]')).not.toBeNull()
})
