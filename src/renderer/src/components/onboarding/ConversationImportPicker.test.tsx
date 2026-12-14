// @vitest-environment jsdom
//
// The import picker: its ranges say what each holds and pick their
// conversations, and its folder rows, once opened, must not move anything
// beside their toggle.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import assert from 'node:assert/strict'
import { afterEach, beforeEach, expect, test } from 'vitest'

import type { ConversationImportFolder } from '../../../../shared/electron-api'
import { ConversationImportPicker } from './ConversationImportPicker'

const NOW = Date.now()
const FOLDER: ConversationImportFolder = {
  folderPath: '/Users/dev/project',
  name: 'project',
  lastActiveAt: NOW - 60_000,
  sessions: [
    {
      source: 'claude-code',
      sessionId: 'one',
      title: 'Parser spans',
      folderPath: '/Users/dev/project',
      startedAt: NOW - 120_000,
      updatedAt: NOW - 60_000,
      size: 3_000_000,
      imported: false,
    },
    {
      source: 'opencode',
      sessionId: 'two',
      title: 'Old refactor',
      folderPath: '/Users/dev/project',
      startedAt: NOW - 20 * 24 * 60 * 60 * 1000,
      updatedAt: NOW - 20 * 24 * 60 * 60 * 1000,
      size: 1_000_000,
      imported: false,
    },
  ],
}

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function render(
  selected: ReadonlySet<string> = new Set(),
  onSelectedChange: (next: Set<string>) => void = () => {},
): Promise<void> {
  await act(async () =>
    root.render(
      <ConversationImportPicker
        scan={{ status: 'ready', folders: [FOLDER] }}
        selected={selected}
        onSelectedChange={onSelectedChange}
      />,
    ),
  )
}

/** Open the list to choose by hand. */
async function chooseByHand(): Promise<void> {
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!.click())
}

const toggle = (): HTMLButtonElement => host.querySelector<HTMLButtonElement>('li button[aria-expanded]')!

test('each range says how many conversations it holds and how big they are, and picks them', async () => {
  let picked: Set<string> | null = null
  await render(new Set(['claude-code:one']), (next) => {
    picked = next
  })
  const ranges = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
  assert.deepEqual(
    ranges.map((range) => range.textContent),
    [
      'The last dayOne conversation, 3 MB',
      'The last weekOne conversation, 3 MB',
      'The last 30 days2 conversations, 4 MB',
    ],
  )
  // The default range is shown as picked while the ticks are its conversations.
  assert.deepEqual(
    ranges.map((range) => range.getAttribute('aria-checked')),
    ['false', 'true', 'false'],
  )
  await act(async () => ranges[2]!.click())
  assert.deepEqual([...picked!].sort(), ['claude-code:one', 'opencode:two'])
})

test('the folder toggle is one glyph whatever its state, so the time beside it never moves', async () => {
  await render()
  await chooseByHand()
  const closed = toggle()
  expect(closed.getAttribute('aria-label')).toBe('Choose sessions in project')
  expect(closed.textContent).toBe('')
  const closedClass = closed.className
  await act(async () => closed.click())
  const opened = toggle()
  expect(opened.getAttribute('aria-expanded')).toBe('true')
  expect(opened.getAttribute('aria-label')).toBe('Hide sessions in project')
  expect(opened.textContent).toBe('')
  expect(opened.className).toBe(closedClass)
})

test("a session row holds the toggle's column empty, so its last word ends where the folder's time does", async () => {
  await render()
  await chooseByHand()
  await act(async () => toggle().click())
  const row = host.querySelector('ul[aria-label="Sessions in project"] > li')!
  const last = row.lastElementChild as HTMLElement
  expect(last.getAttribute('aria-hidden')).toBe('true')
  expect(last.className).toContain('w-[var(--hit-target-min)]')
  // The toggle is the same width: the kit's xs icon step is the hit-target square.
  expect(toggle().className).toContain('size-[var(--hit-target-min)]')
})

test('the total shows only while choosing by hand, where no range says it', async () => {
  await render(new Set(['claude-code:one']))
  assert.equal(host.textContent?.includes('Bring none'), false)
  assert.equal(host.querySelectorAll('p').length, 0)
  await chooseByHand()
  assert.equal(host.querySelector('p')?.textContent, 'One conversation, 3 MB')
})

test('a computer whose conversations are all here already says so', async () => {
  await act(async () =>
    root.render(
      <ConversationImportPicker
        scan={{
          status: 'ready',
          folders: [{ ...FOLDER, sessions: FOLDER.sessions.map((session) => ({ ...session, imported: true })) }],
        }}
        selected={new Set()}
        onSelectedChange={() => {}}
      />,
    ),
  )
  assert.equal(host.textContent, 'Every conversation on this computer is already here.')
})
