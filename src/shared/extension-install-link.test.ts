import { expect, test } from 'vitest'

import { extensionLinkFromArgv, parseExtensionInstallLink } from './extension-install-link'

test('a link names an extension and a catalogue, official by default', () => {
  expect(parseExtensionInstallLink('builddog://extensions/acme.notes')).toEqual({
    ok: true,
    id: 'acme.notes',
    catalogue: 'official',
  })
  expect(parseExtensionInstallLink('builddog://extensions/acme.notes?catalog=community')).toEqual({
    ok: true,
    id: 'acme.notes',
    catalogue: 'community',
  })
  expect(
    parseExtensionInstallLink(
      `builddog://extensions/acme.notes?catalog=${encodeURIComponent('https://github.com/acme/catalogue.git')}`,
    ),
  ).toEqual({ ok: true, id: 'acme.notes', catalogue: 'git:https://github.com/acme/catalogue.git' })
})

test('a malformed link, another parameter, a bad catalogue or a reserved name elsewhere is refused', () => {
  for (const link of [
    'builddog://extensions/notes',
    'builddog://extensions/acme.notes?catalog=community&install=1',
    'builddog://extensions/acme.notes?catalog=http://example.com/x.git',
    'builddog://extensions/acme.notes?catalog=https://token@github.com/acme/x.git',
    'builddog://extensions/builddog.notes?catalog=community',
    `builddog://extensions/acme.notes?catalog=${'a'.repeat(2100)}`,
  ])
    expect(parseExtensionInstallLink(link).ok).toBe(false)
  expect(parseExtensionInstallLink('builddog://extensions/builddog.notes').ok).toBe(true)
})

test('a launch argument carrying a link is found, and an oversized one is not trimmed into a valid one', () => {
  expect(extensionLinkFromArgv(['/Applications/Studio', 'builddog://extensions/acme.notes'])).toBe(
    'builddog://extensions/acme.notes',
  )
  expect(extensionLinkFromArgv(['builddog://chat/x/y'])).toBeNull()
  const long = `builddog://extensions/acme.notes?catalog=${'a'.repeat(3000)}`
  expect(parseExtensionInstallLink(extensionLinkFromArgv([long])!).ok).toBe(false)
})
