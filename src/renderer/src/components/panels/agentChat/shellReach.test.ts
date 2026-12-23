import { afterEach, expect, test, vi } from 'vitest'

import { installStudioLoopback } from '../../../../../../tests/studio-chat-loopback'
import { configureWindowStudio, windowStudioWelcome } from '../../../studio/windowStudioClient'
import { chatFileToOpen, shellReachOf } from './shellReach'

// What a window and its shell reach of a chat's disk, by the chat's
// environment: the window reads the files of its own Studio's, and the shell
// the disk of the Studio it started. A web tab's Studio is another machine's.

afterEach(() => {
  vi.unstubAllGlobals()
})

async function welcomedWindow(setup: { anotherMachine?: boolean; drags?: boolean } = {}) {
  const api: Record<string, unknown> = {
    platform: 'darwin',
    ...(setup.drags ? { clientCapabilities: ['drag-paths', 'reveal-in-folder'] } : {}),
  }
  vi.stubGlobal('window', { api })
  await installStudioLoopback({ api }, { environmentId: 'studio-here' }).welcomed()
  if (setup.anotherMachine) configureWindowStudio(api, { anotherMachine: true })
  expect(windowStudioWelcome(api)?.environment.id).toBe('studio-here')
  return api
}

test("a chat of the desktop window's own Studio is read through the window and on the shell's disk", async () => {
  const api = await welcomedWindow()
  expect(shellReachOf('studio-here', api)).toMatchObject({ openDocument: true, sameDisk: true })
})

test("a web tab reads its Studio's chats through the window, but its shell is on another machine", async () => {
  const api = await welcomedWindow({ anotherMachine: true })
  expect(shellReachOf('studio-here', api)).toEqual({
    openDocument: true,
    sameDisk: false,
    dragPaths: false,
    revealInFolder: false,
  })
})

test('a chat that names another environment, or none, is reached by neither', async () => {
  const api = await welcomedWindow()
  for (const environmentId of ['studio-elsewhere', null])
    expect(shellReachOf(environmentId, api)).toEqual({
      openDocument: false,
      sameDisk: false,
      dragPaths: false,
      revealInFolder: false,
    })
})

test('before the window is welcomed nothing is reached', () => {
  const api = { platform: 'darwin' }
  vi.stubGlobal('window', { api })
  expect(shellReachOf('studio-here', api)).toMatchObject({ openDocument: false, sameDisk: false })
})

test("the window's transport names its Studio's environment, unnamed: the chat is the window's own", async () => {
  await welcomedWindow()
  const { localConversationTransport } = await import('./conversationTransport')
  const environment = localConversationTransport.environment
  expect(environment).toEqual({ id: 'studio-here', label: null, route: null })
  expect(localConversationTransport.environment).toBe(environment)
  expect(shellReachOf(environment.id, window.api as object)).toMatchObject({ openDocument: true, sameDisk: true })
})

test('a file a chat names opens on its own machine: as it is here, by the machine’s spelling over there, never a paired desktop’s', () => {
  const config = '/home/dev/.codex/config.toml'
  // The window's own Studio's chat: the path as it is.
  expect(chatFileToOpen(config, { openDocument: true }, null)).toBe(config)
  // A WSL distribution's chat: the distribution's share, which its own Studio answers.
  expect(chatFileToOpen(config, { openDocument: false }, 'wsl:Ubuntu')).toBe(
    '\\\\wsl.localhost\\Ubuntu\\home\\dev\\.codex\\config.toml',
  )
  // …and a path already spelled for that distribution is left as it is.
  const share = '\\\\wsl.localhost\\Ubuntu\\home\\dev\\.codex\\config.toml'
  expect(chatFileToOpen(share, { openDocument: false }, 'wsl:Ubuntu')).toBe(share)
  // An SSH machine's chat: the machine's path as this computer names it there.
  expect(chatFileToOpen(config, { openDocument: false }, 'ssh:build-box')).toBe(
    'ssh://build-box/home/dev/.codex/config.toml',
  )
  // A paired desktop's chat: that desktop's path as this computer names it there, a Windows desktop's too.
  expect(chatFileToOpen(config, { openDocument: false }, 'tailnet:c1')).toBe('paired://c1/home/dev/.codex/config.toml')
  expect(chatFileToOpen('C:\\code\\app\\a.ts', { openDocument: false }, 'tailnet:c1')).toBe(
    'paired://c1/C:/code/app/a.ts',
  )
  // A machine that a paired desktop carries this window to: named after the pairing and that machine.
  expect(chatFileToOpen(config, { openDocument: false }, 'relay:c1.env-desk-b-00000000000001')).toBe(
    'paired://c1.env-desk-b-00000000000001/home/dev/.codex/config.toml',
  )
  // One this window cannot place: not opened here.
  expect(chatFileToOpen(config, { openDocument: false }, null)).toBeNull()
  // A path the machine did not spell whole is not guessed at.
  expect(chatFileToOpen('.codex/config.toml', { openDocument: false }, 'wsl:Ubuntu')).toBeNull()
})
