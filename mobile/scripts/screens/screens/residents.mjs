// The person's long-lived agents.

const group = 'Dog bots'

export default [
  { name: 'residents', group, path: '/residents', covers: ['Residents'], shows: 'Biscuit' },
  { name: 'resident-menu', group, path: '/residents', opens: 'Biscuit', run: (phone) => phone.hold('Biscuit'), shows: 'Delete' },
  {
    name: 'resident-delete',
    group,
    path: '/residents',
    opens: 'Biscuit',
    run: async (phone) => {
      await phone.hold('Biscuit')
      await phone.tap('Delete')
    },
    shows: 'Cancel',
  },
  { name: 'resident-opening', group, path: '/resident/dev_verify/biscuit', covers: ['Resident'], shows: 'Opening the chat…' },
  { name: 'resident-maker', group, path: '/resident-maker/dev_verify', covers: ['ResidentMaker'], shows: 'Surprise me' },
  { name: 'resident-edit', group, path: '/resident-maker/dev_verify/biscuit', shows: 'Done' },
  {
    name: 'resident-edit-leave',
    group,
    path: '/residents',
    opens: 'Biscuit',
    run: async (phone) => {
      await phone.tap('More for Biscuit')
      await phone.tap('Edit')
      await phone.type('Name', 'Pebble')
      await phone.tap('Back')
    },
    shows: 'Keep editing',
  },
  { name: 'resident-routines', group, path: '/routines/dev_verify/biscuit', covers: ['ResidentRoutines'], shows: 'File new invoices' },
  { name: 'resident-routines-none', group, path: '/routines/dev_verify/moss', shows: /routine/i },
  { name: 'resident-routine', group, path: '/routine/dev_verify/biscuit/r1', covers: ['ResidentRoutine'], shows: 'Save' },
  { name: 'resident-routine-new', group, path: '/routine/dev_verify/biscuit', shows: 'Still needed' },
]
