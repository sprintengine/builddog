import { readHomeMachineSent, type StudioHomeMachineMethodMap } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { HomeMachineService } from '../home-machine/home-machine-service'
import { familyOf, ok, refuse, type FamilyHandlers, type KeepAnswer, type TakeUpload } from './studio-rpc-answers'

// The router's answers to `homeMachine.*` (home-machine-service.ts decides
// them). The router has already held each method to an owner's connection. A
// command is carried out once per command id, and what a desktop sends comes
// from an upload that the same connection staged.

const words = copy.server.homeMachine

export function createStudioHomeMachineHandlers(
  home: HomeMachineService | undefined,
  kept: KeepAnswer,
  takeUpload: TakeUpload,
): FamilyHandlers<StudioHomeMachineMethodMap> {
  const { read, ask, change } = familyOf(
    () => home,
    kept,
    () => refuse('unavailable', words.notServed),
  )
  return {
    'homeMachine.state': () => read('homeMachine.state', (service) => service.state()),
    'homeMachine.choose': ({ commandId, environmentId }, asking) =>
      change('homeMachine.choose', asking, commandId, async (service) => {
        const state = await service.choose(environmentId)
        return state ? ok(state) : refuse('not_found', words.notACandidate)
      }),
    'homeMachine.setTakesPart': ({ commandId, takesPart }, asking) =>
      change('homeMachine.setTakesPart', asking, commandId, async (service) => {
        const state = await service.setTakesPart(takesPart)
        return state ? ok(state) : refuse('conflict', words.homeAlwaysTakesPart)
      }),
    'homeMachine.trade': ({ choice }) =>
      read('homeMachine.trade', async (service) => ({ choice: await service.trade(choice) })),
    'homeMachine.poke': () =>
      read('homeMachine.poke', (service) => {
        service.poked()
        return {}
      }),
    'homeMachine.list': () =>
      ask('homeMachine.list', async (service) => {
        const list = await service.list()
        return list ? ok(list) : refuse('conflict', words.notHome)
      }),
    'homeMachine.read': ({ ids }) =>
      ask('homeMachine.read', async (service) => {
        const items = await service.read(ids)
        return items ? ok(items) : refuse('conflict', words.notHome)
      }),
    'homeMachine.send': ({ commandId, uploadId }, asking) =>
      change('homeMachine.send', asking, commandId, async (service) => {
        const taken = takeUpload(asking, uploadId, commandId, 'file')
        if (!taken.ok) return taken
        try {
          const sent = readHomeMachineSent(parse(taken.bytes))
          if (!sent) return refuse('invalid_params', words.notItems)
          const answers = await service.receive(sent)
          return answers ? ok({ answers }) : refuse('conflict', words.notHome)
        } finally {
          taken.settle(true)
        }
      }),
  }
}

function parse(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'))
  } catch {
    return null
  }
}
