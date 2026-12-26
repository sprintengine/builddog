import { expect, test } from 'vitest'

import type { ProcessMetricSample } from '../../../../shared/electron-api'
import type { FrameStatsSummary } from './frameStatsStore'
import type { LongTaskSummary } from './longTaskStore'
import { chatsSummary, processGroups, speedSummary } from './tabSummaries'

const MB = 1024 * 1024
const MINUTE = 60_000
const frames = (fps: number | null, frameCount = 300): FrameStatsSummary => ({
  windowMs: 5000,
  frameCount,
  fps,
  longFrameCount: 0,
  longFramePercent: 0,
  maxMs: 17,
  p95Ms: 17,
  lastAt: 1,
})
const pauses = (count: number, maxMs: number | null): LongTaskSummary => ({
  windowMs: 60_000,
  count,
  totalBlockingMs: 0,
  maxMs,
  p95Ms: maxMs,
  lastAt: maxMs === null ? null : 1,
})

test('speed says that all is well, and does not raise a pause too short to feel', () => {
  expect(speedSummary(frames(60), pauses(0, null), MINUTE)).toMatchObject({
    state: 'fine',
    detail: 'It hasn’t paused in the last minute.',
  })
  expect(speedSummary(frames(60), pauses(2, 90), MINUTE)).toMatchObject({
    state: 'fine',
    detail: 'It paused 2 times in the last minute, each too briefly to notice.',
  })
})

test('speed does not deny a pause from before it was watching', () => {
  expect(speedSummary(frames(60), pauses(0, null), 1500).detail).toBe('It hasn’t paused since you opened this.')
  expect(speedSummary(frames(60), pauses(1, 90), 59_000).detail).toBe(
    'It paused once since you opened this, too briefly to notice.',
  )
})

test('speed waits for enough frames, and names a stutter and a long stop with what to do', () => {
  expect(speedSummary(frames(12, 10), pauses(0, null), MINUTE).state).toBe('measuring')
  expect(speedSummary(frames(null, 0), pauses(0, null), MINUTE).state).toBe('measuring')
  const jerky = speedSummary(frames(31), pauses(0, null), MINUTE)
  expect(jerky.state).toBe('attention')
  expect(jerky.detail).toMatch(/Close chats and apps/)
  // A stop that was felt is known before the frames are.
  expect(speedSummary(frames(null, 0), pauses(1, 1300), MINUTE)).toMatchObject({
    state: 'attention',
    title: 'The window stopped answering for 1.3 seconds',
  })
})

test('the chats are counted with what they use together, where this computer can say', () => {
  expect(chatsSummary(1, 40 * MB)).toMatchObject({ title: '1 chat is running' })
  expect(chatsSummary(4, 160 * MB).detail).toMatch(/160 MB/)
  expect(chatsSummary(4, 0).detail).not.toMatch(/ B/)
})

test('processes with one job are one row, heaviest first, under words and not the system’s names', () => {
  const process = (
    kind: ProcessMetricSample['kind'],
    type: string,
    name: string | undefined,
    mb: number,
    pid: number,
  ) => ({
    pid,
    kind,
    type,
    name,
    cpuPercent: 1,
    memoryBytes: mb * MB,
  })
  const groups = processGroups([
    process('main', 'Browser', undefined, 194, 1),
    process('renderer', 'Tab', undefined, 300, 2),
    process('renderer', 'Tab', undefined, 268, 3),
    process('gpu', 'GPU', 'GPU', 175, 4),
    process('utility', 'Utility', 'BuildDog Server', 231, 5),
    process('helper', 'Child', 'node helper', 39, 6),
    process('agent', 'Child', 'Claude CLI', 400, 7),
    process('other', 'Child', 'git-remote-http', 5, 8),
  ])
  expect(groups.map((group) => [group.label, group.count])).toEqual([
    ['BuildDog’s windows', 2],
    ['Claude CLI', 1],
    ['BuildDog’s server, which runs your chats', 1],
    ['BuildDog itself', 1],
    ['Drawing the windows', 1],
    ['Tools that agents run', 1],
    ['Git', 1],
  ])
  expect(groups[0]).toMatchObject({ memoryBytes: 568 * MB, cpuPercent: 2 })
})
