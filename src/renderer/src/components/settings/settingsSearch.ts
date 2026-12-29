// Search over the Settings page: the list of settings that can be found, the
// match that ranks them, and the step that shows a chosen setting on its page.
//
// A section mounts only while it is shown, so the settings cannot be read off
// the screen. They are listed here instead, each by the same words its row
// draws (read from `copy`, so a renamed row is found under its new name) and
// the section it lives in. A new row is found once it has a line here; until
// then its section still is.
//
// Showing what was found needs no id on a row either. The page is searched
// for each found setting's own words, drawn or as a control's accessible name, and a layer over the page dims
// everything but the rows that draw them: found by contrast, with no colour
// added. A row that is
// not drawn on this machine (a macOS-only choice, a list still loading) is
// simply not lit.
import { copy } from '../../../../shared/copy'
import { foldForSearch, readSearch } from '../../../../shared/text-search'

const words = copy.settings

export type SettingsSearchEntry = {
  /** The section's tab id: a built-in one, or `module-section:<id>`. */
  tab: string
  /** The words the row (or the section's tab) draws. */
  label: string
  /** Other words a person might type for it. Never shown. */
  terms?: string
  /** True for the section itself, which has no row to scroll to. */
  section?: boolean
  /**
   * Remote draws one of two pages: the tailnet's on a desktop window, the
   * paired browsers' in a web tab. A row of one is not offered on the other.
   */
  remotePage?: 'tailnet' | 'browsers'
}

/** A found setting. `byName` says its own words matched, not only its section's or its other words. */
export type SettingsSearchMatch = SettingsSearchEntry & { byName: boolean }

export type SettingsSearchSection = { id: string; label: string; terms?: string }

// not-copy-block: words that a person types into the search and never reads
const SECTION_TERMS: Readonly<Record<string, string>> = {
  general: 'updates version startup quit background',
  appearance: 'theme look colours colors display',
  sidebar: 'chat list rows projects',
  chats: 'conversations messages composer settled archive archived done finished old',
  dictation: 'voice speech microphone talk transcribe',
  shortcuts: 'keyboard keybindings hotkeys keys bindings',
  agents: 'cli runtime models permissions',
  browser: 'web pages tabs',
  worktrees: 'git branches pool disk space checkout',
  git: 'github gh token pull requests source control version issues tickets trackers backlog board commits',
  knowledge: 'docs notes knowledge base',
  modules: 'plugins add-ons addons install catalogue marketplace',
  machines: 'computers hosts ssh docker wsl environments',
  remote: 'tailscale tailnet phone mobile pair devices mcp',
  advanced: 'terminals memory server log errors warnings diagnostics logs',
}

// not-copy-block: words that a person types into the search and never reads
const SETTINGS: ReadonlyArray<SettingsSearchEntry> = [
  // General
  { tab: 'general', label: words.appVersionRow.releaseNotes, terms: 'version changelog what is new update' },
  { tab: 'general', label: words.updateChannelSettings.updateChannel, terms: 'stable beta releases' },
  { tab: 'general', label: words.settingsPanel.downloadUpdatesAutomatically, terms: 'auto update' },
  { tab: 'general', label: words.settingsRegistry.keepRunningWhenTheLast, terms: 'background tray close' },
  { tab: 'general', label: words.quitConfirmationSetting.askBeforeQuittingWhileAgents, terms: 'confirm exit' },
  { tab: 'general', label: words.keepAwakeSetting.keepTheComputerAwakeWhile, terms: 'sleep caffeinate power' },

  // Appearance
  { tab: 'appearance', label: words.appThemePicker.theme, terms: 'dark light system colour color scheme' },
  { tab: 'appearance', label: words.systemThemeRows.inLightMode, terms: 'theme' },
  { tab: 'appearance', label: words.systemThemeRows.inDarkMode, terms: 'theme' },
  { tab: 'appearance', label: words.settingsPanel.windowMaterial, terms: 'glass tinted solid transparency blur' },
  { tab: 'appearance', label: words.chatAppearanceRows.chatWidth, terms: 'column wide narrow' },
  { tab: 'appearance', label: words.chatAppearanceRows.clock, terms: 'time 12 24 hour' },
  { tab: 'appearance', label: words.settingsPanel.agentCharacters, terms: 'files tree' },
  { tab: 'appearance', label: words.settingsPanel.dog, terms: 'pet mascot puppy show' },
  { tab: 'appearance', label: words.fontAppearanceRows.interfaceFont, terms: 'typeface text size' },
  { tab: 'appearance', label: words.fontAppearanceRows.codeFont, terms: 'monospace typeface text size' },

  // Sidebar
  { tab: 'sidebar', label: words.settingsPanel.sidebarShows, terms: 'projects chats hide list' },
  { tab: 'sidebar', label: words.settingsPanel.chatList, terms: 'group sort project status date connection' },
  {
    tab: 'sidebar',
    label: words.settingsPanel.chatRows,
    terms: 'one line two lines title first compact project machine status agents builder',
  },
  { tab: 'sidebar', label: words.settingsPanel.workingSection, terms: 'order' },
  { tab: 'sidebar', label: words.settingsPanel.showSidebarAtTheEdge, terms: 'hover collapse reveal' },
  { tab: 'sidebar', label: words.settingsPanel.quietProjectIcons, terms: 'grey monochrome' },

  // Chats
  { tab: 'chats', label: words.followUpBehaviorSetting.whenISendWhileAn, terms: 'queue steer follow up enter' },
  { tab: 'chats', label: words.usageLimitResumeSettings.resumeAfterUsageLimits, terms: 'rate limit quota continue' },
  { tab: 'chats', label: words.autoCompactChatsSetting.autoCompactChatsByDefault, terms: 'compaction context cache' },
  {
    tab: 'chats',
    label: words.agentNotificationsSetting.notifyWhenAChatFinishes,
    terms: 'notifications alerts sound',
  },
  {
    tab: 'chats',
    label: words.agentNotificationsSetting.finishedTurns,
    terms: 'notifications alerts done quiet only needs me',
  },
  { tab: 'chats', label: words.settingsPanel.chatPills, terms: 'composer pills message box' },
  { tab: 'chats', label: words.settingsPanel.showSubscriptionUsageLimits, terms: 'quota plan' },
  { tab: 'chats', label: words.settingsPanel.openFilesIn, terms: 'editor window tab' },
  { tab: 'chats', label: words.settledChatsSettingsTab.settledChats, terms: 'archive archived done finished' },
  { tab: 'chats', label: words.settledChatsSettingsTab.settleAfterQuietDays, terms: 'archive idle' },
  { tab: 'chats', label: words.settledChatsSettingsTab.settleWhenItsPullRequests, terms: 'archive merged' },
  { tab: 'chats', label: words.settledChatsSettingsTab.keepChatsWithAnOpen, terms: 'archive' },

  // Dictation
  { tab: 'dictation', label: words.dictationSettingsTab.provider, terms: 'voice speech transcription engine' },
  { tab: 'dictation', label: words.dictationSettingsTab.polish, terms: 'voice speech clean tidy' },
  { tab: 'dictation', label: words.dictationSettingsTab.language, terms: 'voice speech' },
  { tab: 'dictation', label: words.dictationSettingsTab.dictionary, terms: 'voice speech words names vocabulary' },

  // Shortcuts
  { tab: 'shortcuts', label: words.keyboardShortcutsTab.resetAllKeyboardShortcutsTo },

  // Agents
  { tab: 'agents', label: words.updateEverythingCard.updateEverything, terms: 'cli upgrade' },
  { tab: 'agents', label: words.conversationImportSettings.importConversations, terms: 'sessions history' },
  {
    tab: 'agents',
    label: words.agentClisSection.agentCLIs,
    terms: 'claude codex cursor opencode gemini grok install command model',
  },
  { tab: 'agents', label: words.textGenerationSettingsSection.textGeneration, terms: 'titles commit messages' },
  { tab: 'agents', label: words.textGenerationSettingsSection.nameChatsWithYourAgent, terms: 'title rename' },
  { tab: 'agents', label: words.textGenerationSettingsSection.textGenerationModel },
  {
    tab: 'agents',
    label: words.conversationApprovalSettings.rememberedChatPermissions,
    terms: 'approvals allow rules revoke',
  },

  // The long-lived agents
  { tab: 'residents', label: words.residentsSettingsTab.dogBots, terms: 'long-lived agents stay routine face' },
  { tab: 'residents', label: words.residentsSettingsTab.model, terms: 'dog bots agents' },
  { tab: 'residents', label: words.residentsSettingsTab.deleteComputer, terms: 'container docker browser logins' },

  // Browser
  { tab: 'browser', label: words.agentBrowserSettings.builtInBrowser, terms: 'web pages' },
  { tab: 'browser', label: words.agentBrowserSettings.letAgentsUseTheBuilt, terms: 'web pages' },
  { tab: 'browser', label: words.agentBrowserSettings.showThePageWhileAn, terms: 'web pages' },

  // Worktrees
  { tab: 'worktrees', label: words.worktreesSettingsTab.pool },
  { tab: 'worktrees', label: words.worktreesSettingsTab.reuseWorktreesForNewChats },
  { tab: 'worktrees', label: words.worktreesSettingsTab.readyWorktreesToKeep },
  { tab: 'worktrees', label: words.worktreesSettingsTab.giveBackIdleWorktreesAfter, terms: 'release' },
  {
    tab: 'worktrees',
    label: words.worktreesSettingsTab.diskLimit,
    terms: 'space storage size most worktrees per project maximum slots',
  },
  { tab: 'worktrees', label: words.worktreesSettingsTab.location, terms: 'folder path directory' },
  { tab: 'worktrees', label: words.worktreesSettingsTab.installDependenciesWhenTheLockfile, terms: 'npm packages' },
  { tab: 'worktrees', label: words.worktreesSettingsTab.installCommand, terms: 'npm dependencies' },

  // Git and issues
  { tab: 'git', label: words.settingsPanel.accessToken, terms: 'github token pat' },
  { tab: 'git', label: words.textGenerationSettingsSection.commitAndPullRequestStyle, terms: 'pr message' },
  { tab: 'git', label: words.worktreesSettingsTab.branchPrefix, terms: 'branch name' },
  { tab: 'git', label: words.ticketTrackersTab.ticketTrackers, terms: 'issues tickets jira linear' },

  // Knowledge
  { tab: 'knowledge', label: words.projectKnowledgeList.knowledgeBase, terms: 'docs notes folder' },

  // Machines
  {
    tab: 'machines',
    label: words.homeMachineSection.homeMachine,
    terms: 'sync settings setup agents.md claude.md skills layouts names same everywhere',
  },
  { tab: 'machines', label: words.homeMachineSection.keepOwn, terms: 'sync stop off' },
  { tab: 'machines', label: words.machinesSettingsTab.newChatsStart, terms: 'fresh container docker new chat' },
  { tab: 'machines', label: words.containerPlaces.containers, terms: 'docker colima image repository cache' },
  { tab: 'machines', label: words.machinesSettingsTab.addAnSSHMachine, terms: 'host server' },

  // Remote access
  {
    tab: 'remote',
    remotePage: 'tailnet',
    label: words.remoteTailnetSettingsTab.remoteControlOverYourTailnet,
    terms: 'tailscale phone mobile',
  },
  {
    tab: 'remote',
    remotePage: 'tailnet',
    label: words.remoteTailnetSettingsTab.pairADevice,
    terms: 'phone mobile desktop qr code link',
  },
  {
    tab: 'remote',
    remotePage: 'tailnet',
    label: words.accessList.whoHasAccess,
    terms: 'revoke remove access paired devices apps mcp clients connectors',
  },
  {
    tab: 'remote',
    remotePage: 'tailnet',
    label: words.remoteMcpSection.hTTPSWithTailscaleServe,
    terms: 'secure certificate',
  },
  { tab: 'remote', remotePage: 'tailnet', label: words.localAppsSettings.pairAnApp, terms: 'local apps socket' },
  { tab: 'remote', label: words.automationServerSettings.automation, terms: 'automation mcp gateway' },
  { tab: 'remote', label: words.automationServerSettings.bridgeCommand, terms: 'mcp gateway bridge' },
  { tab: 'remote', remotePage: 'browsers', label: words.browsersSettings.browsers, terms: 'web paired' },
  { tab: 'remote', remotePage: 'browsers', label: words.browsersSettings.pairAnotherBrowser, terms: 'web' },

  // Advanced
  {
    tab: 'advanced',
    label: words.settingsRegistry.pauseIdleTerminalsAfter,
    // The words of the row that folded in, so its old name still finds it.
    terms: `suspend memory ram terminals always keep running recent ${words.settingsRegistry.alwaysKeepRunning}`,
  },
  { tab: 'advanced', label: words.settingsPanel.checkForCLIUpdates, terms: 'versions' },
  { tab: 'advanced', label: words.chatAppearanceRows.chatTextContrast, terms: 'ink readability' },
  { tab: 'advanced', label: words.chatAppearanceRows.showReplies, terms: 'messages streaming' },
  { tab: 'advanced', label: words.runSetupAgainSetting.firstRunSetup, terms: 'onboarding welcome start wizard' },
  { tab: 'advanced', label: words.studioServerSettings.studioServer, terms: 'restart process' },
  { tab: 'advanced', label: words.logSettingsTab.log, terms: 'errors warnings diagnostics' },
]

/** As every search folds a text, with every run of other characters as one space. */
function fold(text: string): string {
  return foldForSearch(text)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

type Prepared = { entry: SettingsSearchEntry; label: string; rest: string }

function prepare(entry: SettingsSearchEntry, sectionLabel: string, extraTerms = ''): Prepared {
  return {
    entry,
    label: fold(entry.label),
    rest: fold(`${sectionLabel} ${entry.terms ?? ''} ${extraTerms}`),
  }
}

/**
 * Everything the search can find for the sections on screen: each section,
 * then the settings inside the built-in ones. Build it once per set of
 * sections; `searchSettings` reads it on every keystroke.
 */
export function buildSettingsSearchIndex(
  sections: ReadonlyArray<SettingsSearchSection>,
  remotePage: 'tailnet' | 'browsers' = 'tailnet',
): ReadonlyArray<Prepared> {
  const labels = new Map(sections.map((section) => [section.id, section.label] as const))
  return [
    ...sections.map((section) =>
      prepare(
        { tab: section.id, label: section.label, terms: section.terms, section: true },
        '',
        SECTION_TERMS[section.id],
      ),
    ),
    ...SETTINGS.flatMap((entry) => {
      const sectionLabel = labels.get(entry.tab)
      if (sectionLabel === undefined) return []
      if (entry.remotePage && entry.remotePage !== remotePage) return []
      return [prepare(entry, sectionLabel)]
    }),
  ]
}

// How well the words a row draws answer the query. A name that starts with
// what was typed is what the person meant; a word that starts with it comes
// next; then the name holding it anywhere; then a match only in the section's
// name or the other words.
function rank(item: Prepared, query: string, tokens: ReadonlyArray<string>): number {
  if (item.label === query) return 5
  if (item.label.startsWith(query)) return 4
  if (item.label.includes(` ${query}`)) return 3
  if (tokens.every((token) => item.label.includes(token))) return 2
  return 1
}

/**
 * The settings that answer a query, best first. Every word typed has to be
 * found, in the setting's name, its section's name or its other words. A
 * section outranks a setting that matches as well, so "remote" opens on Remote
 * and then lists what is inside it.
 */
export function searchSettings(index: ReadonlyArray<Prepared>, query: string): SettingsSearchMatch[] {
  const { phrase, words: typed } = readSearch(query)
  const folded = fold(phrase)
  if (folded === '') return []
  // A quoted phrase stays whole; a word such as "add-on" is found as its parts.
  const tokens = typed.flatMap((word) => (word.includes(' ') ? [fold(word)] : fold(word).split(' ')))
  const found: Array<{ entry: SettingsSearchMatch; score: number; order: number }> = []
  index.forEach((item, order) => {
    if (!tokens.every((token) => item.label.includes(token) || item.rest.includes(token))) return
    const score = rank(item, folded, tokens)
    found.push({ entry: { ...item.entry, byName: score > 1 }, score: score * 2 + (item.entry.section ? 1 : 0), order })
  })
  return found.sort((a, b) => b.score - a.score || a.order - b.order).map((item) => item.entry)
}

// The element that says exactly these words: in its text, or else as the name of
// a control that draws only a glyph, such as the reset of all shortcuts.
function findLabel(root: HTMLElement, layer: HTMLElement | null, label: string): HTMLElement | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue?.trim() === label && !layer?.contains(node)) return node.parentElement
  }
  return (
    [...root.querySelectorAll<HTMLElement>('[aria-label]')].find((each) => each.getAttribute('aria-label') === label) ??
    null
  )
}

// A card's border, on both sides, is all that a row lacks of the page's width.
const CARD_EDGES = 4

// The row those words label. A section's title lights its whole section. Any
// other words light the row they sit in: the first box around them that spans
// the page's column, whichever component drew it. Anything narrower may be the
// label's own column, which would light the words and leave their control dim.
function rowOf(start: HTMLElement, root: HTMLElement): HTMLElement {
  const section = start.closest('h3')?.closest('section')
  if (section && section !== root && root.contains(section)) return section
  const wide = root.getBoundingClientRect().width - CARD_EDGES
  let row = start
  while (row.parentElement && row.parentElement !== root && row.getBoundingClientRect().width < wide) {
    row = row.parentElement
  }
  return row
}

// not-copy: a selector.
const CONTROLS = 'button, input, select, textarea, a[href], [tabindex="0"]'

/**
 * Puts the person on the first of the found settings that the page draws: its
 * row in view, and the focus on its control. False when it draws none of them.
 */
export function focusFoundSetting(root: HTMLElement, labels: ReadonlyArray<string>): boolean {
  for (const label of labels) {
    const said = findLabel(root, null, label)
    if (!said) continue
    const row = rowOf(said, root)
    // A group of choices is one stop, on the chosen one; the rest are at -1.
    const control = [row, ...row.querySelectorAll<HTMLElement>(CONTROLS)].find(
      (each) => each.matches(CONTROLS) && each.tabIndex >= 0 && !(each as HTMLButtonElement).disabled,
    )
    if (!control) continue
    row.scrollIntoView?.({ block: 'center' })
    control.focus({ preventScroll: true })
    return true
  }
  return false
}

const WATCH_PAGE_MS = 2500
const HANDS_ON = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const
const HOLE_RADIUS = 8

type Box = { x: number; y: number; w: number; h: number }

// The dimming layer's outline: the whole page, with a rounded hole over each
// lit row. Even-odd, so the holes are cut out of it.
function dimPath(width: number, height: number, boxes: ReadonlyArray<Box>): string {
  const r = HOLE_RADIUS
  const holes = boxes.map(({ x, y, w, h }) => {
    const arc = `a${r} ${r} 0 0 1`
    return `M${x + r} ${y}h${w - 2 * r}${arc} ${r} ${r}v${h - 2 * r}${arc} ${-r} ${r}h${-(w - 2 * r)}${arc} ${-r} ${-r}v${-(h - 2 * r)}${arc} ${r} ${-r}Z`
  })
  return `M0 0H${width}V${height}H0Z${holes.join('')}`
}

/**
 * Lights the rows of a section that draw `labels`: everything else on the page
 * drops back behind a dimming layer, and the found rows keep their full ink. `layer`
 * is an empty box over the page (`root`), which takes no pointer, so every
 * control still works. The section may still be mounting, and its lists
 * loading, so the page is watched and the layer redrawn as it changes. The
 * first found row is scrolled into view, and kept there while the page
 * settles, until the person scrolls or presses. Returns the way to put the
 * page back.
 */
export function spotlightSettings(root: HTMLElement, layer: HTMLElement, labels: ReadonlyArray<string>): () => void {
  let centring = true
  let frame = 0
  const draw = (): void => {
    frame = 0
    const found = labels.flatMap((label) => {
      const said = findLabel(root, layer, label)
      return said ? [rowOf(said, root)] : []
    })
    // A row inside a lit section is lit already.
    const rows = found.filter(
      (row, index) => found.indexOf(row) === index && !found.some((other) => other !== row && other.contains(row)),
    )
    if (rows.length === 0) {
      layer.replaceChildren()
      return
    }
    if (centring) rows[0].scrollIntoView?.({ block: 'center' })
    const base = root.getBoundingClientRect()
    const boxes = rows.map((row) => {
      const box = row.getBoundingClientRect()
      return { x: box.left - base.left, y: box.top - base.top, w: box.width, h: box.height }
    })
    const dim = document.createElement('div')
    dim.className = 'settings-spotlight-dim'
    dim.style.clipPath = `path(evenodd, "${dimPath(base.width, base.height, boxes)}")`
    layer.replaceChildren(dim)
  }
  const schedule = (): void => {
    if (frame === 0) frame = window.requestAnimationFrame(draw)
  }
  const observer = new MutationObserver((records) => {
    if (records.some((record) => !layer.contains(record.target))) schedule()
  })
  observer.observe(root, { childList: true, subtree: true, characterData: true })
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null
  resize?.observe(root)
  const stopCentring = (): void => {
    centring = false
    window.clearTimeout(settle)
    for (const type of HANDS_ON) root.removeEventListener(type, stopCentring)
  }
  const settle = window.setTimeout(stopCentring, WATCH_PAGE_MS)
  for (const type of HANDS_ON) root.addEventListener(type, stopCentring, { passive: true })
  draw()
  return () => {
    stopCentring()
    observer.disconnect()
    resize?.disconnect()
    if (frame !== 0) window.cancelAnimationFrame(frame)
    layer.replaceChildren()
  }
}
