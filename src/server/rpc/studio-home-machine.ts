import {
  readHomeMachineSent,
  type StudioGrant,
  type StudioHandlerOf,
  type StudioHomeMachineMethod,
  type StudioHomeMachineMethodMap,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { HomeMachineService } from '../home-machine/home-machine-service'
import type { TakeStudioUpload } from './studio-agent-sync'

// The router's answers to `homeMachine.*` (home-machine-service.ts decides
// them). The router has already held each method to an owner's connection. A
// command is carried out once per command id, and what a desktop sends comes
// from an upload that the same connection staged.

type Asking = { grant: StudioGrant }

type Answer<T, C extends string> = { ok: true; result: T } | { ok: false; error: { code: C; message: string } }

const words = copy.server.homeMachine
const refuse = <C extends string>(code: C, message: string) => ({ ok: false, error: { code, message } }) as const

export function createStudioHomeMachineHandlers<A extends Asking>(options: {
  /** The home machine; without it every method is answered `unavailable`. */
  home?: HomeMachineService
  takeUpload: TakeStudioUpload<A>
  /** The first answer to a command id, for every retry of it; new work otherwise. */
  kept<R, C extends string>(
    method: StudioHomeMachineMethod,
    asking: A,
    commandId: string,
    work: () => Promise<Answer<R, C>>,
  ): Promise<Answer<R, C | 'unavailable'>>
}): { readonly [M in StudioHomeMachineMethod]: StudioHandlerOf<StudioHomeMachineMethodMap[M], A> } {
  const { home, kept } = options
  const unserved = refuse('unavailable', words.notServed)
  return {
    'homeMachine.state': async () => (home ? { ok: true, result: await home.state() } : unserved),
    'homeMachine.choose': ({ commandId, environmentId }, asking) =>
      home
        ? kept('homeMachine.choose', asking, commandId, async () => {
            const state = await home.choose(environmentId)
            return state ? { ok: true, result: state } : refuse('not_found', words.notACandidate)
          })
        : unserved,
    'homeMachine.setTakesPart': ({ commandId, takesPart }, asking) =>
      home
        ? kept('homeMachine.setTakesPart', asking, commandId, async () => {
            const state = await home.setTakesPart(takesPart)
            return state ? { ok: true, result: state } : refuse('conflict', words.homeAlwaysTakesPart)
          })
        : unserved,
    'homeMachine.trade': async ({ choice }) =>
      home ? { ok: true, result: { choice: await home.trade(choice) } } : unserved,
    'homeMachine.poke': () => {
      if (!home) return unserved
      home.poked()
      return { ok: true, result: {} }
    },
    'homeMachine.list': async () => {
      if (!home) return unserved
      const list = await home.list()
      return list ? { ok: true, result: list } : refuse('conflict', words.notHome)
    },
    'homeMachine.read': async ({ ids }) => {
      if (!home) return unserved
      const read = await home.read(ids)
      return read ? { ok: true, result: read } : refuse('conflict', words.notHome)
    },
    'homeMachine.send': ({ commandId, uploadId }, asking) =>
      home
        ? kept('homeMachine.send', asking, commandId, async () => {
            const taken = options.takeUpload(asking, uploadId, commandId)
            if (!taken.ok) return taken
            try {
              const sent = readHomeMachineSent(parse(taken.bytes))
              if (!sent) return refuse('invalid_params', words.notItems)
              const answers = await home.receive(sent)
              return answers ? { ok: true, result: { answers } } : refuse('conflict', words.notHome)
            } finally {
              taken.settle()
            }
          })
        : unserved,
  }
}

function parse(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'))
  } catch {
    return null
  }
}
