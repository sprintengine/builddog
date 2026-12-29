import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { writeProjectThreadTask } from '../../../../../shared/project-thread'
import { UserTimelineRow } from './timelineRows'

// As the server hands a sub-agent its task: a message that BuildDog sent.
const origin = { kind: 'studio' as const, reason: 'subagent-task' as const }
const entry = (text: string) => ({ kind: 'user' as const, id: 'u1', text, createdAt: 1, origin })

test('a thread’s first message is the person’s own words, and the task under its project’s name', () => {
  const html = renderToStaticMarkup(
    <UserTimelineRow
      entry={entry(
        writeProjectThreadTask({
          project: 'Storefront',
          asked: ['Gift cards are taxed twice.'],
          repository: '/Users/dev/storefront',
          buildsOn: [],
          task: 'Stop taxing gift cards.',
        }),
      )}
    />,
  )
  expect(html).toContain('Gift cards are taxed twice.')
  expect(html).toContain('You said this in Storefront')
  expect(html).toContain('Stop taxing gift cards.')
  expect(html).toContain('Works in storefront')
  expect(html).not.toContain('person-said')
})

test('any other message is drawn as it was sent', () => {
  const html = renderToStaticMarkup(<UserTimelineRow entry={entry('Stop taxing gift cards.')} />)
  expect(html).toContain('Stop taxing gift cards.')
  expect(html).not.toContain('data-project-thread-task')
})
