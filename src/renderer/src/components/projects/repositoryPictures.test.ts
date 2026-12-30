import { afterEach, expect, test, vi } from 'vitest'

import { readRepositoryPicture, repositoryPictures } from './repositoryPictures'

// Which pictures a project's repositories offer, asked of the machine that they are on.

type Ask = { route: string; method: string; params: Record<string, string> }
const world = vi.hoisted(() => ({ asked: [] as Ask[], answer: (_: Ask): unknown => undefined }))
const clientOf = vi.hoisted(() => (route: string) => ({
  request: async (method: string, params: Record<string, string>) => {
    const ask = { route, method, params }
    world.asked.push(ask)
    return world.answer(ask)
  },
}))
vi.mock('../../studio/environmentStudio', () => ({
  withEnvironmentStudio: ({ route }: { route: string }, ask: (client: unknown) => unknown) => ask(clientOf(route)),
  askEnvironment: async ({ route }: { route: string }, _: string, __: unknown, ask: (client: unknown) => unknown) => {
    try {
      return { ok: true, value: await ask(clientOf(route)) }
    } catch (error) {
      return { ok: false, code: 'forbidden', message: String(error) }
    }
  },
}))
const square = vi.hoisted(() => vi.fn(async (_: Blob) => 'data:image/png;base64,AAAA'))
vi.mock('./projectPicture', () => ({ squarePicture: square }))

afterEach(() => {
  world.asked.length = 0
  vi.clearAllMocks()
})

const TARGET = { route: 'tailnet:c1', name: 'mac-mini' }
const FILES = [
  '/srv/app/docs/shots/deep/first.png',
  '/srv/app/hero.png',
  '/srv/app/public/favicon.svg',
  '/srv/app/public/logo.png',
  '/srv/app/logo.png.txt',
]

test("the machine's own pictures are offered, its logo first and then the likely names", async () => {
  world.answer = ({ method, params }) =>
    method === 'files.projectLogo'
      ? { logo: { path: '/srv/app/public/logo.png' } }
      : { ok: true, results: FILES.filter((path) => path.includes(params.query!)).map((path) => ({ path })) }
  expect(await repositoryPictures(TARGET, ['/srv/app'])).toEqual([
    '/srv/app/public/logo.png',
    '/srv/app/public/favicon.svg',
    '/srv/app/hero.png',
    '/srv/app/docs/shots/deep/first.png',
  ])
  expect(new Set(world.asked.map(({ route }) => route))).toEqual(new Set(['tailnet:c1']))
  // A search ends the one before it by the same name, so none share one.
  const channels = world.asked.flatMap(({ params }) => params.channel ?? [])
  expect(new Set(channels).size).toBe(channels.length)
})

test('a machine that shows no files offers nothing', async () => {
  world.answer = () => {
    throw new Error('Not allowed.')
  }
  expect(await repositoryPictures(TARGET, ['/srv/app'])).toEqual([])
})

test('a picture is read from that machine and made what a project keeps', async () => {
  world.answer = () => ({ dataUrl: `data:image/svg+xml;base64,${btoa('<svg/>')}` })
  expect(await readRepositoryPicture(TARGET, '/srv/app/logo.svg')).toBe('data:image/png;base64,AAAA')
  expect(world.asked).toEqual([
    { route: 'tailnet:c1', method: 'files.readImage', params: { path: '/srv/app/logo.svg' } },
  ])
  const [blob] = square.mock.calls[0]!
  expect([blob.type, await blob.text()]).toEqual(['image/svg+xml', '<svg/>'])
})
