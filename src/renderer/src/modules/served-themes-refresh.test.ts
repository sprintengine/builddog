// @vitest-environment jsdom
import { expect, test, vi } from 'vitest'

import harbour from '../../../../packages/extension-sdk/examples/harbour-theme/themes/harbour.json'
import { extensionsDouble } from '../studio/extensions.double'
import { useWorkspaceStore } from '../store/workspaceStore'
import { readyServedThemes } from '../utils/servedThemes'
import { getRendererHost, refreshThirdPartyRendererModules, selectModuleEnabled } from './index'

vi.mock('../studio/extensions', () => import('../studio/extensions.double'))
vi.mock('../studio/windowStudioClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../studio/windowStudioClient')>()),
  windowHasStudio: () => true,
}))

const KEY = 'local.harbour-theme'
const NONE = {
  commands: [],
  menus: [],
  topBarItems: [],
  panels: [],
  doors: [],
  settingsSections: [],
  mcpTools: [],
  hooks: [],
  events: [],
  syntaxes: [],
  customEditors: [],
  keybindings: [],
  statusBarItems: [],
  settings: [],
  skills: [],
  mcpServers: [],
  speechProviders: [],
  providers: [],
}

test('a theme extension installed while the window is open is listed after one refresh', async () => {
  // The window's enablement reads the store once its wiring has landed.
  await vi.waitFor(() => expect(getRendererHost().isModuleEnabled('no.such-extension')).toBe(false))
  // The window has already asked about it, before it was installed, so the answer is remembered as off.
  expect(selectModuleEnabled(useWorkspaceStore.getState().appSettings.modules, KEY)).toBe(false)

  extensionsDouble.listExtensionContributions = async () => ({
    extensions: [
      {
        id: KEY,
        manifest: { id: KEY, displayName: 'Harbour', version: '1.0.0', defaultEnabled: true, source: 'third-party' },
        extension: {
          manifestVersion: 1,
          id: 'harbour-theme',
          version: '1.0.0',
          engines: { studio: '>=0.13.0' },
          tier: 'content',
          name: 'Harbour',
          permissions: [],
          contributes: { ...NONE, themes: [{ id: 'harbour', name: 'Harbour', path: 'themes/harbour.json' }] },
        },
      },
    ],
    failures: {},
  })
  extensionsDouble.extensionContent = (async () => ({
    kind: 'theme',
    ...harbour,
  })) as typeof extensionsDouble.extensionContent

  await refreshThirdPartyRendererModules()
  await vi.waitFor(() => expect(readyServedThemes().map((theme) => theme.name)).toEqual(['Harbour']))
})
