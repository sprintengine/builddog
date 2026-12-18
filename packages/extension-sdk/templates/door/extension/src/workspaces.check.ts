// The states that `builddog-extension check` opens the workspaces door in,
// each on a worker activated afresh, in the testing kit's headless viewer.

import { defineSurfaceCheck } from '@builddog/extension-sdk/testing'

export default defineSurfaceCheck({
  'two workspaces': {
    workspaces: [
      { id: 'ws-app', name: 'App', folderPath: '/Users/dev/projects/app', mode: 'standard' },
      { id: 'ws-scratch', name: 'Scratch', folderPath: null, mode: 'standard' },
    ],
  },
  'no workspace': { workspaces: [] },
})
