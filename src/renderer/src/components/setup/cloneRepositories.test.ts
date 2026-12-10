import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  addClonedProjects,
  clonedPath,
  filterRepositories,
  folderWords,
  forgeRow,
  mergeRepositories,
  serverHost,
  updatedWords,
} from './cloneRepositories'

const repo = (fullName: string, updatedAt: string | null) => ({
  fullName,
  name: fullName.split('/')[1] ?? fullName,
  description: null,
  updatedAt,
  cloneUrl: `https://example.com/${fullName}.git`,
})

test("a provider's row follows the probe, and what the person started wins over it", () => {
  const probes = [
    { id: 'gh' as const, resolved: true as const, version: '2.0.0', auth: { login: 'acme-dev' } },
    { id: 'glab' as const, resolved: true as const, version: '1.0.0' },
    { id: 'tea' as const, resolved: false as const, reason: 'not_installed' as const },
  ]
  assert.deepEqual(forgeRow('gh', probes, 'ready', undefined, 'darwin'), { kind: 'signed-in', login: 'acme-dev' })
  assert.deepEqual(forgeRow('glab', probes, 'ready', undefined, 'darwin'), { kind: 'signed-out' })
  assert.deepEqual(forgeRow('tea', probes, 'ready', undefined, 'darwin'), { kind: 'missing' })
  assert.deepEqual(forgeRow('tea', probes, 'ready', { kind: 'installing' }, 'darwin'), { kind: 'installing' })
  assert.deepEqual(forgeRow('gh', [], 'loading', undefined, 'darwin'), { kind: 'checking' })
  assert.deepEqual(forgeRow('gh', [], 'error', undefined, 'darwin'), { kind: 'probe-failed' })
})

test('the repositories of every signed-in provider make one list, newest first, and the search keeps every word', () => {
  const merged = mergeRepositories({
    gh: [repo('acme/storefront', '2026-12-01T00:00:00Z'), repo('acme/infra', '2026-10-01T00:00:00Z')],
    glab: [repo('acme/api-gateway', '2026-11-01T00:00:00Z'), repo('acme/api-gateway', '2026-11-01T00:00:00Z')],
  })
  assert.deepEqual(
    merged.map((entry) => entry.key),
    ['gh:acme/storefront', 'glab:acme/api-gateway', 'gh:acme/infra'],
  )
  assert.deepEqual(
    filterRepositories(merged, 'GATE api').map((entry) => entry.fullName),
    ['acme/api-gateway'],
  )
  assert.equal(filterRepositories(merged, '  ').length, 3)
})

test('when a repository changed reads as a person says it', () => {
  const now = new Date(2026, 11, 9, 15, 0)
  assert.equal(updatedWords(new Date(2026, 11, 9, 1, 0).toISOString(), now), 'Updated today')
  assert.equal(updatedWords(new Date(2026, 11, 8, 23, 0).toISOString(), now), 'Updated yesterday')
  assert.equal(updatedWords(new Date(2026, 11, 4, 12, 0).toISOString(), now), 'Updated on Friday')
  assert.equal(updatedWords(new Date(2026, 10, 30, 12, 0).toISOString(), now), 'Updated last week')
  assert.equal(updatedWords(new Date(2026, 10, 2, 12, 0).toISOString(), now), 'Updated in November')
  assert.equal(updatedWords(new Date(2024, 5, 2, 12, 0).toISOString(), now), 'Updated in 2024')
  assert.equal(updatedWords(null, now), null)
})

test("a server's address is read down to its host, and a home folder is written as ~", () => {
  assert.equal(serverHost(' https://Git.Example.com/explore/repos '), 'git.example.com')
  assert.equal(serverHost('codeberg.org'), 'codeberg.org')
  assert.equal(folderWords('/Users/dev/code'), '~/code')
  assert.equal(folderWords('/home/dev'), '~')
  assert.equal(folderWords('/Volumes/work/code'), '/Volumes/work/code')
})

test('a clone joins the projects that setup hands on, each folder once', () => {
  const before = [{ name: 'app', path: '/Users/dev/code/app' }]
  assert.deepEqual(
    addClonedProjects(before, [
      { name: 'app', path: '/Users/dev/code/app' },
      { name: 'api', path: '/Users/dev/code/api' },
    ]),
    [...before, { name: 'api', path: '/Users/dev/code/api' }],
  )
})

test('a clone opens its own folder, or a clone of the same repository that was there, and nothing else', () => {
  assert.equal(clonedPath({ ok: true, path: '/Users/dev/code/board' }), '/Users/dev/code/board')
  assert.equal(
    clonedPath({ ok: false, reason: 'exists', existingPath: '/Users/dev/code/board', message: 'already a clone' }),
    '/Users/dev/code/board',
  )
  assert.equal(clonedPath({ ok: false, reason: 'exists', message: 'board already exists in that folder.' }), null)
  assert.equal(clonedPath({ ok: false, reason: 'failed', message: 'no network' }), null)
})
