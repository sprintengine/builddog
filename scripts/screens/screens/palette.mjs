// The command palette and its scopes.
// What a screen is made of is said in ../screens.mjs.

export default [
  {
    name: 'palette',
    group: 'Palette',
    covers: ['tab:palette/all', 'component:CommandPalette'],
    run: (ui) => ui.palette(),
  },
  {
    name: 'palette-actions',
    group: 'Palette',
    covers: ['tab:palette/actions'],
    run: async (ui) => {
      await ui.palette()
      await ui.page.getByRole('tab', { name: 'Actions' }).first().click()
      await ui.wait(500)
    },
  },
  {
    name: 'palette-files',
    group: 'Palette',
    covers: ['tab:palette/files'],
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
    covers: ['tab:palette/text'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('search.files.open')
      await ui.page.keyboard.type('lexer')
      await ui.wait(2000)
    },
  },
]
