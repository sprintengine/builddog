// Pages that take the whole window.
// What a screen is made of is said in ../screens.mjs.

export default [
  {
    name: 'extensions',
    group: 'Pages',
    covers: ['component:ExtensionsPage'],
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
    covers: ['component:UsageDashboard'],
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
]
