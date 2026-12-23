// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { TranscriptEntry } from './conversationProjection'
import { ConversationLinkProvider } from './conversationLinks'
import {
  ConversationTransportProvider,
  localConversationTransport,
  type ConversationTransport,
} from './conversationTransport'
import { TurnErrorBlock } from './timelineRows'

// A config file a CLI could not read, on the chat's own machine: the card
// opens it there. A WSL distribution's file opens by the share its own
// Studio answers for, never as a path of this disk.

const opened = vi.hoisted(() => [] as { path: string; rootPath?: string }[])
vi.mock('../../../utils/openFileSurface', () => ({
  openFileSurface: (input: { path: string; rootPath?: string }) => opened.push(input),
}))

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  opened.length = 0
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const failed = {
  kind: 'assistant',
  id: 'a1',
  turnId: 'turn-1',
  text: '',
  reasoning: '',
  tools: [],
  status: 'failed',
  failureReason: 'provider',
  failureDetail: 'Could not parse config.toml',
  failure: { kind: 'config_unreadable', retryable: false, path: '/home/dev/.codex/config.toml' },
} as unknown as Extract<TranscriptEntry, { kind: 'assistant' }>

function onRoute(route: string): ConversationTransport {
  return { ...localConversationTransport, environment: { id: null, label: 'build-box', route } }
}

function draw(route: string) {
  act(() =>
    root.render(
      <ConversationTransportProvider value={onRoute(route)}>
        <ConversationLinkProvider viewKey="view" workspaceId="w" cwd="/home/dev/app" workspaceRoot="/home/dev/app">
          <TurnErrorBlock
            entry={failed}
            chrome={{ assistantName: 'Codex', retryTurnId: 'turn-1', onRetry: () => undefined, retryDisabled: false }}
          />
        </ConversationLinkProvider>
      </ConversationTransportProvider>,
    ),
  )
  return [...host.querySelectorAll('button')].find((button) => button.textContent === 'Open the file')
}

test('a WSL chat’s config failure opens the distribution’s file', () => {
  const button = draw('wsl:Ubuntu')
  expect(button).toBeDefined()
  act(() => button!.click())
  expect(opened.map((input) => input.path)).toEqual(['\\\\wsl.localhost\\Ubuntu\\home\\dev\\.codex\\config.toml'])
  expect(opened[0]?.rootPath).toBe('\\\\wsl.localhost\\Ubuntu\\home\\dev\\app')
})

test('an SSH machine’s config failure opens that machine’s file, by its address there', () => {
  const button = draw('ssh:build-box')
  act(() => button!.click())
  expect(opened.map((input) => input.path)).toEqual(['ssh://build-box/home/dev/.codex/config.toml'])
})

test('a paired desktop’s config failure opens that desktop’s file, by its address there', () => {
  const button = draw('tailnet:c1')
  act(() => button!.click())
  expect(opened.map((input) => input.path)).toEqual(['paired://c1/home/dev/.codex/config.toml'])
})

test('a chat on a machine that a paired desktop carries this window to opens that machine’s file', () => {
  const button = draw('relay:c1.env-desk-b-00000000000001')
  act(() => button!.click())
  expect(opened.map((input) => input.path)).toEqual([
    'paired://c1.env-desk-b-00000000000001/home/dev/.codex/config.toml',
  ])
})
