// Every screen that a run captures, in the order that the gallery shows them.
//
// A screen is a name, a group, the steps that bring the window to it from
// anywhere, and what it covers. `covers` names the Settings sections, setup
// steps, pane kinds and dialog components that the screen shows, so the report
// can list the ones that no screen shows yet (scripts/screens/coverage.mjs).
// `needs: 'docker'` skips a screen when Docker is not running.
//
// Each screen starts from wherever the last one left the window, so its steps
// begin by going somewhere: `ui.home()`, `ui.newChat()`, `ui.openChat(key)` or
// `ui.settings(id)`. The chats are the ones that seed.mjs made.

const SETTINGS_SECTIONS = [
  'general',
  'appearance',
  'sidebar',
  'chats',
  'shortcuts',
  'agents',
  'dog',
  'browser',
  'worktrees',
  'git',
  'knowledge',
  'modules',
  'machines',
  'remote',
  'advanced',
]

async function openPane(ui, kind) {
  await ui.command('pane.add')
  await ui.page
    .getByRole('menuitem', { name: new RegExp(`^${kind}`, 'i') })
    .first()
    .click({ timeout: 10_000 })
  await ui.wait(1200)
}

export const SCREENS = [
  // The first screen a person sees, and the start of every chat.
  { name: 'new-chat', group: 'New chat', run: (ui) => ui.newChat() },
  {
    name: 'new-chat-project-menu',
    group: 'New chat',
    run: async (ui) => {
      await ui.newChat()
      // The chip is named after the project that the chat will run in.
      await ui.page.getByRole('button', { name: 'parser-kit', exact: true }).filter({ visible: true }).last().click()
      await ui.wait(400)
    },
  },
  {
    name: 'new-chat-engine-picker',
    group: 'New chat',
    run: async (ui) => {
      await ui.newChat()
      await ui.button(/^Engine: /, { exact: false }).click()
      await ui.wait(400)
    },
  },
  {
    name: 'new-chat-options-menu',
    group: 'New chat',
    run: async (ui) => {
      await ui.newChat()
      await ui.click('Options')
    },
  },
  {
    name: 'new-chat-container-menu',
    group: 'New chat',
    needs: 'docker',
    covers: ['component:ContainerMenu'],
    run: async (ui) => {
      await ui.newChat()
      await ui.click('Options')
      await ui.clickText('Container', { exact: false })
    },
  },
  {
    name: 'new-chat-schedule',
    group: 'New chat',
    run: async (ui) => {
      await ui.newChat()
      await ui.click('Options')
      await ui.clickText('Schedule', { exact: false })
    },
  },

  // Chats with the stand-in agent.
  { name: 'chat-reply', group: 'Chat', run: (ui) => ui.openChat('reply') },
  { name: 'chat-tool-call', group: 'Chat', run: (ui) => ui.openChat('tool') },
  { name: 'chat-edit-group', group: 'Chat', run: (ui) => ui.openChat('edit') },
  { name: 'chat-failed-turn', group: 'Chat', run: (ui) => ui.openChat('fail') },
  { name: 'chat-permission-denied', group: 'Chat', run: (ui) => ui.openChat('permission') },
  {
    name: 'chat-options-menu',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.click('Options')
    },
  },
  {
    name: 'chat-slash-commands',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.typeInComposer('/')
    },
    after: async (ui) => {
      await ui.dismiss()
      await ui.clearComposer()
    },
  },
  {
    name: 'chat-mention-file',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.typeInComposer('@')
    },
    after: async (ui) => {
      await ui.dismiss()
      await ui.clearComposer()
    },
  },
  {
    name: 'chat-find',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('chat.find')
      await ui.page.keyboard.type('token')
      await ui.wait(400)
    },
  },
  {
    name: 'chat-model-picker',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('chat.modelPicker.toggle')
    },
  },
  {
    name: 'chat-side-question',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('chat.sideQuestion')
    },
  },
  {
    name: 'chat-usage-limits',
    group: 'Chat',
    covers: ['component:usageLimits'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('usage.limits.show')
    },
  },

  // The sidebar and its menus.
  {
    name: 'sidebar-chat-menu',
    group: 'Sidebar',
    run: async (ui) => {
      await ui.home()
      await ui.chatRow('reply').click({ button: 'right' })
      await ui.wait(400)
    },
  },
  {
    name: 'sidebar-group-chats',
    group: 'Sidebar',
    run: async (ui) => {
      await ui.home()
      await ui.click('Group chats')
    },
  },
  {
    name: 'sidebar-account-menu',
    group: 'Sidebar',
    run: async (ui) => {
      await ui.home()
      await ui.click(/^Account/, { exact: false })
    },
  },
  {
    name: 'sidebar-collapsed',
    group: 'Sidebar',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('workspace.sidebar.toggle')
      await ui.wait(400)
    },
    after: (ui) => ui.command('workspace.sidebar.toggle'),
  },
  {
    // The chat list hidden, and the pointer resting on Home: the chats come
    // out beside the rail in a tall card over the chat.
    name: 'sidebar-popout',
    group: 'Sidebar',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('workspace.sidebar.toggle')
      await ui.wait(400)
      await ui.page.getByRole('button', { name: 'Home', exact: true }).first().hover()
      await ui.wait(800)
    },
    after: async (ui) => {
      await ui.page.mouse.move(900, 400)
      await ui.wait(600)
      await ui.command('workspace.sidebar.toggle')
    },
  },

  // The command palette and its scopes.
  { name: 'palette', group: 'Palette', run: (ui) => ui.palette() },
  {
    name: 'palette-actions',
    group: 'Palette',
    run: async (ui) => {
      await ui.palette()
      await ui.page.getByRole('tab', { name: 'Actions' }).first().click()
      await ui.wait(500)
    },
  },
  {
    name: 'palette-files',
    group: 'Palette',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('search.goToFile')
      await ui.page.keyboard.type('lex')
      await ui.wait(600)
    },
  },
  {
    name: 'palette-search-text',
    group: 'Palette',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('search.files.open')
      await ui.page.keyboard.type('lexer')
      await ui.wait(2000)
    },
  },

  // The pane beside a chat.
  {
    name: 'pane-add-menu',
    group: 'Pane',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('pane.add')
    },
  },
  ...['Browser', 'Terminal', 'Files', 'Diff', 'Git', 'Library'].map((label) => ({
    name: `pane-${label.toLowerCase()}`,
    group: 'Pane',
    covers: [`pane:${label.toLowerCase()}`],
    run: async (ui) => {
      await ui.openChat('reply')
      await openPane(ui, label)
      // The Git pane opens on the tab it was last left on.
      if (label === 'Git') await ui.page.getByRole('tab', { name: 'Changes' }).first().click()
    },
    after: (ui) => ui.command('pane.toggle'),
  })),
  ...['Worktrees', 'Log', 'Stashes'].map((tab) => ({
    name: `pane-git-${tab.toLowerCase()}`,
    group: 'Pane',
    run: async (ui) => {
      await ui.openChat('reply')
      await openPane(ui, 'Git')
      await ui.page.getByRole('tab', { name: tab }).first().click({ timeout: 10_000 })
      await ui.wait(800)
    },
    after: (ui) => ui.command('pane.toggle'),
  })),

  // Pages that take the whole window.
  {
    name: 'extensions',
    group: 'Pages',
    run: async (ui) => {
      await ui.home()
      await ui.click('Extensions')
      await ui.wait(800)
    },
  },
  {
    name: 'extensions-catalogue',
    group: 'Pages',
    run: async (ui) => {
      await ui.home()
      await ui.click('Extensions')
      await ui.click('Browse catalogue')
      await ui.wait(1500)
    },
  },
  {
    name: 'usage',
    group: 'Pages',
    run: async (ui) => {
      await ui.home()
      await ui.command('usage.show')
      await ui.wait(1000)
    },
  },
  {
    name: 'diagnostics',
    group: 'Pages',
    covers: ['component:DiagnosticsOverlay'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('diagnostics.open')
      await ui.wait(800)
    },
  },

  // Every Settings section, and the search across them.
  ...SETTINGS_SECTIONS.map((id) => ({
    name: `settings-${id}`,
    group: 'Settings',
    covers: [`settings:${id}`],
    run: (ui) => ui.settings(id),
  })),
  {
    // The one list of extensions, with the filter's menu open over it:
    // Installed, and a box for each catalogue.
    name: 'settings-modules-filter',
    group: 'Settings',
    run: async (ui) => {
      await ui.settings('modules')
      await ui.wait(2500)
      await ui.button(/^Filter extensions/, { exact: false }).click({ timeout: 10_000 })
      await ui.wait(400)
    },
  },
  {
    name: 'settings-search',
    group: 'Settings',
    run: async (ui) => {
      await ui.settings('general')
      await ui.page.getByPlaceholder('Search').filter({ visible: true }).first().fill('theme')
      await ui.wait(600)
    },
  },
  {
    // Settings opened from a chat whose pane is open: the page takes the
    // main area, and the chat's pane does not stand beside it.
    name: 'settings-over-pane',
    group: 'Settings',
    run: async (ui) => {
      await ui.openChat('reply')
      await openPane(ui, 'Files')
      await ui.settings('general')
    },
    after: async (ui) => {
      await ui.openChat('reply')
      await ui.command('pane.toggle')
    },
  },
  {
    name: 'settings-shortcuts-reset',
    group: 'Settings',
    run: async (ui) => {
      await ui.settings('shortcuts')
      // Reset is offered only once a shortcut differs from its default.
      await ui.click('Remove the Toggle sidebar shortcut')
      await ui.click('Reset all keyboard shortcuts to defaults')
    },
    // Puts the removed shortcut back, so the next pass finds it again.
    after: (ui) => ui.click('Reset all'),
  },
]
