// @vitest-environment jsdom
//
// Settings › Git and issues moves a forge's tool on by itself: it installs it,
// signs in through the browser, and keeps an install that a person walked away
// from. The GitHub token says why it was refused, beside the field that keeps it.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const git = vi.hoisted(() => ({
  probe: vi.fn(),
  status: vi.fn(),
  setToken: vi.fn(),
  clear: vi.fn(),
}))
const forge = vi.hoisted(() => ({ install: vi.fn(), start: vi.fn(), wait: vi.fn(), cancel: vi.fn() }))
vi.mock('../../studio/git', () => ({
  gitApi: {
    probeVersionControlProviders: git.probe,
    getGitHubTokenStatus: git.status,
    setGitHubToken: git.setToken,
    clearGitHubToken: git.clear,
  },
}))
vi.mock('../../studio/forgeSetup', () => ({
  installForgeTool: forge.install,
  startForgeSignIn: forge.start,
  waitForForgeSignIn: forge.wait,
  cancelForgeSignIn: forge.cancel,
}))
const managed = vi.hoisted(() => ({ policy: null as unknown }))
vi.mock('../../studio/managedPolicy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../studio/managedPolicy')>()),
  useManagedPolicy: () => (managed.policy ? { policy: managed.policy, organization: 'Acme', supportUrl: null } : null),
}))
vi.mock('../../studio/agentSkills', () => ({ agentSkillsApi: { skillsListSources: async () => ({ ok: false }) } }))

import { ConfirmActionHost } from '../actions/confirmAction'
import { GitHubTokenRow } from './GitHubTokenRow'
import { resetForgeTools } from './useForgeTools'
import { VersionControlSections } from './VersionControlSections'

const missing = (id: string) => ({ id, resolved: false, reason: 'not_installed' })
const openExternal = vi.fn()
let host: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  resetForgeTools()
  ;(window as { api?: unknown }).api = { platform: 'darwin', openExternal }
  git.probe.mockResolvedValue([
    { id: 'git', resolved: true, version: '2.50.0' },
    missing('gh'),
    { id: 'glab', resolved: true, version: '1.50.0', auth: null },
    missing('tea'),
  ])
  forge.cancel.mockResolvedValue(undefined)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  delete (window as { api?: unknown }).api
  vi.clearAllMocks()
})

const show = (node: React.ReactNode) => act(async () => root.render(node))
const button = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (each) => (each.getAttribute('aria-label') ?? each.textContent) === name,
  )!
const press = (name: string) => act(async () => button(name).click())
const type = (selector: string, value: string) =>
  act(async () => {
    const field = document.querySelector<HTMLInputElement>(selector)!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })

test('a missing tool installs from its row, and is still installing when the person comes back', async () => {
  let finish: (result: unknown) => void = () => undefined
  forge.install.mockReturnValue(new Promise((resolve) => (finish = resolve)))
  await show(<VersionControlSections githubToken={null} />)
  await press('Install GitHub’s command-line tool')
  expect(forge.install).toHaveBeenCalledWith('gh')
  await show(null)
  await show(<VersionControlSections githubToken={null} />)
  expect(host.textContent).toContain('carries on if you leave this page')
  await act(async () => finish({ ok: false, reason: 'failed', message: 'Homebrew couldn’t install it.' }))
  expect(host.textContent).toContain('Homebrew couldn’t install it.')
  expect(button('Install GitHub’s command-line tool').textContent).toBe('Try again')
})

test('signing in opens the browser, shows the code, and reads the row again when it is done', async () => {
  let finish: (result: unknown) => void = () => undefined
  forge.start.mockResolvedValue({ ok: true, id: 's1', url: 'https://gitlab.com/device', code: 'AB-12', paste: false })
  forge.wait.mockReturnValue(new Promise((resolve) => (finish = resolve)))
  await show(<VersionControlSections githubToken={null} />)
  await press('Sign in to GitLab')
  expect(openExternal).toHaveBeenCalledWith('https://gitlab.com/device')
  expect(host.textContent).toContain('AB-12')
  git.probe.mockResolvedValue([{ id: 'glab', resolved: true, version: '1.50.0', auth: { login: 'dev' } }])
  await act(async () => finish({ ok: true }))
  expect(host.textContent).toContain('Signed in as dev')
})

test('a check that fails says so once, with Try again, and keeps what an earlier one found', async () => {
  await show(<VersionControlSections githubToken={null} />)
  git.probe.mockRejectedValueOnce(new Error('spawn EACCES'))
  await press('Check again')
  expect(host.querySelectorAll('[role="alert"], [role="status"]').length).toBeGreaterThan(0)
  expect(host.textContent).toContain('Couldn’t check your git tools.')
  expect(host.textContent).toContain('2.50.0')
  await press('Try again')
  expect(host.textContent).not.toContain('Couldn’t check your git tools.')
})

test('a refused token says why, keeps what was typed, and clearing asks first', async () => {
  git.status.mockResolvedValue({ configured: false, source: 'none', encryptionAvailable: true })
  git.setToken.mockRejectedValueOnce(new Error('GitHub doesn’t accept this token.'))
  await show(
    <>
      <GitHubTokenRow />
      <ConfirmActionHost />
    </>,
  )
  await type('#github-token-input', 'ghp_example')
  await press('Save')
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('GitHub doesn’t accept this token.')
  expect(host.querySelector<HTMLInputElement>('#github-token-input')!.value).toBe('ghp_example')

  git.setToken.mockResolvedValue({ configured: true, source: 'settings', encryptionAvailable: true, login: 'dev' })
  await press('Save')
  expect(host.textContent).toContain('Saved, dev')

  git.clear.mockResolvedValue({ configured: false, source: 'none', encryptionAvailable: true })
  await press('Clear')
  expect(git.clear).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('Clear the GitHub token?')
  await act(async () => {
    ;[...document.querySelectorAll('button')]
      .filter((each) => each.textContent === 'Clear')
      .at(-1)!
      .click()
  })
  expect(git.clear).toHaveBeenCalled()
})

test('a token whose state cannot be read keeps its row, with the way to ask again', async () => {
  git.status.mockRejectedValueOnce(new Error('connect ETIMEDOUT'))
  await show(<GitHubTokenRow />)
  expect(host.textContent).toContain('Access token')
  git.status.mockResolvedValue({ configured: true, source: 'settings', encryptionAvailable: true })
  await press('Try again')
  expect(host.textContent).toContain('Saved')
})

test('where the policy lets BuildDog install nothing, a missing tool says so in its row', async () => {
  managed.policy = { version: 1, organization: 'Acme', limits: { installs: { enabled: false } } }
  try {
    await show(<VersionControlSections githubToken={null} />)
    expect(host.textContent).toContain('Acme doesn’t let BuildDog install or update programs on this machine.')
    expect([...document.querySelectorAll('button')].some((each) => each.textContent === 'Install')).toBe(false)
  } finally {
    managed.policy = null
  }
})
