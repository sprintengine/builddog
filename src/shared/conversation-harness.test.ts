import { expect, test } from 'vitest'
import {
  cliForConversationProvider,
  conversationClis,
  conversationPermissionModes,
  conversationPermissionPresetRefusals,
  conversationProviderForCli,
  conversationSignIn,
} from './conversation-harness'

test('Kimi Code has a chat runtime, its own Kimi Code agent provider', () => {
  expect(conversationProviderForCli('kimi-code')).toBe('kimi-code-agent')
  expect(cliForConversationProvider('kimi-code-agent')).toBe('kimi-code')
  expect(conversationClis()).toEqual(['claude-code', 'codex', 'cursor', 'opencode', 'grok', 'kimi-code', 'antigravity'])
})

test('Antigravity has a chat runtime, its own Antigravity agent provider', () => {
  expect(conversationProviderForCli('antigravity')).toBe('antigravity-agent')
  expect(cliForConversationProvider('antigravity-agent')).toBe('antigravity')
})

test('an Antigravity chat refuses Manual and Auto with the reason, and runs no other mode of its own', () => {
  expect(conversationPermissionPresetRefusals('antigravity')).toEqual({
    manual: 'BuildDog can’t confirm yet that Antigravity asks before every change in a chat.',
    auto: "BuildDog can’t confirm yet which of Antigravity's own modes matches Auto in a chat.",
  })
  expect(conversationPermissionModes('antigravity')).toEqual([])
})

test('the Kimi K3 runtime that rides Claude Code has no chat runtime of its own', () => {
  expect(conversationProviderForCli('kimi-claude')).toBeNull()
})

test('a Kimi Code chat refuses Manual with the reason, and runs no other mode of its own', () => {
  expect(conversationPermissionPresetRefusals('kimi-code')).toEqual({
    manual: 'Kimi Code edits files in a git project without asking, so it can’t ask before every change.',
  })
  expect(conversationPermissionModes('kimi-code')).toEqual([])
})

test('Claude Code, Kimi Code, Grok Build and Antigravity chats sign in through their own CLI; the others have no sign-in to open', () => {
  expect(conversationSignIn('claude-code')).toEqual({ name: 'Claude Code', args: ['auth', 'login'] })
  expect(conversationSignIn('kimi-code')).toEqual({ name: 'Kimi Code', args: ['login'] })
  expect(conversationSignIn('grok')).toEqual({ name: 'Grok Build', args: ['login'] })
  expect(conversationSignIn('antigravity')).toEqual({ name: 'Antigravity', args: ['acp', '--login'] })
  for (const cli of ['codex', 'cursor', 'opencode', null, 'toString']) expect(conversationSignIn(cli)).toBeNull()
})

test('an agent that the person added has a chat runtime by its id alone, which refuses Manual and Auto', () => {
  expect(conversationProviderForCli('acp-my-tool')).toBe('acp-my-tool-agent')
  expect(cliForConversationProvider('acp-my-tool-agent')).toBe('acp-my-tool')
  expect(Object.keys(conversationPermissionPresetRefusals('acp-my-tool'))).toEqual(['manual', 'auto'])
  expect(conversationPermissionModes('acp-my-tool')).toEqual([])
  // Neither is one: a provider's own id, and an id that no name makes.
  expect(conversationProviderForCli('acp-my-tool-agent')).toBeNull()
  expect(conversationProviderForCli('acp-My_Tool')).toBeNull()
})
