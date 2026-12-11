import type {
  StudioDogMethod,
  StudioDogMethodMap,
  StudioGrant,
  StudioHandlerOf,
} from '../../../packages/studio-protocol/src/public'
import type { StudioDog } from '../core/studio-dog'
import { copy } from '../../shared/copy'

// The router's answer to `dog`: Dog's chat on this Studio, made the first
// time (server/core/studio-dog.ts), once per command id, so a retry after a
// dropped connection does not make a second chat.

type Asking = { grant: StudioGrant }

export type StudioDogHandlers<A extends Asking = Asking> = {
  readonly [M in StudioDogMethod]: StudioHandlerOf<StudioDogMethodMap[M], A>
}

type Refusal = { ok: false; error: { code: 'unavailable'; message: string } }

export type StudioDogHandlerOptions<A extends Asking = Asking> = {
  /** Dog; without him the method is answered `unavailable`. */
  dog?: Pick<StudioDog, 'ensure'>
  /** The first answer to a command id, for every retry of it; new work otherwise. */
  kept<R>(
    method: StudioDogMethod,
    asking: A,
    commandId: string,
    work: () => Promise<{ ok: true; result: R } | Refusal>,
  ): Promise<{ ok: true; result: R } | Refusal>
}

export function createStudioDogHandlers<A extends Asking>(options: StudioDogHandlerOptions<A>): StudioDogHandlers<A> {
  const { dog } = options
  return {
    'dog.chat': ({ commandId }, asking) => {
      if (!dog)
        return {
          ok: false,
          error: { code: 'unavailable', message: copy.server.rpc.studioFileViews.thisBuildDogDoesNotServe('dog.chat') },
        }
      return options.kept('dog.chat', asking, commandId, async () => {
        const answer = await dog.ensure()
        return answer.ok
          ? {
              ok: true,
              result: { workspaceId: answer.workspaceId, agentId: answer.agentId, created: answer.created },
            }
          : { ok: false, error: { code: 'unavailable', message: answer.message } }
      })
    },
  }
}
