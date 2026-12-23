import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'

import type { CustomAgent } from '../shared/custom-agents'
import { withoutValues } from './providers/acp-failures'
import { readOfferedSignIn } from './providers/custom-agent-profile'
import { customSignInCommandLine } from './sign-in-command-line'

// The lines are run in a real shell, with programs in folders whose names have
// a space, as the data folder's has on a Mac.

let root = ''
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), 'sign in '))))
afterEach(() => rmSync(root, { recursive: true, force: true }))

const program = (path: string, text: string): string => {
  const full = join(root, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, text)
  chmodSync(full, 0o755)
  return full
}
const agentAt = (command: string, more: Partial<CustomAgent> = {}): CustomAgent => ({
  id: 'acp-tiny',
  name: 'Tiny',
  command,
  args: ['--data', 'two words'],
  envNames: [],
  source: { kind: 'registry', agentId: 'tiny', version: '1.0.0', env: { TINY_SWITCH: 'on' } },
  ...more,
})
/** Runs a line where the PATH has the shell's own folder and no Node. */
const run = (line: string): string => {
  mkdirSync(join(root, 'bin'), { recursive: true })
  symlinkSync('/usr/bin/env', join(root, 'bin', 'env'))
  return execFileSync('/bin/sh', ['-c', line], { env: { PATH: join(root, 'bin') }, encoding: 'utf8', stdio: 'pipe' })
}

const method = {
  id: 'login',
  name: 'Log in',
  description: 'Log in to Tiny',
  type: 'terminal',
  args: ['auth', 'it is'],
  env: { TINY_LOGIN: 'a b', TINY_TOKEN: 'sesame-1234' },
}

test.skipIf(process.platform === 'win32')(
  'the command in a sign-in hint runs as it is printed, without a saved value',
  () => {
    const command = program('tiny', '#!/bin/sh\necho "$TINY_SWITCH|$TINY_LOGIN|$TINY_TOKEN|$1|$2|$3|$4"\n')
    const agent = agentAt(command, { envNames: ['TINY_TOKEN'] })
    const hint = readOfferedSignIn(agent, [method], (text) => withoutValues(text, ['sesame-1234']))!.hint
    expect(hint).not.toContain('sesame')
    const line = /run (.*) in a terminal\.$/u.exec(hint)![1]!
    expect(run(line)).toBe('on|a b||--data|two words|auth|it is\n')
  },
)

test.skipIf(process.platform === 'win32')(
  'an npm agent signs in on a computer without Node, with BuildDog’s own for that command alone',
  () => {
    const node = dirname(program('runtime bin/node', `#!/bin/sh\nexec '${process.execPath}' "$@"\n`))
    const command = program(
      'acp-agents/tiny/1.0.0/node_modules/tiny/cli.js',
      '#!/usr/bin/env node\nconsole.log(process.argv.slice(2).join("|"), process.env.TINY_SWITCH)\n',
    )
    const line = customSignInCommandLine(
      agentAt(command),
      { program: command, args: ['auth'], env: {} },
      process.platform,
      () => node,
    )
    expect(run(`${line}; case "$PATH" in *runtime*) echo leaked;; esac`)).toBe('--data|two words|auth on\n')
    const hint = readOfferedSignIn(
      agentAt(command),
      [{ ...method, args: ['auth'], env: {} }],
      (text) => text,
      undefined,
      () => node,
    )
    expect(hint?.hint).toContain(line)

    // A binary has no use for Node, and neither has a command that the person typed.
    for (const other of [
      agentAt('/data/acp-agents/goose/1.0.0/goose'),
      agentAt(command, { source: { kind: 'local' } }),
    ])
      expect(
        customSignInCommandLine(other, { program: other.command, args: [], env: {} }, 'darwin', () => node),
      ).not.toContain('PATH')
  },
)

test('in PowerShell the folder is quoted, and the PATH is put back after the sign-in', () => {
  const command = "C:\\Users\\O'Brien\\acp-agents\\tiny\\1.0.0\\agent.cmd"
  expect(
    customSignInCommandLine(
      agentAt(command),
      { program: command, args: ['auth'], env: {} },
      'win32',
      () => "C:\\Users\\O'Brien\\runtime-bin",
    ),
  ).toBe(
    "$path = $env:Path; try { $env:Path += ';C:\\Users\\O''Brien\\runtime-bin'; $env:TINY_SWITCH = 'on'; " +
      "& 'C:\\Users\\O''Brien\\acp-agents\\tiny\\1.0.0\\agent.cmd' --data 'two words' auth } finally { $env:Path = $path }",
  )
})
