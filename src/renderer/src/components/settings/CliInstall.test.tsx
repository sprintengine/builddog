// @vitest-environment jsdom
//
// An agent CLI's install as every list draws it: what it is doing and why it
// failed show under the row, with nothing to open.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { CliInstallMethodInfo, CliInstallResult } from '../../../../shared/electron-api'

vi.mock('../../studio/agentSettings', () => import('../../studio/agentSettings.double'))
const signIns = vi.hoisted(() => ({ known: {} as Record<string, boolean | null> }))
vi.mock('../../studio/agentSetupImport', () => ({ readWindowAgentSignIns: async () => signIns.known }))
const forge = vi.hoisted(() => ({
  startAgentSignIn: vi.fn(),
  waitForForgeSignIn: vi.fn(),
  cancelForgeSignIn: vi.fn(async () => undefined),
  pasteSignInCode: vi.fn(),
}))
vi.mock('../../studio/forgeSetup', () => forge)
const { agentSettingsDouble, resetAgentSettingsDouble } = await import('../../studio/agentSettings.double')
const { CliInstallButton, CliInstallOptions, CliInstallStatus, shortVersion, shownInstall } =
  await import('./CliInstall')
const { cliInstalls } = await import('./cliInstalls')

const method = (id: string, recommended: boolean): CliInstallMethodInfo => ({
  id,
  label: id,
  available: true,
  needs: null,
  recommended,
  commandPreview: `run ${id}`,
  platform: 'darwin',
})

const failure = (extra: Partial<CliInstallResult>): CliInstallResult => ({
  ok: false,
  cli: 'claude-code',
  installed: false,
  version: null,
  resolvedPath: null,
  log: '',
  error: 'Install command exited with code 1.',
  ...extra,
})

let host: HTMLDivElement
let root: Root
let say: (chunk: string) => void
let end: (result: CliInstallResult) => void
const ran: string[] = []

const scrolledTo = vi.fn()

beforeEach(async () => {
  scrolledTo.mockReset()
  HTMLElement.prototype.scrollIntoView = function () {
    scrolledTo(this.textContent)
  }
  // No Studio to welcome this window, so no managed policy either.
  ;(window as { api?: unknown }).api = {}
  resetAgentSettingsDouble()
  ran.length = 0
  signIns.known = {}
  Object.assign(agentSettingsDouble, {
    cliInstallMethods: async () => [method('official', true), method('npm', false)],
    cliInstall: (input: { methodId: string }) => {
      ran.push(input.methodId)
      return new Promise<CliInstallResult>((resolve) => (end = resolve))
    },
    onCliInstallOutput: (_cli: string, onChunk: (chunk: string) => void) => {
      say = onChunk
      return () => undefined
    },
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () =>
    root.render(
      <>
        <CliInstallButton cli="claude-code" name="Claude Code" />
        <CliInstallStatus cli="claude-code" name="Claude Code" />
      </>,
    ),
  )
})

afterEach(async () => {
  cliInstalls.forget('claude-code')
  await act(async () => root.unmount())
  host.remove()
})

const button = (words: string) => [...host.querySelectorAll('button')].find((each) => each.textContent === words)
const press = (words: string) => act(async () => button(words)!.click())

async function fail(extra: Partial<CliInstallResult>) {
  await press('Install')
  await act(async () => end(failure(extra)))
}

test('a running install shows the newest line that it printed, and Cancel in place of Install', async () => {
  await press('Install')
  expect(host.textContent).toContain('Downloading')
  await act(async () => {
    say('$ run official\nFetching 2.1.0\n')
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  expect(host.querySelector('[aria-label="What the Claude Code installer says"]')?.textContent).toBe('Fetching 2.1.0')
  expect(button('Install')).toBeUndefined()
  expect(button('Cancel')).toBeTruthy()
  await act(async () => end(failure({ cancelled: true, error: null })))
  expect(button('Install')).toBeTruthy()
})

test('a failure says why in words, and a network that was down leads with another try', async () => {
  await fail({ problem: 'no_connection', log: 'curl: (6) Could not resolve host: claude.ai\n' })
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('couldn’t reach the download site')
  const offers = [...host.querySelectorAll('button')].map((each) => each.textContent)
  expect(offers.indexOf('Try again')).toBeLessThan(offers.indexOf('Try with npm'))
  expect(host.textContent).toContain('run official')
})

test('a failure comes into view as it happens, and not when a page opens on an old one', async () => {
  await fail({ problem: 'no_connection' })
  expect(scrolledTo).toHaveBeenCalledTimes(1)
  // The whole of it, with the way to try again.
  expect(scrolledTo.mock.calls[0]![0]).toContain('Try again')
  await act(async () => root.render(null))
  await act(async () => root.render(<CliInstallStatus cli="claude-code" name="Claude Code" />))
  expect(host.querySelector('[role="alert"]')).toBeTruthy()
  expect(scrolledTo).toHaveBeenCalledTimes(1)
})

test('an installer that cannot work here leads with the other one, which then runs', async () => {
  await fail({ problem: 'no_permission' })
  const offers = [...host.querySelectorAll('button')].map((each) => each.textContent)
  expect(offers.indexOf('Try with npm')).toBeLessThan(offers.indexOf('Try again'))
  await press('Try with npm')
  expect(ran).toEqual(['official', 'npm'])
  await act(async () => end(failure({ cancelled: true })))
})

test('a reason that was not recognised quotes the installer', async () => {
  await fail({ problem: 'failed', log: 'error: the widget is missing\n' })
  expect(host.textContent).toContain('It said: the widget is missing')
})

test('checking again says that it still cannot find it', async () => {
  await fail({ problem: 'no_permission' })
  await press('Check again')
  expect(host.textContent).toContain('still can’t find it')
})

test('an update that is already running is given as the reason, with the same installer to try again', async () => {
  await fail({ error: 'It is already being updated on this machine.' })
  expect(host.textContent).toContain('already being updated')
  expect(host.textContent).not.toContain('stopped with an error')
  const offers = [...host.querySelectorAll('button')].map((each) => each.textContent)
  expect(offers.indexOf('Try again')).toBeLessThan(offers.findIndex((offer) => offer?.startsWith('Try with')))
})

const showWithSignIn = () =>
  act(async () =>
    root.render(<CliInstallStatus key={Math.random()} cli="claude-code" name="Claude Code" offerSignIn />),
  )
const installed = () => failure({ ok: true, installed: true, version: '2.1.0', error: null })

test('a row that is drawn again still says that the person signed in', async () => {
  await press('Install')
  await act(async () => end(installed()))
  forge.startAgentSignIn.mockResolvedValue({ ok: true, id: 's1', url: 'https://example.com', code: null, paste: false })
  forge.waitForForgeSignIn.mockResolvedValue({ ok: true })
  await showWithSignIn()
  await press('Sign in')
  expect(host.textContent).toContain('signed in to Claude Code')
  await showWithSignIn()
  expect(host.textContent).toContain('signed in to Claude Code')
  expect(button('Sign in')).toBeUndefined()
})

test('an agent that was signed in before it was installed again is not asked to sign in', async () => {
  await press('Install')
  await act(async () => end(installed()))
  signIns.known = { 'claude-code': true }
  await showWithSignIn()
  expect(button('Sign in')).toBeUndefined()
})

test('a code that could not be sent ends the login that waited for it', async () => {
  await press('Install')
  await act(async () => end(installed()))
  forge.startAgentSignIn.mockResolvedValue({ ok: true, id: 's2', url: 'https://example.com', code: null, paste: true })
  forge.waitForForgeSignIn.mockReturnValue(new Promise(() => undefined))
  forge.pasteSignInCode.mockRejectedValue(new Error('connect ETIMEDOUT'))
  await showWithSignIn()
  await press('Sign in')
  const box = host.querySelector('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, 'abc')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(forge.cancelForgeSignIn).toHaveBeenCalledWith('s2')
  expect(button('Try again')).toBeTruthy()
})

test('the options name each installer and show the command of the one that is picked', async () => {
  await act(async () => root.render(<CliInstallOptions cli="codex" name="Codex" binary="codex" />))
  expect(host.textContent).toContain('The official installer (recommended)')
  expect(host.querySelector('code')?.textContent).toBe('run official')
  await act(async () => host.querySelectorAll<HTMLElement>('[role="radio"]')[1]!.click())
  expect(host.querySelector('code')?.textContent).toBe('run npm')
})

test('a failure gives way once the agent is found some other way, unless it does not start', async () => {
  await fail({ problem: 'no_permission' })
  const run = cliInstalls.get('claude-code')
  expect(shownInstall(run, false)).toBe(run)
  expect(shownInstall(run, true)).toBeUndefined()
  const broken = run?.status === 'failed' ? { ...run, why: 'does_not_start' as const } : run
  expect(shownInstall(broken, true)).toBe(broken)
})

test('the version is the number in what the CLI prints', () => {
  expect(shortVersion('2.1.336 (Claude Code)')).toBe('2.1.336')
  expect(shortVersion('codex-cli 0.161.0')).toBe('0.161.0')
  expect(shortVersion('grok 1.0.41 (4220f3b224a6) [stable]')).toBe('1.0.41')
  expect(shortVersion('2026.12.04-3564be9')).toBe('2026.12.04-3564be9')
  expect(shortVersion(' nightly ')).toBe('nightly')
})
