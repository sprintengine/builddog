import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { test } from 'vitest'

import { AGENT_STATE_HOOK_TAG } from '../../main/agent-state'
import { MANAGED_END, MANAGED_START } from '../../main/mcp-config-service'
import { STUDIO_PLUGIN_MARKETPLACE_NAME, studioClaudePluginKey } from '../../main/skills/studio-plugin'
import { STUDIO_MCP_SERVER_ID } from '../../shared/product-identity'
import type { AgentConfigContext } from '../platform/agent-config-dirs'
import { describeGlobalSetup, importAgentSetup, importedRuntimes } from './setup-import'

// A home under a temporary folder, with the person's global folders in it as
// the runtimes keep them. Nothing here touches the real home folder.

function home(setup: 'builddog' | 'global' = 'builddog'): AgentConfigContext {
  return { home: mkdtempSync(join(tmpdir(), 'setup-import-')), env: {}, platform: process.platform, setup }
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

const read = (path: string) => readFileSync(path, 'utf8')
const json = (path: string) => JSON.parse(read(path)) as Record<string, any>

/** Every file under a folder with its bytes, to show that the import never wrote there. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name)
      if (statSync(path).isDirectory()) walk(path)
      else out[relative(root, path)] = read(path)
    }
  }
  walk(root)
  return out
}

function claudeHome() {
  const ctx = home()
  const global = join(ctx.home, '.claude')
  const own = join(ctx.home, '.builddog', 'agents', 'claude')
  const cache = join(global, 'plugins', 'cache', 'acme', 'tool', '1.0.0')
  write(join(global, 'CLAUDE.md'), 'Be brief.\n')
  write(join(global, 'skills', 'review', 'SKILL.md'), `Run ${join(global, 'skills', 'review', 'run.sh')}\n`)
  write(join(global, 'hooks', 'notify.sh'), '#!/bin/sh\necho done\n')
  write(
    join(global, 'settings.json'),
    JSON.stringify({
      model: 'opus',
      enabledPlugins: { 'tool@acme': true, [studioClaudePluginKey()]: true },
      hooks: {
        Stop: [
          {
            hooks: [
              { type: 'command', command: '~/.claude/hooks/notify.sh' },
              { type: 'command', command: `${global}/hooks/notify.sh --full` },
              { type: 'command', command: 'old-reporter', _builddog: AGENT_STATE_HOOK_TAG },
            ],
          },
        ],
      },
    }),
  )
  write(join(cache, 'plugin.json'), '{"name":"tool"}\n')
  write(
    join(global, 'plugins', 'installed_plugins.json'),
    JSON.stringify({
      version: 2,
      plugins: {
        'tool@acme': [{ scope: 'user', installPath: cache, version: '1.0.0' }],
        [studioClaudePluginKey()]: [{ scope: 'user', installPath: '/elsewhere' }],
      },
    }),
  )
  write(
    join(global, 'plugins', 'known_marketplaces.json'),
    JSON.stringify({
      acme: {
        source: { source: 'github', repo: 'acme/plugins' },
        installLocation: join(global, 'plugins', 'marketplaces', 'acme'),
      },
      [STUDIO_PLUGIN_MARKETPLACE_NAME]: { source: { source: 'directory', path: '/elsewhere' } },
    }),
  )
  write(join(global, 'plugins', 'marketplaces', 'acme', 'marketplace.json'), '{}\n')
  // What is left out: history, sessions, caches and the login.
  write(join(global, 'projects', '-Users-dev-app', 'abc.jsonl'), '{}\n')
  write(join(global, 'history.jsonl'), '{}\n')
  write(join(global, 'todos', 'abc.json'), '[]\n')
  write(join(global, 'shell-snapshots', 'snap.sh'), 'x\n')
  write(join(global, 'cache', 'thing'), 'x\n')
  write(join(global, '.credentials.json'), '{"token":"secret"}\n')
  write(join(global, 'settings.json.bak'), '{}\n')
  write(
    join(ctx.home, '.claude.json'), // agent-config-dir-allow: a test's fixture of Claude's state file in the home.
    JSON.stringify({
      oauthAccount: { emailAddress: 'dev@example.com' },
      userID: 'u1',
      hasCompletedOnboarding: true,
      projects: { '/Users/dev/app': { hasTrustDialogAccepted: true } },
      mcpServers: { mine: { command: 'mine' }, [STUDIO_MCP_SERVER_ID]: { command: 'old' } },
    }),
  )
  return { ctx, global, own, cache }
}

test("Claude's setup comes over, without its history, sessions, caches or login", async () => {
  const { ctx, global, own } = claudeHome()
  const before = snapshot(global)
  const report = await importAgentSetup('claude', ctx)
  assert.deepEqual(report?.failed, [])

  assert.equal(read(join(own, 'CLAUDE.md')), 'Be brief.\n')
  assert.ok(existsSync(join(own, 'skills', 'review', 'SKILL.md')))
  assert.ok(existsSync(join(own, 'hooks', 'notify.sh')))
  for (const gone of [
    'projects',
    'history.jsonl',
    'todos',
    'shell-snapshots',
    'cache',
    '.credentials.json',
    'settings.json.bak',
  ])
    assert.equal(existsSync(join(own, gone)), false, gone)

  // The global folder is only read.
  assert.deepEqual(snapshot(global), before)
})

test('a copied file keeps the time that its text was written', async () => {
  const { ctx, global, own } = claudeHome()
  // A whole second, which every file system keeps exactly.
  utimesSync(join(global, 'CLAUDE.md'), 1_000_000, 1_000_000)
  utimesSync(join(global, 'skills', 'review', 'SKILL.md'), 2_000_000, 2_000_000)
  await importAgentSetup('claude', ctx)
  assert.equal(statSync(join(own, 'CLAUDE.md')).mtimeMs, 1_000_000_000)
  // A file whose paths were pointed at BuildDog's folder keeps its time too.
  assert.notEqual(read(join(own, 'skills', 'review', 'SKILL.md')), read(join(global, 'skills', 'review', 'SKILL.md')))
  assert.equal(statSync(join(own, 'skills', 'review', 'SKILL.md')).mtimeMs, 2_000_000_000)
})

test('full paths into the global folder point at BuildDog’s folder, and the plugin caches come with them', async () => {
  const { ctx, global, own, cache } = claudeHome()
  await importAgentSetup('claude', ctx)

  const hooks = json(join(own, 'settings.json')).hooks.Stop[0].hooks as Array<{ command: string }>
  assert.deepEqual(
    hooks.map((hook) => hook.command),
    ['~/.builddog/agents/claude/hooks/notify.sh', `${own}/hooks/notify.sh --full`],
  )
  assert.ok(read(join(own, 'skills', 'review', 'SKILL.md')).includes(join(own, 'skills', 'review', 'run.sh')))

  const installed = json(join(own, 'plugins', 'installed_plugins.json')).plugins
  const ownCache = join(own, relative(global, cache))
  assert.deepEqual(Object.keys(installed), ['tool@acme'])
  assert.equal(installed['tool@acme'][0].installPath, ownCache)
  assert.ok(existsSync(join(ownCache, 'plugin.json')))

  const marketplaces = json(join(own, 'plugins', 'known_marketplaces.json'))
  assert.deepEqual(Object.keys(marketplaces), ['acme'])
  assert.equal(marketplaces.acme.installLocation, join(own, 'plugins', 'marketplaces', 'acme'))
  assert.ok(existsSync(join(own, 'plugins', 'marketplaces', 'acme', 'marketplace.json')))

  // BuildDog's own plugin is not carried over in the settings either.
  assert.deepEqual(json(join(own, 'settings.json')).enabledPlugins, { 'tool@acme': true })
})

test(".claude.json comes whole, account included, without BuildDog's own MCP server", async () => {
  const { ctx, own } = claudeHome()
  // A probe that ran before the import may have left a state file there, with BuildDog's server.
  write(join(own, '.claude.json'), JSON.stringify({ mcpServers: { [STUDIO_MCP_SERVER_ID]: { command: 'new' } } })) // agent-config-dir-allow: the file inside Claude's own folder.
  await importAgentSetup('claude', ctx)
  const state = json(join(own, '.claude.json')) // agent-config-dir-allow: the file inside Claude's own folder.
  assert.deepEqual(state.oauthAccount, { emailAddress: 'dev@example.com' })
  assert.equal(state.userID, 'u1')
  assert.equal(state.hasCompletedOnboarding, true)
  assert.deepEqual(state.projects, { '/Users/dev/app': { hasTrustDialogAccepted: true } })
  assert.deepEqual(state.mcpServers, { mine: { command: 'mine' }, [STUDIO_MCP_SERVER_ID]: { command: 'new' } })
})

test("Codex comes without its login or sessions, and keeps its trusted projects but not BuildDog's blocks", async () => {
  const ctx = home()
  const global = join(ctx.home, '.codex')
  const own = join(ctx.home, '.builddog', 'agents', 'codex')
  write(join(global, 'AGENTS.md'), 'Codex rules\n')
  write(
    join(global, 'config.toml'),
    [
      'model = "gpt"',
      '',
      '[projects."/Users/dev/app"]',
      'trust_level = "trusted"',
      '',
      '[mcp_servers.mine]',
      'command = "mine"',
      '',
      MANAGED_START,
      `[mcp_servers.${STUDIO_MCP_SERVER_ID}]`,
      'command = "old"',
      MANAGED_END,
      '',
    ].join('\n'),
  )
  write(join(global, 'auth.json'), '{"token":"secret"}\n')
  write(join(global, 'sessions', '2026', '12', '01', 'rollout-x.jsonl'), '{}\n')
  write(join(global, 'state_5.sqlite'), 'db')
  write(join(global, 'prompts', 'fix.md'), 'Fix it\n')

  assert.deepEqual((await describeGlobalSetup('codex', ctx))?.holds, {
    instructions: 'AGENTS.md',
    skills: 0,
    plugins: 0,
    mcpServers: 1,
  })
  await importAgentSetup('codex', ctx)
  const config = read(join(own, 'config.toml'))
  assert.ok(config.includes('[projects."/Users/dev/app"]'))
  assert.ok(config.includes('[mcp_servers.mine]'))
  assert.equal(config.includes(MANAGED_START), false)
  assert.ok(existsSync(join(own, 'prompts', 'fix.md')))
  for (const gone of ['auth.json', 'sessions', 'state_5.sqlite']) assert.equal(existsSync(join(own, gone)), false, gone)
})

test('what the first-run setup lists for Claude', async () => {
  const { ctx } = claudeHome()
  const found = await describeGlobalSetup('claude', ctx)
  assert.deepEqual(found?.holds, { instructions: 'CLAUDE.md', skills: 1, plugins: 1, mcpServers: 1 })
})

test('a machine in global mode imports nothing, and OpenCode is never copied', async () => {
  const ctx = home('global')
  write(join(ctx.home, '.claude', 'CLAUDE.md'), 'x\n')
  assert.deepEqual(importedRuntimes(ctx), [])
  assert.equal(await importAgentSetup('claude', ctx), null)
  assert.equal(existsSync(join(ctx.home, '.builddog')), false)
  assert.equal(importedRuntimes(home()).includes('opencode'), false)
})

// Making a link on Windows needs a privilege that a test run may lack.
test.skipIf(process.platform === 'win32')(
  'links keep pointing at the same thing, inside BuildDog’s folder when they pointed inside the global one',
  async () => {
    const ctx = home()
    const global = join(ctx.home, '.claude')
    const own = join(ctx.home, '.builddog', 'agents', 'claude')
    const outside = join(ctx.home, 'notes', 'rules.md')
    write(join(global, 'skills', 'review', 'SKILL.md'), 'Review.\n')
    write(outside, 'Rules.\n')
    mkdirSync(join(global, 'commands'), { recursive: true })
    symlinkSync(join('..', 'skills', 'review'), join(global, 'commands', 'review'), 'dir')
    symlinkSync(relative(global, outside), join(global, 'RULES.md'), 'file')
    await importAgentSetup('claude', ctx)
    assert.equal(realpathSync(join(own, 'commands', 'review')), realpathSync(join(own, 'skills', 'review')))
    assert.equal(readlinkSync(join(own, 'RULES.md')), outside)
    assert.equal(read(join(own, 'RULES.md')), 'Rules.\n')
  },
)

test('a token file at the top of any folder stays behind', async () => {
  const ctx = home()
  write(join(ctx.home, '.codex', '.credentials.json'), '{"token":"secret"}')
  write(join(ctx.home, '.codex', 'AGENTS.md'), 'Be brief.\n')
  await importAgentSetup('codex', ctx)
  const own = join(ctx.home, '.builddog', 'agents', 'codex')
  assert.equal(read(join(own, 'AGENTS.md')), 'Be brief.\n')
  assert.equal(existsSync(join(own, '.credentials.json')), false)
})

test('what BuildDog’s folder already holds is kept, and the settings that BuildDog writes are merged under it', async () => {
  const ctx = home()
  const global = join(ctx.home, '.claude')
  const own = join(ctx.home, '.builddog', 'agents', 'claude')
  write(join(global, 'CLAUDE.md'), 'Global.\n')
  write(join(global, 'settings.json'), JSON.stringify({ model: 'opus', theme: 'dark', env: { A: '1', B: '1' } }))
  write(join(own, 'CLAUDE.md'), 'Local.\n')
  write(join(own, 'settings.json'), JSON.stringify({ model: 'sonnet', env: { B: '2' } }))
  await importAgentSetup('claude', ctx)
  assert.equal(read(join(own, 'CLAUDE.md')), 'Local.\n')
  assert.deepEqual(json(join(own, 'settings.json')), { model: 'sonnet', theme: 'dark', env: { A: '1', B: '2' } })

  const codex = join(ctx.home, '.codex')
  const ownCodex = join(ctx.home, '.builddog', 'agents', 'codex')
  write(
    join(codex, 'config.toml'),
    'model = "o3"\napproval_policy = "never"\n\n[projects."/Users/dev/app"]\ntrust_level = "trusted"\n',
  )
  write(join(ownCodex, 'config.toml'), 'model = "gpt-5"\n')
  await importAgentSetup('codex', ctx)
  const toml = read(join(ownCodex, 'config.toml'))
  assert.match(toml, /^model = "gpt-5"$/mu)
  assert.doesNotMatch(toml, /"o3"/u)
  assert.match(toml, /^approval_policy = "never"$/mu)
  assert.match(toml, /\[projects\."\/Users\/dev\/app"\]\ntrust_level = "trusted"/u)
})

test('a value that spans several lines in the global config.toml comes over whole', async () => {
  const ctx = home()
  const own = join(ctx.home, '.builddog', 'agents', 'codex')
  write(
    join(ctx.home, '.codex', 'config.toml'),
    [
      'developer_instructions = """',
      'Be brief.',
      'key = "not a key"',
      '"""',
      'notify = [',
      '  "say", # a comment with a ] in it',
      '  "done",',
      ']',
      'model = "o3"',
      '',
    ].join('\n'),
  )
  write(join(own, 'config.toml'), 'model = "gpt-5"\n')
  await importAgentSetup('codex', ctx)
  const toml = read(join(own, 'config.toml'))
  assert.match(toml, /developer_instructions = """\nBe brief\.\nkey = "not a key"\n"""/u)
  assert.match(toml, /notify = \[\n {2}"say", # a comment with a \] in it\n {2}"done",\n\]/u)
  assert.match(toml, /^model = "gpt-5"$/mu)
  assert.doesNotMatch(toml, /"o3"/u)
})
