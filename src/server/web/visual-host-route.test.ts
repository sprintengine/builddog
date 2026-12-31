import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, test } from 'vitest'

import { VISUAL_HOST_PATH, VISUAL_HOST_POLICY } from '../../shared/sealed-visual-host'
import { visualHostRoute } from './visual-host-route'

let server: Server | undefined
afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())))

test('the page that a visual runs in lets the browser connect to nothing for it', async () => {
  server = createServer((request, response) => {
    void visualHostRoute({ request, response, url: new URL(request.url!, 'http://localhost') } as never)
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const { status, headers } = await fetch(`http://127.0.0.1:${port}${VISUAL_HOST_PATH}`)
  expect(status).toBe(200)
  expect(headers.get('content-security-policy')).toBe(VISUAL_HOST_POLICY)
  expect(headers.get('connection-allowlist')).toBe('()')
})
