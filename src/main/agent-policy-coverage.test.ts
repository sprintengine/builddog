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

/** The files of the shell and the server whose source passes `wanted`. */
function filesWhere(wanted: (source: string) => boolean): string[] {
  return ['main', 'server']
    .flatMap((part) =>
      readdirSync(join(SRC, part), { recursive: true, encoding: 'utf8' }).map((name) =>
        join(part, name).split('\\').join('/'),
      ),
    )
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .filter((name) => wanted(readFileSync(join(SRC, name), 'utf8')))
    .sort()
}

test('every file that starts an agent CLI asks the managed policy first and pins its variables', () => {
  const missing = filesWhere(
    (source) => STARTS_AN_AGENT.test(source) && !(ASKS_THE_POLICY.test(source) && PINS_THE_VARIABLES.test(source)),
  )
  assert.deepEqual(missing, Object.keys(ELSEWHERE).sort())
})

// The other half: a tool that runs without anyone being asked. A tool that is
// named to run unasked, an approval that code answers with yes, and a request
// that a mode answers are each held to the policy's cap. A file that does one
// of them asks the cap itself, or is listed here with the reason why not.
const SKIPS_ASKING =
  /\ballowedTools\b|\btools === 'auto'|\bpermissionModeAllows\(|\bapproved: true\b(?! as const)|\bbehavior: 'allow'|\bapprovalRules\s*\.match\(/
const ASKS_THE_CAP = /\b(?:withPolicyPermissionCap|unaskedToolsRefusal)\(/

const HANDS_ON = 'hands the tools on to conversation-runtime.ts, which drops them under the cap'
const SKILL = "reads what a skill's own file declares, to show it, and allows nothing"
const CAPPED_ELSEWHERE: Record<string, string> = {
  'main/conversation-ipc-inputs.ts': HANDS_ON,
  'main/conversation-launch-service.ts': HANDS_ON,
  'main/module-host/module-conversation-service.ts': HANDS_ON,
  'main/studio-rpc/studio-conversation-backend.ts': HANDS_ON,
  'server/core/environment-chat-calls.ts': HANDS_ON,
  'server/rpc/studio-rpc-router.ts': HANDS_ON,
  'main/providers/conversation-provider-adapter.ts': 'declares the field that conversation-runtime.ts fills',
  'main/providers/claude-agent-provider.ts':
    'takes the tools from conversation-runtime.ts, and answers yes for a person or for the Bypass that it was given',
  'main/providers/acp-conversation-provider.ts': "reports a person's answer to a question",
  'main/providers/mock-conversation-provider.ts': 'reports the answer that the runtime gave it',
  'server/core/conversation-host.ts': "passes a person's answer to a question on",
  'main/skills/index.ts': SKILL,
  'main/skills/local-source.ts': SKILL,
  'main/skills/scan.ts': SKILL,
}

test('every file that can let a tool run without asking is held to the cap of the managed policy', () => {
  const missing = filesWhere((source) => SKIPS_ASKING.test(source) && !ASKS_THE_CAP.test(source))
  assert.deepEqual(missing, Object.keys(CAPPED_ELSEWHERE).sort())
})

test('the saved rules answer in one place, which asks the policy whether they may', () => {
  const answering = filesWhere((source) => /\bapprovalRules\s*\.match\(/.test(source))
  assert.deepEqual(answering, ['main/conversation-runtime.ts'])
  assert.match(readFileSync(join(SRC, answering[0]!), 'utf8'), /\bsavedRulesRefusal\(/u)
})
