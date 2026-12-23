// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { installStudioLoopback } from '../../../../../../tests/studio-chat-loopback'
import { StudioError } from '../../../../../../packages/client-runtime/src/public'
import { ConversationLinkProvider, ConversationMarkdown } from './conversationLinks'
import {
  ConversationTransportProvider,
  localConversationTransport,
  type ConversationTransport,
} from './conversationTransport'

// A file that a reply names, in a chat on another machine: that machine is
// asked whether it is there, and it opens in the file pane by that machine's
// spelling. Each test names its own file: an answer is kept for the window.

const opened = vi.hoisted(() => [] as { path: string; rootPath?: string; lineNumber?: number }[])
vi.mock('../../../utils/openFileSurface', () => ({
  openFileSurface: (input: { path: string }) => opened.push(input),
}))

let root: Root
let host: HTMLDivElement
const inEditor: unknown[] = []

beforeEach(async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const api: Record<string, unknown> = {
    platform: 'darwin',
    clientCapabilities: ['drag-paths', 'reveal-in-folder'],
    listFolderOpenTargets: async () => ['vscode'],
    openFolderInTarget: async (input: unknown) => {
      inEditor.push(input)
      return { ok: true }
    },
  }
  ;(window as unknown as { api: unknown }).api = api
  await installStudioLoopback(window as unknown as { api: Record<string, unknown> }).welcomed()
  opened.length = 0
  inEditor.length = 0
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

function chatOn(id: string | null, route: string, files: ReadonlySet<string> | Error): ConversationTransport {
  return {
    ...localConversationTransport,
    environment: { id, label: 'mac-mini', route },
    services: {
      ...localConversationTransport.services,
      files: {
        ...localConversationTransport.services.files,
        canStat: true,
        readImage: async (path: string) => {
          if (files instanceof Error || !files.has(path)) throw new StudioError('not_found', 'That path is not there.')
          return `data:image/png;base64,${btoa(`${id}:${path}`)}`
        },
        stat: async (path: string) => {
          if (files instanceof Error) throw files
          if (!files.has(path)) throw new StudioError('not_found', 'That path is not there.')
          return { isFile: true, sizeBytes: 1, modifiedAtMs: 1 } as never
        },
      },
    },
  }
}

async function draw(transport: ConversationTransport, text: string, cwd: string) {
  await act(async () =>
    root.render(
      <ConversationTransportProvider value={transport}>
        <ConversationLinkProvider viewKey="view" workspaceId="w" cwd={cwd} workspaceRoot="">
          <ConversationMarkdown text={text} />
        </ConversationLinkProvider>
      </ConversationTransportProvider>,
    ),
  )
  for (let pass = 0; pass < 5; pass += 1) await act(async () => await Promise.resolve())
  return host.querySelector<HTMLButtonElement>('button[aria-label^="Open "]')
}

test('a relative path opens on the paired desktop, in the file pane, at its line', async () => {
  const chat = chatOn('desk', 'tailnet:c1', new Set(['/Users/dev/app/src/far.ts']))
  const link = await draw(chat, 'See `src/far.ts:42`.', '/Users/dev/app')
  expect(link).not.toBeNull()
  await act(async () => link!.click())
  expect(opened).toMatchObject([
    { path: 'paired://c1/Users/dev/app/src/far.ts', rootPath: 'paired://c1/Users/dev/app', lineNumber: 42 },
  ])
})

test('a file on another machine is never handed to an editor or file manager of this computer', async () => {
  const chat = chatOn('desk', 'tailnet:c1', new Set(['/Users/dev/app/page.html']))
  const link = await draw(chat, 'See `./page.html`.', '/Users/dev/app')
  await act(async () => link!.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true })))
  expect(inEditor).toEqual([])
  expect(opened).toHaveLength(1)
  await act(async () => link!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })))
  const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)
  expect(items).toContain('Copy path')
  expect(items).not.toContain('Reveal in Finder')
  expect(items).not.toContain('Open in browser')
})

test('an SSH machine’s and a Windows desktop’s files open by their own spelling', async () => {
  const ssh = await draw(
    chatOn('box', 'ssh:build-box', new Set(['/home/dev/app/src/box.ts'])),
    'See `src/box.ts`.',
    'ssh://build-box/home/dev/app',
  )
  await act(async () => ssh!.click())
  const windows = await draw(
    chatOn('pc', 'tailnet:c2', new Set(['C:\\code\\app\\src\\win.ts'])),
    'See `src/win.ts`.',
    'C:\\code\\app',
  )
  await act(async () => windows!.click())
  expect(opened.map(({ path }) => path)).toEqual([
    'ssh://build-box/home/dev/app/src/box.ts',
    'paired://c2/C:/code/app/src/win.ts',
  ])
})

test('a paired Windows desktop is asked for a file and a picture as it spells them', async () => {
  const chat = chatOn('pc', 'tailnet:c2', new Set(['C:\\code\\README.md', 'C:\\code\\app\\shots\\a.png']))
  expect(await draw(chat, 'See `../README.md`.', 'C:\\code\\app')).not.toBeNull()
  await draw(chat, '![the result](shots/a.png)', 'C:\\code\\app')
  expect(host.querySelector('img')).not.toBeNull()
})

test('what one machine answered about a path is not another machine’s answer', async () => {
  const text = 'See `src/both.ts`.'
  expect(await draw(chatOn('one', 'tailnet:c1', new Set()), text, '/Users/dev/app')).toBeNull()
  const there = chatOn('two', 'tailnet:c2', new Set(['/Users/dev/app/src/both.ts']))
  expect(await draw(there, text, '/Users/dev/app')).not.toBeNull()
})

test('an ask lost with the connection is asked again, not kept as a missing file', async () => {
  const text = 'See `src/lost.ts`.'
  expect(await draw(chatOn('desk', 'tailnet:c1', new Error('Lost')), text, '/Users/dev/app')).toBeNull()
  const back = chatOn('desk', 'tailnet:c1', new Set(['/Users/dev/app/src/lost.ts']))
  expect(await draw(back, text, '/Users/dev/app')).not.toBeNull()
})

test('a file on a machine that a paired desktop reaches opens through that desktop', async () => {
  const chat = chatOn('far', 'relay:c1.env-desk-b-00000000000001', new Set(['/home/dev/app/src/relay.ts']))
  const link = await draw(chat, 'See `src/relay.ts`.', '/home/dev/app')
  expect(link).not.toBeNull()
  await act(async () => link!.click())
  expect(opened).toMatchObject([{ path: 'paired://c1.env-desk-b-00000000000001/home/dev/app/src/relay.ts' }])
})

test('a machine whose files this window has no way to open keeps its paths as text', async () => {
  const chat = chatOn('far', 'unknown:c1', new Set(['/Users/dev/app/src/nowhere.ts']))
  expect(await draw(chat, 'See `src/nowhere.ts`.', '/Users/dev/app')).toBeNull()
  expect(host.textContent).toContain('src/nowhere.ts')
})

test('a picture that a reply names is read from the chat’s own machine and opens in the file pane', async () => {
  const src = (id: string) => `data:image/png;base64,${btoa(`${id}:/Users/dev/app/shot.png`)}`
  const files = new Set(['/Users/dev/app/shot.png'])
  const picture = await draw(chatOn('desk', 'tailnet:c1', files), '![the result](shot.png)', '/Users/dev/app')
  expect(host.querySelector('img')?.getAttribute('src')).toBe(src('desk'))
  await act(async () => picture!.click())
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Open in a tab"]')!.click())
  expect(opened).toMatchObject([{ path: 'paired://c1/Users/dev/app/shot.png' }])
  // The same path, size and time on another machine is another picture.
  await draw(chatOn('other', 'tailnet:c2', files), '![the result](shot.png)', '/Users/dev/app')
  expect(host.querySelector('img')?.getAttribute('src')).toBe(src('other'))
})

test('a picture in the home folder is read from the home folder of the chat’s machine', async () => {
  await draw(
    chatOn('desk', 'tailnet:c1', new Set(['~/Desktop/shot.png'])),
    '![shot](~/Desktop/shot.png)',
    '/Users/dev/app',
  )
  expect(host.querySelector('img')).not.toBeNull()
})

test('a picture that is not on the chat’s machine says so where it would have been', async () => {
  await draw(chatOn('desk', 'tailnet:c1', new Set()), '![the result](gone.png)', '/Users/dev/app')
  expect(host.querySelector('img')).toBeNull()
  expect(host.textContent).toContain('the image is no longer available')
})

test('a video is read from the chat’s machine once the person plays it, and says why it cannot', async () => {
  const revoked = vi.fn()
  const blobs: Blob[] = []
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: (blob: Blob) => `blob:${blobs.push(blob)}`, revokeObjectURL: revoked }),
  )
  const files = new Set(['/Users/dev/app/demo.mp4'])
  const chat = chatOn('desk', 'tailnet:c1', files)
  const reads: unknown[][] = []
  chat.services.files.readImage = async (...asked) => {
    reads.push(asked)
    if (!files.has(asked[0])) throw new StudioError('too_large', 'This file is 21.0 MiB.')
    return `data:video/mp4;base64,${btoa('video')}`
  }
  const play = () => host.querySelector<HTMLButtonElement>('button[aria-label^="Play "]')
  await draw(chat, '![the demo](demo.mp4)', '/Users/dev/app')
  expect(reads).toEqual([])
  await act(async () => play()!.click())
  expect(reads).toEqual([['/Users/dev/app/demo.mp4', 'play']])
  expect(host.querySelector('video')?.getAttribute('src')).toBe('blob:1')
  expect(blobs[0].type).toBe('video/mp4')
  await draw(chat, '![](long.mov)', '/Users/dev/app')
  expect(revoked).toHaveBeenCalledWith('blob:1')
  await act(async () => play()!.click())
  expect(host.textContent).toContain('This file is 21.0 MiB.')
  // One on the web is not played.
  await draw(chat, '![clip](https://example.com/clip.mp4)', '/Users/dev/app')
  expect(play()).toBeNull()
  expect(host.querySelector('video')).toBeNull()
})
