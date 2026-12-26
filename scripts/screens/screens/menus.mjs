// The menus, pickers and lists that no other file of screens opens, and the
// empty and failed states of the parts that they belong to.
// What a screen is made of is said in ../screens.mjs.

import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { deleteChat } from '../seed.mjs'
import { closeTool, openPane, setWindowSize } from '../ui.mjs'
import { attachFiles } from './chat-states.mjs'
import { closeDemoSite, openDemoPage } from './pane.mjs'

const menuItem = (ui, name) => ui.page.getByRole('menuitem', { name }).filter({ visible: true }).first()
const dialog = (ui, name) => ui.page.getByRole('dialog', { name })

// ── The sidebar ─────────────────────────────────────────────────────────

const accountPage = (page, until) => ({
  name: `sidebar-account-${page.toLowerCase()}`,
  group: 'Sidebar',
  run: async (ui) => {
    await ui.home()
    await ui.click(/^Account/, { exact: false })
    await menuItem(ui, new RegExp(`^${page}`)).click()
    await ui.waitFor(until(ui))
    await ui.moveMouseAway()
  },
})

async function groupChats(ui, choice) {
  await ui.dismiss()
  await ui.click('Group chats')
  await ui.page.getByRole('menuitemradio', { name: choice, exact: true }).click()
  await ui.dismiss()
  await ui.moveMouseAway()
}

const grouped = (choice, back = 'All chats') => ({
  name: `sidebar-${choice.toLowerCase().replace(/ /g, '-')}`,
  group: 'Sidebar',
  run: async (ui) => {
    await ui.openChat('reply')
    await groupChats(ui, choice)
  },
  after: (ui) => groupChats(ui, back),
})

const SCHEDULED = 'Read the new issues'
const scheduledRow = (ui) => ui.page.getByRole('treeitem', { name: new RegExp(`^Scheduled agent: ${SCHEDULED}`) })

/** A screen of the sidebar with an agent in it that starts by itself on weekdays. */
const withScheduledAgent = ({ show, ...screen }) => ({
  group: 'Sidebar',
  ...screen,
  run: async (ui) => {
    await ui.home()
    await ui.click('New scheduled agent')
    await ui.page.getByRole('textbox', { name: 'What this agent should do' }).click()
    await ui.page.keyboard.type(SCHEDULED)
    await ui.wait(400)
    await ui.click('Schedule')
    await ui.waitFor(scheduledRow(ui))
    await ui.click('Dismiss')
    await show(ui)
  },
  after: async (ui) => {
    await ui.dismiss()
    await scheduledRow(ui).click({ button: 'right' })
    await menuItem(ui, 'Delete schedule…').click()
    await ui.page
      .getByRole('dialog', { name: /^Delete the schedule/ })
      .getByRole('button', { name: 'Delete schedule' })
      .click()
    await scheduledRow(ui).waitFor({ state: 'hidden' })
    // Its words may stay behind as a draft.
    const draft = ui.page.getByRole('button', { name: `Delete draft: ${SCHEDULED}` })
    await draft.click({ force: true, timeout: 3000 }).catch(() => {})
  },
})

const sidebar = [
  {
    name: 'sidebar-app-menu',
    group: 'Sidebar',
    covers: ['menu:SidebarChrome'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.click('Application menu')
      await ui.waitFor(menuItem(ui, 'File'))
    },
  },
  accountPage('Sessions', (ui) => ui.page.getByRole('group', { name: 'Sessions' })),
  accountPage('Processes', (ui) => ui.page.getByText('No agent processes are running')),
  {
    // The card of a chat that the pointer rests on.
    name: 'sidebar-chat-card',
    group: 'Sidebar',
    covers: ['menu:ConversationPeekPopover'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.chatRow('edit').hover()
      await ui.waitFor(dialog(ui, /conversation$/))
    },
  },
  {
    name: 'sidebar-snooze-menu',
    group: 'Sidebar',
    run: async (ui) => {
      await ui.home()
      await ui.chatRow('reply').click({ button: 'right' })
      await menuItem(ui, 'Snooze').click()
      await ui.waitFor(menuItem(ui, /^Tomorrow/))
      await ui.moveMouseAway()
    },
  },
  {
    name: 'sidebar-rename-chat',
    group: 'Sidebar',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.chatRow('edit').click({ button: 'right' })
      await menuItem(ui, /^Rename/).click()
      await ui.waitFor(ui.page.getByRole('tree').getByRole('textbox'))
      await ui.moveMouseAway()
    },
  },
  {
    name: 'sidebar-chats-menu',
    group: 'Sidebar',
    covers: ['menu:BulkChatContextMenu'],
    run: async (ui) => {
      await ui.openChat('edit')
      await ui.chatRow('tool').click({ modifiers: ['ControlOrMeta'] })
      await ui.chatRow('tool').click({ button: 'right' })
      await ui.waitFor(ui.page.getByRole('menu', { name: 'Actions for 2 chats' }))
    },
    after: async (ui) => {
      await ui.dismiss()
      await ui.openChat('reply')
    },
  },
  grouped('By project'),
  grouped('By status'),
  grouped('By date'),
  grouped('By connection'),
  grouped('Condensed', 'Verbose'),
  withScheduledAgent({
    name: 'sidebar-scheduled-menu',
    covers: ['menu:ScheduledAgentRow'],
    show: async (ui) => {
      await scheduledRow(ui).click({ button: 'right' })
      await ui.waitFor(menuItem(ui, 'Pause schedule'))
    },
  }),
  withScheduledAgent({
    name: 'scheduled-agents',
    group: 'Pages',
    covers: ['component:ScheduledAgentsPage'],
    show: async (ui) => {
      await ui.click('Show all scheduled agents')
      await ui.waitFor(ui.page.getByRole('region', { name: 'Scheduled agents' }))
      await ui.moveMouseAway()
    },
  }),
  withScheduledAgent({
    name: 'scheduled-agents-menu',
    group: 'Pages',
    covers: ['menu:ScheduledAgentsPage'],
    show: async (ui) => {
      await ui.click('Show all scheduled agents')
      await ui.click(`More for ${SCHEDULED}`)
      await ui.waitFor(ui.page.getByRole('menuitem', { name: 'Delete schedule…' }))
    },
  }),
  withScheduledAgent({
    name: 'sidebar-pause-scheduled',
    covers: ['menu:ScheduledPauseControls'],
    show: async (ui) => {
      await ui.click('Pause all scheduled agents')
      await ui.waitFor(menuItem(ui, 'Until I resume them'))
    },
  }),
]

// ── New chat ────────────────────────────────────────────────────────────

const newChat = [
  {
    name: 'new-chat-layout-menu',
    group: 'New chat',
    run: async (ui) => {
      await ui.newChat()
      await ui.click('Options')
      await menuItem(ui, 'Layout').click()
      await ui.waitFor(ui.page.getByRole('menuitemradio', { name: 'Files and terminal' }))
      await ui.moveMouseAway()
    },
  },
  {
    // The layout that was picked for new chats is a glyph under the message box.
    name: 'new-chat-layout-picked',
    group: 'New chat',
    covers: ['menu:LayoutTemplatePicker'],
    run: async (ui) => {
      await pickLayout(ui, 'Files and terminal')
      await ui.button(/^Layout/, { exact: false }).click()
      await ui.waitFor(ui.page.getByRole('menuitemradio', { name: 'Files and terminal' }))
      await ui.moveMouseAway()
    },
    after: (ui) => pickLayout(ui, 'Conversation only'),
  },
  {
    // The skills and MCP servers that the new chat gets.
    name: 'new-chat-skills',
    group: 'New chat',
    covers: ['menu:SkillsAndMcpsPicker'],
    run: async (ui) => {
      await ui.newChat()
      await ui.click('Options')
      await menuItem(ui, /^Skills/).click()
      await ui.waitFor(ui.page.getByRole('radio', { name: /^MCP/ }))
      await ui.moveMouseAway()
    },
  },
  {
    // An agent that runs in a terminal, started from New chat, and its card.
    name: 'terminal-agent',
    group: 'New chat',
    covers: ['menu:AgentTabIdentityPopover'],
    run: async (ui) => {
      await ui.newChat()
      await ui.click('Options')
      await ui.page.getByRole('menuitemradio', { name: 'Terminal agent' }).click()
      await ui.page.getByRole('textbox', { name: 'What this agent should do' }).click()
      await ui.page.keyboard.type('Say hello')
      await ui.click('Start agent')
      await ui.waitFor(ui.page.getByRole('textbox', { name: 'Terminal input' }))
      await ui.wait(1500)
      await ui.page.getByRole('tab', { selected: true }).first().hover()
      await ui.wait(1000)
    },
    after: async (ui) => {
      // It counts as working, and cannot be deleted, until its shell ends.
      await ui.page.getByRole('textbox', { name: 'Terminal input' }).focus()
      await ui.page.keyboard.type('exit')
      await ui.press('Enter')
      await ui.wait(2000)
      // The only chat whose name is the plain word, because nothing names a terminal.
      await deleteChat(ui, /Chat/)
      // The Git pane has put the changes of the checkout in a list with the
      // name of this agent, and the next screens look for them in Changes.
      rmSync(join(ui.world.profile, 'git-changelists'), { recursive: true, force: true })
      // New chat starts the next one as the last one was started.
      await ui.newChat()
      await ui.click(/^Start as a conversation/, { exact: false })
    },
  },
  {
    name: 'new-chat-attachments',
    group: 'New chat',
    run: async (ui) => {
      await ui.newChat()
      await attachFiles(ui)
      await ui.moveMouseAway()
    },
    after: async (ui) => {
      for (const name of ['spans.png', 'lexer.log'])
        await ui.button(new RegExp(`^Remove ${name}`), { exact: false }).click()
    },
  },
  {
    name: 'new-chat-slash-commands',
    group: 'New chat',
    covers: ['menu:slashCommandMenu'],
    run: async (ui) => {
      await ui.newChat()
      await ui.typeInComposer('/')
      await ui.waitFor(ui.page.getByRole('option', { name: /schedule/ }))
    },
    after: clearNewChat,
  },
  {
    // A schedule said in words after /schedule.
    name: 'new-chat-schedule-words',
    group: 'New chat',
    covers: ['menu:ScheduleSlashPicker'],
    run: async (ui) => {
      await ui.newChat()
      await ui.typeInComposer('Read the new issues /schedule every weekday at 9')
      await ui.waitFor(ui.page.getByText(/^Weekdays at/))
    },
    after: clearNewChat,
  },
  {
    // What was typed and not sent is kept as a draft in the sidebar.
    name: 'new-chat-draft',
    group: 'New chat',
    run: async (ui) => {
      await ui.newChat()
      await ui.typeInComposer('Compare the lexer with the old one')
      await ui.waitFor(ui.page.getByText('Drafts', { exact: false }))
    },
    after: clearNewChat,
  },
  {
    name: 'new-chat-scheduled-agent',
    group: 'New chat',
    covers: ['menu:SchedulePicker'],
    run: async (ui) => {
      await ui.home()
      await ui.click('New scheduled agent')
      await ui.button(/^Change schedule/, { exact: false }).click()
      await ui.waitFor(dialog(ui, 'Schedule').getByText('Weekdays at 9:00 AM'))
      await ui.moveMouseAway()
    },
    after: (ui) => stopScheduling(ui),
  },
  {
    // One day and time, in place of a schedule that repeats.
    name: 'new-chat-scheduled-once',
    group: 'New chat',
    run: async (ui) => {
      await ui.home()
      await ui.click('New scheduled agent')
      await ui.button(/^Change schedule/, { exact: false }).click()
      await dialog(ui, 'Schedule').getByRole('radio', { name: 'Once' }).click()
      await ui.wait(400)
      await ui.moveMouseAway()
    },
    after: (ui) => stopScheduling(ui),
  },
]

async function pickLayout(ui, name) {
  await ui.newChat()
  await ui.click('Options')
  await menuItem(ui, 'Layout').click()
  await ui.page.getByRole('menuitemradio', { name, exact: true }).click()
  await ui.wait(300)
}

async function stopScheduling(ui) {
  await ui.page.keyboard.press('Escape')
  const stop = ui.button('Stop scheduling')
  if (await stop.count()) await stop.click()
}

async function clearNewChat(ui) {
  // Not Escape, which leaves New chat and keeps the words as a draft.
  await ui.clearComposer()
}

// ── The palette ─────────────────────────────────────────────────────────

const palette = [
  ...[
    ['skills', 'Skills'],
    ['conversations', 'Chats'],
  ].map(([scope, tab]) => ({
    name: `palette-${scope}`,
    group: 'Palette',
    covers: [`tab:palette/${scope}`],
    run: async (ui) => {
      await ui.palette()
      await ui.page.getByRole('tab', { name: tab }).first().click()
      await ui.wait(500)
    },
  })),
  {
    name: 'palette-no-results',
    group: 'Palette',
    run: async (ui) => {
      await ui.palette('zzzz')
      await ui.wait(800)
    },
  },
]

// ── The pane beside a chat ──────────────────────────────────────────────

const inPane = ({ pane, show, ...screen }) => ({
  group: 'Pane',
  ...screen,
  run: async (ui) => {
    await ui.openChat('reply')
    await openPane(ui, pane)
    await show(ui)
  },
  after: async (ui) => {
    await ui.dismiss()
    await screen.leave?.(ui)
    await closeTool(ui)
  },
})

const file = (ui, name) => ui.page.getByRole('tree', { name: /^Files in/ }).getByRole('treeitem', { name })

const pane = [
  inPane({
    name: 'pane-browser-menu',
    pane: 'Browser',
    covers: ['menu:BrowserViewMenu'],
    show: async (ui) => {
      await ui.click('Browser view')
      await ui.waitFor(menuItem(ui, 'Clear cookies'))
    },
  }),
  inPane({
    name: 'pane-browser-screenshot-menu',
    pane: 'Browser',
    covers: ['menu:BrowserTab'],
    show: async (ui) => {
      await openDemoPage(ui)
      await ui.click('Screenshot')
      await ui.waitFor(menuItem(ui, 'Copy screenshot'))
    },
    leave: closeDemoSite,
  }),
  inPane({
    // Nothing answers on this port of the computer.
    name: 'pane-browser-error',
    pane: 'Browser',
    show: async (ui) => {
      await ui.page.getByPlaceholder('Enter a URL').filter({ visible: true }).fill('http://127.0.0.1:42025/')
      await ui.press('Enter')
      await ui.waitFor(ui.page.getByText('Nothing is running on port 42025'))
    },
  }),
  inPane({
    name: 'pane-file-menu',
    pane: 'Files',
    covers: ['menu:FileExplorer'],
    show: async (ui) => {
      await file(ui, 'README.md').click({ button: 'right' })
      await ui.waitFor(menuItem(ui, 'Copy relative path'))
    },
  }),
  inPane({
    name: 'pane-files-new-file',
    pane: 'Files',
    show: async (ui) => {
      await ui.click('New file')
      await ui.waitFor(dialog(ui, 'New file'))
    },
  }),
  inPane({
    name: 'pane-files-no-match',
    pane: 'Files',
    show: async (ui) => {
      await ui.page.getByRole('searchbox', { name: 'Search files' }).fill('zzzz')
      await ui.waitFor(ui.page.getByText('No files match'))
    },
    leave: (ui) => ui.page.getByRole('searchbox', { name: 'Search files' }).fill(''),
  }),
]

// ── A small window ──────────────────────────────────────────────────────

/** A screen at 800 by 600, the smallest that the window goes, whatever size the walk is at. */
const small = ({ show, after, ...screen }) => ({
  group: 'Small window',
  ...screen,
  run: async (ui) => {
    const main = await ui.app.browserWindow(ui.page)
    ui.sizeBefore = await main.evaluate((window) => window.getContentSize())
    await setWindowSize(ui.app, 800, 600)
    await ui.wait(500)
    await show(ui)
  },
  after: async (ui) => {
    try {
      await after?.(ui)
    } finally {
      await setWindowSize(ui.app, ...ui.sizeBefore)
      await ui.wait(500)
    }
  },
})

const narrow = [
  small({ name: 'small-chat', show: (ui) => ui.openChat('edit') }),
  small({ name: 'small-new-chat', show: (ui) => ui.newChat() }),
  small({ name: 'small-settings', show: (ui) => ui.settings('appearance') }),
  small({
    name: 'small-extensions',
    show: async (ui) => {
      await ui.home()
      await ui.click('Extensions')
      await ui.wait(800)
    },
  }),
  small({
    name: 'small-git-pane',
    show: async (ui) => {
      await ui.openChat('reply')
      await openPane(ui, 'Git')
      await ui.page.getByRole('tab', { name: 'Changes' }).first().click()
      await ui.moveMouseAway()
    },
    after: closeTool,
  }),
  small({ name: 'small-palette', show: (ui) => ui.palette('lexer') }),
]

export default [...sidebar, ...newChat, ...palette, ...pane, ...narrow]
