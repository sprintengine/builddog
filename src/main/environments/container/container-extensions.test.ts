import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'vitest'

import type { StudioModuleSummary } from '../../../../packages/studio-protocol/src/modules'
import type { ThirdPartyModuleView } from '../../../../packages/studio-protocol/src/extensions-types'
import { unpackExtensionArchive } from '../../modules/extension-archive'
import { carriedExtensions, ContainerExtensions, planCarry, type CarriedExtension } from './container-extensions'
import type { HostProcess, HostRunner } from './docker-host'
import { shellDocker } from './docker-driver'

// A chat's container is given the desktop's extensions: those installed there,
// switched on and approved (or needing no approval), and never a development
// folder. The container's own server installs the files, and the desktop
// approves each there only when the fingerprint that the container worked out
// is the one that the person approved on the desktop.

type ViewOptions = {
  approval?: ThirdPartyModuleView['approval']
  version?: string
  development?: boolean
  killed?: boolean
  signature?: ThirdPartyModuleView['signature']
}

function view(key: string, options: ViewOptions = {}): ThirdPartyModuleView {
  const id = key.slice(key.indexOf('.') + 1)
  return {
    manifest: { id: key },
    extension: { id, version: options.version ?? '1.0.0' },
    approval: options.approval ?? { state: 'approved', fingerprint: `sha256-${id}` },
    signature: options.signature ?? 'unsigned',
    launch: { status: 'runs_worker', hasMainEntry: true, expectedToLoad: true },
    ...(options.development ? { development: { folder: `/Users/dev/${id}`, overrides: false } } : {}),
    ...(options.killed ? { killed: { reason: 'unsafe' } } : {}),
  } as unknown as ThirdPartyModuleView
}

const on = (id: string, enabled = true) => ({ id, enabled }) as StudioModuleSummary

test('what a container is given: installed, switched on and approved on the desktop, and nothing else', () => {
  const installed = [
    view('local.tasks'),
    view('local.skills', { approval: { state: 'not-needed' } }),
    view('local.off'),
    view('local.waiting', { approval: { state: 'pending', fingerprint: 'sha256-new' } }),
    view('local.draft', { development: true }),
    view('local.killed', { killed: true }),
    view('local.broken', { signature: 'invalid' }),
    view('local.sprintengine-tools'),
    view('acme.notes'),
  ]
  const carried = carriedExtensions(installed, [on('local.off', false), on('local.tasks')])
  assert.deepEqual(carried, [
    { desktopKey: 'local.skills', key: 'local.skills', version: '1.0.0', fingerprint: null },
    { desktopKey: 'local.tasks', key: 'local.tasks', version: '1.0.0', fingerprint: 'sha256-tasks' },
    // One from a catalogue goes in as a folder install, under `local`.
    { desktopKey: 'acme.notes', key: 'local.notes', version: '1.0.0', fingerprint: 'sha256-notes' },
  ])
  // Two that share an id: the folder install keeps its key.
  assert.deepEqual(
    carriedExtensions(
      [view('acme.notes', { approval: { state: 'approved', fingerprint: 'sha256-acme' } }), view('local.notes')],
      [],
    ).map((each) => each.desktopKey),
    ['local.notes'],
  )
})

test('what is done in a container: copy what differs, approve what waits as approved, switch off what the desktop switched off, remove what it uninstalled', () => {
  const carried: CarriedExtension[] = [
    { desktopKey: 'local.same', key: 'local.same', version: '1.0.0', fingerprint: 'sha256-same' },
    { desktopKey: 'local.waits', key: 'local.waits', version: '1.0.0', fingerprint: 'sha256-waits' },
    { desktopKey: 'local.edited', key: 'local.edited', version: '1.0.0', fingerprint: 'sha256-edited' },
    { desktopKey: 'local.new', key: 'local.new', version: '1.0.0', fingerprint: 'sha256-new' },
    { desktopKey: 'local.words', key: 'local.words', version: '1.0.0', fingerprint: null },
    { desktopKey: 'local.newer', key: 'local.newer', version: '2.0.0', fingerprint: null },
  ]
  const plan = planCarry(
    carried,
    [
      view('local.same'),
      view('local.waits', { approval: { state: 'pending', fingerprint: 'sha256-waits' } }),
      // Its files were changed inside the container: it waits there under another fingerprint.
      view('local.edited', { approval: { state: 'pending', fingerprint: 'sha256-changed' } }),
      view('local.words', { approval: { state: 'not-needed' } }),
      view('local.newer', { approval: { state: 'not-needed' } }),
      view('local.gone'),
      view('local.resting'),
      view('local.rested'),
      // A development folder in the container is its own, and is left alone.
      view('local.mine', { development: true }),
      // Installed there by an agent, and never put there by the desktop: left alone with what it stored.
      view('acme.agents-own'),
    ],
    // Switched off or waiting on the desktop: still installed there.
    new Set(['local.resting', 'local.rested']),
    new Map([
      ['local.same', false],
      ['local.rested', false],
    ]),
    new Set([
      'local.same',
      'local.waits',
      'local.edited',
      'local.words',
      'local.gone',
      'local.resting',
      'local.rested',
    ]),
  )
  assert.deepEqual(
    plan.copy.map((each) => each.key),
    ['local.edited', 'local.new', 'local.newer'],
  )
  assert.deepEqual(plan.approve, [{ key: 'local.waits', fingerprint: 'sha256-waits' }])
  // Switched on again on the desktop, so switched on again there.
  assert.deepEqual(plan.switchOn, ['local.same'])
  // Switched off, which keeps what it stored in the chat; one that is off there already is left.
  assert.deepEqual(plan.switchOff, ['local.resting'])
  assert.deepEqual(plan.uninstall, ['local.gone'])
})

/** A host that answers each script with `answer(script)`, keeping each script and what it was sent. */
function host(answer: (script: string) => string) {
  const runs: Array<{ script: string; input: Buffer }> = []
  const runner: HostRunner = (script) => {
    const child = new EventEmitter() as HostProcess
    const stdin = new PassThrough()
    const chunks: Buffer[] = []
    stdin.on('data', (chunk: Buffer) => chunks.push(chunk))
    stdin.on('end', () => {
      runs.push({ script, input: Buffer.concat(chunks) })
      stdout.end(answer(script))
      stderr.end()
      setImmediate(() => child.emit('close', 0))
    })
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    Object.assign(child, { stdin, stdout, stderr, kill: () => true })
    return child
  }
  return { runner, runs }
}

function setup(
  inContainer: (installed: string) => ThirdPartyModuleView,
  options: { upload?: boolean; there?: ThirdPartyModuleView[]; carriedBefore?: string[] } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'carry-'))
  mkdirSync(join(root, 'local.tasks', 'dist'), { recursive: true })
  writeFileSync(join(root, 'local.tasks', 'extension.json'), '{}')
  writeFileSync(join(root, 'local.tasks', 'dist', 'main.cjs'), 'exports.activate = () => {}\n')
  const calls: Array<[string, Record<string, unknown>]> = []
  const logged: string[] = []
  const remembered: string[][] = []
  const { runner, runs } = host((script) =>
    script.includes('mktemp') ? '@@CARRY_READY\n@@carried /tmp/builddog-extensions.Ab12Cd\n' : '',
  )
  const desktop = {
    request: async (method: string) =>
      method === 'extension.installed' ? { machine: 'mac-mini', modules: [view('local.tasks')] } : { modules: [] },
  }
  const appended: Buffer[] = []
  const container = {
    // A server since `extension-upload` takes the files over this connection; an older one does not.
    supports: (capability: string) => capability === 'extension-upload' && options.upload !== false,
    request: async (method: string, params: Record<string, unknown>) => {
      calls.push([method, params])
      if (method === 'extension.installed')
        return { machine: 'container', modules: options.there ?? [view('local.old')] }
      if (method === 'extension.list') return { modules: [] }
      if (method === 'uploads.begin') return { uploadId: 'u1', chunkBytes: 512 * 1024 }
      if (method === 'uploads.append') {
        appended.push(Buffer.from(params.dataBase64 as string, 'base64'))
        return { received: 0 }
      }
      if (method === 'extension.install')
        return { ok: true, moduleId: 'local.tasks', approval: inContainer('local.tasks').approval, strippedLinks: [] }
      return { ok: true }
    },
  }
  const extensions = new ContainerExtensions({
    desktop: () => desktop as never,
    moduleRoot: () => root,
    machines: {
      get: () => ({
        container: {
          host: { kind: 'local' },
          name: 'sprintengine-0123456789abcdef',
          context: null,
          // Put there by the desktop at an earlier start.
          carriedExtensions: options.carriedBefore ?? ['local.old'],
        },
      }),
      docker: () => shellDocker(runner),
      updateContainer: (_id, patch) => remembered.push(patch.carriedExtensions),
      ownerClient: async () => ({ ok: true, client: container as never }),
    },
    log: (message) => logged.push(message),
  })
  return { extensions, calls, runs, logged, remembered, appended }
}

test("the desktop's files go to the container's server over its own connection, are installed there, and approved as they were approved here", async () => {
  const { extensions, calls, runs, appended } = setup(() =>
    view('local.tasks', { approval: { state: 'pending', fingerprint: 'sha256-tasks' } }),
  )
  await extensions.carry('0123456789abcdef')
  const methods = calls.map(([method, params]) => [method, params.moduleId ?? params.path ?? params.uploadId ?? null])
  assert.deepEqual(methods, [
    ['extension.installed', null],
    ['extension.list', null],
    ['extension.uninstall', 'local.old'],
    ['uploads.begin', null],
    ['uploads.append', 'u1'],
    ['extension.install', 'u1'],
    ['extension.approve', 'local.tasks'],
  ])
  assert.equal(calls[3]![1].purpose, 'extension')
  assert.equal(calls.at(-1)?.[1].fingerprint, 'sha256-tasks')
  // Nothing went through Docker's channel.
  assert.deepEqual(runs, [])
  // Its folder went as an archive with extension.json at its root.
  const into = mkdtempSync(join(tmpdir(), 'carried-'))
  const unpacked = await unpackExtensionArchive(Buffer.concat(appended), into)
  assert.equal(unpacked.ok, true, JSON.stringify(unpacked))
  assert.equal(readFileSync(join(into, 'extension.json'), 'utf8'), '{}')
  assert.equal(readFileSync(join(into, 'dist', 'main.cjs'), 'utf8'), 'exports.activate = () => {}\n')
})

test('a container whose server predates sending over the connection is given the files through docker exec, for that server only', async () => {
  const { extensions, calls, runs } = setup(
    () => view('local.tasks', { approval: { state: 'pending', fingerprint: 'sha256-tasks' } }),
    { upload: false },
  )
  await extensions.carry('0123456789abcdef')
  const methods = calls.map(([method, params]) => [method, params.moduleId ?? params.path ?? null])
  assert.deepEqual(methods, [
    ['extension.installed', null],
    ['extension.list', null],
    ['extension.uninstall', 'local.old'],
    ['extension.install', '/tmp/builddog-extensions.Ab12Cd/local.tasks'],
    ['extension.approve', 'local.tasks'],
  ])
  // Its files went in as a tar under its key, and the folder they were unpacked into was removed after.
  const tar = runs[0]!.input.toString('latin1')
  assert.match(tar, /local\.tasks\/extension\.json/u)
  assert.match(tar, /local\.tasks\/dist\/main\.cjs/u)
  assert.match(runs[1]!.script, /rm -rf -- '\/tmp\/builddog-extensions\.Ab12Cd'/u)
})

test('a container that already holds what the desktop carries, as a start after a rest finds it, is sent nothing', async () => {
  const { extensions, calls, runs, remembered } = setup(() => view('local.tasks'), {
    there: [view('local.tasks')],
    carriedBefore: ['local.tasks'],
  })
  await extensions.carry('0123456789abcdef')
  // Only the two reads that compare: no upload, no install, no approval, and nothing through Docker.
  assert.deepEqual(
    calls.map(([method]) => method),
    ['extension.installed', 'extension.list'],
  )
  assert.deepEqual(runs, [])
  assert.deepEqual(remembered, [])
})

test('files that the container sees otherwise than the desktop are left waiting there, never approved', async () => {
  const { extensions, calls, logged } = setup(() =>
    view('local.tasks', { approval: { state: 'pending', fingerprint: 'sha256-other' } }),
  )
  await extensions.carry('0123456789abcdef')
  assert.equal(
    calls.some(([method]) => method === 'extension.approve'),
    false,
  )
  assert.ok(logged.some((line) => /waits for approval/u.test(line)))
})

test("a desktop whose server is not connected carries nothing, and the container's chat is not held up", async () => {
  const logged: string[] = []
  const extensions = new ContainerExtensions({
    desktop: () => null,
    moduleRoot: () => '/Users/dev/.builddog/extensions',
    machines: {
      get: () => ({ container: { host: { kind: 'local' }, name: 'sprintengine-0123456789abcdef' } }),
      docker: () => {
        throw new Error('not reached')
      },
      updateContainer: () => undefined,
      ownerClient: async () => {
        throw new Error('not reached')
      },
    },
    log: (message) => logged.push(message),
  })
  await extensions.carry('0123456789abcdef')
  assert.match(logged[0] ?? '', /not connected/u)
})
