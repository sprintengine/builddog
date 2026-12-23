import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'

import type { SpawnDescriptor } from '../../main/process-run'
import { createAgentInstaller, type AgentInstallerDeps } from './agent-installer'
import type { RegistryBuild } from './agent-registry'

let root = ''
let source = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agent-installer-'))
  source = join(root, 'source')
  mkdirSync(join(source, 'bin'), { recursive: true })
  writeFileSync(join(source, 'bin', 'agent'), 'the program')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const tar = (...args: string[]): Buffer => {
  const archive = join(root, 'made.tgz')
  execFileSync('tar', ['-czf', archive, ...args], { stdio: 'ignore' })
  return readFileSync(archive)
}
const binary = (bytes: Buffer, program = 'bin/agent'): RegistryBuild => ({
  kind: 'binary',
  archive: 'https://example.com/agent',
  sha256: createHash('sha256').update(bytes).digest('hex'),
  program,
  args: [],
  env: {},
})
const installerFor = (bytes: Buffer, more: Partial<AgentInstallerDeps> = {}) =>
  createAgentInstaller({ dataDir: root, fetch: async () => new Response(new Uint8Array(bytes)), ...more })
const left = () => (existsSync(join(root, 'acp-agents')) ? readdirSync(join(root, 'acp-agents')) : [])

test('an archive is unpacked into a folder of its version, with a program that can run', async () => {
  symlinkSync('agent', join(source, 'bin', 'same'))
  linkSync(join(source, 'bin', 'agent'), join(source, 'bin', 'twin'))
  const bytes = tar('-C', source, '.')
  const installer = installerFor(bytes)
  const staged = await installer.stage(binary(bytes))
  const program = await installer.place(staged, 'one', '1.0.0')
  await installer.discard(staged)
  assert.equal(program, join(root, 'acp-agents', 'one', '1.0.0', 'bin/agent'))
  assert.equal(readFileSync(program, 'utf8'), 'the program')
  if (process.platform !== 'win32') assert.equal(statSync(program).mode & 0o111, 0o111)
  assert.deepEqual(left(), ['one'])
})

test('a download that is not an archive is the program itself', async () => {
  const bytes = Buffer.from('MZ a program')
  const installer = installerFor(bytes)
  const staged = await installer.stage(binary(bytes, 'agent'))
  assert.equal(readFileSync(join(staged.folder, 'files', 'agent'), 'utf8'), 'MZ a program')
})

test('nothing is installed from a download with another hash, a path or a link out of its folder, or no program', async () => {
  const good = tar('-C', source, '.')
  await assert.rejects(installerFor(Buffer.from('changed')).stage(binary(good)), /SHA-256 is different/)
  await assert.rejects(installerFor(good).stage(binary(good, 'bin/other')), /no program at bin\/other/)

  // `-P` keeps the `..` that tar would take off as it packs.
  const outside = tar('-P', '-C', join(source, 'bin'), '../bin/agent')
  await assert.rejects(installerFor(outside).stage(binary(outside)), /leads out of its own folder/)

  for (const target of ['../../../../..', '/etc/hosts', 'nowhere']) {
    rmSync(join(source, 'link'), { force: true })
    symlinkSync(target, join(source, 'link'))
    const linked = tar('-C', source, '.')
    await assert.rejects(installerFor(linked).stage(binary(linked)), /leads out of its own folder/, target)
  }
  assert.deepEqual(left(), [])
})

test('an npm package is installed at its exact version without its scripts, and starts from the file that it names', async () => {
  let ran: SpawnDescriptor | undefined
  // What npm 10 leaves for a package with an install script when it runs none: no link in `.bin`.
  const installer = installerFor(Buffer.alloc(0), {
    run: async (descriptor) => {
      ran = descriptor
      const folder = join(descriptor.args[descriptor.args.indexOf('--prefix') + 1]!, 'node_modules', '@example/agent')
      mkdirSync(join(folder, 'bin'), { recursive: true })
      writeFileSync(join(folder, 'package.json'), JSON.stringify({ bin: { helper: 'h.js', agent: './bin/agent.js' } }))
      writeFileSync(join(folder, 'bin', 'agent.js'), '#!/usr/bin/env node')
      return { code: 0, stdout: '', stderr: '', timedOut: false }
    },
  })
  const npm: RegistryBuild = { kind: 'npm', name: '@example/agent', version: '1.2.3', args: [], env: {} }
  const staged = await installer.stage(npm)
  assert.ok(ran?.args.includes('--ignore-scripts'))
  assert.equal(ran?.args.at(-1), '@example/agent@1.2.3')
  if (process.platform !== 'win32') assert.equal(staged.program, 'node_modules/@example/agent/bin/agent.js')
  assert.ok(existsSync(join(staged.folder, 'files', staged.program)))

  const failing = installerFor(Buffer.alloc(0), {
    run: async () => ({ code: 1, stdout: '', stderr: 'npm error 404', timedOut: false }),
  })
  await assert.rejects(failing.stage(npm), /npm error 404/)
})

test('a sweep deletes what no agent uses, and nothing that is being put together or may be running', async () => {
  const bytes = Buffer.from('a program')
  const installer = installerFor(bytes)
  for (const path of ['.new-old/x', 'gone/1/x', 'idle/1/x', 'idle/2/x', 'busy/1/x', 'busy/2/x']) {
    mkdirSync(dirname(join(root, 'acp-agents', path)), { recursive: true })
    writeFileSync(join(root, 'acp-agents', path), '')
  }
  const staged = await installer.stage(binary(bytes, 'agent'))
  await installer.sweep(
    new Map([
      ['idle', { version: '2', running: false }],
      ['busy', { version: '2', running: true }],
    ]),
  )
  assert.ok(existsSync(join(staged.folder, 'files', 'agent')))
  await installer.discard(staged)
  assert.deepEqual(left().sort(), ['busy', 'idle'])
  assert.deepEqual(readdirSync(join(root, 'acp-agents', 'idle')), ['2'])
  assert.deepEqual(readdirSync(join(root, 'acp-agents', 'busy')).sort(), ['1', '2'])
})
