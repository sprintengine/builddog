// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import type { CliInstallResult } from '../../../../shared/electron-api'
import { CliUpdatePanel, type CliUpdateRun } from './CliUpdatePanel'

// A CLI's update inside its Settings row: what will run, the one line it is
// printing, and how it ended, said once.

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const result = (over: Partial<CliInstallResult>): CliInstallResult => ({
  ok: false,
  cli: 'codex',
  installed: true,
  version: '0.145.0',
  resolvedPath: '/Users/dev/.local/bin/codex',
  log: '',
  error: null,
  ...over,
})

function render(run: CliUpdateRun | undefined, onUpdate = () => {}) {
  act(() =>
    root.render(
      <CliUpdatePanel
        displayName="Codex"
        latestVersion="0.161.0"
        updateCommand={{ kind: 'brew', command: 'brew upgrade --cask codex' }}
        run={run}
        onUpdate={onUpdate}
      />,
    ),
  )
}

test('before it runs: the command to run yourself, with a copy button', () => {
  render(undefined)
  expect(host.textContent).toContain('Or run this yourself:')
  expect(host.querySelector('code')?.textContent).toBe('brew upgrade --cask codex')
  expect(host.querySelector('button[aria-label="Copy the command that updates Codex"]')).toBeTruthy()
})

test('while it runs: one line, the last thing it said, and the log behind Show details', () => {
  render({
    running: true,
    log: '$ brew upgrade --cask codex\n==> Upgrading 1 outdated package:\n==> Downloading codex\n',
    result: null,
    error: null,
  })
  expect(host.textContent).toContain('Updating Codex…')
  expect(host.querySelector('[aria-label="Codex update progress"]')?.textContent).toBe('==> Downloading codex')
  expect(host.querySelector('details')?.hasAttribute('open')).toBe(false)
})

test('a failure is a title, one sentence and Retry, with the log folded', () => {
  let retried = 0
  render(
    {
      running: false,
      log: '$ brew upgrade --cask codex\nError: permission denied\n',
      result: result({ outcome: 'failed', error: 'Update command exited with code 1: Error: permission denied' }),
      error: null,
    },
    () => (retried += 1),
  )
  const alert = host.querySelector('[role="alert"]')!
  expect(alert.textContent).toContain('Codex did not update')
  // What went wrong, in the command's own words: its most telling line.
  expect(alert.textContent).toContain('Homebrew stopped: permission denied.')
  // The log's last line is in the hint once and in the folded details once,
  // not spread over a title, a message, a command and a log.
  expect(alert.querySelectorAll('details')).toHaveLength(1)
  const retry = Array.from(alert.querySelectorAll('button')).find((button) => button.textContent === 'Retry')
  act(() => retry!.click())
  expect(retried).toBe(1)
})

test('a version that did not move says "still out of date", as a warning', () => {
  render({
    running: false,
    log: '$ codex update\n',
    result: result({ outcome: 'unchanged', error: 'Codex is still at 0.145.0 after the update.' }),
    error: null,
  })
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Codex is still out of date')
})

test('an update the app cannot run offers the exact command instead', () => {
  render({
    running: false,
    log: '',
    result: result({
      outcome: 'manual',
      manualCommand: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
      error: 'BuildDog cannot tell how Codex at /Users/dev/.local/bin/codex was installed, so it does not update it.',
    }),
    error: null,
  })
  expect(host.textContent).toContain('Update Codex yourself')
  expect(host.querySelector('code')?.textContent).toBe('curl -fsSL https://chatgpt.com/codex/install.sh | sh')
  expect(Array.from(host.querySelectorAll('button')).some((button) => button.textContent === 'Retry')).toBe(false)
})

test('already up to date is said, quietly', () => {
  render({
    running: false,
    log: '',
    result: result({ ok: true, outcome: 'up_to_date', version: '0.161.0' }),
    error: null,
  })
  expect(host.textContent).toContain('Codex is already up to date (0.161.0).')
})

test('with nothing telling in what it printed, the sentence points at the details', () => {
  render({
    running: false,
    log: '$ codex update\nChecking…\n',
    result: result({ outcome: 'failed', error: 'Update command exited with code 1: Checking…', exitCode: 1 }),
    error: null,
  })
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'The update command stopped with an error. Show details has what it printed.',
  )
})

test('a Studio that sends no exit code still gets the pointer at the details', () => {
  render({
    running: false,
    log: '$ codex update\nChecking…\n',
    result: result({ outcome: 'failed', error: 'Update command exited with code 1: Checking…' }),
    error: null,
  })
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'The update command stopped with an error. Show details has what it printed.',
  )
})

test('a failure that is not an exit code keeps its own words', () => {
  render({
    running: false,
    log: '$ codex update\nChecking…\n',
    result: result({ outcome: 'failed', error: 'spawn codex ENOENT' }),
    error: null,
  })
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('spawn codex ENOENT')
})
