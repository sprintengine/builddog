// New chat: the first message, its menus, and the screens that find or make a project.

const group = 'New chat'
const path = '/new/dev_verify/ws-studio/multicode/MBP-M3'
const GREETING = 'What should we build?'
const from = { group, path, opens: GREETING }

export default [
  { name: 'new-chat', group, path, covers: ['NewChat'], shows: GREETING },
  { name: 'new-chat-typed', ...from, run: (phone) => phone.type('Describe a task', 'Make the toasts on the phone clear themselves, and say so in the release notes.\n\nThen open a pull request.'), shows: GREETING },
  { name: 'new-chat-project', ...from, run: (phone) => phone.tap('Project multicode'), shows: 'No project' },
  { name: 'new-chat-options', ...from, run: (phone) => phone.tap('Options'), shows: 'Schedule' },
  {
    name: 'new-chat-schedule',
    ...from,
    run: async (phone) => {
      await phone.tap('Options')
      await phone.tap('Schedule')
    },
    shows: 'Tomorrow morning',
  },
  { name: 'new-chat-model', group, path: `${path}/model`, shows: 'Kimi K3' },
  { name: 'new-chat-model-list', group, path: `${path}/model`, opens: 'Kimi K3', run: (phone) => phone.tap('Claude Code'), shows: 'Sonnet 5.5' },
  {
    name: 'new-chat-model-picked',
    group,
    path: `${path}/model`,
    opens: 'Kimi K3',
    run: async (phone) => {
      await phone.tap('Claude Code')
      await phone.tap(/^Opus 5\.5/)
    },
    shows: 'Reasoning',
  },
  {
    name: 'new-chat-schedule-custom',
    ...from,
    run: async (phone) => {
      await phone.tap('Options')
      await phone.tap('Schedule')
      await phone.tap('Custom')
    },
    shows: 'Quick times',
  },
  {
    name: 'new-chat-access',
    group,
    path: `${path}/model`,
    opens: 'Kimi K3',
    run: (phone) => phone.tap(/^Access/),
    shows: 'Bypass',
  },
  { name: 'new-chat-starting', group, path: '/starting/dev_verify/command/MBP-M3/Fix%20the%20build%20on%20main', covers: ['StartingChat'], shows: 'Fix the build on main' },
  { name: 'choose-project', group, path: '/new', covers: ['ChooseProject'], shows: 'multicode' },
  { name: 'choose-project-add', group, path: '/new', opens: 'multicode', run: (phone) => phone.tap('Add a project on MBP-M3'), shows: 'Import from Git' },
  { name: 'choose-folder', group, path: '/folder/dev_verify/MBP-M3/start/~', covers: ['ChooseFolder'], shows: 'Documents' },
  { name: 'choose-folder-empty', group, path: `/folder/dev_verify/MBP-M3/start/${encodeURIComponent('/Users/dev/notes')}`, shows: 'Start a chat here' },
  { name: 'choose-folder-refused', group, path: `/folder/dev_verify/MBP-M3/start/${encodeURIComponent('/Users/dev/private')}`, shows: 'That folder cannot be read.' },
  { name: 'new-project', group, path: '/new-project/dev_verify/MBP-M3', covers: ['NewProject'], shows: 'Create' },
  { name: 'git-import', group, path: '/git-import/dev_verify/MBP-M3', covers: ['GitImport'], shows: 'acme/website' },
  { name: 'git-import-failed', group, path: '/git-import/dev_verify/MBP-M3', env: { EXPO_PUBLIC_VERIFY_GITHUB: 'failed' }, shows: 'Try again' },
  { name: 'git-import-signed-out', group, path: '/git-import/dev_verify/MBP-M3', env: { EXPO_PUBLIC_VERIFY_GITHUB: 'signed-out' }, shows: 'Sign in to GitHub on MBP-M3' },
  {
    name: 'git-import-sign-in',
    group,
    path: '/git-import/dev_verify/MBP-M3',
    env: { EXPO_PUBLIC_VERIFY_GITHUB: 'signed-out' },
    opens: 'Sign in to GitHub on MBP-M3',
    run: (phone) => phone.tap('Sign in to GitHub on MBP-M3'),
    shows: 'ABCD-1234',
  },
]
