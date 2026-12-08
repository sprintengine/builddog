import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import {
  STUDIO_NEW_CHAT_FOLDER_BROWSE_CAPABILITY,
  STUDIO_NEW_CHAT_FOLDER_CAPABILITY,
  STUDIO_WORKSPACES_CAPABILITY,
} from '../../../../packages/studio-protocol/src/public'
import { machineFolderBrowseOf } from '../components/workspace/agentComposer/newChatMachines'
import { browseEnvironment, listEnvironmentFolders } from './environmentDiscovery'
import { fakePairedStudios } from './environmentStudio.double'
import { closeEnvironmentStudios } from './environmentStudio'

// New chat's walk of another machine's folders, asked of that machine's own
// Studio on the window's connection to it, whatever kind of machine it is: a
// paired desktop and an SSH machine are asked the same way. A Studio from
// before it lists nothing, and New chat then offers no walk there.

const PAIRED = { route: 'tailnet:conn-mini', name: 'mac-mini' }
const SSH = { route: 'ssh:build-box', name: 'build-box' }
const api = {} as object
;(globalThis as { window?: unknown }).window = { api }
afterEach(() => closeEnvironmentStudios(api as never))

const OLDER = [STUDIO_WORKSPACES_CAPABILITY, STUDIO_NEW_CHAT_FOLDER_CAPABILITY]
const NEWER = [...OLDER, STUDIO_NEW_CHAT_FOLDER_BROWSE_CAPABILITY]
const ANSWERS = {
  'workspaces.list': () => ({ workspaces: [] }),
  'files.listFolders': ({ path }: Record<string, unknown>) => {
    if (path !== '~') throw new Error('That folder cannot be read.')
    return { path: '/home/dev', folders: [{ name: 'app', repository: true }, { name: 'notes' }, { name: '' }] }
  },
}

for (const machine of [PAIRED, SSH])
  test(`${machine.name}: its folders are listed by its own Studio, and the walk starts at its home folder`, async () => {
    const double = fakePairedStudios(api, ANSWERS, { capabilities: NEWER, owner: true })
    const browse = await browseEnvironment(machine)
    assert.equal(browse.folderBrowse, 'anywhere')
    const walk = machineFolderBrowseOf(browse, (path) => listEnvironmentFolders(machine, path))
    assert.equal(walk?.fromHome, true)
    assert.deepEqual(await walk!.list('~'), {
      path: '/home/dev',
      folders: [
        { name: 'app', repository: true },
        { name: 'notes', repository: false },
      ],
      truncated: false,
    })
    assert.equal(await walk!.list('/root'), null, 'a folder that cannot be read is no list')
    assert.deepEqual(
      double.calls.filter((call) => call.method === 'files.listFolders').map((call) => call.params),
      [{ path: '~' }, { path: '/root' }],
    )
  })

test('a Studio from before the folder listing is never asked for one, and New chat offers no walk there', async () => {
  const double = fakePairedStudios(api, ANSWERS, { capabilities: OLDER, owner: true })
  const browse = await browseEnvironment(SSH)
  assert.equal(browse.takesFolder, true, 'it still takes a typed folder')
  assert.equal(browse.folderBrowse, undefined)
  assert.equal(
    machineFolderBrowseOf(browse, () => Promise.resolve(null)),
    null,
  )
  assert.equal(await listEnvironmentFolders(SSH, '~'), null)
  assert.deepEqual(
    double.calls.filter((call) => call.method === 'files.listFolders'),
    [],
  )
})

test('a pairing held to the folders that machine knows walks without its home folder; one that starts no chat walks nothing', async () => {
  fakePairedStudios(api, ANSWERS, { capabilities: NEWER, owner: false })
  const held = await browseEnvironment(PAIRED)
  assert.equal(held.folderBrowse, 'known-folders')
  assert.equal(machineFolderBrowseOf(held, () => Promise.resolve(null))?.fromHome, false)
  closeEnvironmentStudios(api as never)

  fakePairedStudios(api, ANSWERS, { capabilities: NEWER, scopes: ['workspaces:read', 'conversation:read'] })
  const reader = await browseEnvironment(PAIRED)
  assert.equal(reader.folderBrowse, undefined)
  assert.equal(
    machineFolderBrowseOf(reader, () => Promise.resolve(null)),
    null,
  )
})

test('no walk is offered before a machine has answered, or on one that takes no typed folder', () => {
  const list = () => Promise.resolve(null)
  assert.equal(machineFolderBrowseOf(undefined, list), null)
  assert.equal(machineFolderBrowseOf('loading', list), null)
  const answered = {
    route: SSH.route,
    reachable: true,
    unreachableReason: null,
    unauthorized: false,
    workspaces: [],
    gaps: [],
    grantScopes: [],
  }
  assert.equal(machineFolderBrowseOf({ ...answered, takesFolder: false, folderBrowse: 'anywhere' }, list), null)
  assert.equal(
    machineFolderBrowseOf({ ...answered, reachable: false, takesFolder: true, folderBrowse: 'anywhere' }, list),
    null,
  )
})
