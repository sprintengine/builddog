// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { CHAT_ROW_PRESETS, normalizeChatRowLayout, type ChatRowLayout } from '../workspace/sidebar/chatRowLayout'

const fixtures = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
}))
vi.mock('../../store/workspaceStore', () => ({
  useWorkspaceStore: Object.assign((select: (state: Record<string, unknown>) => unknown) => select(fixtures.state), {
    getState: () => fixtures.state,
  }),
}))

const { ChatRowBuilder } = await import('./ChatRowBuilder')

let container: HTMLDivElement
let root: Root

function render(layout: ChatRowLayout) {
  fixtures.state = {
    chatRowLayout: layout,
    // The store's setter normalizes, as the real one does, and redraws.
    setChatRowLayout: (next: ChatRowLayout) => render(normalizeChatRowLayout(next) ?? layout),
  }
  act(() => root.render(<ChatRowBuilder />))
}

const lines = () =>
  [...container.querySelectorAll<HTMLElement>('[role="group"]')].map((line) =>
    [...line.querySelectorAll<HTMLElement>('[data-row-piece]')].map((piece) => piece.dataset.rowPiece),
  )

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

test('the builder draws an example row, not the names of its pieces', () => {
  render(CHAT_ROW_PRESETS.verbose)
  expect(lines()).toEqual([['machine', 'icon', 'project', 'status'], ['title'], ['agents']])
  const text = container.textContent ?? ''
  expect(text).toContain('Fix the sign-in redirect')
  // The agent's line is drawn as the list draws it: the pull request's glyph
  // in place of the branch, then the agent's latest words.
  expect(text).toContain('Opened a pull request with the fix')
  expect(text).not.toContain('fix/sign-in-redirect')
  expect(text).not.toContain('Project name')
})

test('a piece taken off with its × goes to the spares, and a click on a spare puts it back on the first line', () => {
  render(CHAT_ROW_PRESETS.verbose)
  const removeProject = container.querySelector<HTMLElement>('[aria-label="Remove Project name"]')!
  act(() => removeProject.click())
  expect(lines()[0]).toEqual(['machine', 'icon', 'status'])

  const addProject = container.querySelector<HTMLElement>('[aria-label="Add Project name"]')!
  act(() => addProject.click())
  expect(lines()[0]).toEqual(['machine', 'icon', 'project', 'status'])
})

test('the title has no ×, because every row has one', () => {
  render(CHAT_ROW_PRESETS.condensed)
  expect(container.querySelector('[aria-label="Remove Title"]')).toBeNull()
  expect(container.querySelector('[aria-label="Remove Project icon"]')).not.toBeNull()
})
