// The states that `builddog-extension check` opens the notes panel in, each on
// a worker activated afresh, in the testing kit's headless viewer.

import { defineSurfaceCheck } from '@builddog/extension-sdk/testing'

export default defineSurfaceCheck({
  empty: {},
  'with notes': {
    storage: {
      global: {
        'notes.ws-app': {
          notes: [
            { id: 'b', text: 'Ask about the release date.', at: 1_766_000_000_000 },
            { id: 'a', text: 'The tests need a database running.', at: 1_765_900_000_000 },
          ],
          count: 2,
        },
      },
    },
  },
})
