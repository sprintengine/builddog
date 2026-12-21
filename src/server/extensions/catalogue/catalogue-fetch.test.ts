import { createServer } from 'node:net'

import { describe, expect, test } from 'vitest'

import { answerPublicFileRead, fetchCatalogueJson, unreachable, type FetchLike } from './catalogue-fetch'

/** A port on this machine that nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

describe('a catalogue that cannot be reached', () => {
  test('names the host and the reason instead of a bare "fetch failed"', async () => {
    const port = await closedPort()
    const failure = await fetchCatalogueJson(`http://127.0.0.1:${port}/official.json`).catch((error: Error) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toMatch(new RegExp(`could not reach 127\\.0\\.0\\.1:${port}: .*ECONNREFUSED`))
  })

  test('says when the machine does not trust the certificate', () => {
    const cause = Object.assign(new Error('self-signed certificate in certificate chain'), {
      code: 'SELF_SIGNED_CERT_IN_CHAIN',
    })
    const error = unreachable('raw.githubusercontent.com', new TypeError('fetch failed', { cause }))
    expect(error.message).toMatch(/does not trust its certificate \(self-signed certificate in certificate chain\)/)
  })

  test('reads the first reason when every address of the host failed', () => {
    const cause = Object.assign(
      new AggregateError([Object.assign(new Error('connect ECONNREFUSED ::1:9'), { code: 'ECONNREFUSED' })]),
      {
        code: 'ECONNREFUSED',
      },
    )
    const error = unreachable('localhost:9', new TypeError('fetch failed', { cause }))
    expect(error.message).toBe('BuildDog could not reach localhost:9: connect ECONNREFUSED ::1:9.')
  })

  test("names the host when Electron's network stack gives only its error name", () => {
    const error = unreachable('raw.githubusercontent.com', new Error('net::ERR_PROXY_CONNECTION_FAILED'))
    expect(error.message).toBe('BuildDog could not reach raw.githubusercontent.com: net::ERR_PROXY_CONNECTION_FAILED.')
  })

  test('keeps an error that carries no reason as it is', () => {
    const error = new Error('something else')
    expect(unreachable('example.com', error)).toBe(error)
  })
})

describe('the network flags that a started server passes on', () => {
  test('keeps only the proxy and certificate flags', async () => {
    const { inheritedNetworkFlags } = await import('../../bootstrap/node-network-flags')
    expect(
      inheritedNetworkFlags(['--inspect', '--use-env-proxy', '--use-system-ca', '--max-old-space-size=99']),
    ).toEqual(['--use-env-proxy', '--use-system-ca'])
  })
})

describe("the shell's download of a catalogue file for the server", () => {
  const request = { url: 'https://example.com/official.json', maxBytes: 64, tooLarge: 'Too large.' }

  test('downloads it with the fetch that it is given, without cookies', async () => {
    const asked: Array<{ url: string; init: RequestInit }> = []
    const fetchFile: FetchLike = async (url, init) => {
      asked.push({ url, init })
      return new Response('{"extensions":[]}')
    }
    const bytes = await answerPublicFileRead(request, fetchFile)
    expect(new TextDecoder().decode(bytes)).toBe('{"extensions":[]}')
    expect(asked).toHaveLength(1)
    expect(asked[0]!.url).toBe(request.url)
    expect(asked[0]!.init.credentials).toBe('omit')
  })

  test('raises the error that the server named when the file is larger than the limit', async () => {
    const fetchFile: FetchLike = async () => new Response('x'.repeat(65))
    await expect(answerPublicFileRead(request, fetchFile)).rejects.toThrow('Too large.')
  })

  test('refuses anything but HTTPS, so the server cannot read files of this machine through it', async () => {
    const fetchFile: FetchLike = async () => new Response('{}')
    for (const url of ['file:///etc/passwd', 'http://127.0.0.1:9/official.json', 'not a url'])
      await expect(answerPublicFileRead({ ...request, url }, fetchFile)).rejects.toThrow(/https:\/\//)
  })

  test('refuses a request that is missing a part or asks for more than a catalogue may hold', async () => {
    const fetchFile: FetchLike = async () => new Response('{}')
    await expect(answerPublicFileRead({ url: request.url }, fetchFile)).rejects.toThrow()
    await expect(answerPublicFileRead({ ...request, maxBytes: 1024 * 1024 * 1024 }, fetchFile)).rejects.toThrow()
  })
})
