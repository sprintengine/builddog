// The sidebar and its menus.
// What a screen is made of is said in ../screens.mjs.

export default [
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
]
