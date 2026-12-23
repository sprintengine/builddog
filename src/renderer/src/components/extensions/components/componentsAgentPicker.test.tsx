// @vitest-environment jsdom
// A surface panel's AgentPicker: the app's own picker, listing the window's
// runtimes, sending the person's choice numbered, and keeping that choice on
// screen until a render of the panel's has handled it.

import { afterEach, expect, test } from 'vitest'

import type { CliRuntimeOption } from '../../ui/cliRuntimeCatalog'
import { chatRuntimeOptions, modelReasoning } from '../../ui/cliRuntimeCatalog'
import { cb, click, draw, n, settle, type Drawn } from './componentsTestKit'

let drawn: Drawn | null = null
afterEach(() => {
  drawn?.unmount()
  drawn = null
})

const RUNTIMES = [
  {
    value: 'claude-code',
    label: 'Claude Code',
    modelSelection: {
      options: [
        { id: 'opus', label: 'Opus 5.5' },
        { id: 'sonnet', label: 'Sonnet 5' },
      ],
      allowCustomId: false,
    },
    reasoningSelection: {
      levels: [
        { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' },
      ],
    },
  },
  { value: 'codex', label: 'Codex', modelSelection: { options: [{ id: 'gpt-5.5', label: 'GPT-5.5' }] } },
] as unknown as CliRuntimeOption[]

const picker = (props: Record<string, unknown> = {}) =>
  n('AgentPicker', { label: 'Agent for this task', onChange: cb('pick'), ...props })

const trigger = () => drawn!.host.querySelector<HTMLButtonElement>('[data-cli-model-trigger="true"]')!
const rowNamed = (name: string) =>
  Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]')).find(
    (row) => row.querySelector('span span')?.textContent === name,
  )!

test('the trigger is the app’s picker, naming the model the panel gave', () => {
  drawn = draw(picker({ cli: 'claude-code', model: 'opus', $edit: 0 }), { agentRuntimes: RUNTIMES })
  expect(trigger().textContent).toBe('Opus 5.5')
  expect(trigger().getAttribute('aria-label')).toMatch(/^Agent for this task: Claude Code · Opus 5\.5/)
  expect(trigger().className).toContain('h-control-sm')
})

test('a choice goes to the panel numbered, and stays drawn until a render has handled it', async () => {
  drawn = draw(picker({ cli: 'claude-code', model: 'opus', effort: 'high', $edit: 0 }), { agentRuntimes: RUNTIMES })
  click(trigger())
  await settle()
  // Only the window's runtimes are listed, and the panel was handed none of them.
  expect(
    Array.from(document.body.querySelectorAll('[role="radio"]'), (each) => each.getAttribute('aria-label')),
  ).toEqual(['Claude Code', 'Codex'])
  click(rowNamed('Sonnet 5'))
  await settle()
  expect(drawn.sent).toEqual([
    { callback: 'pick', args: [{ cli: 'claude-code', model: 'sonnet', effort: 'high' }], edit: 1 },
  ])
  // An echo of the old choice, from a render that has not seen the pick, leaves it alone.
  drawn.draw(picker({ cli: 'claude-code', model: 'opus', effort: 'high', $edit: 0 }), {})
  expect(trigger().textContent).toBe('Sonnet 5')
  // The render that handled it is the panel's word, whatever it says.
  drawn.draw(picker({ cli: 'claude-code', model: 'opus', $edit: 1 }), {})
  expect(trigger().textContent).toBe('Opus 5.5')
})

test('another runtime’s choice carries no effort from the old one', async () => {
  drawn = draw(picker({ cli: 'claude-code', model: 'opus', effort: 'high', $edit: 0 }), { agentRuntimes: RUNTIMES })
  click(trigger())
  await settle()
  click(document.body.querySelector<HTMLElement>('[role="radio"][aria-label="Codex"]')!)
  await settle()
  click(rowNamed('GPT-5.5'))
  await settle()
  expect(drawn.sent.at(-1)?.args).toEqual([{ cli: 'codex', model: 'gpt-5.5' }])
})

test('with no choice from the panel it asks for one, marks no runtime as chosen, and sends only the person’s pick', async () => {
  drawn = draw(picker(), { agentRuntimes: RUNTIMES })
  expect(trigger().textContent).toBe('Choose an agent')
  expect(trigger().getAttribute('aria-label')).toBe('Agent for this task: Choose an agent')
  expect(drawn.sent).toEqual([])
  click(trigger())
  await settle()
  expect(document.body.querySelector('[role="option"][aria-selected="true"]')).toBeNull()
  click(rowNamed('Opus 5.5'))
  await settle()
  expect(drawn.sent).toEqual([{ callback: 'pick', args: [{ cli: 'claude-code', model: 'opus' }], edit: 1 }])
})

test('with no runtime here it says so, and a value with no handler cannot be changed', () => {
  drawn = draw(picker({ onChange: undefined }))
  const none = drawn.host.querySelector('button')!
  expect(none.disabled).toBe(true)
  expect(none.textContent).toBe('No agent can run here')
  drawn.unmount()
  drawn = draw(n('AgentPicker', { label: 'Agent', cli: 'codex' }), { agentRuntimes: RUNTIMES })
  expect(trigger().disabled).toBe(true)
})

test('with no onChange it is disabled even with no choice of the panel’s, since the panel would hear nothing', () => {
  drawn = draw(n('AgentPicker', { label: 'Agent' }), { agentRuntimes: RUNTIMES })
  expect(trigger().textContent).toBe('Choose an agent')
  expect(trigger().disabled).toBe(true)
})

test('it offers only the effort levels that each runtime’s chat runs, as create checks them', () => {
  const level = (id: string) => ({ id, label: id })
  const offered = chatRuntimeOptions([
    {
      value: 'codex',
      label: 'Codex',
      modelSelection: {
        options: [{ id: 'deep', effortLevels: ['low', 'high', 'max', 'ultra'] }],
        allowCustomId: false,
      },
      reasoningSelection: { levels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].map(level), default: 'medium' },
    },
    {
      value: 'claude-code',
      label: 'Claude Code',
      reasoningSelection: { levels: ['low', 'high', 'max'].map(level), default: 'max' },
    },
    // A runtime whose chat runs no effort at all, and one that never offered any.
    { value: 'cursor', label: 'Cursor', reasoningSelection: { levels: ['fast'].map(level), default: 'fast' } },
    { value: 'opencode', label: 'OpenCode' },
  ] as unknown as CliRuntimeOption[])
  // The CLI's own default model says nothing, so max and ultra wait for a model that lists them.
  expect(modelReasoning(offered[0], undefined)).toEqual({
    levels: ['low', 'medium', 'high', 'xhigh'].map(level),
    default: 'medium',
  })
  expect(modelReasoning(offered[0], 'deep')).toEqual({ levels: ['low', 'high', 'max', 'ultra'].map(level) })
  expect(modelReasoning(offered[1], undefined)).toEqual({ levels: ['low', 'high', 'max'].map(level), default: 'max' })
  expect('reasoningSelection' in offered[2]!).toBe(false)
  expect(offered[3]).toEqual({ value: 'opencode', label: 'OpenCode' })

  // A default that the chat does not run is left out, and the picker falls back as it does with none.
  const ultra = chatRuntimeOptions([
    { value: 'codex', label: 'Codex', reasoningSelection: { levels: ['high', 'ultra'].map(level), default: 'ultra' } },
  ] as unknown as CliRuntimeOption[])
  expect(modelReasoning(ultra[0], undefined)).toEqual({ levels: [level('high')] })
})
