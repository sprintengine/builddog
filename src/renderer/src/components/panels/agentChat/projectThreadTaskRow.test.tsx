// @vitest-environment jsdom
import { act, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'

import { writeProjectThreadTask } from '../../../../../shared/project-thread'
import { UserTimelineRow } from './timelineRows'

function draw(row: ReactElement): string {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() => root.render(row))
  const html = host.innerHTML
  act(() => root.unmount())
  return html
}

// As the server hands a sub-agent its task: a message that BuildDog sent.
const origin = { kind: 'studio' as const, reason: 'subagent-task' as const }
const entry = (text: string) => ({ kind: 'user' as const, id: 'u1', text, createdAt: 1, origin })

test('a thread’s first message is the person’s own words, and the task under its project’s name', () => {
  const html = draw(
    <UserTimelineRow
      entry={entry(
        writeProjectThreadTask({
          project: 'Storefront',
          asked: ['Gift cards are taxed twice.', 'See [Tax rules](builddog://chat/env-1/chat-1).'],
          repository: '/Users/dev/storefront',
          buildsOn: [],
          task: 'Stop taxing gift cards.',
        }),
      )}
    />,
  )
  expect(html).toContain('Gift cards are taxed twice.')
  expect(html).toContain('You said this in Storefront')
  // A chat that the person named is a link to it, as in the message that they sent.
  expect(html).toContain('Tax rules')
  expect(html).not.toContain('builddog://')
  // Each part is one that Find in chat can go to.
  expect(html.match(/data-chat-find-segment="[^"]+"/gu)).toEqual([
    'data-chat-find-segment="thread-task:u1:0"',
    'data-chat-find-segment="thread-task:u1:1"',
    'data-chat-find-segment="thread-task:u1:2"',
  ])
  expect(html).toContain('Stop taxing gift cards.')
  expect(html).toContain('Works in storefront')
  expect(html).not.toContain('person-said')
})

test('any other message is drawn as it was sent', () => {
  const html = draw(<UserTimelineRow entry={entry('Stop taxing gift cards.')} />)
  expect(html).toContain('Stop taxing gift cards.')
  expect(html).not.toContain('data-project-thread-task')
})
