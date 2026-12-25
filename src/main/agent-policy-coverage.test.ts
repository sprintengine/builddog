import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'

// A guardrail on the managed policy. Whatever starts an agent CLI hands it the
// folder of its BuildDog setup, or names the program to the Claude Agent SDK.
// So every file that does either of those also has to ask the policy whether
// the CLI may start, and set the variables that the policy pins for it. A file
// that leaves one of the two to another file is listed here with the reason.
const STARTS_AN_AGENT = /\b(?:prepareAgentConfigLaunchEnv|agentConfigShellLines)\(|\bpathToClaudeCodeExecutable:/
const ASKS_THE_POLICY = /\bagentPolicyRefusal\(/
const PINS_THE_VARIABLES = /\b(?:withPolicyAgentEnv|cliProbeEnv|probeEnv)\(/

const ELSEWHERE: Record<string, string> = {
  'server/platform/agent-config-dirs.ts': 'defines the setup folders and starts nothing',
  'main/providers/claude-agent-provider.ts': 'conversation-runtime.ts asks before any chat starts',
  'main/model-discovery/agent-sdk-probe.ts': 'model-discovery/service.ts leaves out the CLIs that the policy refuses',
  'main/conversation-commands/claude.ts': 'conversation-commands/probe.ts asks before it reads the commands',
}

const SRC = join(import.meta.dirname, '..')

test('every file that starts an agent CLI asks the managed policy first and pins its variables', () => {
  const missing = ['main', 'server']
    .flatMap((part) =>
      readdirSync(join(SRC, part), { recursive: true, encoding: 'utf8' }).map((name) =>
        join(part, name).split('\\').join('/'),
      ),
    )
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .filter((name) => {
      const source = readFileSync(join(SRC, name), 'utf8')
      return STARTS_AN_AGENT.test(source) && !(ASKS_THE_POLICY.test(source) && PINS_THE_VARIABLES.test(source))
    })
  assert.deepEqual(missing.sort(), Object.keys(ELSEWHERE).sort())
})
