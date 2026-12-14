// `plugin.offer_tool`: the card for a command-line tool that an agent needs.
// The agent names a tool by an id from BuildDog's list and nothing else, the
// check reads the tool's own answers, and the card's one button follows them.

import assert from 'node:assert/strict'

import { test } from 'vitest'

import type { McpToolResult } from '../../shared/modules/mcp-tools'
import { cliTool, cliToolInstallCommand, cliToolSignInCommand, runOnceAndExit } from '../../shared/cli-tools'
import { checkCliTool, type CliToolRun } from '../../server/git/cli-tool-check'
import {
  cliToolOfferAction,
  cliToolOfferId,
} from '../../renderer/src/components/panels/agentChat/pluginOffer/cliToolOfferModel'
import { CLI_TOOL_OFFER_TOOL, createCliToolOfferTool } from './cli-tool-offer'
import { createPluginTools } from './plugin-tools'
import { isStudioGatewayMutation } from './studio-gateway-tools'
import { localOnlyGatewayToolReason } from './tailnet/tailnet-scopes'

function structured(result: McpToolResult): Record<string, unknown> {
  return (result.structuredContent ?? {}) as Record<string, unknown>
}

test('the offer answers the tool as BuildDog lists it, and refuses a tool or a command that it does not list', async () => {
  const offer = createCliToolOfferTool()
  const answer = structured(await offer.handler({ toolId: 'gh' }, {} as never))
  assert.equal(answer.ok, true)
  assert.equal(answer.name, 'GitHub CLI')
  assert.equal(answer.description, cliTool('gh').description)

  for (const toolId of ['curl', 'gh; rm -rf ~', '', undefined]) {
    const refused = await offer.handler({ toolId }, {} as never)
    assert.equal(refused.isError, true, String(toolId))
  }
})

test('the offer sits with the plugin tools, changes nothing, and stays with agents on this machine', () => {
  const names = createPluginTools({} as never).map((tool) => tool.name)
  assert.deepEqual(names, ['plugin.search', 'plugin.offer', CLI_TOOL_OFFER_TOOL])
  assert.equal(isStudioGatewayMutation(CLI_TOOL_OFFER_TOOL), false)
  assert.notEqual(localOnlyGatewayToolReason(CLI_TOOL_OFFER_TOOL), null)
  assert.notEqual(localOnlyGatewayToolReason(CLI_TOOL_OFFER_TOOL, true), null)
})

function runs(answers: Record<string, CliToolRun>) {
  const asked: string[] = []
  return {
    asked,
    deps: {
      run: async (binary: string, args: readonly string[]) => {
        const key = [binary, ...args].join(' ')
        asked.push(key)
        return answers[key] ?? { found: false, code: -1, output: '' }
      },
    },
  }
}

test('the check says a tool is missing, installed but signed out, or ready', async () => {
  const missing = runs({})
  assert.deepEqual(await checkCliTool('gh', missing.deps), { toolId: 'gh', installed: false, signedIn: null })
  assert.deepEqual(missing.asked, ['gh --version'])

  const signedOut = runs({
    'gh --version': { found: true, code: 0, output: 'gh version 2.0.0' },
    'gh auth status': { found: true, code: 1, output: 'You are not logged into any GitHub hosts.' },
  })
  assert.deepEqual(await checkCliTool('gh', signedOut.deps), { toolId: 'gh', installed: true, signedIn: false })

  // wrangler answers 0 either way, and says in words whether it holds a sign-in.
  const wrangler = runs({
    'wrangler --version': { found: true, code: 0, output: '4.0.0' },
    'wrangler whoami': { found: true, code: 0, output: 'You are not authenticated. Please run `wrangler login`.' },
  })
  assert.deepEqual(await checkCliTool('wrangler', wrangler.deps), {
    toolId: 'wrangler',
    installed: true,
    signedIn: false,
  })

  // adb has no sign-in, so it is ready as soon as it is there.
  const adb = runs({ 'adb --version': { found: true, code: 0, output: 'Android Debug Bridge version 1.0.41' } })
  assert.deepEqual(await checkCliTool('adb', adb.deps), { toolId: 'adb', installed: true, signedIn: null })
})

test('the card offers Install, then Sign in, then rests', () => {
  assert.equal(cliToolOfferId({ toolId: 'wrangler' }), 'wrangler')
  assert.equal(cliToolOfferId({ toolId: 'npm' }), null)
  assert.equal(cliToolOfferId(null), null)
  assert.equal(cliToolOfferAction({ installed: false, signedIn: null }), 'install')
  assert.equal(cliToolOfferAction({ installed: true, signedIn: false }), 'sign-in')
  assert.equal(cliToolOfferAction({ installed: true, signedIn: true }), 'ready')
  assert.equal(cliToolOfferAction({ installed: true, signedIn: null }), 'ready')
})

test('on Windows the terminal reads PATH again first, so a tool installed a moment ago is found', () => {
  const gh = cliTool('gh')
  assert.match(
    cliToolInstallCommand(gh, 'win32'),
    /GetEnvironmentVariable\('Path','Machine'\).*winget install --id GitHub\.cli -e$/u,
  )
  assert.match(cliToolSignInCommand(gh, 'win32') ?? '', /GetEnvironmentVariable.*gh auth login --web$/u)
  assert.equal(cliToolInstallCommand(gh, 'darwin'), 'brew install gh')
  assert.equal(cliToolSignInCommand(gh, 'linux'), 'gh auth login --web')
  assert.equal(cliToolSignInCommand(cliTool('adb'), 'darwin'), null)
})

test('a run ends the terminal with its own outcome in any shell, and Windows keeps the terminal PATH', () => {
  assert.equal(runOnceAndExit('brew install gh', 'darwin'), "exec sh -c 'brew install gh'")
  assert.equal(runOnceAndExit("echo 'hi'", 'linux'), "exec sh -c 'echo '\\''hi'\\'''")
  assert.match(runOnceAndExit('gh auth login --web', 'win32'), /; if \(\$\?\) \{ exit 0 \} else \{ exit 1 \}$/u)
  assert.match(cliToolSignInCommand(cliTool('gh'), 'win32') ?? '', /\+ ';' \+ \$env:Path; gh auth login --web$/u)
})
