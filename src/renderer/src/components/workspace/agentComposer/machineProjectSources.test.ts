import assert from 'node:assert/strict'

import { test } from 'vitest'

import type { ProjectSources } from '../../../studio/projectSources'
import { machineProjectSources, machineProjectsParent, machineSourcePageIds } from './machineProjectSources'
import { remoteProjectsOf } from './remoteProjects'

// Import from Git and New project on another machine: the clone is made by that
// machine's server, and what it made is handed on so the chat is aimed there.

const workspace = (id: string, folderPath: string) =>
  ({ id, name: id, folderPath, kind: 'conversation', repository: null }) as never

function fakeSources(overrides: Partial<ProjectSources> = {}): ProjectSources {
  return {
    clone: async () => ({ ok: true, path: '/Users/dev/code/repo' }),
    cancelClone: async () => undefined,
    onCloneProgress: () => () => undefined,
    createProject: async () => ({ ok: true, path: '/Users/dev/code/fresh', repository: null, warning: null }),
    listOwners: async () => ({ ok: true, login: 'dev', orgs: [] }),
    defaultParent: async () => null,
    chooseFolder: null,
    machineName: 'mac-mini',
    githubAccount: async () => 'absent',
    listRepositories: async () => ({ ok: false, message: 'unused' }),
    signInToGitHub: async () => ({ ok: false, message: 'unused' }),
    waitForSignIn: async () => ({ ok: true }),
    cancelSignIn: async () => undefined,
    ...overrides,
  }
}

test('a clone made there is adopted by its path; a failed one is not', async () => {
  const adopted: string[] = []
  const model = machineProjectSources(
    { route: 'tailnet:pair-1', name: 'mac-mini' },
    (path) => adopted.push(path),
    fakeSources(),
  )
  const cloned = await model.clone({
    url: 'https://github.com/acme/repo',
    parentDir: '/Users/dev/code',
    folderName: 'repo',
  })
  assert.deepEqual(cloned, { ok: true, path: '/Users/dev/code/repo' })
  assert.deepEqual(adopted, ['/Users/dev/code/repo'])

  const refused = machineProjectSources(
    { route: 'tailnet:pair-1', name: 'mac-mini' },
    (path) => adopted.push(path),
    fakeSources({ clone: async () => ({ ok: false, reason: 'exists', message: 'Taken.' }) }),
  )
  const failed = await refused.clone({
    url: 'https://github.com/acme/repo',
    parentDir: '/Users/dev/code',
    folderName: 'repo',
  })
  assert.equal(failed.ok, false)
  assert.deepEqual(adopted, ['/Users/dev/code/repo'], 'nothing more was adopted')
})

test('a project made there is adopted by its path', async () => {
  const adopted: string[] = []
  const model = machineProjectSources(
    { route: 'tailnet:pair-1', name: 'mac-mini' },
    (path) => adopted.push(path),
    fakeSources(),
  )
  await model.createProject({ parentDir: '/Users/dev/code', name: 'fresh', publish: null })
  assert.deepEqual(adopted, ['/Users/dev/code/fresh'])
})

test('a clone lands beside most of the machine’s projects, and nowhere when it lists none', () => {
  const projects = remoteProjectsOf([
    workspace('w1', '/Users/dev/code/ba'),
    workspace('w2', '/Users/dev/code/bark'),
    workspace('w3', '/stray'),
  ])
  assert.equal(machineProjectsParent({ projects, takesFolder: true, error: null }), '/Users/dev/code')
  assert.equal(machineProjectsParent({ projects: [], takesFolder: true, error: null }), null)
  assert.equal(machineProjectsParent(null), null)
})

test('each machine’s pages have ids of their own', () => {
  assert.notEqual(machineSourcePageIds('tailnet:a').git, machineSourcePageIds('tailnet:b').git)
  assert.notEqual(machineSourcePageIds('tailnet:a').git, machineSourcePageIds('tailnet:a').create)
})
