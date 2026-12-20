import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, test } from 'vitest'

import type { VersionControlRepository } from '../../../../../../packages/studio-protocol/src/public'
import type { ProjectSources } from '../../../studio/projectSources'
import { listMakesWay, repositoriesMatching } from './githubRepositories'

// Import from Git lists the repositories that the cloning machine's own GitHub
// sign-in reaches (owner ruling 2026-12-20). Typing narrows them, a row fills
// the field, and a machine that is signed out offers its sign-in instead.

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost',
  pretendToBeVisual: true,
})

let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let CloneStepOfItsOwn: (props: Record<string, unknown>) => React.JSX.Element

const opened: string[] = []

beforeAll(async () => {
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLButtonElement: dom.window.HTMLButtonElement,
    Node: dom.window.Node,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  ;(dom.window as unknown as { api: Record<string, unknown> }).api = {
    platform: 'darwin',
    openExternal: async (url: string) => {
      opened.push(url)
    },
  }
  ;({ act } = await import('react'))
  ;({ createRoot } = await import('react-dom/client'))
  const React = (await import('react')).default
  const { CloneStep, useCloneDraft } = await import('../agentComposer/ProjectSourceMenu')
  CloneStepOfItsOwn = (props) => {
    const draft = useCloneDraft()
    return React.createElement(CloneStep, { draft, ...props } as never)
  }
})

const unmounts: Array<() => void> = []
afterEach(() => {
  while (unmounts.length) unmounts.pop()?.()
  opened.length = 0
})

const repo = (fullName: string): VersionControlRepository => ({
  fullName,
  name: fullName.split('/')[1]!,
  description: null,
  updatedAt: '2026-12-19T10:00:00Z',
  cloneUrl: `https://github.com/${fullName}.git`,
})

const REPOS = [repo('acme/bark'), repo('acme/wingfoil'), repo('acme-labs/multicode')]

function fakeSources(overrides: Partial<ProjectSources> = {}): ProjectSources {
  return {
    clone: async () => ({ ok: false, message: 'unused' }),
    cancelClone: async () => undefined,
    onCloneProgress: () => () => undefined,
    createProject: async () => ({ ok: false, reason: 'failed', message: 'unused' }),
    listOwners: async () => ({ ok: true, login: 'dev', orgs: [] }),
    defaultParent: async () => '/Users/dev/code',
    chooseFolder: null,
    machineName: 'mac-mini',
    githubAccount: async () => 'signed-in',
    listRepositories: async () => ({ ok: true, repositories: REPOS, more: false, cloneFolder: '/Users/dev/code' }),
    signInToGitHub: async () => ({ ok: false, message: 'unused' }),
    waitForSignIn: async () => ({ ok: true }),
    cancelSignIn: async () => undefined,
    ...overrides,
  }
}

async function mount(sources: ProjectSources): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(
      <CloneStepOfItsOwn
        sources={sources}
        defaultParent="/Users/dev/code"
        onClone={async () => ({ ok: false, message: 'unused' })}
        onOpenExisting={() => undefined}
        onDone={() => undefined}
      />,
    )
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  unmounts.push(() => {
    act(() => root.unmount())
    container.remove()
  })
  return container
}

const field = (root: HTMLElement) => root.querySelector<HTMLInputElement>('[aria-label="Repository URL"]')!
const rows = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('[data-repository]')].map((row) => row.dataset.repository)
const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
const key = (input: HTMLInputElement, name: string) =>
  act(() => {
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
  })

test('a search keeps the repositories whose owner/name holds it, and a URL or a picked one makes the list give way', () => {
  assert.deepEqual(
    repositoriesMatching(REPOS, 'ACME/'),
    [REPOS[0], REPOS[1]],
    'case does not matter, and the owner counts',
  )
  assert.deepEqual(repositoriesMatching(REPOS, '  '), REPOS)
  assert.equal(listMakesWay('https://gitlab.acme.dev/a/b', REPOS, false), true)
  assert.equal(listMakesWay('git@github.com:acme/bark.git', REPOS, false), true)
  assert.equal(listMakesWay('https://github.com/acme/bark.git', REPOS, false), true)
  assert.equal(listMakesWay('github.com/vercel/next.js', REPOS, false), true, 'a host without its scheme is a URL')
  assert.equal(
    listMakesWay('git clone https://github.com/vercel/next.js.git', REPOS, false),
    true,
    'a pasted clone command is a URL',
  )
  assert.equal(listMakesWay('acme/ba', REPOS, true), false, 'half a name of theirs is still a search')
  assert.equal(listMakesWay('vercel/next.js', REPOS, false), false, 'while pages are still to be read, a name searches')
  assert.equal(listMakesWay('vercel/next.js', REPOS, true), true, 'none of theirs can match: someone else’s to clone')
  assert.equal(listMakesWay('labs', REPOS, true), false, 'a word is no repository')
})

test('the field says only what it takes, the list stands under it, and typing narrows it', async () => {
  const root = await mount(fakeSources())
  assert.equal(field(root).placeholder, 'Paste a repository URL')
  assert.deepEqual(rows(root), ['acme/bark', 'acme/wingfoil', 'acme-labs/multicode'])
  assert.equal(root.querySelector('input[id$="-branch"]'), null, 'the rest of the form waits for a repository')
  await type(field(root), 'labs')
  assert.deepEqual(rows(root), ['acme-labs/multicode'])
})

test('Down and Enter pick a row: its clone URL fills the field, and the rest of the form takes the list’s place', async () => {
  const root = await mount(fakeSources())
  await key(field(root), 'ArrowDown')
  await key(field(root), 'Enter')
  assert.equal(field(root).value, 'https://github.com/acme/wingfoil.git')
  assert.deepEqual(rows(root), [], 'the list made way')
  assert.equal(root.querySelector<HTMLInputElement>('input[id$="-folder"]')!.value, 'wingfoil')
  assert.doesNotMatch(root.textContent ?? '', /GitHub\s*github\.com/u, 'nothing under the field restates it')
})

test('a machine signed out offers its own sign-in, opens the page here and says the code to type', async () => {
  let started = 0
  let finish: (value: { ok: true }) => void = () => undefined
  let account: 'signed-out' | 'signed-in' = 'signed-out'
  const root = await mount(
    fakeSources({
      githubAccount: async () => account,
      signInToGitHub: async () => {
        started += 1
        return { ok: true, id: 'sign-1', url: 'https://github.com/login/device', code: 'ABCD-1234', paste: false }
      },
      waitForSignIn: () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    }),
  )
  assert.deepEqual(rows(root), [], 'no list while signed out')
  const link = root.querySelector<HTMLButtonElement>('[data-github-sign-in="true"]')!
  assert.equal(link.textContent, 'Sign in to GitHub on mac-mini to see your repositories here.')
  await act(async () => {
    link.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  assert.equal(started, 1)
  assert.deepEqual(opened, ['https://github.com/login/device'])
  assert.match(root.textContent ?? '', /Enter ABCD-1234 on the page that opened\./u)
  account = 'signed-in'
  await act(async () => {
    finish({ ok: true })
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  assert.deepEqual(rows(root), ['acme/bark', 'acme/wingfoil', 'acme-labs/multicode'], 'signed in, it lists them')
})

test('signed in, a pasted clone command or a URL without its scheme still clones', async () => {
  const root = await mount(fakeSources())
  await type(field(root), 'git clone https://github.com/vercel/next.js.git')
  assert.deepEqual(rows(root), [], 'the list made way')
  assert.ok(root.querySelector('input[id$="-branch"]'), 'the rest of the form is there')
  await type(field(root), 'github.com/vercel/next.js')
  assert.ok(root.querySelector('input[id$="-branch"]'))
})

test('a later page that is refused is not asked for again, and what was read stays', async () => {
  const asked: number[] = []
  const root = await mount(
    fakeSources({
      listRepositories: async (page) => {
        asked.push(page)
        return page === 1
          ? { ok: true, repositories: REPOS, more: true, cloneFolder: '/Users/dev/code' }
          : { ok: false, message: 'HTTP 403: rate limited' }
      },
    }),
  )
  await type(field(root), 'nothing-of-theirs')
  for (let round = 0; round < 5; round += 1)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  assert.deepEqual(asked, [1, 2], 'page 2 was asked for once')
  await type(field(root), '')
  assert.equal(rows(root).length, REPOS.length, 'the first page is still listed')
})

test('a machine without GitHub’s tool lists nothing and says nothing; a pasted URL still clones', async () => {
  const root = await mount(fakeSources({ githubAccount: async () => 'absent' }))
  assert.deepEqual(rows(root), [])
  assert.equal(root.querySelector('[data-github-sign-in]'), null)
  await type(field(root), 'https://github.com/acme/bark')
  assert.ok(root.querySelector('input[id$="-branch"]'), 'the rest of the form is there')
})
