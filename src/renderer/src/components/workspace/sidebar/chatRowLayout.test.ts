import { expect, test } from 'vitest'

import {
  CHAT_ROW_PRESET_ORDER,
  CHAT_ROW_PRESETS,
  DEFAULT_CHAT_ROW_LAYOUT,
  chatRowPresetOf,
  chatRowSpares,
  normalizeChatRowLayout,
  placeRowPieces,
  resolveChatRowLayout,
  rowLinesFor,
} from './chatRowLayout'

test('every preset ends its first line with the status, and passes the validator unchanged', () => {
  for (const layout of Object.values(CHAT_ROW_PRESETS)) {
    expect(layout.lines[0].at(-1)).toBe('status')
    expect(normalizeChatRowLayout(layout)).toEqual(layout)
    expect(chatRowPresetOf(layout)).not.toBeNull()
  }
  expect(chatRowPresetOf({ lines: [['title']] })).toBeNull()
})

test('the validator puts a lost title back at the start of the first line', () => {
  expect(normalizeChatRowLayout({ lines: [['icon', 'project'], ['agents']] })).toEqual({
    lines: [['title', 'icon', 'project'], ['agents']],
  })
  expect(normalizeChatRowLayout({ lines: [] })).toEqual({ lines: [['title']] })
})

test('the validator keeps the agents on a line of their own, at the end', () => {
  expect(normalizeChatRowLayout({ lines: [['agents', 'title'], ['icon']] })).toEqual({
    lines: [['title'], ['icon'], ['agents']],
  })
  // Three lines and the agents: the lines past the limit join the last one allowed.
  expect(normalizeChatRowLayout({ lines: [['title'], ['icon'], ['project'], ['agents']] })).toEqual({
    lines: [['title'], ['icon', 'project'], ['agents']],
  })
})

test('the validator drops second copies, unknown pieces and empty lines, and ends a line with the status', () => {
  expect(
    normalizeChatRowLayout({ lines: [['status', 'title', 'title', 'sparkle'], [], ['icon', 'title', 'status']] }),
  ).toEqual({ lines: [['title', 'status'], ['icon']] })
})

test('the validator refuses what is not a list of lines', () => {
  expect(normalizeChatRowLayout(null)).toBeNull()
  expect(normalizeChatRowLayout('twoLines')).toBeNull()
  expect(normalizeChatRowLayout({ lines: 'title' })).toBeNull()
  expect(normalizeChatRowLayout([['title']])).toBeNull()
})

// In the project tree the folder header names the project, so a tree row has
// always been its title, with the machine before it and the seat after it.
test('in the tree the project line goes and gives its machine and status to the title line', () => {
  expect(rowLinesFor(CHAT_ROW_PRESETS.verbose, { tree: true, machine: true })).toEqual([
    ['machine', 'title', 'status'],
    ['agents'],
  ])
  expect(rowLinesFor(CHAT_ROW_PRESETS.verbose, { tree: true, machine: false })).toEqual([
    ['title', 'status'],
    ['agents'],
  ])
  expect(
    rowLinesFor(
      { lines: [['title', 'status'], ['machine', 'icon', 'project'], ['agents']] },
      { tree: true, machine: true },
    ),
  ).toEqual([['machine', 'title', 'status'], ['agents']])
})

test('in the flat stream the project line stays, and a chat here wears no machine', () => {
  expect(rowLinesFor(CHAT_ROW_PRESETS.verbose, { tree: false, machine: false })).toEqual([
    ['icon', 'project', 'status'],
    ['title'],
    ['agents'],
  ])
  const resolved = resolveChatRowLayout(CHAT_ROW_PRESETS.verbose)
  expect(resolved.flatWithMachine[0]).toEqual(['machine', 'icon', 'project', 'status'])
})

test('the seat rides the first agent line only in the tree, and only with the status on the title', () => {
  const tree = placeRowPieces(rowLinesFor(CHAT_ROW_PRESETS.verbose, { tree: true, machine: false }), false)
  expect(tree).toMatchObject({ titleLine: 0, statusLine: 0, seatMayRideAgentLines: true })

  const flat = placeRowPieces(rowLinesFor(CHAT_ROW_PRESETS.verbose, { tree: false, machine: false }), true)
  expect(flat).toMatchObject({ titleLine: 1, statusLine: 0, seatMayRideAgentLines: false })

  // In the tree, a row whose status is taken out, or moved to a line of its
  // own, does not hand its seat to the agents' lines, so they say no status.
  expect(placeRowPieces([['title'], ['agents']], false)).toMatchObject({ statusLine: -1, seatMayRideAgentLines: false })
  expect(placeRowPieces([['title'], ['status'], ['agents']], false)).toMatchObject({
    statusLine: 1,
    seatMayRideAgentLines: false,
  })

  const oneLine = placeRowPieces([['icon', 'project', 'title', 'status']], true)
  expect(oneLine).toMatchObject({ beforeTitle: ['icon', 'project'], afterTitle: [], agentsDrawn: false })
})

test('the builder offers the agents only while a line is free for them', () => {
  expect(chatRowSpares({ lines: [['title'], ['icon'], ['project']] })).not.toContain('agents')
  expect(chatRowSpares({ lines: [['title'], ['icon', 'project']] })).toContain('agents')
  expect(chatRowSpares(CHAT_ROW_PRESETS.verbose)).toEqual([])
})

// The presets are named for how much a row says, so each one has to say
// more than the one before it, in the tree as well as in the flat stream.
test('each preset says more than the one before it, wherever the row sits', () => {
  for (const place of [
    { tree: false, machine: true },
    { tree: true, machine: true },
  ]) {
    const [condensed, medium, verbose] = CHAT_ROW_PRESET_ORDER.map(
      (preset) => rowLinesFor(CHAT_ROW_PRESETS[preset], place).flat().length,
    )
    expect(condensed).toBeLessThan(medium)
    expect(medium).toBeLessThanOrEqual(verbose)
  }
  expect(DEFAULT_CHAT_ROW_LAYOUT).toBe(CHAT_ROW_PRESETS.verbose)
})
