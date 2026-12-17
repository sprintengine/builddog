import assert from 'node:assert/strict'

import type { MenuItemConstructorOptions } from 'electron'
import { test, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: class {}, clipboard: {}, Menu: {} }))

const { appWindowContextMenuTemplate } = await import('./app-window-context-menu')

const FLAGS = {
  canCut: false,
  canCopy: false,
  canPaste: false,
  canSelectAll: true,
  canUndo: false,
  canRedo: false,
  canDelete: false,
  canEditRichly: false,
}
const PLAIN = {
  x: 5,
  y: 6,
  misspelledWord: '',
  dictionarySuggestions: [],
  linkURL: '',
  mediaType: 'none' as const,
  editFlags: FLAGS,
  isEditable: false,
  selectionText: '',
}
const target = { replaceMisspelling: () => {}, copyImageAt: () => {} }
const shape = (items: MenuItemConstructorOptions[]) =>
  items.map((item) => item.role ?? item.label ?? item.type).join(' | ')

test('a right-click on empty space or unselected text shows no menu', () => {
  assert.equal(shape(appWindowContextMenuTemplate(PLAIN, target, () => {})), '')
})

test('a selection outside a field offers Copy alone', () => {
  const items = appWindowContextMenuTemplate(
    { ...PLAIN, selectionText: 'some words', editFlags: { ...FLAGS, canCopy: true } },
    target,
    () => {},
  )
  assert.equal(shape(items), 'copy')
})

test('a field offers the edit commands its state allows', () => {
  const items = appWindowContextMenuTemplate(
    { ...PLAIN, isEditable: true, editFlags: { ...FLAGS, canPaste: true } },
    target,
    () => {},
  )
  assert.equal(shape(items), 'cut | copy | paste | selectAll')
  assert.deepEqual(
    items.map((item) => item.enabled),
    [false, false, true, true],
  )
})

test('a web link offers Copy Link, which copies its address', () => {
  const copied: string[] = []
  const items = appWindowContextMenuTemplate({ ...PLAIN, linkURL: 'https://example.com/docs' }, target, (text) =>
    copied.push(text),
  )
  assert.equal(shape(items), 'Copy Link')
  items[0]!.click!({} as never, undefined, {} as never)
  assert.deepEqual(copied, ['https://example.com/docs'])
})

test('a selected link offers Copy Link and then Copy', () => {
  const items = appWindowContextMenuTemplate(
    { ...PLAIN, linkURL: 'https://example.com/', selectionText: 'example' },
    target,
    () => {},
  )
  assert.equal(shape(items), 'Copy Link | separator | copy')
})
