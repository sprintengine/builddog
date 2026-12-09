// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'

import { BoardLane, BoardLaneDropIndicator, computeBoardLaneDropIndex } from './BoardLane'
import { TaskCard } from './TaskCard'

let root: Root | null = null
let host: HTMLDivElement | null = null

function draw(node: React.ReactNode): HTMLDivElement {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(node))
  return host
}

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

test('the drop index is the first card whose midpoint is below the pointer, else the end', () => {
  const cards = [
    { top: 0, height: 40 },
    { top: 48, height: 40 },
    { top: 96, height: 20 },
  ]
  expect(computeBoardLaneDropIndex(cards, -5)).toBe(0)
  expect(computeBoardLaneDropIndex(cards, 19)).toBe(0)
  expect(computeBoardLaneDropIndex(cards, 21)).toBe(1)
  expect(computeBoardLaneDropIndex(cards, 70)).toBe(2)
  expect(computeBoardLaneDropIndex(cards, 107)).toBe(3)
  expect(computeBoardLaneDropIndex([], 10)).toBe(0)
})

test('an empty lane says what empty means, and the foot sits outside the scrolling body', () => {
  const view = draw(
    <BoardLane label="Triage" count={0} flipKey="" emptyText="Nothing to sort" foot={<span>Add</span>}>
      {[]}
    </BoardLane>,
  )
  expect(view.querySelector('[data-board-lane-empty]')?.textContent).toBe('Nothing to sort')
  const foot = view.querySelector('[data-board-lane-foot]')!
  expect(foot.textContent).toBe('Add')
  expect(foot.closest('ol')).toBeNull()
})

test('the empty line gives way to a card or the drop indicator', () => {
  const view = draw(
    <BoardLane label="Ready" count={0} flipKey="" emptyText="Nothing ready">
      <BoardLaneDropIndicator />
    </BoardLane>,
  )
  expect(view.querySelector('[data-board-lane-empty]')).toBeNull()
  expect(view.querySelector('[data-board-lane-drop]')?.getAttribute('aria-hidden')).toBe('true')
})

test('a lane fills its column, so a drop under its last card lands in it', () => {
  const view = draw(
    <BoardLane label="Done" count={0} flipKey="" emptyText="Nothing done">
      {[]}
    </BoardLane>,
  )
  // A percentage height would stop the board's row from stretching the lane,
  // and the lane would end where its cards do.
  const lane = view.querySelector('section')!
  expect(lane.className).toMatch(/\bflex-1\b/u)
  expect(lane.className).not.toMatch(/\bh-full\b/u)
})

test('a card describes itself with its supporting line and footer', () => {
  const view = draw(
    <ol>
      <TaskCard
        variant="card"
        leading={null}
        title="Store tasks per project"
        supporting="The pull request is open."
        footer={<span>2h</span>}
        onSelect={() => undefined}
      />
    </ol>,
  )
  const card = view.querySelector<HTMLElement>('[data-task-card="card"]')!
  const ids = card.getAttribute('aria-describedby')!.split(' ')
  expect(ids.map((id) => document.getElementById(id)?.textContent)).toEqual(['The pull request is open.', '2h'])
})
