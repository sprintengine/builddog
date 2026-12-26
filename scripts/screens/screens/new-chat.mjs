// New chat: the first screen a person sees, and the start of every chat.
// What a screen is made of is said in ../screens.mjs.

export default [
  { name: 'new-chat', group: 'New chat', covers: ['component:NewAgentPanel'], run: (ui) => ui.newChat() },
  {
    name: 'new-chat-project-menu',
    group: 'New chat',
    covers: ['menu:ProjectScopePicker', 'menu:ProjectSourceMenu'],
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
    covers: ['menu:enginePicker'],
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
]
