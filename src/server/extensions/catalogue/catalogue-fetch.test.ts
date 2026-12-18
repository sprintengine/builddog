import { createServer } from 'node:net'

import { describe, expect, test } from 'vitest'

import { fetchCatalogueJson, unreachable } from './catalogue-fetch'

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
