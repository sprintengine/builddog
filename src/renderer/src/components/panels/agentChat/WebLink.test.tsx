// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { BranchPullRequest } from '../../../../../shared/git/pull-request'
import { publishChatPanelFacts, type ChatPanelFacts } from './chatPanelStore'
import { ConversationLinkProvider } from './conversationLinks'
import { WebLink } from './WebLink'

let root: Root
let host: HTMLDivElement
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
})

async function restOn(link: React.ReactNode): Promise<string | null> {
  await act(async () => root.render(link))
  await act(async () => {
    host.querySelector('a')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    vi.advanceTimersByTime(500)
  })
  return document.querySelector('[role="tooltip"]')?.textContent ?? null
}

test('words that name another place say where the link goes before the click', async () => {
  const address = 'https://example.com/login'
  expect(
    await restOn(
      <WebLink href={address}>
        <strong>github.com</strong>
      </WebLink>,
    ),
  ).toBe(address)
})

test('words that are the address say nothing twice', async () => {
  expect(await restOn(<WebLink href="https://example.com/">example.com</WebLink>)).toBeNull()
})

test('a pull request of this chat’s says its title and state, and any other link only its address', async () => {
  const pr = {
    url: 'https://github.com/acme/app/pull/12',
    repoKey: 'github.com/acme/app',
    repoName: 'app',
    number: 12,
    title: 'Fix the lexer',
    state: 'merged',
    isDraft: false,
    openedAt: 0,
    stateAt: 0,
  } as BranchPullRequest
  publishChatPanelFacts('w', 'a', { pullRequests: [pr] } as unknown as ChatPanelFacts)
  const inChat = (href: string, words = href) => (
    <ConversationLinkProvider viewKey="view" workspaceId="w" agentId="a" cwd="" workspaceRoot="">
      <WebLink href={href}>{words}</WebLink>
    </ConversationLinkProvider>
  )
  // The same pull request, however the reply spells it.
  const shown = await restOn(inChat('https://github.com/Acme/App/pull/12/files'))
  expect(shown).toContain('Fix the lexer')
  expect(shown).toContain('#12 · merged')
  await act(async () => root.render(null))
  expect(await restOn(inChat('https://github.com/acme/app/pull/13', 'the fix'))).toBe(
    'https://github.com/acme/app/pull/13',
  )
  await act(async () => root.render(null))
  expect(await restOn(inChat('https://github.com/acme/app/pull/13'))).toBeNull()
  publishChatPanelFacts('w', 'a', null)
})
