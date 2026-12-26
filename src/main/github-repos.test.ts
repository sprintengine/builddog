import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import { saveGitHubToken } from './github-repos'

afterEach(() => vi.unstubAllGlobals())

function store() {
  const written: string[] = []
  return {
    written,
    writeToken: async (token: string) => {
      written.push(token)
      return { configured: true, source: 'settings' as const, encryptionAvailable: true }
    },
  }
}
const answers = (response: Response | Error) =>
  vi.stubGlobal('fetch', async () => {
    if (response instanceof Error) throw response
    return response
  })

test('a token is saved once GitHub has said whose it is', async () => {
  answers(Response.json({ login: 'dev' }))
  const tokens = store()
  assert.equal((await saveGitHubToken(tokens, ' ghp_example ')).login, 'dev')
  assert.deepEqual(tokens.written, ['ghp_example'])
})

test('a token that GitHub refuses, or cannot be asked about, is not saved', async () => {
  const tokens = store()
  answers(new Response('', { status: 401 }))
  await assert.rejects(saveGitHubToken(tokens, 'ghp_wrong'), /GitHub doesn’t accept this token/)
  answers(new TypeError('fetch failed'))
  await assert.rejects(saveGitHubToken(tokens, 'ghp_example'), /Couldn’t reach GitHub/)
  assert.deepEqual(tokens.written, [])
})

test('a token is not saved, and Save ends, when GitHub never answers', async () => {
  const deadline = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
  vi.stubGlobal(
    'fetch',
    (_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('timed out')))),
  )
  try {
    const tokens = store()
    const saving = saveGitHubToken(tokens, 'ghp_example')
    deadline.abort()
    await assert.rejects(saving, /Couldn’t reach GitHub/)
    assert.deepEqual(timeout.mock.calls, [[15_000]])
    assert.deepEqual(tokens.written, [])
  } finally {
    timeout.mockRestore()
  }
})

test('a token of an app, which has no account, is saved without a name', async () => {
  answers(new Response('', { status: 403 }))
  const tokens = store()
  assert.equal((await saveGitHubToken(tokens, 'ghs_example')).login, undefined)
  assert.deepEqual(tokens.written, ['ghs_example'])
})
