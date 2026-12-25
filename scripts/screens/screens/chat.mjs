// Chats with the stand-in agent, and what opens over them.
// What a screen is made of is said in ../screens.mjs.

export default [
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
]
