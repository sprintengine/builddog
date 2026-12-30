// @vitest-environment jsdom
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, test } from 'vitest'

import { STUDIO_PROJECTS_CAPABILITY } from '../../../../../../packages/studio-protocol/src/public'
import type { StudioProject } from '../../../../../../packages/studio-protocol/src/public'
import type { Workspace } from '../../../../../shared/workspace'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { followEnvironmentChats } from '../../../studio/environmentChats'
import { cachedRowsOf } from '../../../studio/environmentChatsCache'
import { serveWindowChats, type WindowChatsDouble } from '../../../studio/windowStudioChats.double'
import { windowProjectOf } from '../../projects/projects.double'
import type { WindowProject } from '../../projects/projectsModel'
import { RemoveFolderDialog } from './RemoveFolderDialog'

// The question before a folder is removed: it removes the chats that it
// counted, and never the chat of a project, which no list of chats shows.

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
;(window as unknown as { api: unknown }).api = { platform: 'darwin' }

const FOLDER = '/Users/dev/app'
const chat = (id: string, more: Partial<Workspace> = {}) =>
  ({ id, name: `Chat ${id}`, mode: 'standard', folderPath: FOLDER, createdAt: 1_000, agents: {}, ...more }) as Workspace

let container: HTMLDivElement
let root: Root
let removed: string[][]
let studio: WindowChatsDouble['studio']

beforeEach(() => {
  removed = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  followEnvironmentChats([])
})

async function ask(chats: Workspace[], projects: WindowProject[] = []): Promise<void> {
  useWorkspaceStore.setState({ workspaces: chats })
  await act(async () => {
    const double = serveWindowChats(window.api, chats)
    studio = double.studio
    const served = studio.served.get('local')!
    studio.served.set('local', {
      ...served,
      capabilities: new Set([...(served.capabilities ?? []), STUDIO_PROJECTS_CAPABILITY]),
    })
    root.render(
      <RemoveFolderDialog
        folderPath={FOLDER}
        projects={projects}
        activityByWorkspaceId={{ working: 'working' }}
        onClose={() => {}}
        onRemove={(_folder, gone) => removed.push(gone.map((each) => each.id))}
      />,
    )
  })
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
}

const hearProjects = (projects: readonly StudioProject[]) =>
  act(async () => studio.push('projects.changed', { projects }))
const said = () => document.querySelector('[role="dialog"]')?.textContent ?? ''
const removeButton = () =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find((each) => each.textContent === 'Remove folder')!

test('a project’s chat, and a hidden one, stay when their folder is removed', async () => {
  const project = windowProjectOf({ chatId: 'project' })
  const bot = chat('bot', { agents: { a: { resident: 'r1' } } } as never)
  await ask([chat('one'), chat('working'), chat('project', { projectId: 'p1' }), bot], [project])
  await hearProjects([project])
  assert.match(said(), /its 2 chats/u)
  assert.match(said(), /Working now: Chat working\./u)
  act(() => removeButton().click())
  assert.deepEqual(removed, [['one', 'working']])
})

test('nothing is removed until this computer has said which chats are its projects’', async () => {
  await ask([chat('one'), chat('project', { projectId: 'p1' })])
  assert.equal(removeButton().disabled, true)
  assert.match(said(), /still finding out/u)
  act(() => removeButton().click())
  assert.deepEqual(removed, [])

  await hearProjects([])
  assert.equal(removeButton().disabled, false, 'it goes on by itself once the server has said')
})

test('projects kept from last time are not the server’s word', () => {
  const rows = { browse: null, conversations: [], projects: [], projectsHeard: true } as never
  assert.equal('projectsHeard' in cachedRowsOf(rows)!, false)
})
