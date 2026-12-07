// @vitest-environment jsdom
// A components panel's board: lanes and cards drawn with the app's own lane and
// card, a drag or each keyboard move sent as one onMove, a lane that
// refuses drops, and the marks a card's footer carries.

import { act } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { cb, click, draw, key, n, typeInto, type Drawn } from './componentsTestKit'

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

/** A board as the runtime renders it; `handled` is the newest move the panel had handled (`$edit`). */
function board(lanes: Array<[string, string[], Record<string, unknown>?]>, handled?: number) {
  return n(
    'Board',
    { label: 'Sprint', onMove: cb('move'), ...(handled === undefined ? {} : { $edit: handled }) },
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

const moveOf = (edit: number, cardId: string, fromLaneId: string, toLaneId: string, index: number) => ({
  callback: 'move',
  args: [{ cardId, fromLaneId, toLaneId, index }],
  edit,
})

test('each keyboard move is drawn and sent at once, numbered; a repeating key and a lane that refuses drops send nothing', () => {
  drawn = draw(
    board(
      [
        ['triage', ['1', '2']],
        ['ready', ['3']],
        ['done', [], { acceptsDrop: false }],
      ],
      0,
    ),
  )
  cardEl('1').focus()
  key(cardEl('1'), 'ArrowDown', { altKey: true })
  expect(titles('triage')).toEqual(['2', '1'])
  expect(drawn.sent).toEqual([moveOf(1, '1', 'triage', 'triage', 1)])
  expect(document.activeElement).toBe(cardEl('1'))
  // A held key repeats: its repeats move nothing.
  key(cardEl('1'), 'ArrowUp', { altKey: true, repeat: true })
  expect(titles('triage')).toEqual(['2', '1'])
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  expect(titles('ready')).toEqual(['3', '1'])
  expect(drawn.sent[1]).toEqual(moveOf(2, '1', 'triage', 'ready', 1))
  expect(document.activeElement).toBe(cardEl('1'))
  expect(drawn.host.querySelector('[role="status"]')?.textContent).toBe('Task 1 moved to Ready, 2 of 2')
  // Done refuses drops: the move to the right goes nowhere.
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  expect(titles('done')).toEqual([])
  expect(drawn.sent).toHaveLength(2)
  // The panel's tree has handled both moves: it is drawn as it is, and nothing is said.
  drawn.draw(
    board(
      [
        ['triage', ['2']],
        ['ready', ['3', '1']],
        ['done', [], { acceptsDrop: false }],
      ],
      2,
    ),
  )
  expect(titles('ready')).toEqual(['3', '1'])
  expect(drawn.host.querySelector('[role="status"]')?.textContent).toBe('Task 1 moved to Ready, 2 of 2')
})

test('a move back before the panel has drawn the first is sent, and the first echo does not undo it', () => {
  const lanes = (triage: string[], ready: string[]): Array<[string, string[]]> => [
    ['triage', triage],
    ['ready', ready],
  ]
  drawn = draw(board(lanes(['1', '2'], ['3']), 0))
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  key(cardEl('1'), 'ArrowLeft', { altKey: true })
  expect(drawn.sent).toEqual([moveOf(1, '1', 'triage', 'ready', 0), moveOf(2, '1', 'ready', 'triage', 0)])
  expect(titles('triage')).toEqual(['1', '2'])
  // The panel draws its first move only: the second is replayed on it.
  drawn.draw(board(lanes(['2'], ['1', '3']), 1))
  expect(titles('triage')).toEqual(['1', '2'])
  drawn.draw(board(lanes(['1', '2'], ['3']), 2))
  expect(titles('triage')).toEqual(['1', '2'])
  expect(titles('ready')).toEqual(['3'])
})

test('two cards moved into an empty lane at its top are drawn as the panel draws them', () => {
  drawn = draw(
    board(
      [
        ['triage', ['1', '2']],
        ['ready', []],
      ],
      0,
    ),
  )
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  key(cardEl('2'), 'ArrowRight', { altKey: true })
  expect(drawn.sent).toEqual([moveOf(1, '1', 'triage', 'ready', 0), moveOf(2, '2', 'triage', 'ready', 0)])
  expect(titles('ready')).toEqual(['2', '1'])
  drawn.draw(
    board(
      [
        ['triage', []],
        ['ready', ['2', '1']],
      ],
      2,
    ),
  )
  expect(titles('ready')).toEqual(['2', '1'])
})

test('moves that depend on each other are replayed in order until the panel has handled them', () => {
  drawn = draw(board([['lane', ['A', 'B', 'C', 'D']]], 0))
  // A to the bottom, B down once, A up once, before the panel draws any of them.
  key(cardEl('A'), 'ArrowDown', { altKey: true })
  key(cardEl('A'), 'ArrowDown', { altKey: true })
  key(cardEl('A'), 'ArrowDown', { altKey: true })
  expect(titles('lane')).toEqual(['B', 'C', 'D', 'A'])
  key(cardEl('B'), 'ArrowDown', { altKey: true })
  key(cardEl('A'), 'ArrowUp', { altKey: true })
  expect(titles('lane')).toEqual(['C', 'B', 'A', 'D'])
  // The panel has handled the first three moves: the last two are replayed on its tree.
  drawn.draw(board([['lane', ['B', 'C', 'D', 'A']]], 3))
  expect(titles('lane')).toEqual(['C', 'B', 'A', 'D'])
  drawn.draw(board([['lane', ['C', 'B', 'A', 'D']]], 5))
  expect(titles('lane')).toEqual(['C', 'B', 'A', 'D'])
})

test('a card moved to the end, then another to the top, is drawn where the panel puts both, and nothing is said', () => {
  drawn = draw(board([['lane', ['A', 'B', 'C', 'D']]], 0))
  act(() => {
    cardEl('A').dispatchEvent(dragEvent('dragstart'))
  })
  // jsdom lays nothing out: the pointer below every card is the end of the lane.
  act(() => {
    lane('lane').dispatchEvent(dragEvent('dragover', 50))
  })
  act(() => {
    lane('lane').dispatchEvent(dragEvent('drop', 50))
  })
  expect(titles('lane')).toEqual(['B', 'C', 'D', 'A'])
  key(cardEl('D'), 'ArrowUp', { altKey: true })
  key(cardEl('D'), 'ArrowUp', { altKey: true })
  key(cardEl('D'), 'ArrowUp', { altKey: true })
  expect(titles('lane')).toEqual(['D', 'B', 'C', 'A'])
  const before = drawn.host.querySelector('[role="status"]')?.textContent
  drawn.draw(board([['lane', ['D', 'B', 'C', 'A']]], 4))
  expect(titles('lane')).toEqual(['D', 'B', 'C', 'A'])
  expect(drawn.host.querySelector('[role="status"]')?.textContent).toBe(before)
})

test('a tree that does not count moves lets go of every move sent before it arrived', () => {
  drawn = draw(
    board([
      ['triage', ['1', '2']],
      ['ready', []],
    ]),
  )
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  expect(titles('ready')).toEqual(['1'])
  drawn.draw(
    board([
      ['triage', ['2']],
      ['ready', ['1']],
    ]),
  )
  expect(titles('ready')).toEqual(['1'])
})

test('when the panel handles a move and puts the card elsewhere, the board says where it is', () => {
  drawn = draw(
    board(
      [
        ['triage', ['1', '2']],
        ['ready', []],
      ],
      0,
    ),
  )
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  expect(titles('ready')).toEqual(['1'])
  // The panel refused the move: its render has handled it and left the card in Triage.
  drawn.draw(
    board(
      [
        ['triage', ['1', '2']],
        ['ready', []],
      ],
      1,
    ),
  )
  expect(titles('triage')).toEqual(['1', '2'])
  expect(drawn.host.querySelector('[role="status"]')?.textContent).toBe('Task 1 is in Triage, 1 of 2')
})

test('no timer lets a move go: it is drawn until a render says that the panel has handled it', () => {
  drawn = draw(
    board(
      [
        ['triage', ['1', '2']],
        ['ready', []],
      ],
      0,
    ),
  )
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  expect(titles('ready')).toEqual(['1'])
  act(() => vi.advanceTimersByTime(60_000))
  expect(titles('ready')).toEqual(['1'])
  expect(titles('triage')).toEqual(['2'])
})

test('a card offers "Move to" each other lane that takes cards in its context menu, and the move is sent once', () => {
  drawn = draw(
    board(
      [
        ['triage', ['1', '2']],
        ['ready', ['3']],
        ['done', [], { acceptsDrop: false }],
      ],
      0,
    ),
  )
  key(cardEl('1'), 'F10', { shiftKey: true })
  const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
  expect(items.map((item) => item.textContent)).toEqual(['Move to Ready'])
  click(items[0]!)
  expect(titles('ready')).toEqual(['3', '1'])
  expect(titles('triage')).toEqual(['2'])
  expect(drawn.sent).toEqual([moveOf(1, '1', 'triage', 'ready', 1)])
  expect(document.querySelector('[role="menu"]')).toBeNull()
})

function boardWithFoot() {
  return n('Board', { label: 'Sprint', onMove: cb('move') }, [
    n(
      'Lane',
      { id: 'triage', title: 'Triage' },
      [card('1'), card('2'), n('LaneFoot', {}, [n('Input', { label: 'Add a task', labelHidden: true })], 'foot')],
      'triage',
    ),
    n('Lane', { id: 'ready', title: 'Ready' }, [card('3')], 'ready'),
  ])
}

test('after a keyboard move, focus that the person moves to the lane foot stays there while they type', () => {
  drawn = draw(boardWithFoot())
  cardEl('1').focus()
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  expect(document.activeElement).toBe(cardEl('1'))
  const input = lane('triage').querySelector<HTMLInputElement>('[data-board-lane-foot] input')!
  act(() => input.focus())
  typeInto(input, 'New')
  drawn.draw(boardWithFoot())
  expect(document.activeElement).toBe(input)
})

test('after a keyboard move, focus that the person tabs on to the next card stays there', () => {
  drawn = draw(boardWithFoot())
  cardEl('1').focus()
  key(cardEl('1'), 'ArrowDown', { altKey: true })
  expect(document.activeElement).toBe(cardEl('1'))
  // jsdom has no Tab: the next card in the tab order takes the focus as Tab would give it.
  act(() => cardEl('2').focus())
  drawn.draw(boardWithFoot())
  expect(document.activeElement).toBe(cardEl('2'))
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
  expect(drawn.sent).toEqual([moveOf(1, '1', 'triage', 'ready', 1)])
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
