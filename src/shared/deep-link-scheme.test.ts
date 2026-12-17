import { expect, test } from 'vitest'
import { withoutDeepLinks } from './deep-link-scheme'

test('a relaunch drops the link the app was opened with and keeps every other argument', () => {
  expect(
    withoutDeepLinks(['/app/path', '--no-sandbox', 'builddog://auth/callback?code=x', 'BuildDog://chat/1']),
  ).toEqual(['/app/path', '--no-sandbox'])
  expect(withoutDeepLinks(['https://example.com', 'builddog-notes.md'])).toEqual([
    'https://example.com',
    'builddog-notes.md',
  ])
})
