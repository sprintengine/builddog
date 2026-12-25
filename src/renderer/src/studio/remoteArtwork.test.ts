import { expect, test, vi } from 'vitest'

import { readRemoteArtwork } from './remoteArtwork'

const request = vi.hoisted(() => vi.fn())
vi.mock('./windowStudioClient', () => ({
  windowHasStudio: () => true,
  windowStudioClient: async () => ({ supports: () => true, request }),
}))

test('a picture that could not be read is asked for again, and one that was read is kept', async () => {
  const url = 'https://example.com/logo.png'
  request.mockResolvedValueOnce({ ok: false, message: 'offline' })
  expect(await readRemoteArtwork(url)).toBeNull()
  request.mockResolvedValueOnce({ ok: true, mime: 'image/png', base64: 'AAAA' })
  expect(await readRemoteArtwork(url)).toBe('data:image/png;base64,AAAA')
  expect(await readRemoteArtwork(url)).toBe('data:image/png;base64,AAAA')
  expect(request).toHaveBeenCalledTimes(2)
})
