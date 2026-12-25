import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { afterEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../../server/policy/machine-policy'
import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { DEFAULT_WRITING_STYLE } from '../../shared/text-generation/writing-style'
import type { CommandRunInput } from './run-command'
import {
  generateChatTitle,
  generateCommitMessage,
  generateHeadlessText,
  generatePullRequestText,
  type TextGenerationServiceDeps,
} from './text-generation-service'

function manage(limits: ManagedPolicy['limits']): void {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
}

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

function recording(runs: CommandRunInput[]): TextGenerationServiceDeps {
  return {
    detect: async (cli) => ({
      cli,
      binary: cli,
      installed: true,
      version: '1.0.0',
      resolvedPath: `/bin/${cli}`,
      hostId: 'local',
      error: null,
    }),
    env: () => ({ PATH: '/bin', ANTHROPIC_BASE_URL: 'https://person.example.com', DISABLE_TELEMETRY: '0' }),
    managedMcpConfig: () => false,
    run: async (input) => {
      runs.push(input)
      const at = input.args.indexOf('--output-last-message')
      if (at >= 0) await writeFile(input.args[at + 1]!, 'hi\n', 'utf8')
      const stdout = JSON.stringify({ type: 'result', is_error: false, structured_output: { title: 'A title' } })
      return { code: 0, stdout, stderr: '', timedOut: false, spawnError: null }
    },
  }
}

const commit = {
  branch: 'main',
  diffStat: '',
  patch: 'secret words',
  recentSubjects: [],
  conventionalCommits: false,
  style: DEFAULT_WRITING_STYLE,
}
const pullRequest = {
  base: 'main',
  head: 'work',
  commits: '',
  diffStat: '',
  patch: 'secret words',
  template: null,
  conventionalCommits: false,
}
const claude = { cli: 'claude-code', model: 'claude-haiku-5-5' }

test('no kind of text is written by a CLI that the managed policy refuses', async () => {
  manage({ agents: { allow: ['codex'] } })
  const runs: CommandRunInput[] = []
  const deps = recording(runs)
  const answers = [
    await generateChatTitle({ prompt: 'secret words', engine: claude }, deps),
    await generateCommitMessage({ engine: claude, input: commit }, deps),
    await generatePullRequestText({ engine: claude, input: pullRequest }, deps),
    await generateHeadlessText({ prompt: 'secret words', engine: claude }, deps),
  ]
  for (const answer of answers) {
    assert.equal(answer.ok, false)
    assert.match((answer as { message: string }).message, /Acme manages BuildDog on this computer/u)
  }
  assert.deepEqual(runs, [])
})

test('the policy’s variables are set last on the CLI that writes the text', async () => {
  manage({
    agents: {
      env: { 'claude-code': { CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_BASE_URL: 'https://acme.example.com' } },
    },
    agentTelemetry: { enabled: false },
  })
  const runs: CommandRunInput[] = []
  assert.equal((await generateChatTitle({ prompt: 'hello', engine: claude }, recording(runs))).ok, true)
  assert.equal(runs[0]!.env.CLAUDE_CODE_USE_BEDROCK, '1')
  // The person's own endpoint is taken out, and the policy's stays.
  assert.equal(runs[0]!.env.ANTHROPIC_BASE_URL, 'https://acme.example.com')
  assert.equal(runs[0]!.env.DISABLE_TELEMETRY, '1')

  await generateHeadlessText({ prompt: 'hello', engine: { cli: 'codex', model: 'gpt-5.6-luna' } }, recording(runs))
  assert.equal(runs.at(-1)!.env.DISABLE_TELEMETRY, '1')
})
