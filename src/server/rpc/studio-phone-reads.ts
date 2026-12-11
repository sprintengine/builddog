import type {
  StudioGrant,
  StudioHandlerOf,
  StudioPullRequestReadsMethodMap,
  StudioSharesMethodMap,
} from '../../../packages/studio-protocol/src/public'
import type { StudioPhoneReads } from '../phone/phone-reads'
import { copy } from '../../shared/copy'

// The router's answers to `shares.list` and the pull request reads, once the
// router has held the grant to each method's scope.

type Asking = { grant: StudioGrant }
type Map = StudioSharesMethodMap & StudioPullRequestReadsMethodMap

export type StudioPhoneReadsHandlers<A extends Asking = Asking> = {
  readonly [M in keyof Map]: StudioHandlerOf<Map[M], A>
}

type Code = 'not_found' | 'invalid_params' | 'unavailable'
type Answer<R, C extends Code = Code> = { ok: true; result: R } | { ok: false; error: { code: C; message: string } }

export type StudioPhoneReadsHandlerOptions = {
  /** The reads; without them every method is answered `unavailable`. */
  reads?: StudioPhoneReads
}

const unserved = (method: keyof Map) =>
  ({
    ok: false,
    error: { code: 'unavailable', message: copy.server.rpc.studioPhoneReads.thisBuildDogDoesNotServe(method) },
  }) as const

/** A read of a pull request names no record of this Studio's: one it could not find is one it could not read. */
function read<T>(
  outcome: { ok: true; value: T } | { ok: false; code: Code; message: string },
): Answer<T, 'invalid_params' | 'unavailable'> {
  if (outcome.ok) return { ok: true, result: outcome.value }
  return {
    ok: false,
    error: { code: outcome.code === 'invalid_params' ? 'invalid_params' : 'unavailable', message: outcome.message },
  }
}

export function createStudioPhoneReadsHandlers<A extends Asking>(
  options: StudioPhoneReadsHandlerOptions,
): StudioPhoneReadsHandlers<A> {
  const { reads } = options
  return {
    'shares.list': async () =>
      reads ? { ok: true, result: { shares: await reads.shares() } } : unserved('shares.list'),
    'pullRequests.detail': async ({ url }) =>
      reads ? read(await reads.pullRequest(url)) : unserved('pullRequests.detail'),
    'pullRequests.diff': async ({ url, path, offset }) =>
      reads ? read(await reads.pullRequestDiff(url, path, offset ?? 0)) : unserved('pullRequests.diff'),
  }
}
