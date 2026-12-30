// The person's projects: their rows are on the chat list (home.mjs).

const group = 'Projects'
const home = { group, path: '/home', opens: 'Storefront' }

export default [
  { name: 'project-menu', ...home, run: (phone) => phone.hold(/^Project Storefront/), shows: 'Delete project' },
  {
    name: 'project-delete',
    ...home,
    run: async (phone) => {
      await phone.hold(/^Project Storefront/)
      await phone.tap('Delete project')
    },
    shows: 'Delete Storefront?',
  },
  { name: 'project-maker', group, path: '/project-maker', covers: ['ProjectMaker'], shows: 'Surprise me' },
  {
    name: 'project-maker-colour',
    group,
    path: '/project-maker',
    opens: 'Surprise me',
    run: async (phone) => {
      await phone.type('Project name', 'Weather app')
      await phone.tap('Color')
    },
    shows: 'Create',
  },
  {
    name: 'project-maker-picture',
    group,
    path: '/project-maker',
    opens: 'Surprise me',
    run: async (phone) => {
      await phone.type('Project name', 'Weather app')
      await phone.tap('Picture')
      await phone.tap('Choose a photo')
      await phone.tap('The picture you chose')
    },
    shows: 'Create',
  },
  {
    name: 'project-maker-repository',
    group,
    path: '/project-maker',
    opens: 'Surprise me',
    run: (phone) => phone.tap('Repository'),
    shows: 'Another folder',
  },
  {
    name: 'project-maker-repositories',
    group,
    path: '/project-maker',
    opens: 'Surprise me',
    run: async (phone) => {
      await phone.tap('Repository')
      await phone.scrollTo('bottom')
      await phone.tap('More than one repository')
      await phone.tap(/^multicode/)
    },
    shows: 'More than one repository',
  },
  {
    name: 'project-made',
    group,
    path: '/project-maker',
    opens: 'Surprise me',
    run: async (phone) => {
      await phone.type('Project name', 'Weather app')
      await phone.tap('Create')
    },
    shows: 'What should we build?',
  },
  { name: 'project-edit', group, path: '/project-maker/dev_verify/project-storefront', shows: 'Save' },
  { name: 'project-start', group, path: '/project/dev_verify/project-weather', covers: ['ProjectStart'], shows: 'What should we build?' },
  { name: 'project-chat', ...home, run: (phone) => phone.tap(/^Project Storefront/), shows: 'Which payment provider should checkout use?' },
  {
    // What was said, what was made and the threads, without the agent's steps.
    name: 'project-chat-earlier',
    ...home,
    run: async (phone) => {
      await phone.tap(/^Project Storefront/)
      await phone.scrollTo('top')
    },
    shows: 'Show me the new checkout before you build it.',
  },
  {
    name: 'project-chat-answered',
    ...home,
    run: async (phone) => {
      await phone.tap(/^Project Storefront/)
      await phone.tap(/^Stripe/)
      await phone.tap('Submit answers')
    },
    shows: '2 working',
  },
  {
    name: 'project-threads',
    ...home,
    run: async (phone) => {
      await phone.tap(/^Project Storefront/)
      await phone.tap(/^1 question/)
    },
    shows: 'Ready to review',
  },
  {
    name: 'project-artifacts',
    ...home,
    run: async (phone) => {
      await phone.tap(/^Project Storefront/)
      await phone.tap(/^1 question/)
      await phone.tap('Artifacts')
    },
    shows: /^Page · /,
  },
  {
    name: 'project-pull-requests',
    ...home,
    run: async (phone) => {
      await phone.tap(/^Project Storefront/)
      await phone.tap(/^1 question/)
      await phone.tap('Pull requests')
    },
    shows: /^Open · #/,
  },
  {
    // A routine that came due is no message of the person's.
    name: 'project-routine-message',
    ...home,
    run: async (phone) => {
      await phone.tap(/^Project Storefront/)
      await phone.scrollTo('top')
    },
    shows: 'Two are open, and both wait for a review.',
  },
  {
    name: 'project-routine',
    ...home,
    run: async (phone) => {
      await phone.tap(/^Project Storefront/)
      await phone.tap(/^1 question/)
      await phone.tap(/^Check the open pull requests/)
    },
    shows: 'Pause',
  },
  {
    name: 'project-routine-delete',
    ...home,
    run: async (phone) => {
      await phone.tap(/^Project Storefront/)
      await phone.tap(/^1 question/)
      await phone.tap(/^Check the open pull requests/)
      await phone.tap('Delete')
    },
    shows: 'Delete this routine?',
  },
  {
    name: 'project-thread',
    ...home,
    run: async (phone) => {
      await phone.tap(/^Project Storefront/)
      await phone.tap(/^1 question/)
      await phone.tap(/^Open Fix tax on gift cards/)
    },
    shows: 'You said this in Storefront',
  },
  {
    // Its threads run on other machines: one asks on the Mac mini, and one on a machine that the phone doesn't reach.
    name: 'project-elsewhere',
    ...home,
    run: (phone) => phone.tap(/^Project Handbook/),
    shows: 'Which version of Linux should the steps be for?',
  },
  {
    name: 'project-elsewhere-threads',
    ...home,
    run: async (phone) => {
      await phone.tap(/^Project Handbook/)
      await phone.tap(/^2 questions/)
    },
    shows: 'Mac mini · Take the pictures again · 1 of 3',
  },
  {
    name: 'project-elsewhere-thread',
    ...home,
    run: async (phone) => {
      await phone.tap(/^Project Handbook/)
      await phone.tap(/^2 questions/)
      await phone.tap(/^Open Check every link in the handbook/)
    },
    shows: 'You said this in Handbook',
  },
  {
    name: 'project-elsewhere-artifact',
    ...home,
    run: async (phone) => {
      await phone.tap(/^Project Handbook/)
      await phone.tap(/^2 questions/)
      await phone.tap(/^Launch plan/)
    },
    shows: 'Before we start',
  },
  {
    name: 'project-elsewhere-away',
    ...home,
    covers: ['ThreadElsewhere'],
    run: async (phone) => {
      await phone.tap(/^Project Handbook/)
      await phone.tap(/^2 questions/)
      await phone.tap(/^Open Try the install steps on Linux/)
    },
    shows: "This thread is on build-box, which this device isn't connected to.",
  },
]
