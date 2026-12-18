// The app's `extension.*` tools, as a server composes them: the tools that put
// an extension on the server, or read one there, name the machine that it is
// on, and a chat container's server says that the desktop's rail does not show
// its doors.

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, test, vi } from 'vitest'

vi.mock('electron', () => import('../../../tests/stubs/electron'))

import type { ModuleLifecycle } from '../../main/modules/module-lifecycle'
import { createExtensionScaffoldHandlers } from '../../main/extension-scaffold'
import type { McpConnectionContext, McpToolResult } from '../../shared/modules/mcp-tools'
import { EMPTY_MODULE_SURFACES } from '../../shared/modules/registry-snapshot'
import type { ServerPlace } from '../core/server-place'
import { createExtensionAgentTools } from './extension-agent-tools'

const SDK = join(process.cwd(), 'packages', 'extension-sdk')
const agent: McpConnectionContext = {
  metadata: { kind: 'studio-agent', agentId: 'a', workspaceId: 'w', verified: true },
}

function toolsAt(place: ServerPlace) {
  const work = mkdtempSync(join(tmpdir(), 'extension-agent-tools-'))
  const lifecycle = {
    devLoad: async (path: string) => ({
      ok: true,
      moduleId: 'local.tasks',
      path,
      added: true,
      approval: { state: 'approved', fingerprint: 'sha256-a' },
    }),
    catalogue: {
      installKey: async () => ({
        ok: true,
        moduleId: 'acme.notes',
        approval: { state: 'approved' },
        strippedLinks: [],
      }),
    },
    askReview: () => undefined,
  } as unknown as ModuleLifecycle
  const manifest = { id: 'local.tasks', displayName: 'Tasks', version: 1, defaultEnabled: true }
  const registrations = createExtensionAgentTools({
    backend: () => ({
      lifecycle: () => lifecycle,
      callModuleMethod: async () => ({ ok: false }) as never,
      runHook: async () => undefined,
      emit: () => undefined,
    }),
    scaffold: createExtensionScaffoldHandlers({
      roots: () => ({
        templatesRoot: join(SDK, 'templates'),
        guideRoot: join(SDK, 'guide'),
        sdkTarball: join(work, 'no-tarball.tgz'),
      }),
      moduleRoot: () => join(work, 'installed-extensions'),
      home: () => join(work, 'Extensions'),
    }),
    guideRoot: () => join(SDK, 'guide'),
    read: {
      getModuleRegistrySnapshot: () => ({
        capturedAt: Date.parse('2026-12-18T10:00:00Z'),
        channel: 'production',
        modules: [
          {
            id: manifest.id,
            manifest,
            source: 'third-party',
            enabled: true,
            absence: null,
            surfaces: { ...EMPTY_MODULE_SURFACES, globalSurfaces: ['local.tasks:tasks'] },
          },
        ],
      }),
      listInstalledThirdPartyModules: async () => ({ machine: place.machine, modules: [], rejected: [] }),
      listModuleContributedTools: () => [],
    },
    place: () => place,
  })
  const tool = (name: string) => registrations.find((each) => each.name === name)!
  return { tool, work }
}

/** Each of the four tools, called as an agent would, with what it answered. */
async function answersAt(place: ServerPlace): Promise<Record<string, McpToolResult>> {
  const { tool, work } = toolsAt(place)
  return {
    'extension.create': await tool('extension.create').handler({ name: 'tasks', parentDir: work }, agent),
    'extension.dev.load': await tool('extension.dev.load').handler({ path: join(work, 'tasks') }, agent),
    'extension.install': await tool('extension.install').handler({ source: 'acme.notes' }, agent),
    'extension.status': await tool('extension.status').handler({ id: 'local.tasks' }, agent),
  }
}

/** The answer as the agent reads it: the first part, as JSON. */
const summaryOf = (result: McpToolResult) =>
  JSON.parse(result.content[0]?.type === 'text' ? result.content[0].text : '{}') as Record<string, unknown>

test('a WSL server’s tools name the distribution that the extension went to, with no warning', async () => {
  const answers = await answersAt({ kind: 'wsl', machine: 'WSL: Ubuntu', distro: 'Ubuntu' })
  for (const [name, result] of Object.entries(answers)) {
    expect(result.isError, name).toBeUndefined()
    expect(result.structuredContent?.machine, name).toBe('WSL: Ubuntu')
    expect(summaryOf(result).machine, name).toBe('WSL: Ubuntu')
    expect(result.structuredContent, name).not.toHaveProperty('rail')
  }
  // The guide that `extension.create` hands back stays as it was, after the answer.
  expect(answers['extension.create']!.content).toHaveLength(2)
  expect(answers['extension.create']!.structuredContent?.guide).toEqual(expect.any(String))
})

test('the desktop’s and an SSH machine’s tools name the machine, with no warning', async () => {
  for (const place of [
    { kind: 'desktop', machine: 'mac-mini' },
    { kind: 'ssh', machine: 'build-box' },
  ] as const) {
    for (const [name, result] of Object.entries(await answersAt(place))) {
      expect(result.structuredContent?.machine, name).toBe(place.machine)
      expect(result.structuredContent, name).not.toHaveProperty('rail')
    }
  }
})

test('a chat container’s tools say that the desktop’s rail does not show its doors', async () => {
  const machine = 'builddog-0123456789abcdef'
  for (const [name, result] of Object.entries(await answersAt({ kind: 'container', machine }))) {
    expect(result.structuredContent?.machine, name).toBe(machine)
    const rail =
      `This BuildDog runs in the chat container ${machine}, and the desktop's rail does not show the doors of the ` +
      'extensions that are installed here. Install the extension on the desktop to see its doors there.'
    expect(result.structuredContent?.rail, name).toBe(rail)
    expect(summaryOf(result).rail, name).toBe(rail)
  }
})

test('a refusal is left as it is, and the other tools do not name the machine', async () => {
  const { tool } = toolsAt({ kind: 'wsl', machine: 'WSL: Ubuntu', distro: 'Ubuntu' })
  const refused = await tool('extension.status').handler({ id: 'nobody.here' }, agent)
  expect(refused.isError).toBe(true)
  expect(refused.structuredContent).not.toHaveProperty('machine')
  const listed = await tool('extension.list').handler({}, agent)
  expect(listed.structuredContent).not.toHaveProperty('machine')
  expect(tool('extension.dev.load').description).toMatch(/names the machine/u)
  expect(tool('extension.list').description).not.toMatch(/names the machine/u)
})
