// The web client at the width of a phone, and one screen of it at the width of
// a desktop browser. ../web-client.mjs serves it.
// What a screen is made of is said in ../screens.mjs.

import { closeOtherWindows } from '../ui.mjs'
import { openFolderDialog, openWebChat, openWebClient } from '../web-client.mjs'

const menuItem = (tab, name) => tab.page.getByRole('menuitem', { name }).filter({ visible: true }).first()

/** A screen in a browser window of its own. `show` gets the vocabulary of that window. */
const web = ({ show, open, ...screen }) => ({
  group: 'Web client',
  needs: 'web',
  ...screen,
  run: async (ui) => {
    const tab = await openWebClient(ui, open)
    await show(tab)
    return tab.page
  },
  after: closeOtherWindows,
})

export default [
  web({
    name: 'web-pairing',
    open: { paired: false },
    show: (tab) => tab.waitFor(tab.button('Ask to pair')),
  }),
  web({
    // The digits that the owner of the machine types to let this browser in.
    name: 'web-pairing-code',
    open: { paired: false },
    show: async (tab) => {
      await tab.page.getByLabel('Name this browser').fill('Android phone')
      await tab.click('Ask to pair')
      // The digits and the time left are new every time, so they keep their place and are not drawn.
      for (const part of ['#pair-digits', '#pair-left'])
        await tab.page.locator(part).evaluate((line) => line.setAttribute('data-screen-age', ''))
    },
  }),
  web({ name: 'web-new-chat', open: { empty: true }, show: (tab) => tab.waitFor(tab.button('Choose a project')) }),
  web({
    name: 'web-choose-folder',
    covers: ['component:FolderBrowserDialog'],
    open: { empty: true },
    show: openFolderDialog,
  }),
  web({ name: 'web-chat', show: openWebChat }),
  web({
    name: 'web-sidebar',
    show: async (tab) => {
      await openWebChat(tab)
      await tab.click('Open sidebar')
      await tab.waitFor(tab.page.getByRole('complementary', { name: 'Workspaces' }))
    },
  }),
  web({
    name: 'web-options-menu',
    show: async (tab) => {
      await openWebChat(tab)
      await tab.click('Options')
      await tab.waitFor(menuItem(tab, 'Knowledge base'))
    },
  }),
  web({
    name: 'web-account-menu',
    show: async (tab) => {
      await openWebChat(tab)
      await tab.click(/^Account/, { exact: false })
      await tab.waitFor(menuItem(tab, /^Usage/))
    },
  }),
  web({
    name: 'web-settings',
    show: async (tab) => {
      await openWebChat(tab)
      await tab.click('Open sidebar')
      await tab.click('Settings')
      await tab.waitFor(tab.page.getByRole('region', { name: 'Settings' }))
      await tab.wait(600)
    },
  }),
  web({ name: 'web-wide-chat', open: { size: [1280, 800] }, show: openWebChat }),
]
