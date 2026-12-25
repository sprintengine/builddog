// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { deriveEditHunks } from '../../../../shared/conversation/editHunks'
import { loadCodeLanguage } from '../../lib/highlight/codeHighlight'
import { InlineDiff } from './InlineDiff'

test('each replaced line is emphasized against its own new version', () => {
  const [edit] = deriveEditHunks({
    path: 'notes.txt',
    oldText: 'alpha one\nbeta two\n',
    newText: 'alpha uno\nbeta dos\n',
  })
  const marks = [...renderToStaticMarkup(<InlineDiff edit={edit!} />).matchAll(/<mark>([^<]*)<\/mark>/gu)].map(
    (match) => match[1],
  )
  expect(marks).toEqual(['one', 'two', 'uno', 'dos'])
})

test('a new file is coloured as far as it is shown, and in full once it is all shown', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const engine = await loadCodeLanguage('typescript')
  const read = vi.spyOn(engine, 'codeToTokensBase')
  const linesRead = () => read.mock.calls.reduce((sum, [code]) => sum + (code ? code.split('\n').length : 0), 0)
  const newText = Array.from({ length: 300 }, (_, index) => `const value${index} = ${index}\n`).join('')
  const [edit] = deriveEditHunks({ path: 'src/new.ts', oldText: '', newText })
  expect(edit!.added).toBe(300)
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<InlineDiff edit={{ ...edit!, newFile: true }} />))
  expect(linesRead()).toBe(40)
  expect(host.querySelectorAll('.ds-inline-diff__line')).toHaveLength(40)
  expect(host.querySelector('.ds-inline-diff__line span')!.getAttribute('style')).toContain('color')

  read.mockClear()
  await act(async () => host.querySelector('button')!.click())
  expect(linesRead()).toBe(300)
  expect(host.querySelectorAll('.ds-inline-diff__line')).toHaveLength(300)
  await act(async () => root.unmount())
  read.mockRestore()
})
