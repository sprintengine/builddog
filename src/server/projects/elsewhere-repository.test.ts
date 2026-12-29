import { expect, test, vi } from 'vitest'

import { StudioError, type StudioClient } from '../../../packages/client-runtime/src/public'
import { repositoryThere, type RepositoryWanted } from './elsewhere-repository'

const KEY = 'github.com/acme/storefront'
const storefront = {
  canonicalKey: KEY,
  remoteUrl: 'https://dev:secret@github.com/acme/storefront.git',
  name: 'storefront',
}

function machine(answers: Record<string, (params: any) => unknown> = {}) {
  const request = vi.fn(async (method: string, params: unknown) => {
    const table: Record<string, (params: any) => unknown> = {
      'workspaces.list': () => ({ workspaces: [] }),
      'projects.list': () => ({ projects: [] }),
      'files.defaultWorkspaceParent': () => ({ path: '/home/dev/code' }),
      'github.clone': () => ({ ok: true, path: '/home/dev/code/storefront' }),
      ...answers,
    }
    const answer = table[method]
    if (!answer) throw new Error(`Not answered: ${method}`)
    return answer(params)
  })
  const find = (wanted: RepositoryWanted = storefront) =>
    repositoryThere({ request } as unknown as StudioClient, 'build-box', wanted)
  const asked = (method: string) => request.mock.calls.filter(([name]) => name === method).map(([, params]) => params)
  return { find, asked }
}
const chat = (folderPath: string, more: object = {}) => ({ folderPath, repository: { canonicalKey: KEY }, ...more })

test('the clone that the machine uses most is taken, by its own folder and not by a worktree of it', async () => {
  const { find, asked } = machine({
    'workspaces.list': () => ({
      workspaces: [
        chat('/home/dev/old', { projectFrecency: 1 }),
        chat('/home/dev/.worktrees/x', { projectFrecency: 5, worktree: { projectFolder: '/home/dev/shop' } }),
        chat('/home/dev/.worktrees/y', { projectFrecency: 9, worktree: {} }),
        chat('/in/a/distribution', { projectFrecency: 9, hostId: 'wsl:Ubuntu' }),
        { folderPath: '/home/dev/api', repository: { canonicalKey: 'github.com/acme/api' }, projectFrecency: 9 },
      ],
    }),
  })
  expect(await find()).toEqual({ ok: true, folder: '/home/dev/shop' })
  expect(asked('github.clone')).toEqual([])
})

test('a clone that only a project there names is found', async () => {
  const { find } = machine({
    'projects.list': () => ({ projects: [{ repositories: ['/home/dev/api', '/home/dev/shop'] }] }),
    'git.repositoryIdentity': ({ folderPath }) => ({
      identity: { canonicalKey: folderPath.endsWith('shop') ? KEY : 'github.com/acme/api' },
    }),
  })
  expect(await find()).toEqual({ ok: true, folder: '/home/dev/shop' })
})

test('else it is cloned there, without the sign-in that this machine’s remote holds', async () => {
  const { find, asked } = machine()
  expect(await find()).toEqual({ ok: true, folder: '/home/dev/code/storefront' })
  expect(asked('github.clone')).toMatchObject([
    { input: { url: 'https://github.com/acme/storefront.git', parentDir: '/home/dev/code', folderName: 'storefront' } },
  ])
  const there = machine({ 'github.clone': () => ({ ok: false, message: 'It exists.', existingPath: '/home/dev/x' }) })
  expect(await there.find()).toEqual({ ok: true, folder: '/home/dev/x' })
})

test('a machine that cannot clone it says what to do, and a lost connection is no refusal', async () => {
  const refused = machine({ 'github.clone': () => ({ ok: false, message: 'No access.' }) })
  expect(await refused.find()).toEqual({
    ok: false,
    code: 'repository_missing',
    message: "Couldn't clone storefront on build-box. No access.",
  })
  // A paired desktop lets only its own person clone.
  const paired = machine({
    'files.defaultWorkspaceParent': () => {
      throw new StudioError('owner_required', 'Only its owner may.')
    },
  })
  const answer = await paired.find()
  expect(answer).toMatchObject({ ok: false, code: 'repository_missing' })
  expect(answer.ok ? '' : answer.message).toContain('Clone https://github.com/acme/storefront.git on build-box')
  const lost = machine({
    'github.clone': () => {
      throw new Error('The connection was lost.')
    },
  })
  await expect(lost.find()).rejects.toThrow('lost')
})

test('a folder of its name that holds another repository is left alone, and the clone gets a name of its own', async () => {
  const taken = machine({
    'github.clone': ({ input }) =>
      input.folderName === 'storefront'
        ? { ok: false, reason: 'exists', message: 'storefront already exists in that folder.' }
        : { ok: true, path: `/home/dev/code/${input.folderName}` },
  })
  expect(await taken.find()).toEqual({ ok: true, folder: '/home/dev/code/acme-storefront' })
  expect(taken.asked('github.clone')).toHaveLength(2)
})

test('of a fork, the fork is cloned, because what the agent pushed is there', async () => {
  const fork = {
    canonicalKey: 'github.com/dev/storefront',
    remoteUrl: 'git@github.com:dev/storefront.git',
    name: 'storefront',
  }
  const fresh = machine()
  expect(await fresh.find({ ...storefront, fork })).toEqual({ ok: true, folder: '/home/dev/code/storefront' })
  expect(fresh.asked('github.clone')).toMatchObject([{ input: { url: 'git@github.com:dev/storefront.git' } }])
  // A clone with both remotes is known by the repository that was forked.
  const both = machine({ 'workspaces.list': () => ({ workspaces: [chat('/home/dev/shop')] }) })
  expect(await both.find({ ...storefront, fork })).toEqual({ ok: true, folder: '/home/dev/shop' })
})
