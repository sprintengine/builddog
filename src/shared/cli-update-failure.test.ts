import assert from 'node:assert/strict'
import { test } from 'vitest'

import { CLI_UPDATE_FAILURE_LINE_MAX_CHARS, cliUpdateFailureSentence, tellingFailureLine } from './cli-update-failure'

test('a Homebrew refusal is said in its own words, named as Homebrew', () => {
  const log = [
    '$ brew upgrade --cask codex',
    '==> Upgrading 1 outdated package:',
    "\u001b[31mError:\u001b[0m It seems there is already a Binary at '/opt/homebrew/bin/codex'.",
    '',
  ].join('\n')
  assert.equal(
    cliUpdateFailureSentence(log, 'Codex'),
    "Homebrew stopped: It seems there is already a Binary at '/opt/homebrew/bin/codex'.",
  )
})

test('the last telling line wins, and npm’s own labels are dropped', () => {
  const log =
    '$ npm install -g @openai/codex@latest\nnpm error code EACCES\nnpm error permission denied, mkdir /usr/lib/node_modules\nnpm error A complete log of this run can be found in: /Users/dev/.npm/_logs/x.log\n'
  assert.equal(tellingFailureLine(log), 'permission denied, mkdir /usr/lib/node_modules')
  assert.match(
    cliUpdateFailureSentence('$ codex update\nUpdate failed: could not reach the release server\n', 'Codex') ?? '',
    /^Codex stopped: Update failed: could not reach the release server\.$/,
  )
})

test('"not found" counts; progress does not, and nothing telling is no sentence', () => {
  assert.equal(
    tellingFailureLine('$ claude update\nchecking…\nclaude: command not found\n'),
    'claude: command not found',
  )
  assert.equal(cliUpdateFailureSentence('$ codex update\nDownloading 64%\n', 'Codex'), null)
  assert.equal(cliUpdateFailureSentence('', 'Codex'), null)
})

test('a long line is cut to a sentence’s length', () => {
  const line = tellingFailureLine(`$ brew upgrade codex\nError: ${'x'.repeat(400)}`)
  assert.equal(line?.length, CLI_UPDATE_FAILURE_LINE_MAX_CHARS)
  assert.ok(line?.endsWith('…'))
})
