import assert from 'node:assert/strict'
import { test } from 'vitest'

import { artworkAddressAllowed, createRemoteArtwork } from './remote-artwork'
import { setMachinePolicyForTests } from '../../policy/machine-policy'

const PNG = Buffer.from('89504e470d0a1a0a', 'hex')

function image(
  body: Buffer | Uint8Array<ArrayBuffer>,
  type = 'image/png',
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(body as BodyInit, { status, headers: { 'content-type': type, ...headers } })
}

test('only an https address on a public host name is read', () => {
  assert.ok(artworkAddressAllowed('https://avatars.githubusercontent.com/acme?s=96'))
  for (const refused of [
    'http://example.com/a.png',
    'file:///etc/passwd',
    'https://user:secret@example.com/a.png',
    'https://127.0.0.1/a.png',
    'https://10.0.0.8/a.png',
    'https://[::1]/a.png',
    'https://localhost/a.png',
    'https://printer.local/a.png',
    'https://intranet/a.png',
    'not a url',
  ]) {
    assert.equal(artworkAddressAllowed(refused), null, refused)
  }
})

test('a picture is read once and kept; a refused address never reaches the network', async () => {
  const asked: string[] = []
  const artwork = createRemoteArtwork({
    fetch: (async (url: URL | string) => {
      asked.push(String(url))
      return image(PNG)
    }) as typeof fetch,
  })
  const first = await artwork.image('https://cdn.example.com/logo.png')
  assert.deepEqual(first, { ok: true, mime: 'image/png', base64: PNG.toString('base64') })
  await artwork.image('https://cdn.example.com/logo.png')
  assert.equal(asked.length, 1)
  assert.equal((await artwork.image('http://cdn.example.com/logo.png')).ok, false)
  assert.equal(asked.length, 1)
})

test('an answer that is not a picture, or is too large, is refused and not asked for again at once', async () => {
  let asked = 0
  const artwork = createRemoteArtwork({
    fetch: (async (url: URL | string) => {
      asked += 1
      if (String(url).endsWith('/page')) return image(Buffer.from('<html>'), 'text/html')
      return image(Buffer.alloc(600 * 1024), 'image/png')
    }) as typeof fetch,
  })
  assert.equal((await artwork.image('https://cdn.example.com/page')).ok, false)
  assert.equal((await artwork.image('https://cdn.example.com/huge.png')).ok, false)
  assert.equal((await artwork.image('https://cdn.example.com/page')).ok, false)
  assert.equal(asked, 2)
})

test('a redirect is followed only to an address that may be read', async () => {
  const artwork = createRemoteArtwork({
    fetch: (async (url: URL | string) => {
      const at = String(url)
      if (at.endsWith('/to-public'))
        return image(new Uint8Array(), '', 302, { location: 'https://img.example.com/a.png' })
      if (at.endsWith('/to-local')) return image(new Uint8Array(), '', 302, { location: 'https://127.0.0.1/a.png' })
      return image(PNG)
    }) as typeof fetch,
  })
  assert.equal((await artwork.image('https://cdn.example.com/to-public')).ok, true)
  assert.equal((await artwork.image('https://cdn.example.com/to-local')).ok, false)
})

test('a managed policy that switches catalogue pictures off reads none', async () => {
  let fetched = 0
  const artwork = createRemoteArtwork({
    fetch: async () => {
      fetched += 1
      return image(PNG)
    },
  })
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { catalogueImages: { enabled: false } } },
    source: { kind: 'development-file', location: '/tmp/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    const answer = await artwork.image('https://avatars.githubusercontent.com/acme?s=96')
    assert.equal(answer.ok, false)
    assert.equal(fetched, 0)
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})
