import { afterEach, expect, test, vi } from 'vitest'
import { Model, TabNode, type IJsonModel } from 'flexlayout-react'

vi.mock('../../../studio/terminals', () => import('../../../studio/terminals.double'))

import { resetTerminalsDouble, terminalsDouble } from '../../../studio/terminals.double'
import { killTerminalForLayoutTab } from './layoutTabActions'

// Closing a shell tab ends its pty, also in a chat that keeps no record here
// (a paired desktop's, held by its address): that shell is ended on the
// machine it runs on rather than left running there.

afterEach(() => resetTerminalsDouble())

function shellTab(): TabNode {
  const model = Model.fromJson({
    global: {},
    borders: [],
    layout: {
      type: 'row',
      children: [
        {
          type: 'tabset',
          children: [{ type: 'tab', id: 'tab-1', component: 'terminal', config: { terminalId: 't1' } }],
        },
      ],
    },
  } as IJsonModel)
  return model.getNodeById('tab-1') as TabNode
}

test('a shell tab of a chat with no record here still has its terminal closed', () => {
  const closed: string[] = []
  terminalsDouble.closeTerminal = async (sessionId: string) => {
    closed.push(sessionId)
  }
  killTerminalForLayoutTab('view-of-a-paired-chat', shellTab(), [])
  expect(closed).toEqual(['terminal-t1'])
})
