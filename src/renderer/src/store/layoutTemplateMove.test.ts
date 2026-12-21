import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { AgentLaunchSettingsPatch } from '../../../shared/launch-settings'
import type { ChatLayoutTemplate } from '../../../shared/workspace'
import { LAYOUT_TEMPLATES_TO_MOVE_KEY, moveLayoutTemplatesToMain, setAsideLayoutTemplates } from './layoutTemplateMove'

// Saved layout templates that a window kept in its own settings move to main
// once, and none is lost on the way.

const layout = { type: 'row' as const, children: [{ type: 'tabset' as const, chats: true as const, tools: [] }] }
const template = (id: string, name: string): ChatLayoutTemplate => ({ id, name, layout })

function memoryStorage(initial: Record<string, string> = {}) {
  const items: Record<string, string> = { ...initial }
  return {
    items,
    getItem: (key: string) => items[key] ?? null,
    setItem: (key: string, value: string) => {
      items[key] = value
    },
    removeItem: (key: string) => {
      delete items[key]
    },
  }
}

/** Settings as a window from before the move kept them. */
function envelopeWith(templates: ChatLayoutTemplate[]): string {
  return JSON.stringify({
    state: { appSettings: { lastLayoutTemplateId: 'tpl-b', layoutTemplates: templates }, sidebarCollapsed: true },
    version: 46,
  })
}

/** Main's side: the templates it holds, and each patch that it was sent. */
function main(held: ChatLayoutTemplate[], keeps = true) {
  const sent: AgentLaunchSettingsPatch[] = []
  return {
    sent,
    held: () => held,
    update: async (patch: AgentLaunchSettingsPatch) => {
      sent.push(patch)
      if (!keeps) return false
      for (const [id, kept] of Object.entries(patch.layoutTemplates ?? {}))
        if (kept) held.push({ id, name: kept.name, layout: kept.layout })
      return true
    },
  }
}

test("the templates that a window kept move to main once, each that main lacks, and the window's own pick stays", async () => {
  const storage = memoryStorage()
  const kept = [template('tpl-a', 'Alpha'), template('tpl-b', 'Beta'), template('tpl-c', 'Gamma')]
  const envelope = setAsideLayoutTemplates(envelopeWith(kept), storage)
  const rest = JSON.parse(envelope) as { state: { appSettings: Record<string, unknown>; sidebarCollapsed: boolean } }
  assert.equal('layoutTemplates' in rest.state.appSettings, false, 'the settings no longer hold them')
  assert.equal(rest.state.appSettings.lastLayoutTemplateId, 'tpl-b', 'which one this device picked last stays its own')
  assert.equal(rest.state.sidebarCollapsed, true, 'nothing else in the settings changes')

  // Main already has one of them, from another window that moved it first.
  const desktop = main([template('tpl-a', 'Alpha')])
  await moveLayoutTemplatesToMain({ storage, ...desktop })
  assert.deepEqual(desktop.sent, [
    { layoutTemplates: { 'tpl-b': { name: 'Beta', layout }, 'tpl-c': { name: 'Gamma', layout } } },
  ])
  assert.deepEqual(
    desktop.held().map((held) => held.id),
    ['tpl-a', 'tpl-b', 'tpl-c'],
    'every template is kept',
  )
  assert.equal(storage.items[LAYOUT_TEMPLATES_TO_MOVE_KEY], undefined, 'once main has them, the window forgets them')

  // The next start finds nothing to move, so a template deleted since then stays deleted.
  assert.equal(setAsideLayoutTemplates(envelope, storage), envelope)
  await moveLayoutTemplatesToMain({ storage, ...desktop })
  assert.equal(desktop.sent.length, 1)
})

test('templates that main did not keep stay set aside for the next start, with any that are set aside later', async () => {
  const storage = memoryStorage()
  setAsideLayoutTemplates(envelopeWith([template('tpl-a', 'Alpha')]), storage)
  const away = main([], false)
  await moveLayoutTemplatesToMain({ storage, ...away })
  assert.notEqual(storage.items[LAYOUT_TEMPLATES_TO_MOVE_KEY], undefined, 'still set aside')

  // A backup's settings, read back later, set theirs aside beside them.
  setAsideLayoutTemplates(envelopeWith([template('tpl-b', 'Beta'), template('tpl-a', 'Alpha')]), storage)
  const back = main([])
  await moveLayoutTemplatesToMain({ storage, ...back })
  assert.deepEqual(back.sent, [
    { layoutTemplates: { 'tpl-a': { name: 'Alpha', layout }, 'tpl-b': { name: 'Beta', layout } } },
  ])
  assert.equal(storage.items[LAYOUT_TEMPLATES_TO_MOVE_KEY], undefined)
})

test('settings with no saved templates, or that do not read, are left as they are', () => {
  const storage = memoryStorage()
  const none = envelopeWith([])
  assert.equal(setAsideLayoutTemplates(none, storage), none)
  assert.equal(setAsideLayoutTemplates('not json {', storage), 'not json {')
  assert.deepEqual(storage.items, {})
})
