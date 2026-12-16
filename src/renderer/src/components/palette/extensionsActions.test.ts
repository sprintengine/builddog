import assert from 'node:assert/strict'

// What Enter on a palette extension row does — and, more to the point, what it
// refuses to do.
//
// The safety assertion is `planPluginRow`: a plugin's hooks are shell commands
// that run on the agent's tool calls, and a search box that installed them on
// Enter would be the worst affordance in the app. Everything a scan cannot
// vouch for — hooks, an unread linked repository, a choice of skills, a
// first-party registry entry — must come back as a deep link, never an install.

import type { AgentSkillTarget, TerminalSessionSnapshot, WorkspaceSkill } from '../../../../shared/electron-api'
import { decidePaletteTarget, installPluginRow, planPluginRow, type ExtensionsActionApi } from './extensionsActions'
import type { ExtensionPluginRow } from './extensionsProvider'
import { AGENT_NO_LONGER_RUNNING_MESSAGE, type LiveAgentSession } from '../../utils/useSkillInAgent'
import { test, vi } from 'vitest'
import { terminalsDouble } from '../../studio/terminals.double'
vi.mock('../../studio/agentSkills', () => import('../../studio/agentSkills.double'))

vi.mock('../../studio/terminals', () => import('../../studio/terminals.double'))

test('extensionsActions', async () => {
  let failures = 0
  // Each case installs its OWN fake bridge on `globalThis.window`, so they are
  // queued and run one at a time rather than interleaved: two overlapping cases
  // would record their calls into each other's list.
  const queue: (() => Promise<void>)[] = []
  function run(name: string, body: () => void | Promise<void>): void {
    queue.push(async () => {
      try {
        await body()
        console.log(`ok - ${name}`)
      } catch (error) {
        failures += 1
        console.error(`not ok - ${name}`)
        console.error(error)
      }
    })
  }

  // ── A fake bridge ────────────────────────────────────────────────────────────

  type Call = { name: string; input: unknown }

  const REVIEW: WorkspaceSkill = {
    id: 'review',
    name: 'review',
    source: 'custom',
    harnesses: ['claude'],
    installState: 'installed',
  }

  const LIVE_SESSION: TerminalSessionSnapshot = {
    sessionId: 'session-1',
    kind: 'agent',
    processAlive: true,
  } as unknown as TerminalSessionSnapshot

  const WRITTEN: AgentSkillTarget = {
    harnessId: 'claude',
    pluginIds: ['claude-code'],
    path: '.claude/skills/review',
    restartRequired: false,
    status: 'written',
  }

  function fakeBridge(overrides: Record<string, unknown> = {}) {
    const calls: Call[] = []
    const record =
      <T>(name: string, result: T) =>
      async (input?: unknown) => {
        calls.push({ name, input })
        return result
      }
    const api = {
      skillsInstall: record('skillsInstall', {
        ok: true,
        dirName: 'review',
        harnesses: ['claude'],
        paths: [],
        fileCount: 3,
      }),
      skillsInstallPlugin: record('skillsInstallPlugin', {
        ok: true,
        plugin: {},
        harnesses: [{ harness: 'claude', mode: 'skills', skillDirNames: ['send'], message: '' }],
        mcpServers: [],
        claudePluginKey: '',
        pluginRoot: '',
        pluginFileCount: 0,
        warnings: [],
      }),
      workspaceSkillsList: record('workspaceSkillsList', {
        ok: true,
        skills: [REVIEW, { ...REVIEW, id: 'send', name: 'send' }],
      }),
      agentSkillAttach: record('agentSkillAttach', { ok: true, skillId: 'review', targets: [WRITTEN] }),
      builtinSkillStatus: record('builtinSkillStatus', { ok: false }),
      ...overrides,
    }
    ;(globalThis as unknown as { window: unknown }).window = { api }
    // The paste goes over the window's terminals, which the double stands for.
    terminalsDouble.listTerminals = record('listTerminals', [LIVE_SESSION])
    terminalsDouble.writeTerminal = record('writeTerminal', true)
    return { api: api as unknown as ExtensionsActionApi, calls }
  }

  const pluginRow = (overrides: Partial<ExtensionPluginRow> = {}): ExtensionPluginRow => ({
    kind: 'plugin',
    id: 'ext-plugin-acme-telegram',
    sourceId: 'acme',
    sourceName: 'Acme',
    pluginId: 'telegram',
    name: 'Telegram',
    description: '',
    keywords: '',
    icon: {},
    registry: false,
    hooks: false,
    mcp: false,
    componentsKnown: true,
    skillDirNames: ['send'],
    ...overrides,
  })

  // ── Plugins ──────────────────────────────────────────────────────────────────

  run('a plugin that declares hooks is a page, never a one-press install', () => {
    const plan = planPluginRow(pluginRow({ hooks: true }))
    assert.deepEqual(plan, { kind: 'deep-link', reason: 'hooks' })
  })

  // The main process does not gate MCP servers the way it gates hooks, so this
  // is the only place the ruling can live: a stdio server is a command the CLI
  // will launch, and a palette row never showed it (review, 2026-09-10).
  run('a plugin that declares MCP servers is a page too — nothing gates them downstream', () => {
    assert.deepEqual(planPluginRow(pluginRow({ mcp: true })), { kind: 'deep-link', reason: 'mcp' })
  })

  run('the other three shapes a scan cannot vouch for are pages too', () => {
    assert.equal(planPluginRow(pluginRow({ componentsKnown: false })).kind, 'deep-link')
    assert.equal(planPluginRow(pluginRow({ skillDirNames: ['a', 'b'] })).kind, 'deep-link')
    assert.equal(planPluginRow(pluginRow({ skillDirNames: [] })).kind, 'deep-link')
    assert.equal(planPluginRow(pluginRow({ registry: true })).kind, 'deep-link')
    assert.deepEqual(
      [
        planPluginRow(pluginRow({ componentsKnown: false })),
        planPluginRow(pluginRow({ skillDirNames: ['a', 'b'] })),
        planPluginRow(pluginRow({ skillDirNames: [] })),
        planPluginRow(pluginRow({ registry: true })),
      ].map((plan) => (plan.kind === 'deep-link' ? plan.reason : null)),
      ['unread', 'choice', 'nothing-to-run', 'registry'],
    )
  })

  run('a read, hook-free, single-skill plugin is the one that installs on Enter', () => {
    assert.deepEqual(planPluginRow(pluginRow()), { kind: 'install-and-use', skillDirName: 'send' })
  })

  run('the plugin install never claims the hooks were acknowledged', async () => {
    const { api, calls } = fakeBridge()
    await installPluginRow({ row: pluginRow(), workspaceRoot: '/repo', skillDirName: 'send', api })
    const install = calls.find((call) => call.name === 'skillsInstallPlugin')
    assert.deepEqual(install?.input, { sourceId: 'acme', pluginId: 'telegram', workspaceRoot: '/repo' })
    assert.equal(
      (install?.input as Record<string, unknown>).acknowledgedHooks,
      undefined,
      'a mis-wired caller is refused by main rather than obeyed',
    )
  })

  run('the install receipt outranks the scan on which directory now exists', async () => {
    const { api, calls } = fakeBridge({
      skillsInstallPlugin: async () => ({
        ok: true,
        plugin: {},
        harnesses: [{ harness: 'claude', mode: 'skills', skillDirNames: ['send'], message: '' }],
        mcpServers: [],
        claudePluginKey: '',
        pluginRoot: '',
        pluginFileCount: 0,
        warnings: [],
      }),
    })
    const resolved = await installPluginRow({
      row: pluginRow({ skillDirNames: ['stale-guess'] }),
      workspaceRoot: '/repo',
      skillDirName: 'stale-guess',
      api,
    })
    assert.equal(resolved.ok, true)
    assert.equal(resolved.ok ? resolved.skill.id : '', 'send')
    assert.equal(
      calls.some((call) => call.name === 'workspaceSkillsList'),
      true,
    )
  })

  // ── Which agent ──────────────────────────────────────────────────────────────
  // The star names a session. That is an instruction, not a hint: honoured while
  // it is live, and never swapped for "the one agent left" once it is not —
  // because the one left is exactly the one the person did not point at.

  const live = (sessionId: string, agentId: string): LiveAgentSession =>
    ({ sessionId, agentId, workspaceId: 'ws', label: agentId, snapshot: {} as never }) as LiveAgentSession

  run('the pane the palette was opened for is used while it is live', () => {
    const sessions = [live('s1', 'a1'), live('s2', 'a2')]
    const decision = decidePaletteTarget(sessions, { sessionId: 's2' }, 'a1')
    assert.equal(decision.kind, 'use')
    assert.equal(decision.kind === 'use' ? decision.session.sessionId : '', 's2', 'over the focused agent')
  })

  run('a named pane that has exited is a question with a reason, not a guess at the one agent left', () => {
    const decision = decidePaletteTarget([live('s2', 'a2')], { sessionId: 's1' }, 'a2')
    assert.deepEqual(decision, { kind: 'ask', notice: AGENT_NO_LONGER_RUNNING_MESSAGE })
  })

  run('with no pane named, the focused agent wins, then a lone live agent, then a question', () => {
    const two = [live('s1', 'a1'), live('s2', 'a2')]
    assert.equal((decidePaletteTarget(two, null, 'a2') as { session: LiveAgentSession }).session.sessionId, 's2')
    assert.equal(
      (decidePaletteTarget([live('s1', 'a1')], null, undefined) as { session: LiveAgentSession }).session.sessionId,
      's1',
    )
    assert.deepEqual(decidePaletteTarget(two, null, 'gone'), { kind: 'ask', notice: null })
    assert.deepEqual(decidePaletteTarget([], null, null), { kind: 'ask', notice: null })
  })

  async function main(): Promise<void> {
    for (const step of queue) await step()
    if (failures > 0) {
      console.error(`extensionsActions: ${failures} assertion group(s) failed`)
      process.exitCode = 1
      return
    }
    console.log('extensionsActions: all assertions passed')
  }

  const suiteRun = main()

  await suiteRun
})
