// The chat list, what opens over it, and the notices.

import { desktop, paired } from './gate.mjs'

const group = 'Chat list'
const path = '/home'
const FIRST = 'Remote conversation launch'
const list = (env) => ({ group, path, env, shows: FIRST })
const from = { group, path, opens: FIRST }

export default [
  { name: 'home', ...list(), covers: ['HomeOverview'] },
  { name: 'home-earlier', ...from, run: (phone) => phone.scrollTo('end'), shows: 'Earlier' },
  { name: 'home-by-project', ...list({ EXPO_PUBLIC_VERIFY_CHAT_GROUPING: 'project' }) },
  { name: 'home-by-date', ...list({ EXPO_PUBLIC_VERIFY_CHAT_GROUPING: 'date' }) },
  { name: 'home-by-connection', ...list({ EXPO_PUBLIC_VERIFY_CHAT_GROUPING: 'connection' }) },
  { name: 'home-one-line', ...list({ EXPO_PUBLIC_VERIFY_CHAT_ROW_STYLE: 'line' }) },
  {
    name: 'home-search',
    ...from,
    run: async (phone) => {
      await phone.tap('Search chats')
      await phone.type('Search chats by title', 'pairing')
    },
    shows: 'Fix the flaky pairing test',
  },
  {
    name: 'home-search-said',
    ...from,
    run: async (phone) => {
      await phone.tap('Search chats')
      await phone.type('Search chats by title', 'icon giraffe')
    },
    shows: 'giraffe',
  },
  {
    name: 'home-search-nothing',
    ...from,
    run: async (phone) => {
      await phone.tap('Search chats')
      await phone.type('Search chats by title', 'zebra')
    },
    shows: /No chats|Nothing|match/,
  },
  { name: 'home-chat-menu', ...from, run: (phone) => phone.hold('Docs: the list'), shows: 'Rename' },
  {
    name: 'home-chat-rename',
    ...from,
    run: async (phone) => {
      await phone.hold('Docs: the list')
      await phone.tap('Rename')
    },
    shows: 'Chat name',
  },
  {
    name: 'home-chat-snooze',
    ...from,
    run: async (phone) => {
      await phone.hold('Docs: the list')
      await phone.tap('Snooze')
    },
    shows: /Tomorrow/,
  },
  { name: 'home-empty', group, app: 'real', keychain: paired(desktop()), shows: /No chats/ },
  {
    name: 'home-desktop-away',
    group,
    app: 'real',
    keychain: paired(desktop({ deviceId: 'dev_mini', desktopName: 'Mac mini', baseUrl: 'http://mac-mini.tail1234.ts.net:8471' })),
    shows: /Can’t reach/,
  },
  { name: 'notices', group: 'Notices', path: '/notices', covers: ['Notices'], shows: 'Biscuit needs you' },
  { name: 'notices-can-wait', group: 'Notices', path: '/notices', opens: 'Biscuit needs you', run: (phone) => phone.tap('Can wait'), shows: 'Can wait 1' },
  {
    name: 'notices-away',
    group: 'Notices',
    app: 'real',
    keychain: paired(desktop({ deviceId: 'dev_mini', desktopName: 'Mac mini', baseUrl: 'http://mac-mini.tail1234.ts.net:8471' })),
    opens: /Can’t reach/,
    run: (phone) => phone.tap(/^Notices/),
    shows: 'Can’t reach Mac mini',
  },
]
