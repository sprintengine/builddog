// @vitest-environment jsdom
//
// Setup's plugins step before there is a project: a plugin goes into a folder,
// so the step asks for one in place of an Add that does nothing.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { SetupFrameContext } from '../setupStep'

const added = vi.hoisted(() => ({ projects: vi.fn(), install: vi.fn(async () => ({ ok: true })) }))
vi.mock('../setupProjects', () => ({ addSetupProjects: added.projects }))
vi.mock('../../panels/agentChat/pluginOffer/installChosenPlugin', () => ({ installChosenPlugin: added.install }))
vi.mock('../../panels/agentChat/pluginOffer/pluginOfferModel', () => ({
  pluginReadWhole: () => true,
  initialSelection: () => ({}),
}))
vi.mock('../../workspace/globalSurface/extensions/skills/useSkillSources', () => ({
  useSkillSources: () => ({
    sources: [],
    scans: {},
    installedPlugins: [],
    sourcesLoad: { status: 'ready' },
    ensureScan: () => undefined,
    refreshInstalled: () => undefined,
  }),
}))
vi.mock('../../workspace/globalSurface/extensions/catalogue/pluginArtwork', () => ({
  pluginArtwork: () => null,
  extensionIconProps: () => ({}),
}))
vi.mock('../packSetupModel', () => ({
  setupPluginRows: () => [
    { sourceId: 'official', pluginId: 'review', name: 'Review', sentence: 'Reviews a change.', plugin: {}, source: {} },
  ],
}))

const { step } = await import('./plugins')

let root: Root
let host: HTMLDivElement
const openDir = vi.fn<() => Promise<string | null>>()

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  Object.assign(window, { api: { ...window.api, openDir } })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const Body = step.Body!
  await act(async () =>
    root.render(
      <SetupFrameContext.Provider
        value={{
          openSubStep: () => undefined,
          subStepDone: () => false,
          setContinueHandler: () => undefined,
          setSkipHandler: () => undefined,
          readState: () => ({ found: false, value: undefined }),
          writeState: () => undefined,
        }}
      >
        <Body />
      </SetupFrameContext.Provider>,
    ),
  )
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const press = (name: string) =>
  act(async () =>
    [...host.querySelectorAll('button')]
      .find((each) => (each.getAttribute('aria-label') ?? each.textContent) === name)!
      .click(),
  )

test('with no project it offers to add a folder, which becomes one', async () => {
  expect(host.textContent).toContain('Choose a project first')
  openDir.mockResolvedValue('/Users/dev/harbour')
  await press('Add a folder')
  expect(added.projects).toHaveBeenCalledWith(['/Users/dev/harbour'], null)
  expect(added.install).not.toHaveBeenCalled()
})

test('Add with no project asks for the folder and adds the plugin there', async () => {
  openDir.mockResolvedValue('/Users/dev/harbour')
  await press('Add Review')
  expect(added.install).toHaveBeenCalledWith(expect.objectContaining({ workspaceRoot: '/Users/dev/harbour' }))
})

test('a second Add while the folder is being chosen asks for nothing and installs nothing twice', async () => {
  let choose!: (path: string) => void
  openDir.mockReturnValue(new Promise((resolve) => (choose = resolve)))
  await press('Add Review')
  await press('Add Review')
  expect(openDir).toHaveBeenCalledTimes(1)
  await act(async () => choose('/Users/dev/harbour'))
  expect(added.install).toHaveBeenCalledTimes(1)
})

test('Add with no project and no folder chosen adds nothing', async () => {
  openDir.mockResolvedValue(null)
  await press('Add Review')
  expect(added.install).not.toHaveBeenCalled()
  expect(added.projects).not.toHaveBeenCalled()
})
