#!/usr/bin/env node
// Agent config folder gate: one module says where each runtime's folder is.
//
// `src/server/platform/agent-config-dirs.ts` answers where an agent runtime
// keeps its config folder (`~/.claude`, `~/.codex` and the rest) for the
// agents that BuildDog starts, and where the person's own folder is. Every
// path into one of those folders is built from its answer, so that when the
// folder moves, every runtime moves with it and none is left behind. Outside
// that module, this fails on:
//   - a runtime's folder name written as a path, such as `'.claude'`,
//     `'.codex/config.toml'`, `` `${home}/.grok` ``, `'.claude.json'` or
//     `'.config', 'opencode'`;
//   - a read of the variable that moves a runtime's folder, such as
//     `env.CLAUDE_CONFIG_DIR` or `env['CODEX_HOME']`.
//
// A project has folders of the same names (a repository's `.claude/` or
// `.codex/`), and those are not the runtime's config folder. A line that
// builds one says so with `agent-config-dir-allow: <reason>`, on the line or
// on a comment line just above it. The reason is required. Comment lines,
// tests and the renderer are not scanned. Exit 1 with `file:line: rule`
// findings, 0 otherwise.
//
// `--root <dir>` scans that tree instead of this checkout.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const rootFlag = process.argv.indexOf('--root')
const root = rootFlag !== -1 ? process.argv[rootFlag + 1] : process.cwd()

const MODULE = 'src/server/platform/agent-config-dirs.ts'
const DIRS = ['src/main', 'src/server', 'src/shared', 'src/preload', 'packages']
const SKIP_DIRS = new Set(['node_modules', 'dist', 'out', '__fixtures__', 'copy', 'test', 'tests', 'templates'])

const FOLDER = String.raw`\.(?:claude|codex|cursor|gemini|grok|kimi-code)`
const VARIABLE = String.raw`(?:CLAUDE_CONFIG_DIR|CODEX_HOME|OPENCODE_CONFIG_DIR|CURSOR_CONFIG_DIR|GROK_HOME|KIMI_CODE_HOME)`

const RULES = [
  [
    'folder-name',
    new RegExp(String.raw`(?:['"\x60]|[/\\])${FOLDER}(?:['"\x60/\\]|\.json\b)`),
    "build a runtime's folder with agentConfigDir (src/server/platform/agent-config-dirs.ts)",
  ],
  [
    'folder-name',
    /['"`/\\]\.config['"`/\\][^\n]*\bopencode\b/,
    "build a runtime's folder with agentConfigDir (src/server/platform/agent-config-dirs.ts)",
  ],
  [
    'folder-variable',
    new RegExp(String.raw`\.${VARIABLE}\b|\[\s*['"\x60]${VARIABLE}['"\x60]\s*\]`),
    "a runtime's folder variable is read in src/server/platform/agent-config-dirs.ts",
  ],
]

const ALLOW = /agent-config-dir-allow:\s*\S/
const COMMENT = /^\s*(\/\/|\*|\/\*)/

function* walk(dir) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (!SKIP_DIRS.has(entry)) yield* walk(full)
    } else if (/\.(ts|tsx|mjs|js)$/.test(entry) && !/\.test(-helper)?\.|\.d\.ts$/.test(entry)) yield full
  }
}

const violations = []
let scanned = 0
for (const dir of DIRS) {
  for (const file of walk(join(root, dir))) {
    const path = relative(root, file).split(sep).join('/')
    if (path === MODULE) continue
    scanned += 1
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((line, index) => {
      if (COMMENT.test(line)) return
      // A reviewed exception says why, on its line or on the comment line above it.
      if (ALLOW.test(line) || (index > 0 && COMMENT.test(lines[index - 1]) && ALLOW.test(lines[index - 1]))) return
      for (const [rule, pattern, message] of RULES) {
        if (pattern.test(line)) {
          violations.push(`${path}:${index + 1}: [${rule}] ${message}`)
          break
        }
      }
    })
  }
}

if (violations.length > 0) {
  console.error('Agent config folder gate failed:')
  for (const violation of violations) console.error(`  ${violation}`)
  console.error("  A project's own folder of the same name says so: `agent-config-dir-allow: <reason>`.")
  process.exit(1)
}
console.log(`lint-agent-config-dirs: ok (${scanned} files; 0 violations)`)
