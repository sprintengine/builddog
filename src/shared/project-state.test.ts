import { expect, test } from 'vitest'

import { changedProjectChoices, projectDeleteWords } from './project-state'

const opened = { name: 'Billing', glyph: 'chart', hue: 210, repositories: ['/srv/app', '/srv/docs'] }
const same = { name: 'Billing', glyph: 'chart', hue: 210, repositories: ['/srv/app', '/srv/docs'] }

test('a save sends what was changed on the page, and nothing that only another device changed', () => {
  expect(changedProjectChoices(opened, opened, same)).toEqual({})
  expect(changedProjectChoices(opened, opened, { ...same, hue: 10 })).toEqual({ hue: 10 })
  expect(changedProjectChoices(opened, opened, { ...same, name: 'Invoices', glyph: 'rocket' })).toEqual({
    name: 'Invoices',
    glyph: 'rocket',
  })
})

test('changed repositories keep what another device added or took away meanwhile', () => {
  const now = { repositories: ['/srv/app', '/srv/docs', '/srv/site'] }
  const chosen = (...repositories: string[]) => changedProjectChoices(opened, now, { ...same, repositories })
  expect(chosen('/srv/api', '/srv/docs')).toEqual({ repositories: ['/srv/api', '/srv/docs', '/srv/site'] })
  expect(chosen('/srv/docs')).toEqual({ repositories: ['/srv/docs', '/srv/site'] })
  expect(chosen('/srv/docs', '/srv/app')).toEqual({ repositories: ['/srv/docs', '/srv/app', '/srv/site'] })
  expect(chosen('/srv/app', '/srv/docs', '/srv/site')).toEqual({ repositories: now.repositories })
  expect(
    changedProjectChoices(
      opened,
      { repositories: ['/srv/app'] },
      { ...same, repositories: ['/srv/docs', '/srv/app', '/srv/api'] },
    ),
  ).toEqual({
    repositories: ['/srv/app', '/srv/api'],
  })
  expect(changedProjectChoices({ ...opened, repositories: [] }, now, { ...same, repositories: [] })).toEqual({})
})

test('deleting a project with threads on other machines says what stays there', () => {
  const said = projectDeleteWords({ name: 'Billing' })
  expect(projectDeleteWords({ name: 'Billing', threadsElsewhere: [] })).toBe(said)
  const elsewhere = [{ environmentId: 'env-box', chatId: 'far', agentId: 'a' }]
  expect(projectDeleteWords({ name: 'Billing', threadsElsewhere: elsewhere })).toBe(
    `${said} Its threads on your other machines are deleted there too. If one of those machines can't be reached now, its threads stay there as ordinary chats.`,
  )
})
