// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest'

import { isCodeSurfaceTarget, shellAnswerTo, shellTakesChordFrom } from './keyTargetGate'

let composer: HTMLTextAreaElement
let monaco: HTMLTextAreaElement
let terminal: HTMLTextAreaElement
let plain: HTMLDivElement

beforeEach(() => {
  document.body.innerHTML = `
    <textarea id="composer"></textarea>
    <div class="monaco-editor"><textarea id="monaco"></textarea></div>
    <div data-terminal-surface><div class="xterm"><textarea id="terminal"></textarea></div></div>
    <div id="plain" tabindex="0"></div>
  `
  composer = document.getElementById('composer') as HTMLTextAreaElement
  monaco = document.getElementById('monaco') as HTMLTextAreaElement
  terminal = document.getElementById('terminal') as HTMLTextAreaElement
  plain = document.getElementById('plain') as HTMLDivElement
})

test('an editor and a terminal are code surfaces; the composer is not', () => {
  expect(isCodeSurfaceTarget(monaco)).toBe(true)
  expect(isCodeSurfaceTarget(terminal)).toBe(true)
  expect(isCodeSurfaceTarget(composer)).toBe(false)
  expect(isCodeSurfaceTarget(null)).toBe(false)
})

test('the settle chord is taken from the composer and the page, never from an editor or a terminal', () => {
  for (const platform of ['darwin', 'windows', 'linux'] as const) {
    expect(shellTakesChordFrom('chat.settle', composer, platform)).toBe(true)
    expect(shellTakesChordFrom('chat.settle', plain, platform)).toBe(true)
    expect(shellTakesChordFrom('chat.settle', monaco, platform)).toBe(false)
    expect(shellTakesChordFrom('chat.settle', terminal, platform)).toBe(false)
  }
})

test('the pane "+" chord is taken from the composer on macOS only, and never from an editor or a terminal', () => {
  expect(shellTakesChordFrom('pane.add', composer, 'darwin')).toBe(true)
  expect(shellTakesChordFrom('pane.add', composer, 'windows')).toBe(false)
  expect(shellTakesChordFrom('pane.add', composer, 'linux')).toBe(false)
  for (const platform of ['darwin', 'windows', 'linux'] as const) {
    expect(shellTakesChordFrom('pane.add', plain, platform)).toBe(true)
    expect(shellTakesChordFrom('pane.add', monaco, platform)).toBe(false)
    expect(shellTakesChordFrom('pane.add', terminal, platform)).toBe(false)
  }
})

test('the find chord is taken inside a chat, and left to everything else', () => {
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div data-chat-pane>
      <div id="transcript" tabindex="0"><p id="reply">words</p></div>
      <div id="chat-composer" contenteditable="true"></div>
      <div class="monaco-editor"><textarea id="chat-monaco"></textarea></div>
    </div>`,
  )
  for (const platform of ['darwin', 'windows', 'linux'] as const) {
    for (const id of ['transcript', 'reply', 'chat-composer'])
      expect(shellTakesChordFrom('chat.find', document.getElementById(id), platform)).toBe(true)
    // An editor drawn inside a chat keeps its own find.
    expect(shellTakesChordFrom('chat.find', document.getElementById('chat-monaco'), platform)).toBe(false)
    // Outside a chat: an editor, a terminal, the page, and a text field that
    // is not a chat's.
    for (const target of [monaco, terminal, plain, document.body, composer, null])
      expect(shellTakesChordFrom('chat.find', target, platform)).toBe(false)
  }
})

test('any other command is left to the dispatcher', () => {
  expect(shellTakesChordFrom('chat.nextWaiting', monaco, 'darwin')).toBe(true)
})

test('back and forward reach the composer and the page, never an editor or a terminal', () => {
  for (const commandId of ['workspace.history.back', 'workspace.history.forward']) {
    expect(shellTakesChordFrom(commandId, composer, 'darwin')).toBe(true)
    expect(shellTakesChordFrom(commandId, plain, 'windows')).toBe(true)
    expect(shellTakesChordFrom(commandId, monaco, 'darwin')).toBe(false)
    expect(shellTakesChordFrom(commandId, terminal, 'linux')).toBe(false)
  }
})

test('⌘← and ⌘→ go back and forward from an empty text field, and move the caret in one with text', () => {
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div id="field" contenteditable="true"><div><span class="cm-placeholder">Message</span></div></div>`,
  )
  const field = document.getElementById('field')!
  // jsdom does not work out isContentEditable.
  Object.defineProperty(field, 'isContentEditable', { value: true })
  for (const [commandId, key] of [
    ['workspace.history.back', 'ArrowLeft'],
    ['workspace.history.forward', 'ArrowRight'],
  ] as const) {
    composer.value = ''
    field.innerHTML = '<div><span class="cm-placeholder">Message</span></div>'
    for (const target of [plain, composer, field])
      expect(shellTakesChordFrom(commandId, target, 'darwin', { key, metaKey: true })).toBe(true)
    composer.value = 'words'
    field.innerHTML = '<div>words</div>'
    for (const target of [composer, field, monaco, terminal])
      expect(shellTakesChordFrom(commandId, target, 'darwin', { key, metaKey: true })).toBe(false)
    // An open dialog keeps them, so the page behind it does not change.
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-modal="true"><button></button></div>')
    const inDialog = document.querySelector('[role="dialog"] button')
    expect(shellTakesChordFrom(commandId, inDialog, 'darwin', { key, metaKey: true })).toBe(false)
    // The bracket keys mean nothing to a text field, so they always act.
    expect(shellTakesChordFrom(commandId, composer, 'darwin', { key: '[', metaKey: true })).toBe(true)
  }
})

test('the chat step reaches the composer and a terminal, but leaves the code editor its fold keys', () => {
  for (const commandId of ['workspace.switch.next', 'workspace.switch.previous']) {
    expect(shellTakesChordFrom(commandId, composer, 'windows')).toBe(true)
    expect(shellTakesChordFrom(commandId, terminal, 'windows')).toBe(true)
    expect(shellTakesChordFrom(commandId, plain, 'darwin')).toBe(true)
    expect(shellTakesChordFrom(commandId, monaco, 'windows', { key: '}', code: 'BracketRight' })).toBe(false)
    expect(shellTakesChordFrom(commandId, monaco, 'linux', { key: '{', code: 'BracketLeft' })).toBe(false)
    // Ctrl+Tab means nothing to the editor, so it steps the chats from there.
    expect(shellTakesChordFrom(commandId, monaco, 'windows', { key: 'Tab', code: 'Tab' })).toBe(true)
    expect(shellTakesChordFrom(commandId, monaco, 'darwin', { key: ']', code: 'BracketRight' })).toBe(true)
  }
})

test('star reaches the composer, but leaves the code editor and a terminal their own chord', () => {
  expect(shellTakesChordFrom('chat.star', composer, 'darwin')).toBe(true)
  expect(shellTakesChordFrom('chat.star', plain, 'linux')).toBe(true)
  expect(shellTakesChordFrom('chat.star', monaco, 'darwin')).toBe(false)
  expect(shellTakesChordFrom('chat.star', terminal, 'windows')).toBe(false)
})

test('on macOS the chat step leaves an Option press to whatever it types into', () => {
  // The chords that a browser tab gives the chat step: ⌥⇧] types ’, ⌥⇧[ types ” and ⌥` is the grave accent.
  const option = [
    { altKey: true, shiftKey: true, key: '’', code: 'BracketRight' },
    { altKey: true, shiftKey: true, key: '”', code: 'BracketLeft' },
    { altKey: true, key: 'Dead', code: 'Backquote' },
  ]
  for (const commandId of ['workspace.switch.next', 'workspace.switch.previous']) {
    for (const press of option) {
      for (const typing of [composer, monaco, terminal])
        expect(shellTakesChordFrom(commandId, typing, 'darwin', press)).toBe(false)
      expect(shellTakesChordFrom(commandId, plain, 'darwin', press)).toBe(true)
      // Off macOS, Alt types nothing, so it steps the chats from a text field.
      expect(shellTakesChordFrom(commandId, composer, 'windows', press)).toBe(true)
    }
    // With Command, the press types nothing, so it still steps the chats.
    expect(shellTakesChordFrom(commandId, composer, 'darwin', { ...option[0], metaKey: true })).toBe(true)
  }
})

test('the tab step leaves the code editor its fold keys on macOS', () => {
  const fold = { metaKey: true, altKey: true, key: ']', code: 'BracketRight' }
  for (const commandId of ['layout.tab.next', 'layout.tab.previous']) {
    expect(shellTakesChordFrom(commandId, monaco, 'darwin', fold)).toBe(false)
    expect(shellTakesChordFrom(commandId, monaco, 'darwin', { ...fold, key: '[', code: 'BracketLeft' })).toBe(false)
    expect(shellTakesChordFrom(commandId, composer, 'darwin', fold)).toBe(true)
    expect(shellTakesChordFrom(commandId, monaco, 'windows', fold)).toBe(true)
    // A key that the person rebound the tab step to still steps tabs from the editor.
    expect(shellTakesChordFrom(commandId, monaco, 'darwin', { key: 'F8', code: 'F8' })).toBe(true)
  }
})

test('the effort steps act from a chat composer or the page, never while typing elsewhere', () => {
  document.body.innerHTML = `
    <div data-chat-pane><textarea id="chat-composer" data-composer-field></textarea></div>
    <textarea id="new-chat" data-composer-field></textarea>
    <div id="page" tabindex="0"></div>
  `
  const chatComposer = document.getElementById('chat-composer')
  const newChat = document.getElementById('new-chat')
  const page = document.getElementById('page')
  for (const commandId of ['chat.effort.raise', 'chat.effort.lower']) {
    expect(shellTakesChordFrom(commandId, chatComposer, 'windows')).toBe(true)
    expect(shellTakesChordFrom(commandId, page, 'darwin')).toBe(true)
    expect(shellTakesChordFrom(commandId, newChat, 'darwin')).toBe(false)
  }
})

test('Ctrl+Enter sends the queued message from the composer on a Mac only, and Primary+Shift+Enter everywhere', () => {
  document.body.innerHTML = `
    <div data-chat-pane><textarea id="chat-composer" data-composer-field></textarea><div id="transcript" tabindex="0"></div></div>
    <textarea id="new-chat" data-composer-field></textarea>
  `
  const chatComposer = document.getElementById('chat-composer')
  const transcript = document.getElementById('transcript')
  const newChat = document.getElementById('new-chat')
  expect(shellTakesChordFrom('chat.queued.sendNow', chatComposer, 'darwin')).toBe(true)
  // Off macOS Ctrl+Enter is Primary+Enter, which the composer keeps.
  expect(shellTakesChordFrom('chat.queued.sendNow', chatComposer, 'windows')).toBe(false)
  expect(shellTakesChordFrom('chat.queued.sendNow', chatComposer, 'linux', { shiftKey: true })).toBe(true)
  expect(shellTakesChordFrom('chat.queued.sendNow', transcript, 'windows')).toBe(true)
  // New chat's prompt keeps its own Primary+Enter.
  expect(shellTakesChordFrom('chat.queued.sendNow', newChat, 'darwin')).toBe(false)
})

test('copying the pull request number leaves the code editor and the terminal their own key', () => {
  expect(shellTakesChordFrom('chat.pullRequest.copyNumber', composer, 'darwin')).toBe(true)
  expect(shellTakesChordFrom('chat.pullRequest.copyNumber', monaco, 'darwin')).toBe(false)
  expect(shellTakesChordFrom('chat.pullRequest.copyNumber', terminal, 'windows')).toBe(false)
})

test('closing the tab reaches a terminal on a Mac only, and never a text field or the code editor', () => {
  const close = { metaKey: true, key: 'w', code: 'KeyW' }
  expect(shellTakesChordFrom('layout.tab.close', terminal, 'darwin', close)).toBe(true)
  expect(shellTakesChordFrom('layout.tab.close', plain, 'darwin', close)).toBe(true)
  // Off a Mac, Ctrl+W in a terminal deletes a word in the shell.
  expect(shellTakesChordFrom('layout.tab.close', terminal, 'windows', { key: 'w' })).toBe(false)
  expect(shellTakesChordFrom('layout.tab.close', terminal, 'linux', { key: 'w' })).toBe(false)
  // A Control key that the person bound it to on a Mac stays the shell's too.
  expect(shellTakesChordFrom('layout.tab.close', terminal, 'darwin', { key: 'w' })).toBe(false)
  for (const platform of ['darwin', 'windows'] as const) {
    expect(shellTakesChordFrom('layout.tab.close', composer, platform, close)).toBe(false)
    expect(shellTakesChordFrom('layout.tab.close', monaco, platform, close)).toBe(false)
  }
})

test('Ctrl+J in a terminal is the shell’s line feed, and Command+J on a Mac goes back to the composer', () => {
  const ctrlJ = { ctrlKey: true, key: 'j', code: 'KeyJ' }
  for (const platform of ['windows', 'linux'] as const) {
    expect(shellTakesChordFrom('terminal.focus', terminal, platform, ctrlJ)).toBe(false)
    // From anywhere else it still goes to the terminal.
    for (const target of [composer, monaco, plain])
      expect(shellTakesChordFrom('terminal.focus', target, platform, ctrlJ)).toBe(true)
    // Another key that the person bound it to means nothing to a shell.
    expect(shellTakesChordFrom('terminal.focus', terminal, platform, { ...ctrlJ, altKey: true })).toBe(true)
  }
  expect(shellTakesChordFrom('terminal.focus', terminal, 'darwin', { metaKey: true, key: 'j' })).toBe(true)
})

test('a held key runs its command once, unless the command steps', () => {
  const press = { target: plain, metaKey: true, key: 'w' }
  expect(shellAnswerTo('layout.tab.close', press, 'darwin', false)).toBe('run')
  expect(shellAnswerTo('layout.tab.close', { ...press, repeat: true }, 'darwin', false)).toBe('swallow')
  expect(shellAnswerTo('workspace.switch.next', { ...press, repeat: true }, 'darwin', false)).toBe('run')
  // A key that is not the shell's to take stays where it was pressed, held or not.
  expect(shellAnswerTo('layout.tab.close', { ...press, target: monaco, repeat: true }, 'darwin', false)).toBe('leave')
  // The composer resolves its own keys, so a held one still reaches it.
  expect(shellAnswerTo('chat.queued.editLast', { target: composer, repeat: true }, 'darwin', false)).toBe('run')
})

test('nothing runs behind a dialog that waits for an answer, and its field keeps its keys', () => {
  const press = { target: plain, metaKey: true, key: 'w' }
  expect(shellAnswerTo('layout.tab.close', press, 'darwin', true)).toBe('swallow')
  expect(shellAnswerTo('workspace.switch.next', press, 'darwin', true)).toBe('swallow')
  composer.value = 'A name'
  const lineStart = { target: composer, metaKey: true, key: 'ArrowLeft' }
  expect(shellAnswerTo('workspace.history.back', lineStart, 'darwin', true)).toBe('leave')
})
