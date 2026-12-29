// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { EnvironmentChatSourceView } from '../../workspace/otherMachines/remoteSessionsModel'

let sources: EnvironmentChatSourceView[] = []
vi.mock('../../../studio/environmentStudio', async (original) => ({
  ...(await original<object>()),
  chatSourcesAvailable: () => true,
}))
vi.mock('../../workspace/otherMachines/environmentChatsNow', async (original) => ({
  ...(await original<object>()),
  environmentChatSourceViews: () => sources,
}))

import { subscribeChatLinkOpenRequest } from '../../workspace/otherMachines/environmentChatOpenRequest'
import { collectChips } from './composerChips'
import { ComposerField, type ComposerFieldHandle } from './ComposerField'
import { ConversationMarkdown } from './conversationLinks'
import { pastedChatReference } from './pastedChatLink'

const source = (environmentId: string, machineName: string, chats: Record<string, string>) =>
  ({
    route: environmentId,
    environmentId,
    machineName,
    entry: {
      browse: { workspaces: Object.entries(chats).map(([id, name]) => ({ id, name })) },
      conversations: [],
    },
  }) as unknown as EnvironmentChatSourceView

const THERE = 'builddog://chat/env-there/ws-1'

let root: Root
let host: HTMLDivElement
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sources = [
    source('env-here', 'mac-mini', { 'ws-1': 'Another chat' }),
    source('env-there', 'build-box', { 'ws-1': 'Fix the login' }),
  ]
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})
const draw = (text: string, userText = false) =>
  act(async () => root.render(<ConversationMarkdown text={text} userText={userText} />))

test('a bare link says the title of the chat on the machine it names, in a message and in a reply', async () => {
  for (const userText of [true, false]) {
    for (const text of [`See ${THERE}, please.`, `See <${THERE}>, please.`]) {
      await draw(text, userText)
      expect(host.textContent).toBe('See Fix the login, please.')
    }
  }
  const opened = vi.fn()
  const stop = subscribeChatLinkOpenRequest(opened)
  await act(async () => host.querySelector('button')!.click())
  stop()
  expect(opened).toHaveBeenCalledWith({ kind: 'chat', environmentId: 'env-there', chatId: 'ws-1', agentId: null })
})

test('a link keeps the words it was given, and one to a chat no machine lists still reads as a chat', async () => {
  await draw(`[that one](${THERE}) and builddog://chat/env-gone/ws-9`)
  expect([...host.querySelectorAll('button')].map((link) => link.textContent)).toEqual(['that one', 'Chat'])
})

test('pasting only a chat link types its titled reference; any other paste, or one inside a link, is left alone', async () => {
  // jsdom lays nothing out, and the editor measures the caret that it scrolls to.
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList
  let draft = ''
  const paste = async (value: string, text: string) => {
    draft = value
    await act(async () =>
      root.render(<ComposerField key={value + text} value={value} onChange={(next) => void (draft = next)} />),
    )
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: { getData: (type: string) => (type === 'text/plain' ? text : ''), items: [], files: [], types: [] },
    })
    await act(async () => void host.querySelector('.cm-content')!.dispatchEvent(event))
    return draft
  }
  expect(await paste('see ', `${THERE}\n`)).toBe(`see [Fix the login](${THERE})`)
  expect(await paste('[it](', THERE)).not.toContain('Fix the login')
  expect(await paste('', `look at ${THERE}`)).not.toContain('Fix the login')
  expect(await paste('', 'builddog://chat/env-gone/ws-9')).not.toContain('](')
})

test('a draft draws a reference as its chip, on the caret’s line too, and the text behind it is what is sent', async () => {
  let draft = `see [Fix the login](${THERE}) and builddog://chat/env-here/ws-1 now`
  const field = React.createRef<ComposerFieldHandle>()
  await act(async () =>
    root.render(<ComposerField ref={field} value={draft} onChange={(next) => void (draft = next)} />),
  )
  await act(async () => field.current!.focus())
  const chips = () => [...host.querySelectorAll('.cm-chat-chip button')].map((chip) => chip.textContent)
  expect(chips()).toEqual(['Fix the login', 'Another chat'])
  expect(host.querySelector('.cm-content')!.textContent).toBe('see Fix the login and Another chat now')
  const opened = vi.fn()
  const stop = subscribeChatLinkOpenRequest(opened)
  await act(async () => host.querySelector<HTMLElement>('.cm-chat-chip button')!.click())
  stop()
  expect(opened).toHaveBeenCalledWith({ kind: 'chat', environmentId: 'env-there', chatId: 'ws-1', agentId: null })
  expect(draft).toContain(`[Fix the login](${THERE})`)
})

test('an address inside a link that is being typed, or inside code, is not a chip', () => {
  const kinds = (text: string) => collectChips(text).map((chip) => chip.token)
  expect(kinds(`[it](${THERE}`)).toEqual([])
  expect(kinds(`\`${THERE}\``)).toEqual([])
  expect(kinds(`${THERE} and [it](${THERE})`)).toEqual([THERE, `[it](${THERE})`])
})

test('the menu’s Paste, which hands over the draft before it, leaves an address inside a link alone too', () => {
  expect(pastedChatReference(THERE, 'see ')).toBe(`[Fix the login](${THERE})`)
  expect(pastedChatReference(THERE, '[it](')).toBeNull()
})
