import { expect, test } from 'vitest'

import type { CustomAgent } from '../../shared/custom-agents'
import { withoutValues } from './acp-failures'
import { readOfferedSignIn } from './custom-agent-profile'

test('the command to sign in with stays whole, and what the agent said has no value in it', () => {
  const agent: CustomAgent = {
    id: 'acp-tiny',
    name: 'Tiny',
    command: '/opt/tiny',
    args: ['--port', '8181'],
    envNames: ['DEBUG'],
    source: { kind: 'local' },
  }
  const read = readOfferedSignIn(
    agent,
    [{ id: 'login', name: 'Log in', description: 'Use account 1', type: 'terminal', args: ['--login', '--as=1'] }],
    (text) => withoutValues(text, ['1']),
  )
  expect(read?.hint).toContain("/opt/tiny --port 8181 --login '--as=•••'")
  expect(read?.hint).not.toContain('account 1')
  // An agent with saved variables is not opened in a terminal.
  expect(read?.terminal).toBeNull()
})
