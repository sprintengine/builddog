import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import type {
  StudioCapability,
  StudioMethod,
  StudioMethodParams,
  StudioMethodResult,
} from '../../../../packages/studio-protocol/src/public'
import { randomId } from '../../../shared/random-id'
import { windowStudioClient } from './windowStudioClient'

// How the window's apis (`git.ts`, `tailnet.ts`, …) ask the window's own
// Studio: over the window's connection, held to the capability that the
// methods are served under, each write under a command id of its own.

/** The window's client, when its Studio serves `capability`; rejects with `unserved`, in words, otherwise. */
export async function servingStudioClient(capability: StudioCapability, unserved: string): Promise<StudioClient> {
  const client = await windowStudioClient()
  if (!client.supports(capability)) throw new Error(unserved)
  return client
}

export type WindowStudioAsk = {
  call<M extends StudioMethod>(method: M, params: StudioMethodParams<M>): Promise<StudioMethodResult<M>>
  /** A write, under a command id of its own. */
  act<M extends StudioMethod>(
    method: M,
    params: Omit<StudioMethodParams<M>, 'commandId'>,
  ): Promise<StudioMethodResult<M>>
}

/** The asks of one capability; `unserved` is what a Studio without it is said to be, by the method when it differs. */
export function windowStudioAsk(
  capability: StudioCapability,
  unserved: string | ((method: string) => string),
): WindowStudioAsk {
  const call: WindowStudioAsk['call'] = async (method, params) =>
    (await servingStudioClient(capability, typeof unserved === 'string' ? unserved : unserved(method))).request(
      method,
      params,
    )
  return {
    call,
    act: (method, params) =>
      call(method, { ...params, commandId: randomId() } as unknown as StudioMethodParams<typeof method>),
  }
}
