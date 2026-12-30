// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'
import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection'
import { ConversationLinkProvider } from './conversationLinks'
import { AssistantTurnBlock } from './timelineRows'

// Opening the one line of a turn's work, and what stays open as the turn goes on.

const chrome = { assistantName: 'Claude', onRetry: () => undefined, retryDisabled: false }
const read = (id: string, status: TranscriptToolEntry['status'] = 'done'): TranscriptToolEntry => ({
  kind: 'tool',
  id,
  turnId: 'turn',
  name: 'Read',
  toolKind: 'file_read',
  status,
  input: { path: `${id}.ts` },
})
type Assistant = Extract<TranscriptEntry, { kind: 'assistant' }>

let root: Root | null = null
let host: HTMLElement | null = null
afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
})

async function mount(view: string) {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const draw = (over: Partial<Assistant>, tools: TranscriptToolEntry[]) =>
    act(async () =>
      root!.render(
        <ConversationLinkProvider viewKey={view} workspaceId="w" agentId="a" cwd="" workspaceRoot="">
          <AssistantTurnBlock
            entry={{
              kind: 'assistant',
              turnId: 'turn',
              text: '',
              reasoning: '',
              status: 'streaming',
              startedAt: 1,
              ...over,
            }}
            tools={tools}
            decisions={[]}
            chrome={chrome}
          />
        </ConversationLinkProvider>,
      ),
    )
  const line = () => host!.querySelector<HTMLButtonElement>('[data-work-run] button')!
  return { host, draw, line }
}

test('the line is a real button that opens the thoughts and steps in order, and a run opened stays open as it grows and settles', async () => {
  const { host, draw, line } = await mount('grows')
  await draw({ reasoning: 'Look at the parser.', reasoningLive: true }, [])
  expect(line().tagName).toBe('BUTTON')
  expect(line().getAttribute('aria-expanded')).toBe('false')
  expect(host.textContent).not.toContain('Look at the parser.')
  await act(async () => line().click())
  // The only thing in the run is what the press was for: its words show at once.
  expect(line().getAttribute('aria-expanded')).toBe('true')
  expect(document.getElementById(line().getAttribute('aria-controls')!)).not.toBeNull()
  expect(host.textContent).toContain('Look at the parser.')

  const segments = [{ text: 'Look at the parser.', beforeToolUseId: 'one', durationMs: 2000 }]
  await draw({ reasoningSegments: segments }, [read('one', 'running')])
  expect(line().getAttribute('aria-expanded')).toBe('true')
  expect(line().textContent).toContain('one.ts…')
  expect(host.textContent).toContain('Look at the parser.')

  await draw({ reasoningSegments: segments, text: 'Done.', status: 'complete' }, [read('one'), read('two')])
  expect(line().getAttribute('aria-expanded')).toBe('true')
  expect(line().textContent).toContain('Read 2 files')
  const text = host.textContent!
  expect(text.indexOf('Look at the parser.')).toBeLessThan(text.lastIndexOf('one.ts'))
  expect(text.lastIndexOf('one.ts')).toBeLessThan(text.lastIndexOf('two.ts'))
  await act(async () => line().click())
  expect(host.textContent).not.toContain('Look at the parser.')
})

test('loading an earlier part of the turn keeps an opened run open, and opens no other', async () => {
  const { host, draw } = await mount('earlier')
  // A picture stands in view, so each thought is a run of its own.
  const picture = (id: string): TranscriptToolEntry => ({ ...read(id), name: 'GenerateImage', toolKind: undefined })
  const page = (startedAt: number | undefined, ...ids: string[]) =>
    draw(
      { startedAt, reasoningSegments: ids.map((id) => ({ text: `Before ${id}.`, beforeToolUseId: id })) },
      ids.map(picture),
    )
  const runs = () => [...host.querySelectorAll<HTMLElement>('[data-work-run]')]
  const open = () => runs().filter((run) => run.querySelector('button')!.getAttribute('aria-expanded') === 'true')
  await page(undefined, 'three', 'four', 'five')
  expect(runs()).toHaveLength(3)
  await act(async () => runs()[1]!.querySelector('button')!.click())
  expect(open().map((run) => run.textContent)).toEqual([expect.stringContaining('Before four.')])
  await page(undefined, 'two', 'three', 'four', 'five')
  expect(open().map((run) => run.textContent)).toEqual([expect.stringContaining('Before four.')])
  await page(1, 'one', 'two', 'three', 'four', 'five')
  expect(runs()).toHaveLength(5)
  expect(open().map((run) => run.textContent)).toEqual([expect.stringContaining('Before four.')])
})

test('a step inside an opened run opens on its own', async () => {
  const { host, draw, line } = await mount('inside')
  await draw({ status: 'complete', text: 'Done.' }, [read('one'), read('two')])
  await act(async () => line().click())
  const steps = [...host.querySelectorAll<HTMLButtonElement>('[data-tool-kind] button, button[data-tool-kind]')]
  expect(steps).toHaveLength(2)
  await act(async () => steps[0]!.click())
  expect(steps.map((step) => step.getAttribute('aria-expanded'))).toEqual(['true', 'false'])
})
