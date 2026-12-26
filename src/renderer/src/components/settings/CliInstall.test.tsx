// @vitest-environment jsdom
//
// An agent CLI's install as every list draws it: what it is doing and why it
// failed show under the row, with nothing to open.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { CliInstallMethodInfo, CliInstallResult } from '../../../../shared/electron-api'

vi.mock('../../studio/agentSettings', () => import('../../studio/agentSettings.double'))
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

beforeEach(async () => {
  resetAgentSettingsDouble()
  ran.length = 0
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
