// The sidebar and its menus.
// What a screen is made of is said in ../screens.mjs.

/** Chats under their projects, and the menu of the demo project. */
async function openProjectMenu(ui) {
  await ui.openChat('reply')
  await groupChats(ui, 'By folder')
  await ui.page
    .getByRole('complementary', { name: 'Workspaces' })
    .getByText('parser-kit', { exact: true })
    .first()
    .click({ button: 'right' })
  await ui.wait(400)
}

async function groupChats(ui, by) {
  await ui.click('Group chats')
  await ui.clickText(by)
  await ui.dismiss()
  await ui.moveMouseAway()
}

const groupAllChats = async (ui) => {
  await ui.dismiss()
  await groupChats(ui, 'All chats')
}

export default [
  {
    name: 'sidebar-chat-menu',
    group: 'Sidebar',
    covers: ['menu:contextMenus'],
    run: async (ui) => {
      await ui.home()
      await ui.chatRow('reply').click({ button: 'right' })
      await ui.wait(400)
    },
  },
  {
    name: 'sidebar-group-chats',
    group: 'Sidebar',
    covers: ['menu:ChatListGroupingMenu'],
    run: async (ui) => {
      await ui.home()
      await ui.click('Group chats')
    },
  },
  {
    name: 'sidebar-account-menu',
    group: 'Sidebar',
    covers: ['menu:SidebarAccountBar'],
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
  {
    name: 'sidebar-project-menu',
    group: 'Sidebar',
    run: async (ui) => {
      await openProjectMenu(ui)
      await ui.waitFor(ui.page.getByRole('menuitem', { name: 'Folder icon…' }))
    },
    after: groupAllChats,
  },
  {
    name: 'sidebar-project-icon',
    group: 'Sidebar',
    covers: ['component:ProjectIconDialog'],
    run: async (ui) => {
      await openProjectMenu(ui)
      await ui.page.getByRole('menuitem', { name: 'Folder icon…' }).click()
      await ui.waitFor(ui.page.getByRole('dialog').getByText('Monogram'))
      await ui.moveMouseAway()
    },
    after: groupAllChats,
  },
  {
    name: 'sidebar-forget-folder',
    group: 'Sidebar',
    covers: ['component:WorkspaceSidebar', 'component:RemoveFolderDialog'],
    run: async (ui) => {
      await openProjectMenu(ui)
      await ui.page.getByRole('menuitem', { name: 'Remove folder…' }).click()
      await ui.waitFor(ui.page.getByRole('dialog', { name: /^Remove / }))
      await ui.moveMouseAway()
    },
    after: groupAllChats,
  },
]
