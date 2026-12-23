// @vitest-environment jsdom
// A surface panel's board: lanes and cards drawn with the app's own lane and
// card, a drag or each keyboard move sent as one onMove, a lane that
// refuses drops, and the marks a card's footer carries. The board draws the
// tree that it is given: the surface's reader draws a move before the worker
// answers (surfaceReaderView.test.tsx), so here each move is drawn by the
// next tree.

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

/** A board as the reader draws it; `handled` is the newest move that it has (`$edit`). */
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
  expect(description[2]!.textContent).toMatch(/Hold Alt and press an arrow key to move this card: up or down in its/u)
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

test('each keyboard move is sent at once, numbered; a repeating key and a lane that refuses drops send nothing', () => {
  const sprint = (triage: string[], ready: string[], handled: number) =>
    board(
      [
        ['triage', triage],
        ['ready', ready],
        ['done', [], { acceptsDrop: false }],
      ],
      handled,
    )
  drawn = draw(sprint(['1', '2'], ['3'], 0))
  cardEl('1').focus()
  key(cardEl('1'), 'ArrowDown', { altKey: true })
  expect(drawn.sent).toEqual([moveOf(1, '1', 'triage', 'triage', 1)])
  expect(drawn.host.querySelector('[role="status"]')?.textContent).toBe('Task 1 moved to Triage, 2 of 2')
  drawn.draw(sprint(['2', '1'], ['3'], 1))
  // A held key repeats: its repeats move nothing.
  key(cardEl('1'), 'ArrowUp', { altKey: true, repeat: true })
  expect(drawn.sent).toHaveLength(1)
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  expect(drawn.sent[1]).toEqual(moveOf(2, '1', 'triage', 'ready', 1))
  expect(drawn.host.querySelector('[role="status"]')?.textContent).toBe('Task 1 moved to Ready, 2 of 2')
  drawn.draw(sprint(['2'], ['3', '1'], 2))
  expect(titles('ready')).toEqual(['3', '1'])
  // Done refuses drops: the move to the right goes nowhere.
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  expect(drawn.sent).toHaveLength(2)
})

test('a move back before the worker has answered the first is sent, numbered after it', () => {
  drawn = draw(
    board(
      [
        ['triage', ['1', '2']],
        ['ready', ['3']],
      ],
      0,
    ),
  )
  key(cardEl('1'), 'ArrowRight', { altKey: true })
  drawn.draw(
    board(
      [
        ['triage', ['2']],
        ['ready', ['1', '3']],
      ],
      1,
    ),
  )
  key(cardEl('1'), 'ArrowLeft', { altKey: true })
  expect(drawn.sent).toEqual([moveOf(1, '1', 'triage', 'ready', 0), moveOf(2, '1', 'ready', 'triage', 0)])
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

test('a board as a list draws each lane as a group that folds, and its cards as rows', () => {
  const list = (lanes: Array<[string, string[], Record<string, unknown>?]>) => {
    const node = board(lanes)
    return { ...node, props: { ...node.props, layout: 'list' } }
  }
  drawn = draw(
    list([
      ['ready', ['1', '2'], { icon: 'lifecycle-ready', emptyText: 'Nothing is ready' }],
      ['review', [], { emptyText: 'Nothing is waiting' }],
      ['done', ['3'], { defaultOpen: false, count: 12 }],
    ]),
  )
  const header = (id: string) => lane(id).querySelector<HTMLButtonElement>('button[aria-expanded]')!
  expect(cardEl('1').getAttribute('data-task-card')).toBe('row')
  expect(cardEl('1').querySelector('[data-component-icon="lifecycle-ready"]')).not.toBeNull()
  // An empty group is its heading alone, and a folded one keeps its count.
  expect(lane('review').textContent).toBe('Review0')
  expect(header('done').getAttribute('aria-expanded')).toBe('false')
  expect(lane('done').textContent).toContain('12')
  const rowsOf = (id: string) => document.getElementById(header(id).getAttribute('aria-controls')!)!
  expect(rowsOf('done').hidden).toBe(true)
  click(header('done'))
  expect(rowsOf('done').hidden).toBe(false)
  click(header('done'))
  // A row moves as a card does, and the folded group that it moves to opens, so that it keeps the focus.
  cardEl('2').focus()
  key(cardEl('2'), 'ArrowRight', { altKey: true })
  expect(drawn.sent.map(({ args }) => args[0])).toEqual([
    { cardId: '2', fromLaneId: 'ready', toLaneId: 'review', index: 0 },
  ])
  drawn.draw(
    list([
      ['ready', ['1']],
      ['review', ['2']],
      ['done', ['3'], { defaultOpen: false }],
    ]),
  )
  key(cardEl('2'), 'ArrowRight', { altKey: true })
  expect(rowsOf('done').hidden).toBe(false)
})
