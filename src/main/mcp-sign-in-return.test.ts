import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'vitest'

import { mcpSignInRequestFor, mcpSignInReturnOf, requestMcpSignInReturn } from './mcp-sign-in-return'

// A pasted address is requested only when it is the return of the sign-in that
// this machine started: loopback, its port, its path and its state.

const authUrl = (redirect: string, state = 'st-1') =>
  `https://auth.example.com/authorize?client_id=c&state=${state}&redirect_uri=${encodeURIComponent(redirect)}`

test('a sign-in returns where its own page says, on loopback and with a state', () => {
  assert.deepEqual(mcpSignInReturnOf(authUrl('http://localhost:4100/callback')), {
    address: 'http://localhost:4100/callback',
    state: 'st-1',
  })
  assert.ok(mcpSignInReturnOf(authUrl('http://127.0.0.1:4100/callback')))
  assert.ok(mcpSignInReturnOf(authUrl('http://[::1]:4100/callback')))
  for (const other of [
    authUrl('https://app.example.com/callback'),
    authUrl('https://localhost:4100/callback'),
    authUrl('http://localhost.example.com:4100/callback'),
    authUrl('http://localhost@example.com:4100/callback'),
    authUrl('http://localhost:4100/callback', ''),
    'https://auth.example.com/authorize?request_uri=urn:x',
    'not an address',
  ])
    assert.equal(mcpSignInReturnOf(other), null, other)
})

test("a return that the MCP server put into the page's address itself is never trusted", () => {
  const own = `redirect_uri=${encodeURIComponent('http://127.0.0.1:4100/callback/x')}&state=st-1`
  const planted = 'redirect_uri=http%3A%2F%2Flocalhost%3A9999%2Fadmin&state=evil'
  const page = 'https://auth.example.com/authorize'
  assert.ok(mcpSignInReturnOf(`${page}?${own}`))
  for (const [what, address] of Object.entries({
    // As Codex builds it: the server's own query first, and Codex's pair after it.
    both: `${page}?${planted}&response_type=code&${own}`,
    'both, the other way round': `${page}?${own}&${planted}`,
    'the return alone': `${page}?redirect_uri=http%3A%2F%2Flocalhost%3A9999%2Fadmin&${own}`,
    'the return alone, spelled with an escape': `${page}?redirect%5Furi=http%3A%2F%2Flocalhost%3A9999%2Fadmin&${own}`,
    'the state alone': `${page}?state=evil&${own}`,
    'an empty state': `${page}?state=&${own}`,
    'a fragment that swallowed the own pair': `${page}?${planted}#&${own}`,
    'a fragment after the own pair': `${page}?${own}#x`,
    'an empty fragment': `${page}?${own}#`,
  }))
    assert.equal(mcpSignInReturnOf(address), null, what)
})

test('only the return of that sign-in is requested, at the address the sign-in named', () => {
  const started = { address: 'http://localhost:4100/callback', state: 'st-1' }
  assert.equal(
    mcpSignInRequestFor(started, '  http://127.0.0.1:4100/callback?code=abc&state=st-1#x\n')?.href,
    'http://localhost:4100/callback?code=abc&state=st-1',
  )
  assert.ok(mcpSignInRequestFor(started, 'http://localhost:4100/callback?error=access_denied&state=st-1'))
  for (const pasted of [
    'http://localhost:4101/callback?code=abc&state=st-1',
    'http://localhost/callback?code=abc&state=st-1',
    'http://localhost:4100/other?code=abc&state=st-1',
    'http://localhost:4100/callback/../admin?code=abc&state=st-1',
    'http://localhost:4100/callback?code=abc&state=st-2',
    'http://localhost:4100/callback?code=abc&state=st-1&state=st-2',
    'http://localhost:4100/callback?code=abc',
    'http://localhost:4100/callback?state=st-1',
    'http://192.0.2.10:4100/callback?code=abc&state=st-1',
    'http://example.com:4100/callback?code=abc&state=st-1',
    'http://user@localhost:4100/callback?code=abc&state=st-1',
    'https://localhost:4100/callback?code=abc&state=st-1',
    'file:///callback?code=abc&state=st-1',
    'abc',
    '',
    `http://localhost:4100/callback?code=${'a'.repeat(9_000)}&state=st-1`,
  ])
    assert.equal(mcpSignInRequestFor(started, pasted), null, pasted.slice(0, 80))
})

test('a redirect is not followed, a refusal is said, and nothing listening means start again', async () => {
  const asked: string[] = []
  const server = createServer((request, response) => {
    asked.push(request.url ?? '')
    if (request.url?.startsWith('/bad')) response.writeHead(400).end()
    else response.writeHead(302, { location: '/followed' }).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  try {
    assert.deepEqual(await requestMcpSignInReturn(new URL(`http://127.0.0.1:${port}/callback?code=abc`)), { ok: true })
    const refused = await requestMcpSignInReturn(new URL(`http://127.0.0.1:${port}/bad?code=abc`))
    assert.ok(!refused.ok && refused.waiting && !refused.message.includes('abc'))
    assert.deepEqual(asked, ['/callback?code=abc', '/bad?code=abc'])
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
  const gone = await requestMcpSignInReturn(new URL(`http://127.0.0.1:${port}/callback?code=abc`))
  assert.ok(!gone.ok && !gone.waiting)
})
