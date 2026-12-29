// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { residentRoutineMessage } from '../../../../../shared/residents'
import type { TranscriptEntry } from './conversationProjection'
import { UserTimelineRow } from './timelineRows'

const text = residentRoutineMessage('Morning check', 'Look at the **open** pull requests.')
type UserEntry = Extract<TranscriptEntry, { kind: 'user' }>
const entry = (over: Partial<UserEntry>): UserEntry => ({ kind: 'user', id: 'u1', text, createdAt: 1, ...over })

let place: HTMLElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  place = document.body.appendChild(document.createElement('div'))
  root = createRoot(place)
})
afterEach(() => {
  act(() => root.unmount())
  place.remove()
  vi.unstubAllGlobals()
})

test('a routine that came due is a step with its name, and what it asked is behind it', () => {
  act(() => root.render(<UserTimelineRow entry={entry({ origin: { kind: 'studio', reason: 'routine' } })} />))
  const row = place.querySelector('[data-project-routine-message]')!
  expect(row.textContent).toContain('Routine: Morning check')
  expect(row.textContent).not.toContain('pull requests')
  act(() => row.querySelector('button')!.click())
  expect(row.textContent).toContain('Look at the open pull requests.')
})

test('the same words from a person stay the person’s', () => {
  act(() => root.render(<UserTimelineRow entry={entry({})} />))
  expect(place.querySelector('[data-project-routine-message]')).toBeNull()
})
