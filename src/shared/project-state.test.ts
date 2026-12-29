import { expect, test } from 'vitest'

import { changedProjectChoices } from './project-state'

const opened = { name: 'Billing', glyph: 'chart', hue: 210, repositories: ['/srv/app', '/srv/docs'] }
const same = { name: 'Billing', glyph: 'chart', hue: 210, repository: '/srv/app' }

test('a save sends what was changed on the page, and nothing that only another device changed', () => {
  expect(changedProjectChoices(opened, opened, same)).toEqual({})
  expect(changedProjectChoices(opened, opened, { ...same, hue: 10 })).toEqual({ hue: 10 })
  expect(changedProjectChoices(opened, opened, { ...same, name: 'Invoices', glyph: 'rocket' })).toEqual({
    name: 'Invoices',
    glyph: 'rocket',
  })
})

test('another first repository keeps the ones that the page does not show, as they are now', () => {
  const now = { repositories: ['/srv/app', '/srv/docs', '/srv/site'] }
  expect(changedProjectChoices(opened, now, { ...same, repository: '/srv/api' })).toEqual({
    repositories: ['/srv/api', '/srv/docs', '/srv/site'],
  })
  expect(changedProjectChoices(opened, now, { ...same, repository: '/srv/docs' })).toEqual({
    repositories: ['/srv/docs', '/srv/site'],
  })
  expect(changedProjectChoices({ ...opened, repositories: [] }, now, { ...same, repository: null })).toEqual({})
})
