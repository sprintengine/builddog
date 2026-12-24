// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'

import { AnsweredQuestion } from './answeredQuestion'

const question = {
  question: 'Which **route**?',
  multiSelect: false,
  options: [
    { label: 'The Maw (Recommended)', description: 'Into the lava' },
    { label: 'Corkscrew', description: 'Round and round' },
  ],
}

test('a settled question shows the pick, and a click shows every option', () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() => root.render(<AnsweredQuestion id="q:0" question={question} answer="The Maw (Recommended)" />))
  expect(host.textContent).toBe('Which route?The Maw')
  act(() => host.querySelector('button')!.click())
  expect(host.textContent).toContain('Round and round')
  expect(host.querySelectorAll('[aria-label="Your answer"]')).toHaveLength(1)
  act(() => root.render(<AnsweredQuestion id="q:1" question={question} outcome="Skipped" />))
  expect(host.textContent).toBe('Which route?Skipped')
  act(() => root.unmount())
})
