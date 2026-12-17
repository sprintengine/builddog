import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { registerExtensionSurface, retireExtensionSurfaces } from '../../modules/extension-surfaces'
import { createRendererHost } from '../../modules/renderer-host'
import type { ChoiceDialogOptions, DialogChoice } from '../ui/ConfirmDialog'
import { createExtensionOpener, forgetAllowedHosts } from './extensionOpener'

// A web address that a surface panel opens is asked of the person first, and
// "Always allow" keeps the answer for that extension and host until the
// extension is taken out of the window. Closing the panel withdraws the
// question.

const KEY = 'local.links'
afterEach(() => forgetAllowedHosts(KEY))

function scene(extensionKey = KEY) {
  const run = new AbortController()
  const opened: string[] = []
  const asked: Array<{ options: ChoiceDialogOptions; answer: (choice: DialogChoice) => void }> = []
  const open = createExtensionOpener({
    extensionKey,
    extensionName: 'Links',
    dialog: () => ({
      choose: (options) =>
        new Promise<DialogChoice>((resolve) => {
          asked.push({ options, answer: resolve })
        }),
    }),
    openWeb: async (url) => {
      opened.push(url)
      return true
    },
    openMail: (url) => void opened.push(url),
    signal: run.signal,
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  return { run, opened, asked, open, settle }
}

test('a web address is asked of the person, named by the extension and its host, and opens once agreed', async () => {
  const { opened, asked, open, settle } = scene()
  const done = open('https://example.com/a')
  await settle()
  assert.equal(asked.length, 1)
  assert.equal(asked[0]!.options.title, 'Links wants to open example.com')
  assert.equal(asked[0]!.options.alternateLabel, 'Always allow example.com')
  assert.deepEqual(opened, [], 'nothing opens before the person answers')
  asked[0]!.answer('confirm')
  assert.equal(await done, true)
  assert.deepEqual(opened, ['https://example.com/a'])
})

test('a cancelled question opens nothing, and the next link asks again', async () => {
  const { opened, asked, open, settle } = scene()
  const first = open('https://example.com/a')
  await settle()
  asked[0]!.answer('cancel')
  assert.equal(await first, false)
  void open('https://example.com/a')
  await settle()
  assert.equal(asked.length, 2)
  assert.deepEqual(opened, [])
})

test('"Always allow" skips the question for that extension and host, and only for them', async () => {
  const { opened, asked, open, settle } = scene()
  const first = open('https://example.com/a')
  await settle()
  asked[0]!.answer('alternate')
  assert.equal(await first, true)
  assert.equal(await open('https://example.com/b'), true)
  assert.equal(asked.length, 1)
  assert.deepEqual(opened, ['https://example.com/a', 'https://example.com/b'])
  void open('https://example.org/c')
  await settle()
  assert.equal(asked.length, 2, 'another host asks')
  const other = scene('local.other')
  void other.open('https://example.com/a')
  await settle()
  assert.equal(other.asked.length, 1, 'another extension asks')
})

test('the extension taken out of the window forgets what was allowed', async () => {
  const { asked, open, settle } = scene()
  const first = open('https://example.com/a')
  await settle()
  asked[0]!.answer('alternate')
  await first
  registerExtensionSurface({
    key: KEY,
    point: 'panels',
    contribution: { id: 'links', title: 'Links', ui: 'surface' },
    host: createRendererHost().hostFor(KEY),
  })
  retireExtensionSurfaces(KEY)
  void open('https://example.com/b')
  await settle()
  assert.equal(asked.length, 2)
})

test('the panel closed while the question is open: the question is withdrawn and nothing opens', async () => {
  const { run, opened, asked, open, settle } = scene()
  const done = open('https://example.com/a')
  await settle()
  const signal = asked[0]!.options.signal!
  run.abort()
  assert.equal(signal.aborted, true, 'the dialog is told that the question is withdrawn')
  asked[0]!.answer('confirm')
  assert.equal(await done, false)
  assert.deepEqual(opened, [])
})

test('a mail address opens without a question, and an address that is not on the web opens nothing', async () => {
  const { opened, asked, open } = scene()
  assert.equal(await open('mailto:dev@example.com'), true)
  assert.equal(await open('file:///Users/dev/secret'), false)
  assert.equal(await open('not a url'), false)
  assert.equal(asked.length, 0)
  assert.deepEqual(opened, ['mailto:dev@example.com'])
})

test('an address that another parser could read with another host opens as it was checked', async () => {
  const { opened, asked, open, settle } = scene()
  const first = open('https://example.com/a')
  await settle()
  asked[0]!.answer('alternate')
  await first
  // A backslash before an @ is a path separator to the check, but a system
  // parser could read what follows the @ as the host.
  assert.equal(await open('https://example.com\\@example.org/b'), true)
  assert.deepEqual(opened, ['https://example.com/a', 'https://example.com/@example.org/b'])
})
