// The message box in a chat: what it holds, and each menu and sheet over it.

const group = 'Message box'
const from = { group, path: '/conversation', env: { EXPO_PUBLIC_VERIFY_CONVERSATION: 'idle' }, opens: 'View changed files' }
const open = (name, control, shows) => ({ name, ...from, run: (phone) => phone.tap(control), shows })

export default [
  {
    name: 'composer-typed',
    ...from,
    run: (phone) => phone.type('Message', 'Also hold the clock while the toast is being read aloud.\nAnd check the same on the tablet, where toasts sit beside the list and not over it.'),
    shows: 'Send',
  },
  open('composer-options', 'Options', 'Choose photos'),
  {
    name: 'composer-uploads',
    ...from,
    env: { EXPO_PUBLIC_VERIFY_CONVERSATION: 'uploads' },
    run: async (phone) => {
      await phone.tap('Options')
      await phone.tap('Choose photos')
    },
    shows: /wasn’t added/,
  },
  {
    name: 'composer-no-camera',
    ...from,
    env: { EXPO_PUBLIC_VERIFY_CONVERSATION: 'uploads' },
    run: async (phone) => {
      await phone.tap('Options')
      await phone.tap('Take a photo')
    },
    shows: 'Open Settings',
  },
  {
    name: 'composer-all-actions',
    ...from,
    run: async (phone) => {
      await phone.tap('Options')
      await phone.tap('All actions')
    },
    shows: '/deploy',
  },
  { name: 'composer-model', group, path: '/conversation/model', env: from.env, shows: 'Search models…' },
  open('composer-mcp', 'MCP', 'playwright'),
  open('composer-skills', 'Skills', /skill/i),
  open('composer-pull-requests', 'Pull request #42', /Launch a chat/),
  open('composer-servers', '1 server running', /5173/),
  open('composer-subagents', '1 subagent working', /Working/),
  open('composer-knowledge', 'Knowledge base', /studio-knowledge/),
  {
    name: 'composer-knowledge-change',
    ...from,
    run: async (phone) => {
      await phone.tap('Knowledge base')
      await phone.tap('Change')
    },
    shows: 'GitHub repository',
  },
]
