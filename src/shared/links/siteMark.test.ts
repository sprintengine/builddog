import * as simpleIcons from 'simple-icons'
import { expect, test } from 'vitest'
import { saysItsAddress, siteMark } from './siteMark'
import { SITE_MARK_PATHS } from './siteMarkPaths'

test('a well-known site wears its own mark, and any other site the globe', () => {
  const github = { path: SITE_MARK_PATHS.github }
  expect(siteMark('https://github.com/acme/app/pull/4')).toEqual(github)
  expect(siteMark('https://www.GitHub.com')).toEqual(github)
  expect(siteMark('https://en.wikipedia.org/wiki/Dog')).toEqual({ path: SITE_MARK_PATHS.wikipedia })
  expect(siteMark('https://example.com')).toBe('web')
  expect(siteMark('http://localhost:3000/a')).toBe('web')
  expect(siteMark('mailto:dev@example.com')).toBeNull()
})

test('a site that only looks like a well-known one does not wear its mark', () => {
  for (const href of [
    'https://dev.github.io',
    'https://github.com.example.com/acme',
    'https://github.com@example.com/acme',
    'https://example.com\\@github.com',
    'https://constructor/a',
  ])
    expect(siteMark(href), href).toBe('web')
})

test('the marks are the ones that the package draws', () => {
  const icons = new Map(Object.values(simpleIcons).map((icon) => [icon.slug, icon.path]))
  for (const [slug, path] of Object.entries(SITE_MARK_PATHS)) expect(path, slug).toBe(icons.get(slug))
})

test('a link says where it goes only when its words are its address', () => {
  expect(saysItsAddress('https://example.com/a', 'https://example.com/a')).toBe(true)
  expect(saysItsAddress('example.com', 'https://www.example.com/')).toBe(true)
  expect(saysItsAddress('the guide', 'https://example.com/a')).toBe(false)
  expect(saysItsAddress('github.com', 'https://example.com')).toBe(false)
})
