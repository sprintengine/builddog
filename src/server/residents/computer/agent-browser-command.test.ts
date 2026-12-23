import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { MCP_CHANNEL_TOKEN_ENV } from '../../../shared/studio-env'
import { installAgentBrowserCommand, type AgentBrowserCommand } from './agent-browser-command'

// The script that an agent runs in place of `agent-browser`, in front of a
// stand-in that prints what it was given.

let folder: string
let command: AgentBrowserCommand

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'agent-browser-'))
  const real = join(folder, 'real')
  await writeFile(
    real,
    `#!${process.execPath}
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('AGENT_BROWSER_')))
console.log(JSON.stringify({ args: process.argv.slice(2), env }))
`,
  )
  await chmod(real, 0o755)
  command = await installAgentBrowserCommand({
    folder: join(folder, 'bin'),
    command: real,
    gate: {
      residentOf: (token) => (token === 'token of a' ? 'a' : null),
      begin: async (resident) => ({ ok: true, env: { AGENT_BROWSER_SESSION: resident } }),
      end: () => undefined,
    },
  })
})
afterAll(async () => {
  await command.dispose()
  await rm(folder, { recursive: true, force: true })
})

const run = (args: string[], env: Record<string, string> = {}) =>
  new Promise<{ failed: boolean; said: string }>((resolve) => {
    execFile(
      join(folder, 'bin', 'agent-browser'),
      args,
      { env: { PATH: process.env.PATH, [MCP_CHANNEL_TOKEN_ENV]: 'token of a', ...env } },
      (error, stdout, stderr) => resolve({ failed: error !== null, said: stdout || stderr }),
    )
  })
const passed = async (...args: string[]) => (JSON.parse((await run(args)).said) as { args: string[] }).args

test('flags that choose another session, browser or profile are dropped wherever they stand', async () => {
  const open = ['open', 'https://example.com']
  assert.deepEqual(await passed('--session', 'task-1', ...open), open)
  assert.deepEqual(await passed(...open, '--session', 'task-1'), open)
  assert.deepEqual(await passed('--session=task-1', ...open), open)
  assert.deepEqual(await passed('--cdp', '9222', '-p', 'ios', '--profile', '/tmp/x', ...open), open)
  assert.deepEqual(await passed('--auto-connect', 'false', ...open, '--no-pin-tab'), open)
  assert.deepEqual(await passed('--json', '--engine', 'firefox', 'snapshot', '-i'), ['--json', 'snapshot', '-i'])
})

test('the same words are kept where they are text', async () => {
  for (const args of [
    ['type', '#field', 'use --session here'],
    ['fill', '#field', '--session=foo bar'],
    ['fill', '#field', '--cdp 9222'],
    ['fill', '#field', '--', '--session', 'foo'],
  ])
    assert.deepEqual(await passed(...args), args)
})

test('variables that choose another browser are dropped, and the server’s own are set', async () => {
  const { said } = await run(['snapshot'], {
    AGENT_BROWSER_SESSION: 'task-1',
    AGENT_BROWSER_PROFILE: '/tmp/x',
    AGENT_BROWSER_AUTO_CONNECT: '1',
  })
  assert.deepEqual((JSON.parse(said) as { env: object }).env, { AGENT_BROWSER_SESSION: 'a' })
})

test('connecting to another browser is refused', async () => {
  const { failed, said } = await run(['--session', 'task-1', 'connect', '9222'])
  assert.ok(failed)
  assert.match(said, /already connected/u)
})
