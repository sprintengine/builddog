// @vitest-environment jsdom
// A components panel's board: lanes and cards drawn with the app's own lane and
// card, a drag or a burst of keyboard moves sent as one onMove, a lane that
// refuses drops, and the marks a card's footer carries.

import { act } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { BOARD_KEY_MOVE_SETTLE_MS } from './componentsBoard'
import { cb, click, draw, key, n, type Drawn } from './componentsTestKit'

let drawn: Drawn | null = null
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  drawn?.unmount()
  drawn = null
  vi.useRealTimers()
})

const card = (id: string, extra: Record<string, unknown> = {}, footer: unknown[] = []) =>
  n('BoardCard', { id, title: `Task ${id}`, draggable: true, ...extra }, footer, id)

function board(lanes: Array<[string, string[], Record<string, unknown>?]>) {
  return n(
    'Board',
    { label: 'Sprint', onMove: cb('move') },
    lanes.map(([id, cards, extra]) =>
      n(
        'Lane',
        { id, title: id[0]!.toUpperCase() + id.slice(1), ...extra },
        cards.map((each) => card(each)),
        id,
      ),
    ),
  )
}

const lane = (id: string) => drawn!.host.querySelector<HTMLElement>(`[data-component-lane="${id}"]`)!
const cardEl = (id: string) => drawn!.host.querySelector<HTMLElement>(`[data-board-card="${id}"]`)!
const titles = (id: string) =>
  Array.from(lane(id).querySelectorAll('[data-board-card]'), (each) => each.getAttribute('data-board-card'))

test('lanes draw their title, count, empty words and foot; a card its title, description and footer', () => {
  drawn = draw(
    n('Board', { label: 'Sprint', onMove: cb('move') }, [
      n(
        'Lane',
        { id: 'triage', title: 'Triage', emptyText: 'Nothing to sort', icon: 'lifecycle-idea' },
        [n('LaneFoot', {}, [n('Input', { label: 'Add a task to Triage', labelHidden: true })])],
        'triage',
      ),
      n(
        'Lane',
        { id: 'ready', title: 'Ready', count: 9 },
        [
          card('5', { description: 'Starts when it is ready.' }, [
            n('AgentIcon', { cli: 'claude-code', model: 'Opus 5.5' }),
            n('Text', {}, ['Next free agent']),
            n('Icon', { name: 'mockup', label: 'A design preview' }),
          ]),
        ],
        'ready',
      ),
    ]),
  )
  expect(drawn.host.querySelector('[data-component-board]')?.getAttribute('aria-label')).toBe('Sprint')
  expect(lane('triage').getAttribute('aria-label')).toBe('Triage lane')
  expect(lane('triage').querySelector('[data-board-lane-empty]')?.textContent).toBe('Nothing to sort')
  expect(lane('triage').querySelector('[data-board-lane-foot] input')).not.toBeNull()
  expect(lane('triage').querySelector('[data-component-icon="lifecycle-idea"]')).not.toBeNull()
  expect(lane('ready').textContent).toContain('9')
  const five = cardEl('5')
  expect(five.getAttribute('aria-label')).toBe('Task 5')
  const description = five
    .getAttribute('aria-describedby')!
    .split(' ')
    .map((id) => document.getElementById(id)!)
  expect(description[0]!.textContent).toBe('Starts when it is ready.')
  // The footer: the agent and the preview are images with their words, the text takes the room left.
  const footer = description[1]!
  expect(footer.querySelector('[role="img"][aria-label="Opus 5.5 in Claude Code"]')).not.toBeNull()
  expect(footer.querySelector('[role="img"][aria-label="A design preview"]')).not.toBeNull()
  expect(footer.querySelector('.flex-1.truncate')?.textContent).toBe('Next free agent')
  // The move hint is the card's last description, and no mark in the card is a tab stop.
  expect(description[2]!.textContent).toMatch(/arrow key move this card/u)
  expect(five.querySelectorAll('[tabindex]')).toHaveLength(0)
})

test('a board with no onMove keeps its cards still, though they ask to be dragged', () => {
  drawn = draw(n('Board', { label: 'Sprint' }, [n('Lane', { id: 'a', title: 'A' }, [card('1'), card('2')], 'a')]))
  expect(cardEl('1').getAttribute('draggable')).toBe('false')
  expect(cardEl('1').hasAttribute('tabindex')).toBe(false)
  key(cardEl('1'), 'ArrowDown', { altKey: true })
  expect(titles('a')).toEqual(['1', '2'])
})

test('a press on a card sends its onPress and grants no gesture', () => {
  drawn = draw(
    n('Board', { label: 'Sprint' }, [n('Lane', { id: 'a', title: 'A' }, [card('1', { onPress: cb('open') })], 'a')]),
  )
  click(cardEl('1'))
  expect(drawn.sent).toEqual([{ callback: 'open', args: [] }])
  expect(drawn.grants).toBe(0)
})

test('a burst of keyboard moves is drawn at once and sent as one move once the keys rest', () => {
  drawn = draw(
    board([
      ['triage', ['1', '2']],
      ['ready', ['3']],
      ['done', [], { acceptsDrop: false }],
    ]),
  )
  cardEl('1').focus()
  key(cardEl('1'), 'ArrowDown', { altKey: true })
  expect(titles('triage')).toEqual(['2', '1'])
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  expect(titles('ready')).toEqual(['3', '1'])
  expect(document.activeElement).toBe(cardEl('1'))
  // Done refuses drops: the move to the right goes nowhere.
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  expect(titles('done')).toEqual([])
  expect(drawn.sent).toEqual([])
  act(() => vi.advanceTimersByTime(BOARD_KEY_MOVE_SETTLE_MS))
  expect(drawn.sent).toEqual([
    { callback: 'move', args: [{ cardId: '1', fromLaneId: 'triage', toLaneId: 'ready', index: 1 }] },
  ])
  expect(drawn.host.querySelector('[role="status"]')?.textContent).toBe('Task 1 moved to Ready, 2 of 2')
  // The panel's own tree takes over; until then the card stays where it was put.
  expect(titles('ready')).toEqual(['3', '1'])
  drawn.draw(
    board([
      ['triage', ['2']],
      ['ready', ['3', '1']],
      ['done', [], { acceptsDrop: false }],
    ]),
  )
  expect(titles('ready')).toEqual(['3', '1'])
})

test('a keyboard move back to where the card started sends nothing', () => {
  drawn = draw(board([['triage', ['1', '2']]]))
  key(cardEl('1'), 'ArrowDown', { altKey: true })
  key(cardEl('1'), 'ArrowUp', { altKey: true })
  act(() => vi.advanceTimersByTime(BOARD_KEY_MOVE_SETTLE_MS))
  expect(drawn.sent).toEqual([])
  expect(titles('triage')).toEqual(['1', '2'])
})

test('Enter still presses a card that can also be moved', () => {
  drawn = draw(
    n('Board', { label: 'Sprint', onMove: cb('move') }, [
      n('Lane', { id: 'a', title: 'A' }, [card('1', { onPress: cb('open') })], 'a'),
    ]),
  )
  key(cardEl('1'), 'Enter')
  expect(drawn.sent).toEqual([{ callback: 'open', args: [] }])
})

function dragEvent(type: string, clientY = 0) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent
  Object.defineProperty(event, 'clientY', { value: clientY })
  Object.defineProperty(event, 'dataTransfer', {
    value: { setData: () => undefined, effectAllowed: 'none', dropEffect: 'none' },
  })
  return event
}

test('a drag shows the drop states and indicator, and sends one move on the drop', () => {
  drawn = draw(
    board([
      ['triage', ['1', '2']],
      ['ready', ['3']],
      ['done', ['4'], { acceptsDrop: false }],
    ]),
  )
  act(() => {
    cardEl('1').dispatchEvent(dragEvent('dragstart'))
  })
  expect(lane('done').className).toContain('opacity-40')
  // jsdom lays nothing out: every card's box is at 0, so the pointer below them is the end of the lane.
  act(() => {
    lane('ready').dispatchEvent(dragEvent('dragover', 50))
  })
  expect(lane('ready').className).toContain('ring-1')
  expect(lane('ready').querySelector('[data-board-lane-drop]')).not.toBeNull()
  expect(drawn.host.querySelectorAll('[data-board-lane-drop]')).toHaveLength(1)
  expect(drawn.sent).toEqual([])
  act(() => {
    lane('done').dispatchEvent(dragEvent('dragover', 50))
  })
  expect(lane('done').querySelector('[data-board-lane-drop]')).toBeNull()
  act(() => {
    lane('ready').dispatchEvent(dragEvent('dragover', 50))
    lane('ready').dispatchEvent(dragEvent('drop', 50))
  })
  expect(drawn.sent).toEqual([
    { callback: 'move', args: [{ cardId: '1', fromLaneId: 'triage', toLaneId: 'ready', index: 1 }] },
  ])
  expect(titles('ready')).toEqual(['3', '1'])
  expect(drawn.host.querySelectorAll('[data-board-lane-drop]')).toHaveLength(0)
})

test('a stacked progress bar says its counts in words', () => {
  drawn = draw(n('StackedProgress', { label: 'Sprint', done: 4, inReview: 3, inProgress: 5, remaining: 7 }))
  const bar = drawn.host.querySelector('[role="progressbar"]')!
  expect(bar.getAttribute('aria-label')).toBe('Sprint')
  expect(bar.getAttribute('aria-valuetext')).toBe('4 done, 3 in review, 5 in progress, 7 remaining')
})

test('a card cannot hold a control, and a lane lives only in a board', () => {
  expect(() =>
    draw(
      n('Board', { label: 'B' }, [
        n('Lane', { id: 'a', title: 'A' }, [
          n('BoardCard', { id: '1', title: 'T' }, [n('Link', { href: 'https://example.com' }, ['x'])]),
        ]),
      ]),
    ),
  ).toThrow(/a BoardCard cannot hold a Link/u)
  expect(() => draw(n('Stack', {}, [n('Lane', { id: 'a', title: 'A' })]))).toThrow(
    /Lane must be a direct child of Board/u,
  )
})
