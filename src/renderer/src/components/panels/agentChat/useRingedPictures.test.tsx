// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { quoteToken } from '../../../../../shared/chat-quotes'
import type { ConversationImageAttachment } from '../../../../../shared/conversation-runtime'
import { visualCitation } from '../../../../../shared/visual-pick'
import { RINGED_PICTURE_MS, useRingedPictures, type RingedPictures } from './useRingedPictures'

const readRinged = vi.hoisted(() => vi.fn())
vi.mock('./imageAttachments', () => ({ readRingedPicture: readRinged }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const picture = { content: 'data:image/png;base64,AAAA', name: 'home.png', kind: 'picture' as const }
const on = (n: number, x: number, comment = '') =>
  quoteToken({ ...visualCitation(picture, { spot: { x, y: 20 }, pick: null }), n, comment })
const image = (id: string, name: string): ConversationImageAttachment => ({
  id,
  name,
  mediaType: 'image/png',
  dataBase64: 'AAAA',
  byteLength: 3,
})

let root: Root
let carried: string[] = []
let strip: string[] = []
let attach: (images: ConversationImageAttachment[]) => void
let tracked: Promise<void>[] = []
const find = vi.fn(async (): Promise<string | null> => picture.content)
let onScreen: string | null = null
let ringed: RingedPictures
const track = (work: Promise<void>) => {
  tracked.push(work)
  return work
}

function Probe({ draft, enabled }: { draft: string; enabled: boolean }) {
  const [attachments, setAttachments] = useState<ConversationImageAttachment[]>([])
  attach = setAttachments
  strip = attachments.map(({ id }) => id)
  ringed = useRingedPictures({ draft, enabled, attachments, setAttachments, drawn: () => onScreen, find, track })
  carried = ringed.carried.map(({ name }) => name!)
  return null
}
const draw = (draft: string, enabled = true) => act(async () => root.render(<Probe draft={draft} enabled={enabled} />))

beforeEach(() => {
  root = createRoot(document.createElement('div'))
  tracked = []
  onScreen = null
  find.mockClear()
  readRinged.mockReset()
  readRinged.mockImplementation(async (_src: string, { imageName }: { imageName: string }, id: string) =>
    image(id, imageName),
  )
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
})

test('a commented picture goes along once, after the pictures that were attached, and out of the strip', async () => {
  await draw(`${on(1, 10)} ${on(2, 30)}`)
  await act(async () => attach([image('mine', 'shot.png')]))
  expect(carried).toEqual(['shot.png', 'home.png · 1, 2'])
  expect(strip).toEqual(['mine'])
  expect(readRinged).toHaveBeenCalledTimes(1)
  expect(tracked, 'a send waits for it').toHaveLength(1)
})

test('a comment that is edited or taken out leaves no ring behind', async () => {
  await draw(`${on(1, 10)} ${on(2, 30)}`)
  await draw(`${on(1, 10, 'Bigger')} ${on(2, 30)}`)
  expect(readRinged, 'only the words changed').toHaveBeenCalledTimes(1)
  await draw(on(2, 30))
  expect(carried).toEqual(['home.png · 2'])
  expect(readRinged.mock.lastCall![1].rings).toEqual([{ spot: { x: 30, y: 20 } }])
  await draw('Never mind')
  expect(carried).toEqual([])
})

test('nothing is made for an agent that takes no pictures', async () => {
  await draw(on(1, 10), false)
  expect([carried, tracked, find.mock.calls]).toEqual([[], [], []])
})

test('a picture that is not found, cannot be read or takes too long lets the comment go as words', async () => {
  find.mockResolvedValueOnce(null)
  await draw(on(1, 10))
  expect(carried).toEqual([])
  readRinged.mockRejectedValueOnce(new Error('too large'))
  await draw(on(2, 10))
  expect(carried).toEqual([])
  vi.useFakeTimers()
  readRinged.mockReturnValueOnce(new Promise(() => undefined))
  await draw(on(3, 10))
  const settled = vi.fn()
  void tracked.at(-1)!.then(settled)
  await act(async () => vi.advanceTimersByTimeAsync(RINGED_PICTURE_MS))
  expect(settled).toHaveBeenCalled()
  expect(carried).toEqual([])
})

test('a picture that was not there yet is found once it is drawn, and not looked for in between', async () => {
  find.mockResolvedValueOnce(null)
  await draw(on(1, 10))
  expect(carried).toEqual([])
  await act(async () => ringed.lookDrawn())
  expect(tracked, 'another picture was drawn').toHaveLength(1)
  onScreen = picture.content
  await act(async () => ringed.lookDrawn())
  expect(carried).toEqual(['home.png · 1'])
  await act(async () => {
    ringed.lookDrawn()
    ringed.lookAgain()
  })
  expect(tracked).toHaveLength(2)
})

test('a press looks once more for a missing picture, and not for one that no copy can be made of', async () => {
  find.mockResolvedValueOnce(null).mockResolvedValueOnce(null)
  await draw(on(1, 10))
  await act(async () => ringed.lookAgain())
  expect([carried, tracked.length]).toEqual([[], 2])
  await act(async () => ringed.lookAgain())
  expect([carried, tracked.length]).toEqual([['home.png · 1'], 3])
  readRinged.mockRejectedValueOnce(new Error('too large'))
  await draw(on(2, 10))
  await act(async () => ringed.lookAgain())
  expect([carried, tracked.length]).toEqual([[], 4])
})

test('a message that comes back brings its marked copy back to the comment, not to the strip', async () => {
  await act(async () => {
    root.render(<Probe draft={on(1, 10)} enabled />)
  })
  readRinged.mockClear()
  await act(async () => attach([image('back', 'home.png · 1'), image('stale', 'home.png · 1, 2')]))
  expect(strip).toEqual([])
  expect(carried).toEqual(['home.png · 1'])
  expect(readRinged).not.toHaveBeenCalled()
})
