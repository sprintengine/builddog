import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { LoadedPlugin } from '../shared/plugin-manifest'
import {
  BUILTIN_SKILLS,
  BUILTIN_SKILLS_RESOURCE_DIR,
  pruneRetiredBuiltinSkillCopies,
  RETIRED_BUILTIN_SKILL_IDS,
  createBuiltinSkillManager,
  ensureSkillInstalled,
  resolveSkillById,
  setDefaultSkillManager,
  writeManagedSkillManifest,
} from './builtin-skills'
import { onTestFinished, test } from 'vitest'
import { FIXTURE_SKILL_ID, shipFixtureSkill } from '../../tests/fixture-skill'

test('builtin-skills', async () => {
  onTestFinished(shipFixtureSkill())
  async function writeSkillSource(root: string, skillId: string, body: string): Promise<void> {
    const skillRoot = join(root, skillId)
    await mkdir(join(skillRoot, 'agents'), { recursive: true })
    await writeFile(join(skillRoot, 'SKILL.md'), body, 'utf-8')
    await writeFile(join(skillRoot, 'agents', 'openai.yaml'), `display_name: ${skillId}\n`, 'utf-8')
  }

  async function writeAllSkillSources(root: string, body: string): Promise<void> {
    for (const skill of BUILTIN_SKILLS) {
      await writeSkillSource(root, skill.id, body)
    }
  }

  async function main(): Promise<void> {
    // The directory is named from the constant `builtinSkillSourceRoot()` builds
    // it from, not spelled again here: the skills have moved twice (into the
    // marketplace on 2026-09-06, out again on 2026-09-28), and a path written
    // out by hand would go on passing after the next move.
    const shipped = join(process.cwd(), 'resources', BUILTIN_SKILLS_RESOURCE_DIR)
    for (const skill of BUILTIN_SKILLS.filter((entry) => entry.id !== FIXTURE_SKILL_ID)) {
      const realSkill = await readFile(join(shipped, skill.id, 'SKILL.md'), 'utf-8')
      assert.match(realSkill, new RegExp(`name:\\s*${skill.id}`))
      await readFile(join(shipped, skill.id, 'agents', 'openai.yaml'), 'utf-8')
    }

    const temp = await mkdtemp(join(tmpdir(), 'sprintengine-builtin-skills-'))
    const sourceRoot = join(temp, 'source')
    const workspaceRoot = join(temp, 'workspace')
    await mkdir(workspaceRoot, { recursive: true })
    await writeAllSkillSources(sourceRoot, 'version one\n')

    const loadedPlugins: LoadedPlugin[] = [
      {
        source: 'bundled',
        manifestPath: join(temp, 'plugins', 'claude-code', 'plugin.json'),
        pluginRoot: join(temp, 'plugins', 'claude-code'),
        manifest: {
          id: 'claude-code',
          displayName: 'Claude Code',
          version: 1,
          binary: 'claude',
          permissionPresets: { default: { label: 'Default', args: [] } },
          launch: { argv: ['claude'] },
          promptInjection: { mode: 'positional-arg' },
          completion: { mode: 'process-exit' },
          capabilities: { resumeSession: true, sessionIdFromCaller: true, toolUse: true, mcpServers: true },
          skillIntegration: {
            support: 'native',
            harnessId: 'claude',
            installTargets: [
              {
                scope: 'workspace',
                path: '{{workspaceRoot}}/.claude/skills/{{skillId}}',
                format: 'claude-code',
                restartRequired: true,
              },
            ],
            invocation: { fileDropTemplate: '/{{skillId}} {{path}}' },
          },
        },
      },
      {
        // Mirrors the real bundled registry: zai rides the Claude harness and
        // renders the SAME install path as claude-code. skillTargets must dedupe
        // by resolved destination or install() cp's the path twice and the
        // second copy dies ERR_FS_CP_EEXIST (the skill-picker Install bug).
        source: 'bundled',
        manifestPath: join(temp, 'plugins', 'zai', 'plugin.json'),
        pluginRoot: join(temp, 'plugins', 'zai'),
        manifest: {
          id: 'zai',
          displayName: 'Z.ai GLM',
          version: 1,
          binary: 'claude',
          permissionPresets: { default: { label: 'Default', args: [] } },
          launch: { argv: ['claude'] },
          promptInjection: { mode: 'positional-arg' },
          completion: { mode: 'process-exit' },
          capabilities: { resumeSession: true, sessionIdFromCaller: true, toolUse: true, mcpServers: true },
          skillIntegration: {
            support: 'native',
            harnessId: 'claude',
            installTargets: [
              {
                scope: 'workspace',
                path: '{{workspaceRoot}}/.claude/skills/{{skillId}}',
                format: 'claude-code',
                restartRequired: true,
              },
            ],
            invocation: { fileDropTemplate: '/{{skillId}} {{path}}' },
          },
        },
      },
      {
        source: 'extension',
        manifestPath: join(temp, 'plugins', 'pi', 'plugin.json'),
        pluginRoot: join(temp, 'plugins', 'pi'),
        manifest: {
          id: 'pi',
          displayName: 'Pi',
          version: 1,
          binary: 'pi',
          permissionPresets: { default: { label: 'Default', args: [] } },
          launch: { argv: ['pi'] },
          promptInjection: { mode: 'stdin-pipe' },
          completion: { mode: 'process-exit' },
          capabilities: { resumeSession: false, sessionIdFromCaller: false, toolUse: false, mcpServers: false },
          skillIntegration: {
            support: 'native',
            harnessId: 'pi',
            installTargets: [
              {
                scope: 'workspace',
                path: '{{workspaceRoot}}/.pi/skills/{{skillId}}',
                format: 'generic',
              },
            ],
          },
        },
      },
      {
        source: 'extension',
        manifestPath: join(temp, 'plugins', 'shim', 'plugin.json'),
        pluginRoot: join(temp, 'plugins', 'shim'),
        manifest: {
          id: 'shim',
          displayName: 'Shim CLI',
          version: 1,
          binary: 'shim',
          permissionPresets: { default: { label: 'Default', args: [] } },
          launch: { argv: ['shim'] },
          promptInjection: { mode: 'stdin-pipe' },
          completion: { mode: 'process-exit' },
          capabilities: { resumeSession: false, sessionIdFromCaller: false, toolUse: false, mcpServers: false },
          skillIntegration: {
            support: 'prompt-shim',
            harnessId: 'shim',
            invocation: { fileDropTemplate: 'Use {{skillName}} for {{path}}' },
          },
        },
      },
      {
        source: 'bundled',
        manifestPath: join(temp, 'plugins', 'generic-shell', 'plugin.json'),
        pluginRoot: join(temp, 'plugins', 'generic-shell'),
        manifest: {
          id: 'generic-shell',
          displayName: 'Generic Shell',
          version: 1,
          binary: 'sh',
          permissionPresets: { default: { label: 'Default', args: [] } },
          launch: { argv: ['sh'] },
          promptInjection: { mode: 'stdin-pipe' },
          completion: { mode: 'process-exit' },
          capabilities: { resumeSession: false, sessionIdFromCaller: false, toolUse: false, mcpServers: false },
          skillIntegration: { support: 'unsupported', harnessId: 'generic-shell' },
        },
      },
    ]

    const manager = createBuiltinSkillManager({ sourceRoot, listPlugins: () => loadedPlugins })
    const listed = await manager.list()
    // The app ships none of its own now; the fixture stands in for one.
    assert.deepEqual(
      listed.map((skill) => skill.id),
      [FIXTURE_SKILL_ID],
    )
    assert.equal(
      (await manager.getStatus(workspaceRoot, 'debug')).ok,
      false,
      'debug is no longer a skill this installer knows',
    )
    await writeAllSkillSources(sourceRoot, 'version two\n')

    // Multi-target skills install one managed copy for .agents plus each native
    // CLI plugin adapter. Prompt-shim and unsupported adapters are reported but
    // do not get fake native files.
    const harnessDirs = ['.agents', '.claude', '.pi']
    const skillMissing = await manager.getStatus(workspaceRoot, FIXTURE_SKILL_ID)
    assert.equal(skillMissing.ok, true)
    assert.equal(skillMissing.ok && skillMissing.status, 'missing')
    assert.equal(skillMissing.ok && skillMissing.targets.length, 5)
    assert.equal(
      skillMissing.ok && skillMissing.targets.find((target) => target.harness === 'shim')?.status,
      'prompt-shim',
    )
    assert.equal(
      skillMissing.ok && skillMissing.targets.find((target) => target.harness === 'generic-shell')?.status,
      'unsupported',
    )

    const skillInstalled = await manager.install(workspaceRoot, FIXTURE_SKILL_ID)
    assert.equal(skillInstalled.ok, true)
    assert.equal(skillInstalled.ok && skillInstalled.status, 'installed')
    for (const dir of harnessDirs) {
      assert.equal(
        await readFile(join(workspaceRoot, dir, 'skills', FIXTURE_SKILL_ID, 'SKILL.md'), 'utf-8'),
        'version two\n',
      )
    }

    const skillStatus = await manager.getStatus(workspaceRoot, FIXTURE_SKILL_ID)
    assert.equal(skillStatus.ok, true)
    assert.equal(skillStatus.ok && skillStatus.status, 'installed')
    // Regression (skill-picker Install EEXIST): claude-code and zai render the
    // same .claude destination — exactly one path-bearing target may survive.
    const skillClaudePath = join(workspaceRoot, '.claude', 'skills', FIXTURE_SKILL_ID)
    assert.equal(
      skillStatus.ok && skillStatus.targets.filter((target) => target.destinationPath === skillClaudePath).length,
      1,
      'duplicate plugin install paths dedupe to one target',
    )

    // A modified copy in one harness is skipped, not a block on the others.
    await writeFile(
      join(workspaceRoot, '.claude', 'skills', FIXTURE_SKILL_ID, 'SKILL.md'),
      'local claude edit\n',
      'utf-8',
    )
    const skillModified = await manager.getStatus(workspaceRoot, FIXTURE_SKILL_ID)
    assert.equal(skillModified.ok, true)
    assert.equal(skillModified.ok && skillModified.status, 'modified')

    await writeAllSkillSources(sourceRoot, 'version three\n')
    const skillStale = await manager.getStatus(workspaceRoot, FIXTURE_SKILL_ID)
    assert.equal(skillStale.ok, true)
    assert.equal(skillStale.ok && skillStale.status, 'update-available')

    const skillUpdated = await manager.install(workspaceRoot, FIXTURE_SKILL_ID)
    assert.equal(skillUpdated.ok, true)
    assert.equal(skillUpdated.ok && skillUpdated.status, 'updated')
    assert.equal(skillUpdated.ok && skillUpdated.skipped?.length, 1)
    assert.equal(skillUpdated.ok && skillUpdated.skipped?.[0]?.harness, 'claude')
    assert.equal(
      await readFile(join(workspaceRoot, '.claude', 'skills', FIXTURE_SKILL_ID, 'SKILL.md'), 'utf-8'),
      'local claude edit\n',
    )
    assert.equal(
      await readFile(join(workspaceRoot, '.agents', 'skills', FIXTURE_SKILL_ID, 'SKILL.md'), 'utf-8'),
      'version three\n',
    )
    assert.equal(
      await readFile(join(workspaceRoot, '.pi', 'skills', FIXTURE_SKILL_ID, 'SKILL.md'), 'utf-8'),
      'version three\n',
    )

    await testUnknownSkill()
  }

  // A skill id the app does not ship resolves to nothing, and the launch
  // boundary says so loudly rather than launching without it.
  async function testUnknownSkill(): Promise<void> {
    const temp = await mkdtemp(join(tmpdir(), 'sprintengine-unknown-skill-'))
    const bundledRoot = join(temp, 'bundled')
    const workspaceRoot = join(temp, 'workspace')
    await mkdir(workspaceRoot, { recursive: true })
    await writeAllSkillSources(bundledRoot, 'bundled\n')
    const manager = createBuiltinSkillManager({ sourceRoot: bundledRoot, listPlugins: () => [] })
    setDefaultSkillManager(manager)

    assert.equal(resolveSkillById('review-guide'), null)
    assert.equal(resolveSkillById(FIXTURE_SKILL_ID)?.id, FIXTURE_SKILL_ID)
    assert.deepEqual(
      (await manager.list()).map((skill) => skill.id),
      BUILTIN_SKILLS.map((skill) => skill.id),
      'the listed skills are exactly the bundled ones',
    )
    assert.deepEqual(await ensureSkillInstalled(workspaceRoot, 'review-guide'), {
      ok: false,
      status: 'unknown-skill',
      message: 'Unknown skill: review-guide',
    })
    assert.equal(existsSync(join(workspaceRoot, '.agents', 'skills', 'review-guide')), false)
    setDefaultSkillManager(null)
  }

  const suiteRun = main().catch((error) => {
    console.error(error)
    process.exit(1)
  })

  await suiteRun
})

test('the retired skills are taken out of a workspace, but only the untouched, uncommitted copies this app wrote', async () => {
  onTestFinished(shipFixtureSkill())
  const workspace = await mkdtemp(join(tmpdir(), 'sprintengine-retired-skills-'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: workspace, stdio: 'ignore' })
  git('init', '-q')
  git('config', 'user.email', 'test@example.com')
  git('config', 'user.name', 'Test')
  // A copy exactly as the installer leaves one: the bytes, then the marker.
  const managedCopy = async (harnessDir: string, skillId: string): Promise<string> => {
    const dir = join(workspace, harnessDir, 'skills', skillId)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'SKILL.md'), `# ${skillId}\n`, 'utf-8')
    await writeManagedSkillManifest({ destinationDir: dir, skill: { id: skillId, version: '1.0.0' }, sourceHash: 'x' })
    return dir
  }
  assert.ok(RETIRED_BUILTIN_SKILL_IDS.includes('frontend-design'))
  const untouched = await managedCopy('.claude', 'frontend-design')
  const inAgents = await managedCopy('.agents', 'workspace-knowledge')
  // Debug Mode's skill, which every Debug Mode launch copied in.
  assert.ok(RETIRED_BUILTIN_SKILL_IDS.includes('debug'))
  const debugCopy = await managedCopy('.codex', 'debug')
  const edited = await managedCopy('.agents', 'prototype')
  await writeFile(join(edited, 'SKILL.md'), '# my own notes\n', 'utf-8')
  const committed = await managedCopy('.agents', 'handoff')
  git('add', '--', join('.agents', 'skills', 'handoff'))
  git('commit', '-q', '-m', 'commit a copy')
  // Installed from a catalogue, not by this app: another marker entirely.
  const chosen = join(workspace, '.agents', 'skills', 'knowledge-grill')
  await mkdir(chosen, { recursive: true })
  await writeFile(join(chosen, 'SKILL.md'), '# chosen\n', 'utf-8')
  // The backlog's skill retired with the backlog, 2026-12-11.
  assert.ok(RETIRED_BUILTIN_SKILL_IDS.includes('backlog'))
  const backlogCopy = await managedCopy('.claude', 'backlog')
  // A skill that still ships is never this function's business.
  const live = await managedCopy('.agents', FIXTURE_SKILL_ID)

  const removed = await pruneRetiredBuiltinSkillCopies(workspace)
  assert.deepEqual(removed.sort(), [backlogCopy, debugCopy, inAgents, untouched].sort())
  for (const kept of [edited, committed, chosen, live]) {
    assert.equal(existsSync(join(kept, 'SKILL.md')), true, `${kept} stays`)
  }
  assert.deepEqual(await pruneRetiredBuiltinSkillCopies(workspace), [], 'and a second pass finds nothing to do')
})
