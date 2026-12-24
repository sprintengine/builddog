// @vitest-environment jsdom
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, test } from 'vitest'

import { installStudioLoopback } from '../../../../../tests/studio-chat-loopback'

// What the keyboard does to the Files tree: Escape leaves a rename without
// renaming, and the arrows that walk in and out of a folder carry the whole
// selection, which is what Delete acts on.

const ROOT = '/Users/dev/app'
const DISK: Record<string, { name: string; isDir: boolean }[]> = {
  [ROOT]: [
    { name: 'src', isDir: true },
    { name: 'README.md', isDir: false },
  ],
  [`${ROOT}/src`]: [{ name: 'index.ts', isDir: false }],
}
const renames: string[] = []

;(window as unknown as { api: unknown }).api = new Proxy(
  {
    platform: 'darwin',
    readdir: async (path: string) => DISK[path] ?? [],
    watchPath: async () => async () => {},
    getGitRepoRoot: async () => null,
    checkIgnored: async () => [],
    renamePath: async (path: string, name: string) => {
      renames.push(`${path} -> ${name}`)
      return `${ROOT}/${name}`
    },
  } as Record<string, unknown>,
  {
    get(target, key) {
      if (typeof key !== 'string') return undefined
      if (key in target) return target[key]
      return key.startsWith('on') ? () => () => {} : async () => undefined
    },
  },
)
installStudioLoopback(window as never)

const { FileExplorerTree } = await import('./FileExplorer')
const { normalizePathKey } = await import('../../hooks/useGitStatus')
const { ConfirmDialogProvider } = await import('../ui/ConfirmDialog')

let root: Root
let host: HTMLDivElement

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60))
  })
}

async function render(gitStatus: GitStatusSnapshot | null): Promise<void> {
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <FileExplorerTree
          workspaceId={null}
          rootPath={ROOT}
          persistence="local"
          gitStatus={gitStatus}
          directoryStatus={{}}
          refreshGitStatus={async () => {}}
          onOpenFile={() => {}}
          scrollParentRef={{ current: host }}
        />
      </ConfirmDialogProvider>,
    ),
  )
  await settle()
}

beforeEach(async () => {
  renames.length = 0
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await render(null)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

function row(name: string): HTMLElement {
  const found = Array.from(host.querySelectorAll<HTMLElement>('[data-file-explorer-row="true"]')).find((item) =>
    item.textContent?.includes(name),
  )
  assert.ok(found, `${name} has a row`)
  return found
}

async function press(target: Element | null, key: string): Promise<void> {
  assert.ok(target)
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
  await settle()
}

const tree = () => host.querySelector('[role="tree"]')
const selectedNames = () =>
  Array.from(host.querySelectorAll<HTMLElement>('[data-file-explorer-row="true"][aria-selected="true"]')).map(
    (item) => item.textContent ?? '',
  )

async function menuItems(name: string): Promise<HTMLElement[]> {
  await act(async () => {
    row(name).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }))
  })
  return Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
}

test('Escape leaves a rename without renaming the file', async () => {
  const rename = (await menuItems('README.md')).find((item) => item.textContent?.trim() === 'Rename')
  await act(async () => rename?.click())
  await settle()
  const input = host.querySelector<HTMLInputElement>('input')
  assert.ok(input, 'the row became a field')
  await act(async () => {
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'NOTES.md')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await press(input, 'Escape')

  assert.equal(host.querySelector('input'), null, 'the field is gone')
  assert.deepEqual(renames, [])
})

test('the arrows into and out of a folder move the selection with the cursor', async () => {
  await act(async () => row('src').click())
  await press(tree(), 'ArrowRight')
  await press(tree(), 'ArrowRight')
  assert.deepEqual(selectedNames().length, 1)
  assert.match(selectedNames()[0], /index\.ts/)

  await press(tree(), 'ArrowLeft')
  assert.deepEqual(selectedNames().length, 1)
  assert.match(selectedNames()[0], /src/)
})

test('a file git says is deleted has a plain Delete that is switched off', async () => {
  await render({
    repoRoot: ROOT,
    updatedAt: 1,
    operation: null,
    files: {
      [normalizePathKey(`${ROOT}/gone.ts`)]: {
        path: `${ROOT}/gone.ts`,
        relativePath: 'gone.ts',
        status: 'deleted',
        staged: false,
        unstaged: true,
      },
    },
  } as unknown as GitStatusSnapshot)
  const item = (await menuItems('gone.ts')).find((candidate) => candidate.textContent?.includes('Delete'))
  assert.equal(item?.textContent?.trim(), 'Delete')
  assert.ok(item?.hasAttribute('disabled') || item?.getAttribute('aria-disabled') === 'true')
})
