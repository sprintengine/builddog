// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { StudioArtifactFormat } from '../../../../../../../packages/studio-protocol/src/public'
import { forgetVisualHeights } from '../../../../lib/visual/visualHeights'
import type { ConversationTransport } from '../../../panels/agentChat/conversationTransport'
import type { ProjectArtifact } from '../../../panels/agentChat/projectThreads'
import { ArtifactTiles } from './ArtifactTiles'

const made = (id: string, format: StudioArtifactFormat = 'picture', read: unknown = null): ProjectArtifact => ({
  agentId: 'main',
  thread: null,
  artifact: { id, title: `The ${id}`, format, versions: [{ version: 1, at: 1 }] },
  key: { workspaceId: 'w', agentId: 'main', workspaceRoot: '/Users/dev/acme' },
  transport: {
    readArtifact: async () => read ?? { ok: true, read: { version: 1, content: 'AAAA', mediaType: 'image/png' } },
  } as unknown as ConversationTransport,
})

let root: Root
let place: HTMLElement
const draw = (artifacts: ProjectArtifact[]) =>
  act(async () => root.render(<ArtifactTiles artifacts={artifacts} open={() => undefined} />))
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  place = document.body.appendChild(document.createElement('div'))
  root = createRoot(place)
})
afterEach(() => {
  act(() => root.unmount())
  place.remove()
  forgetVisualHeights()
  vi.unstubAllGlobals()
})
const tiles = () => [...place.querySelectorAll<HTMLElement>('[data-work-artifact]')]
const shape = () => tiles()[0]!.querySelector<HTMLElement>('[style*="aspect-ratio"]')!.style.aspectRatio

/** Says that the picture of the first tile has loaded, at a size. */
const load = (width: number, height: number) =>
  act(() => {
    const image = tiles()[0]!.querySelector('img')!
    Object.defineProperties(image, {
      naturalWidth: { value: width, configurable: true },
      naturalHeight: { value: height, configurable: true },
    })
    image.dispatchEvent(new Event('load'))
  })

test('the newest comes first for the Tab key, and a new one moves the others over without making them again', async () => {
  const [a, b, c] = ['a', 'b', 'c'].map((id) => made(id))
  await draw([a!, b!])
  const before = tiles()
  await draw([c!, a!, b!])
  expect(tiles().map((tile) => tile.dataset.workArtifact)).toEqual(['c', 'a', 'b'])
  expect(tiles().slice(1)).toEqual(before)
})

test('a picture has its own proportions, and only an extremely tall one is cut', async () => {
  await draw([made('a')])
  load(1600, 800)
  expect(shape()).toBe('1 / 0.5')
  load(1000, 2200)
  expect(shape()).toBe('1 / 2.2')
  load(100, 9000)
  expect(shape()).toBe('1 / 2.5')
})

test('a tile that is made again starts at the size that it had', async () => {
  await draw([made('a')])
  load(1000, 2000)
  act(() => root.unmount())
  root = createRoot(place)
  await draw([made('a')])
  expect(shape()).toBe('1 / 2')
})

test('one that cannot be read keeps its place, with its mark and no words', async () => {
  await draw([made('a', 'document', { ok: false, message: 'Away' })])
  expect(shape()).toBe('1 / 0.625')
  expect(tiles()[0]!.querySelector('svg')).not.toBeNull()
  expect(tiles()[0]!.textContent).toBe('')
})
