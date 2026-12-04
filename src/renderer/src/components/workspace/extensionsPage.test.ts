import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  EXTENSIONS_CATALOGUE_SURFACE_ID,
  EXTENSIONS_PAGE_SURFACE_ID,
  isExtensionsPageSurface,
  openExtensionsRow,
  surfaceParentOf,
} from './extensionsPage'

test('the rail’s Extensions glyph stays lit on the page and the catalogue it browses, and nowhere else', () => {
  assert.equal(isExtensionsPageSurface(EXTENSIONS_PAGE_SURFACE_ID), true)
  assert.equal(isExtensionsPageSurface(EXTENSIONS_CATALOGUE_SURFACE_ID), true)
  assert.equal(isExtensionsPageSurface('design'), false, 'an extension the page opened is a place of its own')
  assert.equal(isExtensionsPageSurface(null), false)
})

test('the catalogue returns to the Extensions page only when the page opened it', () => {
  assert.equal(surfaceParentOf(EXTENSIONS_CATALOGUE_SURFACE_ID, EXTENSIONS_PAGE_SURFACE_ID), EXTENSIONS_PAGE_SURFACE_ID)
  assert.equal(
    surfaceParentOf(EXTENSIONS_CATALOGUE_SURFACE_ID, null),
    null,
    'opened over a chat, it leaves for the chat',
  )
  assert.equal(surfaceParentOf(EXTENSIONS_CATALOGUE_SURFACE_ID, 'settings'), null, 'opened from Settings, too')
  assert.equal(surfaceParentOf('design', EXTENSIONS_PAGE_SURFACE_ID), null, 'every other page leaves for the chat')
})

test('a part reads its news while its own page is on screen, and the Extensions page reads none', () => {
  assert.equal(openExtensionsRow(EXTENSIONS_PAGE_SURFACE_ID, null), null)
  assert.equal(openExtensionsRow('design', null), 'design')
  assert.equal(openExtensionsRow(EXTENSIONS_CATALOGUE_SURFACE_ID, 'skills'), 'skills')
  assert.equal(openExtensionsRow(EXTENSIONS_CATALOGUE_SURFACE_ID, null), null, 'no view yet reads neither')
  assert.equal(openExtensionsRow('acme.radar', null, new Map([['acme.radar', 'acme']])), 'acme.radar')
  assert.equal(openExtensionsRow('acme.radar', null), null)
})
