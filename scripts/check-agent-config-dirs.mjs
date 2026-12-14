#!/usr/bin/env node
// Agent config folder check: does each runtime's own variable keep it away
// from the person's global folder?
//
// BuildDog points every agent that it starts at the runtime's folder in its
// own setup (`~/.builddog/agents/<runtime>`), through the runtime's variable
// (`src/server/platform/agent-config-dirs.ts`). This script finds out what
// each installed CLI really does with that variable. For each one it makes a
// throwaway home, plants a marker in the runtime's global folder there and
// another in a stand-in for BuildDog's folder, starts the CLI with the
// variable set, and asks it which one it sees, with a command that lists its
// configuration and needs no sign-in and no model:
//
//   isolated  only the BuildDog folder's marker: the variable keeps it away.
//   adds      both markers: the variable adds a folder to the global one.
//   ignored   only the global marker: the variable does not move what was asked.
//   unclear   neither marker, or the CLI did not answer.
//
// It also plants a marker in the folders that some runtimes read beside their
// own (`~/.agents/skills`, and Claude's `~/.claude.json` and `~/.claude/skills`),
// and says which of them each runtime still reads.
//
// It runs in both of a machine's setups. In BuildDog's own setup the
// variable is set, as above. In the person's global setup it is not set, as
// BuildDog launches then, and every runtime must see only the global marker
// (`ignored` above): it behaves as it does in the person's terminal.
//
// The person's real home is never read or written: every CLI runs with
// `HOME` on the throwaway home. A CLI that is not installed is skipped.
// Gemini and Antigravity are not here, because their variable is not known.
//
// Usage:
//   node scripts/check-agent-config-dirs.mjs                 # every installed runtime
//   node scripts/check-agent-config-dirs.mjs --dir <folder>  # make the throwaway homes in <folder>
//   node scripts/check-agent-config-dirs.mjs --only codex,grok
//   node scripts/check-agent-config-dirs.mjs --json
//   node scripts/check-agent-config-dirs.mjs --mode global   # one setup only: builddog or global
//
// Exit 1 when a runtime's answer is not the one recorded in EXPECTED below,
// which is what the module and the design were built on: a CLI that changed
// how it reads its variable is then found, rather than assumed.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

const MARK_GLOBAL = 'bdcheck-global'
const MARK_BUILDDOG = 'bdcheck-builddog'
const MARK_AGENTS = 'bdcheck-agents-skills'
const MARK_CLAUDE = 'bdcheck-claude-global'

// What each runtime answered when this was written (codex-cli 0.161.0,
// Claude Code 2.1.336, opencode 1.18.32, cursor-agent 2026.12.04, grok 1.0.41,
// kimi-code 2.1.1). Cursor's variable moves only its own settings: it reads
// its MCP servers, hooks and skills from `~/.cursor` whatever it says.
const EXPECTED = {
  claude: 'isolated',
  codex: 'isolated',
  opencode: 'adds',
  cursor: 'ignored',
  grok: 'isolated',
  kimi: 'isolated',
}

function write(path, text) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

function skill(folder, name) {
  write(
    join(folder, name, 'SKILL.md'),
    `---\nname: ${name}\ndescription: A marker for the folder check.\n---\nNothing to do.\n`,
  )
}

const mcpJson = (name) => `${JSON.stringify({ mcpServers: { [name]: { command: 'true' } } })}\n`
const mcpToml = (name) => `[mcp_servers.${name}]\ncommand = "true"\n`

// The folders that some runtimes read beside their own, planted in every home.
function plantShared(home) {
  skill(join(home, '.agents', 'skills'), MARK_AGENTS)
  skill(join(home, '.claude', 'skills'), MARK_CLAUDE)
  write(join(home, '.claude.json'), mcpJson(MARK_CLAUDE))
}

const RUNTIMES = [
  {
    runtime: 'claude',
    binary: 'claude',
    variable: 'CLAUDE_CONFIG_DIR',
    plant(home, folder) {
      // Its servers live in `.claude.json`: beside its folder in the home, or inside a folder that its variable names.
      write(join(home, '.claude.json'), mcpJson(MARK_GLOBAL))
      write(join(folder, '.claude.json'), mcpJson(MARK_BUILDDOG))
    },
    probes: [['mcp', 'list']],
  },
  {
    runtime: 'codex',
    binary: 'codex',
    variable: 'CODEX_HOME',
    plant(home, folder) {
      write(join(home, '.codex', 'config.toml'), mcpToml(MARK_GLOBAL))
      write(join(folder, 'config.toml'), mcpToml(MARK_BUILDDOG))
    },
    // The second lists the skills that it hands the model, read from every folder it looks in.
    probes: [
      ['mcp', 'list'],
      ['debug', 'prompt-input'],
    ],
  },
  {
    runtime: 'opencode',
    binary: 'opencode',
    variable: 'OPENCODE_CONFIG_DIR',
    plant(home, folder) {
      const entry = (name) =>
        `${JSON.stringify({ mcp: { [name]: { type: 'local', command: ['true'], enabled: false } } })}\n`
      write(join(home, '.config', 'opencode', 'opencode.json'), entry(MARK_GLOBAL))
      write(join(folder, 'opencode.json'), entry(MARK_BUILDDOG))
    },
    probes: [
      ['debug', 'config'],
      ['debug', 'skill'],
    ],
  },
  {
    runtime: 'cursor',
    binary: 'cursor-agent',
    variable: 'CURSOR_CONFIG_DIR',
    plant(home, folder) {
      write(join(home, '.cursor', 'mcp.json'), mcpJson(MARK_GLOBAL))
      write(join(folder, 'mcp.json'), mcpJson(MARK_BUILDDOG))
    },
    probes: [['mcp', 'list']],
  },
  {
    runtime: 'grok',
    binary: 'grok',
    variable: 'GROK_HOME',
    plant(home, folder) {
      write(join(home, '.grok', 'config.toml'), mcpToml(MARK_GLOBAL))
      write(join(folder, 'config.toml'), mcpToml(MARK_BUILDDOG))
    },
    // Everything it discovers, from its own folder and from the other runtimes' folders it reads.
    probes: [['inspect', '--json']],
  },
  {
    runtime: 'kimi',
    binary: 'kimi',
    variable: 'KIMI_CODE_HOME',
    plant(home, folder) {
      write(join(home, '.kimi-code', 'config.toml'), `# ${MARK_GLOBAL}\n`)
      write(join(folder, 'config.toml'), `# ${MARK_BUILDDOG}\n`)
    },
    // It names the config file that it read, so the folders' paths are the markers.
    probes: [['doctor']],
    folderMarks: true,
  },
]

function argValue(name) {
  const index = process.argv.indexOf(name)
  return index === -1 ? null : process.argv[index + 1]
}

function onPath(binary) {
  const suffixes = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : ['']
  return (process.env.PATH ?? '')
    .split(delimiter)
    .some((folder) => folder && suffixes.some((suffix) => existsSync(join(folder, binary + suffix))))
}

function run(spec, home, folder, project, args, mode) {
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: home,
    USERPROFILE: home,
    TERM: 'dumb',
    NO_COLOR: '1',
    // In global mode BuildDog sets no folder variable.
    ...(mode === 'builddog' ? { [spec.variable]: folder } : {}),
  }
  if (process.env.SYSTEMROOT) env.SYSTEMROOT = process.env.SYSTEMROOT
  const result = spawnSync(spec.binary, args, {
    // Not the home: a CLI started there reads its global folder as the project's.
    cwd: project,
    env,
    encoding: 'utf8',
    timeout: 90_000,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  })
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`
}

function verdict(sawGlobal, sawBuilddog) {
  if (sawBuilddog && !sawGlobal) return 'isolated'
  if (sawBuilddog && sawGlobal) return 'adds'
  if (sawGlobal) return 'ignored'
  return 'unclear'
}

const only = argValue('--only')?.split(',') ?? null
const modeArg = argValue('--mode')
if (modeArg !== null && modeArg !== 'builddog' && modeArg !== 'global') {
  console.error('--mode is builddog or global.')
  process.exit(2)
}
const modes = modeArg ? [modeArg] : ['builddog', 'global']
const parent = argValue('--dir') ?? tmpdir()
mkdirSync(parent, { recursive: true })
const results = []

for (const mode of modes)
  for (const spec of RUNTIMES) {
    if (only && !only.includes(spec.runtime)) continue
    if (!onPath(spec.binary)) {
      results.push({ mode, runtime: spec.runtime, verdict: 'not installed', alsoReads: [] })
      continue
    }
    const root = mkdtempSync(join(parent, `agent-config-check-${mode}-${spec.runtime}-`))
    try {
      const home = join(root, 'home')
      const folder = join(home, 'builddog-folder', spec.runtime)
      mkdirSync(folder, { recursive: true })
      plantShared(home)
      spec.plant(home, folder)
      const project = join(root, 'project')
      mkdirSync(project, { recursive: true })
      const output = spec.probes.map((args) => run(spec, home, folder, project, args, mode)).join('\n')
      const globalMark = spec.folderMarks ? join(home, '.kimi-code') : MARK_GLOBAL
      const builddogMark = spec.folderMarks ? folder : MARK_BUILDDOG
      const result = verdict(output.includes(globalMark), output.includes(builddogMark))
      const alsoReads = [
        ...(output.includes(MARK_AGENTS) ? ['~/.agents/skills'] : []),
        ...(output.includes(MARK_CLAUDE) ? ["Claude's global folder"] : []),
      ]
      results.push({ mode, runtime: spec.runtime, verdict: result, alsoReads })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

let failed = false
for (const result of results) {
  const expected = result.mode === 'global' ? 'ignored' : EXPECTED[result.runtime]
  result.expected = expected
  result.ok = result.verdict === 'not installed' || result.verdict === expected
  if (!result.ok) failed = true
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(results, null, 2))
} else {
  for (const result of results) {
    const also = result.alsoReads.length > 0 ? `; also reads ${result.alsoReads.join(' and ')}` : ''
    const note = result.ok ? '' : ` (expected ${result.expected})`
    console.log(`${result.mode.padEnd(9)} ${result.runtime.padEnd(9)} ${result.verdict}${note}${also}`)
  }
}
process.exit(failed ? 1 : 0)
