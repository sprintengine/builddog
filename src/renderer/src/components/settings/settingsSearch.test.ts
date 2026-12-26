// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'

import { copy } from '../../../../shared/copy'
import { buildSettingsSearchIndex, searchSettings, spotlightSettings } from './settingsSearch'

// Search over the Settings page: what a query finds and in what order, and the
// step that brings a chosen setting's row into view.

const words = copy.settings
const sections = [
  { id: 'general', label: words.settingsPanel.general },
  { id: 'appearance', label: words.settingsPanel.appearance },
  { id: 'agents', label: words.settingsPanel.agents },
  { id: 'machines', label: words.settingsPanel.machines },
  { id: 'chats', label: words.settingsPanel.chats },
  { id: 'git', label: words.settingsPanel.gitAndIssues },
  { id: 'remote', label: words.settingsPanel.remoteAccess },
  { id: 'advanced', label: words.settingsPanel.advanced },
  { id: 'module-section:weather', label: 'Weather', terms: 'Forecasts for your city' },
]
const index = buildSettingsSearchIndex(sections)
const labels = (query: string): string[] => searchSettings(index, query).map((entry) => entry.label)

afterEach(() => {
  document.body.innerHTML = ''
  vi.useRealTimers()
})

test('an empty query finds nothing', () => {
  expect(searchSettings(index, '   ')).toEqual([])
})

test('"remote" opens on the Remote access section, then lists what is inside it', () => {
  const found = searchSettings(index, 'remote')
  expect(found[0]).toMatchObject({ tab: 'remote', section: true })
  expect(found[1].label).toBe(words.remoteTailnetSettingsTab.remoteControlOverYourTailnet)
  expect(found.map((entry) => entry.label)).toContain(words.remoteTailnetSettingsTab.pairADevice)
})

test('a setting is found by its own words, in any case and with every word typed', () => {
  expect(labels('WINDOW mat')[0]).toBe(words.settingsPanel.windowMaterial)
  expect(labels('window zebra')).toEqual([])
})

test('a setting is found by other words for it, and by its section with one of its words', () => {
  expect(labels('dark')).toContain(words.appThemePicker.theme)
  expect(labels('appearance font')).toEqual([words.fontAppearanceRows.interfaceFont, words.fontAppearanceRows.codeFont])
})

test('a name that starts with the query comes before one that only holds it', () => {
  const found = labels('chat')
  expect(found.indexOf(words.chatAppearanceRows.chatTextContrast)).toBeLessThan(
    found.indexOf(words.agentNotificationsSetting.notifyWhenAChatFinishes),
  )
})

test('a setting that moved is found on its new page', () => {
  const tabOf = (label: string) => searchSettings(index, label).find((entry) => entry.label === label)?.tab
  // Moved out of General, Appearance and Agents when Settings was regrouped.
  expect(tabOf(words.agentNotificationsSetting.notifyWhenAChatFinishes)).toBe('chats')
  expect(tabOf(words.settingsPanel.chatPills)).toBe('chats')
  expect(tabOf(words.chatAppearanceRows.showReplies)).toBe('advanced')
  expect(tabOf(words.chatAppearanceRows.chatTextContrast)).toBe('advanced')
  expect(tabOf(words.runSetupAgainSetting.firstRunSetup)).toBe('advanced')
  expect(tabOf(words.textGenerationSettingsSection.commitAndPullRequestStyle)).toBe('git')
  expect(tabOf(words.localAppsSettings.pairAnApp)).toBe('remote')
  // The pages that folded in are found where they are now.
  expect(tabOf(words.settledChatsSettingsTab.settleAfterQuietDays)).toBe('chats')
  expect(tabOf(words.logSettingsTab.log)).toBe('advanced')
  expect(tabOf(words.ticketTrackersTab.ticketTrackers)).toBe('git')
})

test('a folded setting is found by the words of the row that it folded into', () => {
  // "Always keep N terminals running" is part of the pause row now.
  expect(searchSettings(index, 'keep running recent')[0]).toMatchObject({
    tab: 'advanced',
    label: words.settingsRegistry.pauseIdleTerminalsAfter,
  })
})

test('the old name of the folded terminal setting still finds the row it folded into', () => {
  for (const query of ['never paused', words.settingsRegistry.alwaysKeepRunning]) {
    expect(searchSettings(index, query)[0]).toMatchObject({
      tab: 'advanced',
      label: words.settingsRegistry.pauseIdleTerminalsAfter,
    })
  }
})

test('an extension section is found by its name and its description', () => {
  expect(searchSettings(index, 'forecasts')).toEqual([
    { tab: 'module-section:weather', label: 'Weather', terms: 'Forecasts for your city', section: true, byName: false },
  ])
  expect(searchSettings(index, 'weather')[0]).toMatchObject({ section: true, byName: true })
})

test('Remote lists the rows of the page it draws: the tailnet on a desktop, the browsers in a web tab', () => {
  expect(labels('pair')).toContain(words.remoteTailnetSettingsTab.pairADevice)
  expect(labels('pair')).not.toContain(words.browsersSettings.pairAnotherBrowser)
  const web = searchSettings(buildSettingsSearchIndex(sections, 'browsers'), 'pair').map((entry) => entry.label)
  expect(web).toContain(words.browsersSettings.pairAnotherBrowser)
  expect(web).not.toContain(words.remoteTailnetSettingsTab.pairADevice)
})

test('settings of a section that is not on screen are left out', () => {
  expect(labels('worktrees')).toEqual([])
})

test('every setting listed is in a section the page has', () => {
  const all = buildSettingsSearchIndex(
    [
      'general',
      'appearance',
      'sidebar',
      'chats',
      'shortcuts',
      'agents',
      'residents',
      'browser',
      'worktrees',
      'git',
      'knowledge',
      'modules',
      'machines',
      'remote',
      'advanced',
    ].map((id) => ({ id, label: id })),
  )
  const none = buildSettingsSearchIndex([])
  // Sections first, then every setting: none is dropped for naming a section
  // the page does not have.
  expect(none).toHaveLength(0)
  expect(searchSettings(all, 'e').length).toBeGreaterThan(40)
  for (const item of all) expect(item.entry.label.trim()).not.toBe('')
})

test('the found rows are lit once they are drawn, and the page is put back after', async () => {
  const root = document.createElement('div')
  const layer = document.createElement('div')
  root.appendChild(layer)
  document.body.appendChild(root)
  window.requestAnimationFrame = ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0)) as unknown as typeof requestAnimationFrame
  const scrolled: Element[] = []
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
    scrolled.push(this)
  }
  const later = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5))

  const stop = spotlightSettings(root, layer, ['Window material', 'Memory', 'Pause idle terminals after'])
  expect(layer.childElementCount).toBe(0)

  const page = document.createElement('div')
  page.innerHTML =
    '<div id="row"><label> Window material </label></div><div>Window material and more</div>' +
    '<section id="memory"><h3>Memory</h3><div><label>Pause idle terminals after</label></div></section>'
  root.prepend(page)
  await later()
  // One dimming layer, cut away over the row and over the section. The row
  // inside the lit section is not cut twice, which would dim it again.
  expect(layer.childElementCount).toBe(1)
  const holes = (layer.firstElementChild as HTMLElement).style.clipPath.match(/Z/g) ?? []
  expect(holes).toHaveLength(3)
  expect(scrolled.at(-1)?.tagName).toBe('LABEL')

  // Once the person scrolls, the page is theirs: it is redrawn, not moved.
  const moves = scrolled.length
  root.dispatchEvent(new window.Event('wheel'))
  page.prepend(document.createElement('ul'))
  await later()
  expect(scrolled).toHaveLength(moves)
  expect(layer.childElementCount).toBe(1)

  stop()
  expect(layer.childElementCount).toBe(0)
})

test('a quoted phrase is kept whole', () => {
  expect(labels('material window')).toContain(words.settingsPanel.windowMaterial)
  expect(labels('"window material"')).toContain(words.settingsPanel.windowMaterial)
  expect(labels('"material window"')).toEqual([])
})
