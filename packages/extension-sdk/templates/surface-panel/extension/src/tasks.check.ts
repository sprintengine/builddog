// The states that `builddog-extension check` opens the tasks panel in, each on a
// worker activated afresh, in the testing kit's headless viewer.

import { defineSurfaceCheck } from '@builddog/extension-sdk/testing'

export default defineSurfaceCheck({
  empty: {},
  'with tasks': {
    storage: {
      global: {
        'tasks.ws-app': {
          lanes: [
            {
              key: 'todo',
              title: 'To do',
              cards: [{ key: 'a', title: 'Write the guide', notes: 'Start with the template.' }],
            },
            { key: 'done', title: 'Done', cards: [] },
          ],
        },
      },
    },
  },
})
