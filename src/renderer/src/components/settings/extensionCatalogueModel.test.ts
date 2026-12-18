import { expect, test } from 'vitest'

import {
  categoryOf,
  categoryWords,
  contributionWords,
  fromHiddenCatalogue,
  installState,
  listingCategories,
  listingMatches,
  shownListings,
} from './extensionCatalogueModel'

const listing = {
  id: 'acme.notes',
  name: 'Notes',
  publisher: 'acme',
  description: 'Take notes beside your chats.',
  categories: ['productivity', 'writing'],
  version: '1.1.0',
  installable: true,
  tier: 'ui' as const,
  permissions: [],
  contributes: [],
  label: 'Community · acme',
}

test('search matches every word, and a category narrows', () => {
  expect(listingMatches(listing, 'notes chats', null)).toBe(true)
  expect(listingMatches(listing, 'notes deploy', null)).toBe(false)
  expect(listingMatches(listing, '', 'writing')).toBe(true)
  expect(listingMatches(listing, '', 'themes')).toBe(false)
  expect(listingCategories([listing, { ...listing, categories: ['writing'] }])).toEqual(['writing', 'productivity'])
})

test('the page offers install, update, or says why not', () => {
  expect(installState(listing)).toEqual({ kind: 'install' })
  expect(installState({ ...listing, installed: { version: '1.0.0', fromHere: true } })).toEqual({
    kind: 'update',
    version: '1.1.0',
  })
  expect(installState({ ...listing, installed: { version: '1.1.0', fromHere: true } })).toEqual({ kind: 'installed' })
  expect(installState({ ...listing, installed: { version: '1.0.0', fromHere: false } })).toEqual({ kind: 'elsewhere' })
  expect(installState({ ...listing, installable: false, needsStudio: '9.0.0' })).toEqual({
    kind: 'blocked',
    words: 'Needs BuildDog 9.0.0',
  })
  expect(installState({ ...listing, killed: { reason: 'x' } }).kind).toBe('blocked')
})

test('categories spelled several ways fold into one, for the chips and the filter', () => {
  const syntax = { ...listing, id: 'acme.gleam', categories: ['syntax'] }
  const languages = { ...listing, id: 'acme.zig', categories: ['languages', 'syntaxes'] }
  expect(listingCategories([syntax, languages, listing])).toEqual(['languages', 'productivity', 'writing'])
  expect(listingMatches(syntax, '', 'languages')).toBe(true)
  expect(listingMatches(languages, '', 'syntax')).toBe(true)
  expect(listingMatches(listing, '', 'languages')).toBe(false)
  expect(categoryWords('languages')).toBe('Code languages')
  expect(categoryWords('music-tools')).toBe('Music tools')
  expect(listingMatches(syntax, 'code languages', null)).toBe(true)
})

test('a slug that names an object member is a category like any other', () => {
  for (const slug of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    expect(categoryOf(slug)).toBe(slug.toLowerCase())
    expect(typeof categoryWords(categoryOf(slug))).toBe('string')
    expect(contributionWords(slug)).toBe(slug)
  }
  expect(categoryWords('constructor')).toBe('Constructor')
  const odd = { ...listing, categories: ['constructor'] }
  expect(listingCategories([odd])).toEqual(['constructor'])
  expect(listingMatches(odd, 'constructor', 'constructor')).toBe(true)
})

test('the list shows each catalogue that the filter keeps, one row for each extension, and nothing installed', () => {
  const board = { ...listing, id: 'acme.board', name: 'Board', description: 'A board.' }
  const catalogues = [
    { id: 'official', kind: 'official' as const, name: 'Official', entries: [board] },
    { id: 'community', kind: 'community' as const, name: 'Community', entries: [listing, board] },
  ]
  const ids = (shown: ReturnType<typeof shownListings>) =>
    shown.map((entry) => `${entry.catalogue}:${entry.listing.id}`)
  // The same id in two catalogues is one row, from the first catalogue that lists it.
  expect(ids(shownListings(catalogues, new Set(), new Set(), ''))).toEqual([
    'official:acme.board',
    'community:acme.notes',
  ])
  // With the first catalogue hidden, the second one's row stands for it.
  expect(ids(shownListings(catalogues, new Set(['official']), new Set(), ''))).toEqual([
    'community:acme.notes',
    'community:acme.board',
  ])
  // What is installed has its own row, and the search narrows the rest.
  expect(ids(shownListings(catalogues, new Set(), new Set(['acme.board']), ''))).toEqual(['community:acme.notes'])
  expect(ids(shownListings(catalogues, new Set(), new Set(), 'beside'))).toEqual(['community:acme.notes'])
})

test('only a catalogue that the filter hides hides what was installed from it', () => {
  const hidden = new Set(['community'])
  expect(
    fromHiddenCatalogue({ origin: { kind: 'community', label: 'Community · acme', catalogue: 'community' } }, hidden),
  ).toBe(true)
  expect(fromHiddenCatalogue({ origin: { kind: 'official', label: 'Official', catalogue: 'official' } }, hidden)).toBe(
    false,
  )
  // From a git URL, a folder or a development folder: no catalogue, so never hidden by one.
  expect(fromHiddenCatalogue({ origin: { kind: 'git', label: 'Unverified' } }, hidden)).toBe(false)
  expect(fromHiddenCatalogue({ origin: { kind: 'development', label: 'Dev' } }, hidden)).toBe(false)
  expect(fromHiddenCatalogue({}, hidden)).toBe(false)
})
