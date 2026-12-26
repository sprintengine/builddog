// Settings, what a desktop shares with the phone, and extensions' doors.

import { desktop, paired } from './gate.mjs'

const group = 'Settings'

export default [
  { name: 'settings', group, path: '/settings', covers: ['SettingsHome'], shows: 'Paired desktops' },
  { name: 'desktops', group, path: '/settings', opens: 'Paired desktops', run: (phone) => phone.tap('Paired desktops'), shows: 'Mac mini' },
  { name: 'desktop', group, path: '/desktop/dev_verify', covers: ['Desktop'], shows: 'Last seen' },
  { name: 'desktop-end', group, path: '/desktop/dev_verify', opens: 'Last seen', run: (phone) => phone.scrollTo('end'), shows: 'Remove this desktop' },
  {
    name: 'desktop-remove',
    group,
    path: '/desktop/dev_verify',
    opens: 'Last seen',
    run: async (phone) => {
      await phone.scrollTo('end')
      await phone.tap('Remove this desktop')
    },
    shows: 'Cancel',
  },
  { name: 'desktop-away', group, path: '/desktop/dev_mini', shows: 'Use this desktop' },
  { name: 'appearance', group, path: '/appearance', covers: ['Appearance'], shows: 'BuildDog Dark' },
  { name: 'chat-list-settings', group, path: '/grouping', covers: ['ChatGrouping'], shows: 'One line' },
  { name: 'web', group, path: '/web', covers: ['Web'], shows: '5173 · vite' },
  { name: 'scheduled', group, path: '/scheduled', covers: ['Scheduled'], shows: 'Morning triage' },
  { name: 'scheduled-menu', group, path: '/scheduled', opens: 'Morning triage', run: (phone) => phone.tap('Morning triage'), shows: 'Run now' },
  {
    name: 'scheduled-close',
    group,
    path: '/scheduled',
    opens: 'Morning triage',
    run: async (phone) => {
      await phone.tap('Morning triage')
      await phone.tap('Delete schedule')
    },
    shows: 'Cancel',
  },
  {
    name: 'scheduled-away',
    group,
    app: 'real',
    keychain: paired(desktop({ deviceId: 'dev_mini', desktopName: 'Mac mini', baseUrl: 'http://mac-mini.tail1234.ts.net:8471' })),
    opens: /Can’t reach/,
    run: async (phone) => {
      await phone.tap('Settings')
      await phone.tap('Scheduled')
    },
    shows: 'Can’t reach Mac mini',
  },
  { name: 'door-boards', group: 'Extensions', path: '/door/dev_verify/sprintengine.canvas/boards', covers: ['Door'], shows: 'Canvas' },
  { name: 'door-page', group: 'Extensions', path: '/door/dev_verify/sprintengine.notes/notes', shows: 'Release notes' },
]
