import { beforeEach, expect, test, vi } from 'vitest'

// Main's clipboard, as a record of what was written to it.
const writes: Array<Array<Record<string, unknown>>> = []
vi.mock('electron', () => ({
  clipboard: {
    readText: async () => '',
    writeText: async () => undefined,
    write: async (items: Array<{ items: Record<string, unknown> }>) => {
      writes.push(items.map((item) => item.items))
    },
  },
  ClipboardItem: class {
    constructor(readonly items: Record<string, unknown>) {}
  },
}))

const { MAX_RICH_CLIPBOARD_CHARS, registerClipboardIpc, richClipboardPayload } = await import('./clipboard-ipc')

const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
registerClipboardIpc({
  handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
    handlers.set(channel, handler)
  },
} as unknown as Parameters<typeof registerClipboardIpc>[0])

const writeRich = (payload: unknown) => handlers.get('clipboard:write-rich')!({}, payload)
const writeImage = (payload: unknown) => handlers.get('clipboard:write-image')!({}, payload)

beforeEach(() => {
  writes.length = 0
})

test('a rich write puts both flavours on the clipboard in one item', async () => {
  await writeRich({ text: '**bold**', html: '<strong>bold</strong>' })
  expect(writes).toEqual([[{ 'text/plain': '**bold**', 'text/html': '<strong>bold</strong>' }]])
})

test('only the two flavours cross: anything else on the payload is left behind', () => {
  expect(richClipboardPayload({ text: 'a', html: '<p>a</p>', 'image/png': 'x' })).toEqual({
    text: 'a',
    html: '<p>a</p>',
  })
})

test('a payload that is not two strings is refused, and nothing is written', () => {
  for (const payload of [
    undefined,
    null,
    'text',
    42,
    [],
    { text: 'a' },
    { html: '<p>a</p>' },
    { text: 1, html: '<p>a</p>' },
    { text: 'a', html: { toString: () => '<p>a</p>' } },
  ]) {
    expect(() => writeRich(payload), JSON.stringify(payload) ?? String(payload)).toThrow(TypeError)
  }
  expect(writes).toEqual([])
})

test('a flavour past the size limit is refused, and nothing is written', () => {
  const huge = 'x'.repeat(MAX_RICH_CLIPBOARD_CHARS + 1)
  expect(() => writeRich({ text: huge, html: '' })).toThrow(RangeError)
  expect(() => writeRich({ text: '', html: huge })).toThrow(RangeError)
  expect(writes).toEqual([])
  expect(() => richClipboardPayload({ text: 'x'.repeat(MAX_RICH_CLIPBOARD_CHARS), html: '' })).not.toThrow()
})

// A one-pixel PNG's first bytes are enough: main does not decode the picture.
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64')

test('a picture is written as a PNG, with a message’s words beside it in the same item', async () => {
  await writeImage({ pngBase64: PNG, text: 'look', html: '<p>look</p>' })
  await writeImage({ pngBase64: PNG })
  expect(writes).toHaveLength(2)
  const [withWords] = writes[0]
  expect(Object.keys(withWords).sort()).toEqual(['image/png', 'text/html', 'text/plain'])
  const blob = withWords['image/png'] as Blob
  expect(blob.type).toBe('image/png')
  expect(Buffer.from(await blob.arrayBuffer()).toString('base64')).toBe(PNG)
  // A picture alone writes no empty words.
  expect(Object.keys(writes[1][0])).toEqual(['image/png'])
})

test('a picture payload that is not base64, or words that are not strings, is refused', () => {
  for (const payload of [undefined, null, 'x', {}, { pngBase64: 1 }, { pngBase64: 'not base64!' }, { pngBase64: '' }])
    expect(() => writeImage(payload), JSON.stringify(payload) ?? String(payload)).toThrow(TypeError)
  expect(() => writeImage({ pngBase64: PNG, text: 1 })).toThrow(TypeError)
  expect(writes).toEqual([])
})
