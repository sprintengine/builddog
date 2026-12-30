import { expect, test } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { partitionWorkTimeline } from '../../../../../../packages/conversation-timeline/src/workParts'
import { AssistantTurnBlock, describeToolGroup, SubagentLane, type TimelineChrome, WorkTimeline } from './timelineRows'
import { picturesOfSteps } from './toolRows/StepPictures'
import { formatStepDuration } from './stepDuration'
import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection'

const tool = (id: string, name = 'Read'): TranscriptToolEntry => ({
  kind: 'tool',
  id,
  turnId: 'turn',
  name,
  status: 'done',
  input: { path: id },
  summary: id,
})

test('prose splits consecutive tool groups and stays outside their disclosures', () => {
  const tools = [tool('a'), tool('b'), tool('c'), tool('d', 'Bash'), tool('e', 'Bash')]
  expect(partitionWorkTimeline(tools)).toEqual([{ text: [], tools }])
  const intermediateText = [{ beforeToolUseId: 'd', text: 'Now checking the tests.' }]
  expect(partitionWorkTimeline(tools, intermediateText)).toEqual([
    { text: [], tools: tools.slice(0, 3) },
    { text: ['Now checking the tests.'], tools: tools.slice(3) },
  ])
  const html = renderToStaticMarkup(<WorkTimeline tools={tools} live={false} intermediateText={intermediateText} />)
  expect(html).toContain('Read 3 files')
  expect(html).toContain('Ran 2 commands')
  expect(html.indexOf('Now checking the tests.')).toBeGreaterThan(html.indexOf('Read 3 files'))
  expect(html.indexOf('Now checking the tests.')).toBeLessThan(html.indexOf('Ran 2 commands'))
  const singles = renderToStaticMarkup(
    <WorkTimeline tools={[tools[0], tools[3]]} live={false} intermediateText={intermediateText} />,
  )
  expect(singles).not.toContain(' steps')
  expect(singles).toContain('Now checking the tests.')
})

test('a settled group rests folded, names its failures, and does not count flat steps', () => {
  const failed: TranscriptToolEntry = { ...tool('c', 'Bash'), toolKind: 'command', outputStatus: 'error' }
  const html = renderToStaticMarkup(<WorkTimeline tools={[tool('a'), tool('b'), failed]} live={false} />)
  expect(html).toContain('aria-expanded="false"')
  expect(html).not.toContain('data-tool-kind')
  expect(html).toContain('1 failed')
  expect(html).toContain('aria-label="Read 2 files and ran 1 command, 1 failed"')
  expect(html).not.toContain(' steps')
})

test('a group that edited files wears the lines it added and removed after its words', () => {
  const edit: TranscriptToolEntry = {
    ...tool('e', 'Edit'),
    toolKind: 'file_edit',
    input: { file_path: 'src/lexer.ts', old_string: 'a\nb', new_string: 'a\nB\nc' },
  }
  const write: TranscriptToolEntry = {
    ...tool('w', 'Write'),
    toolKind: 'file_write',
    input: { file_path: 'src/span.ts', content: 'one\ntwo\nthree\nfour\nfive\n' },
  }
  const run: TranscriptToolEntry = { ...tool('r', 'Bash'), toolKind: 'command', input: { command: 'npm test' } }
  const html = renderToStaticMarkup(<WorkTimeline tools={[edit, write, run]} live={false} />)
  // Both halves are drawn, the removed one with the real minus sign, and the
  // pill sits after the words and before the chevron.
  expect(html).toContain('role="img" aria-label="7 lines added, 1 removed"')
  expect(html).toContain('>+7<')
  expect(html).toContain('>\u22121<')
  expect(html.indexOf('data-diff-stat-pill')).toBeGreaterThan(html.indexOf('ran 1 command'))
  // A pure write still says "−0", and a failure keeps the counts in the row's name.
  const failed: TranscriptToolEntry = { ...run, outputStatus: 'error' }
  const written = renderToStaticMarkup(<WorkTimeline tools={[write, failed]} live={false} />)
  expect(written).toContain('>\u22120<')
  expect(written).toMatch(/aria-label="[^"]+, 5 lines added, 0 removed, 1 failed"/)
  // A group with no edits shows no pill.
  const reads = renderToStaticMarkup(<WorkTimeline tools={[tool('a'), tool('b'), run]} live={false} />)
  expect(reads).not.toContain('data-diff-stat-pill')
})

test('a run at work is one line that says what it does now, and a failure still shows on it', () => {
  const live: TranscriptToolEntry = {
    ...tool('c', 'Bash'),
    toolKind: 'command',
    status: 'running',
    input: { command: 'npm test' },
  }
  const failed: TranscriptToolEntry = { ...tool('b', 'Bash'), toolKind: 'command', outputStatus: 'error' }
  const html = renderToStaticMarkup(<WorkTimeline tools={[tool('a'), failed, live]} live />)
  expect(html.match(/<button/g)).toHaveLength(1)
  expect(html).not.toContain('data-tool-kind')
  expect(html).not.toContain('Read 2 files')
  expect(html).toContain('aria-label="Running npm script test…, 1 failed"')
  expect(html).toContain('>Running npm script test…<')
  // Between two steps it is thinking.
  expect(renderToStaticMarkup(<WorkTimeline tools={[tool('a')]} live />)).toContain('Thinking…')
})

test('a step duration rounds once, so it never reads "1m 60s"', () => {
  expect(formatStepDuration(119_700)).toBe('2m 0s')
  expect(formatStepDuration(59_600)).toBe('1m 0s')
  expect(formatStepDuration(83_000)).toBe('1m 23s')
  expect(formatStepDuration(59_400)).toBe('59s')
  expect(formatStepDuration(3_599_400)).toBe('59m 59s')
  expect(formatStepDuration(3_599_600)).toBe('1h 0m 0s')
  expect(formatStepDuration(25_190_000)).toBe('6h 59m 50s')
})

test('a command that exited non-zero counts on the closed group header', () => {
  const exited: TranscriptToolEntry = {
    ...tool('c', 'Bash'),
    toolKind: 'command',
    input: { command: 'npm test' },
    exitCode: 1,
  }
  expect(describeToolGroup([tool('a'), tool('b'), exited])).toEqual({ kind: 'file_read', failed: 1 })
  const html = renderToStaticMarkup(<WorkTimeline tools={[tool('a'), tool('b'), exited]} live={false} />)
  expect(html).toContain('aria-label="Read 2 files and ran 1 command, 1 failed"')
  expect(html).toContain('--tone-error)]">· 1 failed')
  // A lane's own steps count too.
  const lane: TranscriptToolEntry = {
    ...tool('lane', 'Task'),
    toolKind: 'subagent',
    subagentLane: true,
    children: [exited],
  }
  expect(describeToolGroup([lane]).failed).toBe(1)
  expect(describeToolGroup([tool('a'), { ...exited, exitCode: 0 }]).failed).toBe(0)
})

test('a settled lane label sinks to the quiet ink; a running one stays strong', () => {
  const lane = (status: 'done' | 'running'): TranscriptToolEntry => ({
    ...tool('lane', 'Task'),
    toolKind: 'subagent',
    subagentLane: true,
    subagentType: 'Explore',
    input: { description: 'Find the cache' },
    status,
  })
  const settled = renderToStaticMarkup(<SubagentLane tool={lane('done')} />)
  expect(settled).toContain('text-[color:var(--text-subtle)]">Explore agent<')
  expect(settled).not.toContain('font-medium text-[color:var(--text-default)]')
  expect(renderToStaticMarkup(<SubagentLane tool={lane('running')} />)).toContain(
    'font-medium text-[color:var(--text-default)]">Explore agent<',
  )
})

const chrome: TimelineChrome = { assistantName: 'Claude', onRetry: () => {}, retryDisabled: false }
const assistant = (
  values: Partial<Extract<TranscriptEntry, { kind: 'assistant' }>>,
): Extract<TranscriptEntry, { kind: 'assistant' }> => ({
  kind: 'assistant',
  turnId: 'turn',
  text: '',
  reasoning: '',
  status: 'streaming',
  ...values,
})

const command = (id: string): TranscriptToolEntry => ({
  ...tool(id, 'Bash'),
  toolKind: 'command',
  input: { command: id },
})

test('what the agent says between two runs of steps reads as its words, outside either run’s fold', () => {
  const html = renderToStaticMarkup(
    <AssistantTurnBlock
      entry={assistant({
        status: 'complete',
        text: 'All green.',
        intermediateText: [
          { text: 'Reading the config first.', beforeToolUseId: 'a' },
          { text: 'The port is **8080**, now the tests.', beforeToolUseId: 'c' },
        ],
      })}
      tools={[tool('a'), tool('b'), command('c'), command('d')]}
      decisions={[]}
      chrome={chrome}
    />,
  )
  const at = ['Reading the config first.', 'Read 2 files', '8080', 'Ran 2 commands', 'All green.'].map((words) =>
    html.indexOf(words),
  )
  expect(at.every((index) => index > -1)).toBe(true)
  expect([...at].sort((a, b) => a - b)).toEqual(at)
  // Each run is its own closed fold, and nothing folds the turn as a whole.
  expect(html.match(/aria-expanded="false"/g)).toHaveLength(2)
  expect(html).not.toContain('Worked for')
})

test('thinking and steps rest behind one line, settled or working, and none of the thinking shows', () => {
  const reasoningSegments = [{ text: 'The port is hard-coded.', beforeToolUseId: 'c', durationMs: 3000 }]
  const tools = [tool('a'), tool('b'), command('c'), command('d')]
  const settled = renderToStaticMarkup(
    <AssistantTurnBlock
      entry={assistant({ status: 'complete', text: 'Done.', reasoningSegments })}
      tools={tools}
      decisions={[]}
      chrome={chrome}
    />,
  )
  expect(settled.match(/data-work-run=""/g)).toHaveLength(1)
  expect(settled).toContain('Read 2 files and ran 2 commands')
  expect(settled).not.toContain('Thought for')
  expect(settled).not.toContain('The port is hard-coded.')

  const working = renderToStaticMarkup(
    <AssistantTurnBlock
      entry={assistant({ reasoningSegments, reasoning: 'Now the edge cases.', reasoningLive: true })}
      tools={tools}
      decisions={[]}
      chrome={chrome}
    />,
  )
  expect(working.match(/data-work-run=""/g)).toHaveLength(1)
  expect(working).toContain('Thinking…')
  expect(working).not.toContain('Now the edge cases.')
  expect(working).not.toContain('Read 2 files')
})

test('a run of nothing but thinking says how long it thought', () => {
  const settled = renderToStaticMarkup(
    <AssistantTurnBlock
      entry={assistant({
        status: 'complete',
        text: 'Here is the plan.',
        reasoning: 'First pass.',
        reasoningDurationMs: 4000,
      })}
      tools={[]}
      decisions={[]}
      chrome={chrome}
    />,
  )
  expect(settled).toContain('Thought for 4s')
  expect(settled).toContain('aria-expanded="false"')
  expect(settled).not.toContain('First pass.')
})

test('a settled turn’s footer counts its steps and says when some went wrong', () => {
  const failed: TranscriptToolEntry = { ...tool('c', 'Bash'), toolKind: 'command', exitCode: 1 }
  const html = renderToStaticMarkup(
    <AssistantTurnBlock
      entry={assistant({ status: 'complete', text: 'Done.', startedAt: 0, completedAt: 5000, durationMs: 5000 })}
      tools={[tool('a'), failed]}
      decisions={[]}
      chrome={{ ...chrome, latestTurnId: 'later' }}
    />,
  )
  expect(html).toContain('5s')
  expect(html.replace(/<[^>]+>/g, '')).toContain('2 steps · 1 failed')
})

test('the pictures that a run read or returned are named once each, in order, without what failed', () => {
  const read = { ...tool('/Users/dev/app/a.png'), toolKind: 'file_read' as const }
  const shot = { ...tool('shot', 'mcp__browser__screenshot'), images: ['/tmp/1.png', '/tmp/2.png'] }
  const failed = { ...tool('/Users/dev/app/gone.png'), toolKind: 'file_read' as const, outputStatus: 'error' as const }
  const markup = { ...tool('/Users/dev/app/a.svg'), toolKind: 'file_read' as const }
  expect(picturesOfSteps([read, tool('/Users/dev/app/a.ts'), shot, failed, markup])).toEqual([
    { toolUseId: read.id, path: read.id },
    { toolUseId: 'shot', path: '/tmp/1.png', image: 0 },
    { toolUseId: 'shot', path: '/tmp/2.png', image: 1 },
  ])
  const html = (tools: TranscriptToolEntry[]) => renderToStaticMarkup(<WorkTimeline tools={tools} live={false} />)
  expect(html([read, shot])).toContain('data-step-pictures')
  expect(html([markup, tool('b')])).not.toContain('data-step-pictures')
  // Four at most, and how many more there are.
  expect(html([shot, { ...shot, id: 's2' }, { ...shot, id: 's3' }])).toContain('+2')
})
