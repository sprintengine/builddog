// A chat: each kind of message in it, and the screens that open from one.

const group = 'Chat'
const running = { EXPO_PUBLIC_VERIFY_CONVERSATION: '1' }
const settled = { EXPO_PUBLIC_VERIFY_CONVERSATION: 'idle' }
const asking = { EXPO_PUBLIC_VERIFY_CONVERSATION: 'plan' }
const path = '/conversation'
const PULL_REQUEST = encodeURIComponent('https://github.com/acme/multicode/pull/42')

/** A chat of the fixture list, which both fixture desktops hold, opened by its link. */
const listed = (name, workspaceId, shows, more = {}) => ({
  name,
  group,
  path: `/chat/${workspaceId}`,
  opens: 'Open chat',
  shows,
  ...more,
  run: async (phone) => {
    await phone.tap(/ on MBP-M3$/)
    await more.run?.(phone)
  },
})

// Longer than a sent message shows before it folds.
const LONG_MESSAGE = Array.from({ length: 30 }, (_, line) => `${line + 1}. Pairing step ${line + 1}, see https://example.com/steps/${line + 1}`).join('\n')

export default [
  { name: 'chat-running', group, path, env: running, covers: ['Conversation'], shows: 'See subagents' },
  { name: 'chat-running-top', group, path, env: running, opens: 'See subagents', run: (phone) => phone.dragTo('top'), shows: /Context compacted/ },
  {
    name: 'chat-steps-open',
    group,
    path,
    env: running,
    opens: 'See subagents',
    run: async (phone) => {
      await phone.dragTo('top')
      await phone.tap('Edited 2 files')
    },
    shows: /Ran npm run test:mobile/,
  },
  { name: 'chat-queued-failed', group, path, env: { EXPO_PUBLIC_VERIFY_CONVERSATION: 'queued-failed' }, shows: /Not sent/ },
  {
    name: 'chat-refused',
    group,
    path,
    env: settled,
    opens: 'View changed files',
    run: async (phone) => {
      await phone.type('Message', 'Try the pairing tests once more')
      await phone.tap('Send')
    },
    shows: 'Send again',
  },
  {
    name: 'chat-long-message',
    group,
    path,
    env: settled,
    opens: 'View changed files',
    run: async (phone) => {
      await phone.type('Message', LONG_MESSAGE)
      await phone.tap('Send')
    },
    shows: 'Show full message',
  },
  { name: 'chat-offline-reading', group, path, env: { EXPO_PUBLIC_VERIFY_CONVERSATION: 'offline-reading' }, shows: 'Offline' },
  { name: 'chat-offline', group, path, env: { EXPO_PUBLIC_VERIFY_CONVERSATION: 'offline' }, shows: 'Try now' },
  {
    name: 'chat-asking-refused',
    group,
    path,
    env: { EXPO_PUBLIC_VERIFY_CONVERSATION: 'plan-refused' },
    opens: 'Permission needed',
    run: async (phone) => {
      await phone.tap('Next request')
      await phone.tap('Approve plan')
    },
    shows: 'Write a message',
  },
  { name: 'chat-settled', group, path, env: settled, shows: 'View changed files' },
  { name: 'chat-asking', group, path, env: asking, shows: 'Permission needed' },
  { name: 'chat-asking-next', group, path, env: asking, opens: 'Permission needed', run: (phone) => phone.tap('Next request'), shows: '2 / 2' },
  { name: 'chat-asking-top', group, path, env: asking, opens: 'Permission needed', run: (phone) => phone.scrollTo('top'), shows: 'Open plan' },
  { name: 'chat-details', group, path, env: running, opens: 'See subagents', run: (phone) => phone.tap('Remote conversation launch, chat details'), shows: 'Library' },
  {
    name: 'chat-details-end',
    group,
    path,
    env: running,
    opens: 'See subagents',
    run: async (phone) => {
      await phone.tap('Remote conversation launch, chat details')
      await phone.scrollTo('end')
    },
    shows: 'Usage',
  },
  listed('chat-unread', 'ws-docs', 'New'),
  listed('chat-failed', 'ws-flaky', 'Fix the flaky pairing test'),
  listed('chat-diagrams', 'ws-rich', 'Diagrams and math in a reply', { run: (phone) => phone.scrollTo('top') }),
  listed('chat-mockup', 'ws-mockup', 'Tap the part you want to comment on', {
    run: async (phone) => {
      await phone.scrollTo('top')
      await phone.tap('Open the visual full screen')
      await phone.tap('Comment')
    },
  }),
  listed('chat-mockup-comment', 'ws-mockup', 'Add a comment', {
    run: async (phone) => {
      await phone.scrollTo('top')
      await phone.tap('Open the visual full screen')
      await phone.tap('Comment')
      await phone.tapMiddle()
    },
  }),
  listed('chat-artifacts', 'ws-artifacts', 'Open Checkout, version 3', { run: (phone) => phone.scrollTo('top') }),
  listed('chat-artifacts-end', 'ws-artifacts', 'Open Launch plan, version 1'),
  listed('chat-artifacts-list', 'ws-artifacts', /^Diagram/, {
    run: async (phone) => {
      await phone.tap('Redesign the checkout, chat details')
      await phone.tap(/^Artifacts, 4/)
    },
  }),
  // Opened from its card, from the chat that saved it.
  listed('artifact', 'ws-artifacts', 'Version 3, pick another', {
    covers: ['Artifact'],
    run: async (phone) => {
      await phone.scrollTo('top')
      await phone.tap('Open Checkout, version 3')
    },
  }),
  listed('artifact-versions', 'ws-artifacts', 'Delivery before payment', {
    run: async (phone) => {
      await phone.scrollTo('top')
      await phone.tap('Open Checkout, version 3')
      await phone.tap('Version 3, pick another')
    },
  }),
  listed('artifact-commenting', 'ws-artifacts', /Your comment goes to Redesign the checkout/, {
    run: async (phone) => {
      await phone.scrollTo('top')
      await phone.tap('Open Checkout, version 3')
      await phone.tap('Comment')
    },
  }),
  listed('artifact-before', 'ws-artifacts', 'Version 3, pick another', {
    run: async (phone) => {
      await phone.scrollTo('top')
      await phone.tap('Open Checkout, version 3')
      await phone.tap('Before')
    },
  }),
  // Opened from the chat's page.
  listed('artifact-document', 'ws-artifacts', /If failed payments/, {
    run: async (phone) => {
      await phone.tap('Redesign the checkout, chat details')
      await phone.tap(/^Artifacts, 4/)
      await phone.tap(/^Launch plan/)
    },
  }),
  listed('artifact-document-comment', 'ws-artifacts', 'Add a comment', {
    run: async (phone) => {
      await phone.tap('Redesign the checkout, chat details')
      await phone.tap(/^Artifacts, 4/)
      await phone.tap(/^Launch plan/)
      await phone.tap('Comment')
      await phone.tapMiddle()
    },
  }),
  listed('artifact-diagram', 'ws-artifacts', 'Open its chat, Redesign the checkout', {
    run: (phone) => phone.tap('Open How an order is placed, version 1'),
  }),
  listed('artifact-picture', 'ws-artifacts', 'Open its chat, Redesign the checkout', {
    run: (phone) => phone.tap('Open The basket, as it is today, version 1'),
  }),
  // A reply that links to an artifact, a chat and a sub-agent, each with its mark, and where the sub-agent's link leads.
  listed('chat-links', 'ws-artifact-link', 'Check the tax'),
  listed('chat-link-subagent', 'ws-artifacts?agent=agent-tax&under=agent-artifacts', 'Check the tax'),
  // What @ offers: the other chats, each with its harness's logo.
  listed('chat-mention', 'ws-artifact-link', 'Redesign the checkout', { run: (phone) => phone.type('Message', 'Do it as in @check') }),
  // One that was kept waits with its pin, and a tap on the pin opens it again.
  listed('artifact-comment-kept', 'ws-artifacts', '1 comment waits for your next message', {
    run: async (phone) => {
      await phone.tap('Redesign the checkout, chat details')
      await phone.tap(/^Artifacts, 4/)
      await phone.tap(/^Launch plan/)
      await phone.tap('Comment')
      await phone.tapMiddle()
      await phone.type('Add a comment', 'Can this be a week earlier?')
      await phone.tap(/^Send to Redesign the checkout/)
      await phone.tap('Keep comment')
    },
  }),
  // Sent, it is on its way and the person is still on the artifact.
  listed('artifact-comment-sent', 'ws-artifact-link', 'On its way to Redesign the checkout', {
    run: async (phone) => {
      await phone.tap('the checkout')
      await phone.tap('Comment')
      await phone.tapMiddle()
      await phone.type('Add a comment', 'Ask for the postcode first')
      await phone.tap('Send comment')
    },
  }),
  // A comment made on it from another chat goes to the chat that owns it.
  listed('artifact-comment', 'ws-artifact-link', 'Add a comment', {
    run: async (phone) => {
      await phone.tap('the checkout')
      await phone.tap('Comment')
      await phone.tapMiddle()
    },
  }),
  {
    name: 'chat-picture-comment',
    group,
    path,
    env: settled,
    opens: 'View changed files',
    run: async (phone) => {
      await phone.tapPicture()
      await phone.tap('Comment')
      await phone.tapMiddle()
    },
    shows: 'Add a comment',
  },
  listed('chat-diagrams-end', 'ws-rich', 'Diagrams and math in a reply', { run: (phone) => phone.scrollTo('end') }),
  listed('chat-notices', 'ws-notices', 'Audit the pairing flow'),
  listed('chat-files', 'ws-files', 'Compare the quarter against the plan'),
  { name: 'chat-link-two-desktops', group, path: '/chat-twins/ws-docs', covers: ['ChatLink'], shows: /several desktops/ },
  { name: 'chat-link-nowhere', group, path: '/chat/ws-nowhere', shows: 'Couldn’t find that chat' },
  { name: 'subagents', group, path: '/agents', env: running, covers: ['ConversationAgents'], shows: 'Finished' },
  { name: 'subagent-steps', group, path: '/agent/agent-gateway', env: running, covers: ['ConversationAgent'], shows: 'Stop this subagent' },
  { name: 'subagent-failed', group, path: '/agent/agent-tests', env: running, shows: /Failed/ },
  { name: 'subagent-chat', group, path: '/subagent/sub-review', env: running, shows: 'Subagent of' },
  { name: 'plan', group, path: '/plan/plan', env: asking, covers: ['ConversationPlan'], shows: 'Tests' },
  { name: 'changed-files', group, path: '/changes/1', env: running, covers: ['ConversationChanges'], shows: 'toastTimers.ts' },
  { name: 'changed-file', group, path: `/diff/1/${encodeURIComponent('src/components/Toast.tsx')}`, env: running, covers: ['ConversationFileDiff'], shows: 'Next file' },
  { name: 'pull-request', group, path: `/pull-request/dev_verify/${PULL_REQUEST}`, covers: ['PullRequest'], shows: 'Launch a chat from the phone' },
  { name: 'pull-request-end', group, path: `/pull-request/dev_verify/${PULL_REQUEST}`, opens: 'Launch a chat from the phone', run: (phone) => phone.scrollTo('end'), shows: 'legacyLaunch.ts' },
  { name: 'pull-request-file', group, path: `/pull-request-file/dev_verify/${PULL_REQUEST}/${encodeURIComponent('src/launch.ts')}`, covers: ['PullRequestFile'], shows: 'launch.ts' },
  { name: 'pull-request-away', group, path: `/pull-request/dev_mini/${PULL_REQUEST}`, shows: /Try again/ },
]
