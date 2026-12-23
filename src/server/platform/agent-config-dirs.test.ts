import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'

import { CHAT_LOGINS_ENV, LOGINS_ENV } from '../../main/environments/container/container-logins'
import {
  AGENT_CONFIG_RUNTIMES,
  agentClaudeStateFile,
  agentConfigDir,
  agentConfigFolderInHome,
  agentConfigLaunchEnv,
  agentConfigRuntimeOfCli,
  agentConfigShellLines,
  agentConfigVariable,
  agentSkillsReadDir,
  builddogAgentConfigDir,
  globalAgentConfigDir,
  globalClaudeStateFile,
  inBuilddogContainer,
  isAgentConfigRuntime,
  skillHarnessFolder,
  type AgentConfigContext,
  type AgentConfigRuntime,
} from './agent-config-dirs'

// Where each runtime keeps its config folder, for agents that BuildDog starts
// and for the person's own. Every home here is a placeholder, and nothing on
// disk is read but the bundled plugin manifests.

const mac: AgentConfigContext = { home: '/Users/dev', env: {}, platform: 'darwin' }
const linux: AgentConfigContext = { home: '/home/dev', env: {}, platform: 'linux' }
const windows: AgentConfigContext = { home: 'C:\\Users\\dev', env: {}, platform: 'win32' }

const GLOBAL_ON_MAC: Record<AgentConfigRuntime, string> = {
  claude: '/Users/dev/.claude',
  codex: '/Users/dev/.codex',
  opencode: '/Users/dev/.config/opencode',
  cursor: '/Users/dev/.cursor',
  grok: '/Users/dev/.grok',
  kimi: '/Users/dev/.kimi-code',
  gemini: '/Users/dev/.gemini',
  antigravity: '/Users/dev/.gemini',
}

test('each runtime’s global folder is in its own place in the home', () => {
  for (const runtime of AGENT_CONFIG_RUNTIMES) {
    assert.equal(globalAgentConfigDir(runtime, mac), GLOBAL_ON_MAC[runtime], runtime)
    assert.equal(globalAgentConfigDir(runtime, linux), GLOBAL_ON_MAC[runtime].replace('/Users/', '/home/'), runtime)
  }
})

test('on Windows each folder is spelled with its separators', () => {
  assert.equal(globalAgentConfigDir('claude', windows), 'C:\\Users\\dev\\.claude')
  assert.equal(globalAgentConfigDir('codex', windows), 'C:\\Users\\dev\\.codex')
  assert.equal(globalAgentConfigDir('opencode', windows), 'C:\\Users\\dev\\.config\\opencode')
  assert.equal(globalAgentConfigDir('kimi', windows), 'C:\\Users\\dev\\.kimi-code')
  assert.equal(globalAgentConfigDir('gemini', windows), 'C:\\Users\\dev\\.gemini')
})

test('a runtime’s own variable moves its global folder', () => {
  const env = {
    // Claude takes the first entry of a list.
    CLAUDE_CONFIG_DIR: ' /Users/dev/claude-work , /Users/dev/claude-home',
    CODEX_HOME: '/Users/dev/codex-home ',
    CURSOR_CONFIG_DIR: '/Users/dev/cursor-home',
    GROK_HOME: '/Users/dev/grok-home',
    KIMI_CODE_HOME: '/Users/dev/kimi-home',
  }
  const context = { ...mac, env }
  assert.equal(globalAgentConfigDir('claude', context), '/Users/dev/claude-work')
  assert.equal(globalAgentConfigDir('codex', context), '/Users/dev/codex-home')
  assert.equal(globalAgentConfigDir('cursor', context), '/Users/dev/cursor-home')
  assert.equal(globalAgentConfigDir('grok', context), '/Users/dev/grok-home')
  assert.equal(globalAgentConfigDir('kimi', context), '/Users/dev/kimi-home')
})

test('a blank variable leaves the folder in the home', () => {
  const context = { ...mac, env: { CLAUDE_CONFIG_DIR: '  ', CODEX_HOME: '', GROK_HOME: ' ' } }
  assert.equal(globalAgentConfigDir('claude', context), '/Users/dev/.claude')
  assert.equal(globalAgentConfigDir('codex', context), '/Users/dev/.codex')
  assert.equal(globalAgentConfigDir('grok', context), '/Users/dev/.grok')
})

test('OpenCode’s folder follows XDG_CONFIG_HOME, and its own variable does not move it', () => {
  const env = { XDG_CONFIG_HOME: '/home/dev/xdg', OPENCODE_CONFIG_DIR: '/home/dev/extra' }
  assert.equal(globalAgentConfigDir('opencode', { ...linux, env }), '/home/dev/xdg/opencode')
})

test('the variables BuildDog will set are the known ones, and none is guessed', () => {
  assert.equal(agentConfigVariable('claude'), 'CLAUDE_CONFIG_DIR')
  assert.equal(agentConfigVariable('codex'), 'CODEX_HOME')
  assert.equal(agentConfigVariable('opencode'), 'OPENCODE_CONFIG_DIR')
  assert.equal(agentConfigVariable('cursor'), 'CURSOR_CONFIG_DIR')
  assert.equal(agentConfigVariable('grok'), 'GROK_HOME')
  assert.equal(agentConfigVariable('kimi'), 'KIMI_CODE_HOME')
  assert.equal(agentConfigVariable('gemini'), null)
  assert.equal(agentConfigVariable('antigravity'), null)
})

test('agents that BuildDog starts use BuildDog’s own folder, whatever the person exported', () => {
  const exported = { ...mac, env: { CLAUDE_CONFIG_DIR: '/Users/dev/claude-work', CODEX_HOME: '/Users/dev/codex-home' } }
  for (const context of [mac, linux, windows, exported]) {
    for (const runtime of AGENT_CONFIG_RUNTIMES) {
      const expected = agentConfigVariable(runtime)
        ? builddogAgentConfigDir(runtime, context)
        : globalAgentConfigDir(runtime, context)
      assert.equal(agentConfigDir(runtime, context), expected, runtime)
    }
  }
  // A runtime whose variable is not known keeps its global folder: no launch can move it.
  assert.equal(agentConfigDir('gemini', mac), '/Users/dev/.gemini')
})

test('a launch sets each known variable to the runtime’s folder, and nothing for the rest', () => {
  assert.deepEqual(agentConfigLaunchEnv('claude', mac), { CLAUDE_CONFIG_DIR: '/Users/dev/.builddog/agents/claude' })
  assert.deepEqual(agentConfigLaunchEnv('kimi', linux), { KIMI_CODE_HOME: '/home/dev/.builddog/agents/kimi' })
  assert.deepEqual(agentConfigLaunchEnv('codex', windows), { CODEX_HOME: 'C:\\Users\\dev\\.builddog\\agents\\codex' })
  assert.deepEqual(agentConfigLaunchEnv('antigravity', mac), {})
  const exported = { ...mac, env: { GROK_HOME: '/Users/dev/grok-home' } }
  assert.deepEqual(agentConfigLaunchEnv('grok', exported), { GROK_HOME: '/Users/dev/.builddog/agents/grok' })
})

test('in a container that BuildDog made, the runtimes keep the folders in its volume of sign-ins', () => {
  const container: AgentConfigContext = {
    home: '/home/agent',
    env: { CLAUDE_CONFIG_DIR: '/studio-logins/claude', CODEX_HOME: '/studio-logins/codex' },
    platform: 'linux',
  }
  assert.equal(agentConfigDir('claude', container), '/studio-logins/claude')
  assert.equal(agentConfigDir('codex', container), '/studio-logins/codex')
  assert.deepEqual(agentConfigLaunchEnv('claude', container), {})
  assert.deepEqual(agentConfigLaunchEnv('kimi', container), {})
})

test("in a chat's own container, the runtimes keep their usual folders in its home", () => {
  const container: AgentConfigContext = { home: '/home/node', env: { ...CHAT_LOGINS_ENV }, platform: 'linux' }
  assert.equal(inBuilddogContainer(container.env), true)
  assert.equal(inBuilddogContainer(LOGINS_ENV), true)
  assert.equal(inBuilddogContainer({ CLAUDE_CONFIG_DIR: '/home/node/.claude' }), false)
  for (const runtime of ['claude', 'codex', 'grok'] as const) {
    assert.equal(agentConfigDir(runtime, container), `/home/node/.${runtime}`)
    assert.deepEqual(agentConfigLaunchEnv(runtime, container), {})
  }
  assert.equal(agentConfigDir('kimi', container), '/home/node/.kimi-code')
})

test('a launch on the far side works out the folder from its own home', () => {
  const lines = agentConfigShellLines('codex').join('\n')
  assert.match(lines, /export CODEX_HOME="\$HOME\/\.builddog"\/agents\/codex/)
  assert.match(lines, /mkdir -p "\$CODEX_HOME"/)
  assert.deepEqual(agentConfigShellLines('antigravity'), [])
  assert.deepEqual(agentConfigShellLines('generic-shell'), [])
})

test('a skill installed for every project goes into BuildDog’s folder for the runtime', () => {
  assert.equal(skillHarnessFolder('/Users/dev', 'claude', '.claude', mac), '/Users/dev/.builddog/agents/claude')
  assert.equal(skillHarnessFolder('/Users/dev/', 'codex', '.codex', mac), '/Users/dev/.builddog/agents/codex')
  // A project keeps the harness's own folder.
  assert.equal(skillHarnessFolder('/Users/dev/app', 'claude', '.claude', mac), '/Users/dev/app/.claude')
  assert.equal(skillHarnessFolder('/Users/dev/app', 'agents', '.agents', mac), '/Users/dev/app/.agents')
  // Nowhere that BuildDog’s setup has a folder the runtime reads.
  assert.equal(skillHarnessFolder('/Users/dev', 'agents', '.agents', mac), null)
  assert.equal(skillHarnessFolder('/Users/dev', 'cursor', '.cursor', mac), null)
  assert.equal(skillHarnessFolder('/Users/dev', 'gemini', '.gemini', mac), null)
})

test('BuildDog’s own folder for a runtime is in its agents folder', () => {
  assert.equal(builddogAgentConfigDir('claude', mac), '/Users/dev/.builddog/agents/claude')
  assert.equal(builddogAgentConfigDir('kimi', linux), '/home/dev/.builddog/agents/kimi')
  assert.equal(builddogAgentConfigDir('codex', windows), 'C:\\Users\\dev\\.builddog\\agents\\codex')
  // The person's variables say where their own folder is, not BuildDog's.
  const moved = { ...mac, env: { CODEX_HOME: '/Users/dev/codex-home' } }
  assert.equal(builddogAgentConfigDir('codex', moved), '/Users/dev/.builddog/agents/codex')
})

test('Claude’s state file is beside its folder, or inside a folder that its variable names', () => {
  assert.equal(globalClaudeStateFile(mac), '/Users/dev/.claude.json')
  assert.equal(globalClaudeStateFile(windows), 'C:\\Users\\dev\\.claude.json')
  const moved = { ...mac, env: { CLAUDE_CONFIG_DIR: '/Users/dev/claude-work,/Users/dev/other' } }
  assert.equal(globalClaudeStateFile(moved), '/Users/dev/claude-work/.claude.json')
  // The Claude that BuildDog starts keeps it inside its folder, which its variable names.
  assert.equal(agentClaudeStateFile(mac), '/Users/dev/.builddog/agents/claude/.claude.json')
  assert.equal(agentClaudeStateFile(moved), '/Users/dev/.builddog/agents/claude/.claude.json')
})

test('a folder in a home is named the same for a checkout', () => {
  assert.deepEqual(agentConfigFolderInHome('claude'), ['.claude'])
  assert.deepEqual(agentConfigFolderInHome('opencode'), ['.config', 'opencode'])
  assert.deepEqual(agentConfigFolderInHome('kimi'), ['.kimi-code'])
})

test('a skill harness’s id is a runtime only when it names one', () => {
  assert.equal(isAgentConfigRuntime('claude'), true)
  assert.equal(isAgentConfigRuntime('grok'), true)
  assert.equal(isAgentConfigRuntime('agents'), false)
  assert.equal(isAgentConfigRuntime('generic-shell'), false)
})

test('every agent that a bundled plugin starts has a runtime folder', () => {
  const plugins = join(process.cwd(), 'resources', 'plugins')
  // Muse declares no agent state, so BuildDog does not start it; the shell runs no agent.
  const notStarted = new Set(['muse', 'generic-shell'])
  for (const id of readdirSync(plugins)) {
    const manifest = JSON.parse(readFileSync(join(plugins, id, 'plugin.json'), 'utf8')) as { id: string }
    if (notStarted.has(manifest.id)) {
      assert.equal(agentConfigRuntimeOfCli(manifest.id), null, manifest.id)
      continue
    }
    assert.ok(agentConfigRuntimeOfCli(manifest.id), `${manifest.id} has no runtime folder`)
  }
  // The runtimes that run the `claude` binary share Claude's folder.
  assert.equal(agentConfigRuntimeOfCli('kimi-claude'), 'claude')
  assert.equal(agentConfigRuntimeOfCli('zai'), 'claude')
  assert.equal(agentConfigRuntimeOfCli('claude-agent'), 'claude')
  assert.equal(agentConfigRuntimeOfCli('kimi-code'), 'kimi')
  assert.equal(agentConfigRuntimeOfCli('toString'), null)
})

test('Cursor’s skills are read from its folder in the home, which it reads whatever its variable says', () => {
  const context = { home: '/Users/dev', env: {}, platform: 'darwin' as const }
  assert.equal(agentSkillsReadDir('cursor', context), '/Users/dev/.cursor')
  assert.equal(agentSkillsReadDir('claude', context), '/Users/dev/.builddog/agents/claude')
})

// A machine that uses the person's global setup instead of BuildDog's own.
const macGlobal: AgentConfigContext = { ...mac, setup: 'global' }

test('in global mode every agent that BuildDog starts uses the runtime’s global folder', () => {
  for (const runtime of AGENT_CONFIG_RUNTIMES) {
    assert.equal(agentConfigDir(runtime, macGlobal), GLOBAL_ON_MAC[runtime], runtime)
    assert.equal(agentSkillsReadDir(runtime, macGlobal), GLOBAL_ON_MAC[runtime], runtime)
  }
  // The person's own variable still moves it, as in their terminal.
  assert.equal(
    agentConfigDir('claude', { ...macGlobal, env: { CLAUDE_CONFIG_DIR: '/Users/dev/claude-home' } }),
    '/Users/dev/claude-home',
  )
  assert.equal(agentClaudeStateFile(macGlobal), '/Users/dev/.claude.json')
})

test('in global mode a launch sets no folder variable, here or on the far side', () => {
  for (const runtime of AGENT_CONFIG_RUNTIMES) assert.deepEqual(agentConfigLaunchEnv(runtime, macGlobal), {}, runtime)
  for (const cli of ['claude-code', 'codex', 'opencode', 'grok', 'kimi-code'])
    assert.deepEqual(agentConfigShellLines(cli, 'global'), [], cli)
  assert.notDeepEqual(agentConfigShellLines('claude-code', 'builddog'), [])
})

test('in global mode a skill installed for every project goes into the harness’s folder in the home', () => {
  assert.equal(skillHarnessFolder('/Users/dev', 'claude', '.claude', macGlobal), '/Users/dev/.claude')
  assert.equal(skillHarnessFolder('/Users/dev', 'cursor', '.cursor', macGlobal), '/Users/dev/.cursor')
  assert.equal(skillHarnessFolder('/Users/dev', 'agents', '.agents', macGlobal), '/Users/dev/.agents')
  assert.equal(skillHarnessFolder('/Users/dev/app', 'claude', '.claude', macGlobal), '/Users/dev/app/.claude')
})
