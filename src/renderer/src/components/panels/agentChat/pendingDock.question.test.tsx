// @vitest-environment jsdom
// The question card's "Something else" row, answered by typing into the field
// it opens. Kept apart from `pendingDock.test.tsx`, which builds its DOM by
// hand, where React never read a typed change.
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ConversationQuestion } from '../../../../../shared/conversation-runtime'
import { ConversationQuestionCard } from './pendingDock'

let root: Root | null = null
let host: HTMLElement | null = null

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
})

async function mount(
  question: ConversationQuestion,
  onAnswer: (requestId: string, approved: boolean, answers?: Record<string, string>) => void,
) {
  await act(async () =>
    root!.render(<ConversationQuestionCard requestId="q" questions={[question]} onAnswer={onAnswer} busy={false} />),
  )
}

const field = (question: string) =>
  document.querySelector<HTMLInputElement>(`[aria-label="Other answer for: ${question}"]`)
const answerButton = () => [...document.querySelectorAll('button')].find((button) => button.textContent === 'Answer')!

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('a choose-one question can be answered in words alone, by picking Something else', async () => {
  const onAnswer = vi.fn()
  await mount(
    { question: 'Which scale?', options: [{ label: 'Compact' }, { label: 'Comfortable' }], multiSelect: false },
    onAnswer,
  )
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
  const other = () => rows().find((row) => row.textContent?.includes('Something else'))!
  expect(rows()).toHaveLength(3)
  // No field until Something else is picked: it is an answer, not a note.
  expect(field('Which scale?')).toBeNull()
  await act(async () => rows()[0].click())
  await act(async () => other().click())
  expect(other().getAttribute('aria-checked')).toBe('true')
  // Picking it takes the place of the option picked before it.
  expect(rows()[0].getAttribute('aria-checked')).toBe('false')
  expect(document.activeElement).toBe(field('Which scale?'))
  // Picked but still empty, there is nothing to send yet.
  expect(answerButton().disabled).toBe(true)
  await type(field('Which scale?')!, 'Neither, match the editor')
  await act(async () => answerButton().click())
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q', true, { 'Which scale?': 'Neither, match the editor' })
})

test('picking an option after Something else closes its field and drops the words', async () => {
  const onAnswer = vi.fn()
  await mount({ question: 'Which scale?', options: [{ label: 'Compact' }], multiSelect: false }, onAnswer)
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
  await act(async () => rows()[1].click())
  await type(field('Which scale?')!, 'Something bigger')
  await act(async () => rows()[0].click())
  expect(field('Which scale?')).toBeNull()
  await act(async () => answerButton().click())
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q', true, { 'Which scale?': 'Compact' })
})

test('a choose-many question sends the typed words after its picks', async () => {
  const onAnswer = vi.fn()
  await mount(
    { question: 'Which checks?', options: [{ label: 'Lint' }, { label: 'Tests' }], multiSelect: true },
    onAnswer,
  )
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')]
  await act(async () => rows()[1].click())
  await act(async () => rows()[2].click())
  // Something else sits beside the picks here, rather than replacing them.
  expect(rows()[1].getAttribute('aria-checked')).toBe('true')
  await type(field('Which checks?')!, 'and the e2e suite')
  await act(async () => answerButton().click())
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q', true, { 'Which checks?': 'Tests, and the e2e suite' })
})

// A key as a browser gives it to the focused element: a button that is not
// stopped is pressed by Enter.
async function press(key: string, init: KeyboardEventInit = {}) {
  const target = document.activeElement as HTMLElement
  await act(async () => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    if (target.dispatchEvent(event) && key === 'Enter' && target.tagName === 'BUTTON') target.click()
  })
}
const scale: ConversationQuestion = {
  question: 'Which scale?',
  options: [{ label: 'Compact' }, { label: 'Comfortable' }],
  multiSelect: false,
}

test('Enter on a clicked option answers with it instead of taking the pick back', async () => {
  const onAnswer = vi.fn()
  await mount(scale, onAnswer)
  const [compact] = document.querySelectorAll<HTMLButtonElement>('[role="radio"]')
  await act(async () => {
    compact.focus()
    compact.click()
  })
  await press('Enter')
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q', true, { 'Which scale?': 'Compact' })
})

test('the arrows and digits take the keyboard to the row they pick, and Enter answers with that row', async () => {
  const onAnswer = vi.fn()
  await mount(scale, onAnswer)
  const rows = [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
  await press('ArrowUp')
  expect(document.activeElement).toBe(rows[1])
  expect(rows[1].getAttribute('aria-checked')).toBe('true')
  await press('1')
  expect(document.activeElement).toBe(rows[0])
  await press('ArrowDown')
  await press('Enter')
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q', true, { 'Which scale?': 'Comfortable' })
})

test('Enter on an empty Something else goes to its field rather than closing it', async () => {
  const onAnswer = vi.fn()
  await mount(scale, onAnswer)
  const other = [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')][2]
  await act(async () => other.click())
  other.focus()
  await press('Enter')
  expect(document.activeElement).toBe(field('Which scale?'))
  expect(onAnswer).not.toHaveBeenCalled()
})

test('in a choose-many question the arrows only move, and Enter picks before it answers', async () => {
  const onAnswer = vi.fn()
  await mount({ ...scale, multiSelect: true }, onAnswer)
  await press('ArrowDown')
  await press('ArrowDown')
  await press('Enter')
  expect(onAnswer).not.toHaveBeenCalled()
  await press('Enter')
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q', true, { 'Which scale?': 'Comfortable' })
})

test('Enter on Dismiss dismisses and never answers', async () => {
  const onAnswer = vi.fn()
  await mount(scale, onAnswer)
  await press('1')
  ;[...document.querySelectorAll('button')].find((button) => button.textContent === 'Dismiss')!.focus()
  await press('Enter')
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q', false)
})

test('a half-answered question keeps its answers while its chat is away, and only for that chat', async () => {
  const onAnswer = vi.fn()
  const questions = [scale, { ...scale, question: 'Which theme?' }]
  const card = (chat: string) => (
    <ConversationQuestionCard requestId="q" questions={questions} onAnswer={onAnswer} busy={false} chat={chat} />
  )
  const checked = () => document.querySelector('[aria-checked="true"]')?.textContent
  await act(async () => root!.render(card('w1:a1')))
  await press('2')
  await press('Enter')
  await press('3')
  await type(field('Which theme?')!, 'Dusk')
  await act(async () => root!.render(<p />))
  await act(async () => root!.render(card('w1:a1')))
  expect(field('Which theme?')?.value).toBe('Dusk')
  await act(async () => root!.render(<p />))
  await act(async () => root!.render(card('w2:a1')))
  expect(checked()).toBeUndefined()

  await act(async () => root!.render(<p />))
  await act(async () => root!.render(card('w1:a1')))
  await act(async () => answerButton().click())
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q', true, { 'Which scale?': 'Comfortable', 'Which theme?': 'Dusk' })
  await act(async () => root!.render(<p />))
  await act(async () => root!.render(card('w1:a1')))
  expect(checked()).toBeUndefined()
})

test('the Enter that confirms a composed word in Safari does not send the answer', async () => {
  const onAnswer = vi.fn()
  await mount(scale, onAnswer)
  await press('3')
  await type(field('Which scale?')!, '大きい')
  await press('Enter', { keyCode: 229 } as KeyboardEventInit)
  expect(onAnswer).not.toHaveBeenCalled()
  await press('Enter')
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q', true, { 'Which scale?': '大きい' })
})

test('a held Enter or digit answers once and never the question after it', async () => {
  const onAnswer = vi.fn()
  await act(async () =>
    root!.render(
      <ConversationQuestionCard
        requestId="q"
        questions={[scale, { ...scale, question: 'Which theme?' }]}
        onAnswer={onAnswer}
        busy={false}
      />,
    ),
  )
  await press('1')
  await press('1', { repeat: true })
  expect(document.querySelector('[aria-checked="true"]')?.textContent).toContain('Compact')
  await press('Enter')
  await press('1')
  await press('Enter', { repeat: true })
  await press('Escape', { repeat: true })
  expect(onAnswer).not.toHaveBeenCalled()
  await press('Enter')
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('q', true, { 'Which scale?': 'Compact', 'Which theme?': 'Compact' })
})
