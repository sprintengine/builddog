import type {
  StudioPullRequestReadsMethodMap,
  StudioSharesMethodMap,
} from '../../../packages/studio-protocol/src/public'
import type { StudioPhoneReads } from '../phone/phone-reads'
import { ok, refuse, serve, unserved, type Answered, type FamilyHandlers } from './studio-rpc-answers'

// The router's answers to `shares.list` and the pull request reads, once the
// router has held the grant to each method's scope.

/** A read of a pull request names no record of this Studio's: one it could not find is one it could not read. */
function read<T>(
  done: { ok: true; value: T } | { ok: false; code: 'not_found' | 'invalid_params' | 'unavailable'; message: string },
): Answered<T, 'invalid_params' | 'unavailable'> {
  if (done.ok) return ok(done.value)
  return refuse(done.code === 'invalid_params' ? 'invalid_params' : 'unavailable', done.message)
}

export function createStudioPhoneReadsHandlers(
  /** The reads; without them every method is answered `unavailable`. */
  reads: StudioPhoneReads | undefined,
): FamilyHandlers<StudioSharesMethodMap & StudioPullRequestReadsMethodMap> {
  return {
    'shares.list': () => serve('shares.list', reads, async (all) => ({ shares: await all.shares() })),
    'pullRequests.detail': async ({ url }) =>
      reads ? read(await reads.pullRequest(url)) : unserved('pullRequests.detail'),
    'pullRequests.diff': async ({ url, path, offset }) =>
      reads ? read(await reads.pullRequestDiff(url, path, offset ?? 0)) : unserved('pullRequests.diff'),
  }
}
