import type {
  StudioPullRequestDetail,
  StudioPullRequestDiffPage,
  StudioShare,
} from '../../../packages/studio-protocol/src/public'
import { MobileControlCommandError } from '../../main/mobile/control/command-error'
import { deepRedactLocalPaths } from '../../main/mobile/control/path-safety'
import {
  ghPullRequestReader,
  readMobilePullRequest,
  readMobilePullRequestDiff,
  type MobileControlPullRequestReader,
} from '../../main/mobile/control/pull-request'
import { errorMessage } from '../../shared/errors'

// What a client away from the desktop reads through this Studio: the pages
// that the machine shares on the tailnet (`shares.list`), and a pull request
// read in full (`pullRequests.detail`, `.diff`), from the services in
// `src/main/mobile/control/`. Anything that reads as a local path is redacted.

type Refusal = { ok: false; code: 'not_found' | 'invalid_params' | 'unavailable'; message: string }
type Answer<T> = { ok: true; value: T } | Refusal

export type StudioPhoneReads = {
  shares(): Promise<StudioShare[]>
  pullRequest(url: string): Promise<Answer<StudioPullRequestDetail>>
  pullRequestDiff(url: string, path: string, offset: number): Promise<Answer<StudioPullRequestDiffPage>>
}

export type StudioPhoneReadsDeps = {
  /** The pages published on the tailnet; none where there is no tailnet. */
  readShares?(): Promise<StudioShare[]>
  pullRequests?: MobileControlPullRequestReader
  now?: () => number
}

/** A share started or stopped reaches a client within this; reading them runs `tailscale` twice. */
const SHARES_MAX_AGE_MS = 20_000

/** A refusal as it crosses: a message from the filesystem names the file it failed on, so its paths are redacted. */
function refusal(code: Refusal['code'], message: string): Refusal {
  return { ok: false, code, message: deepRedactLocalPaths(message) }
}

function refusalOf(error: unknown): Refusal {
  if (error instanceof MobileControlCommandError) {
    if (error.code === 'path_not_allowed') return refusal('not_found', error.message)
    if (error.code === 'invalid_payload') return refusal('invalid_params', error.message)
    return refusal('unavailable', error.message)
  }
  return refusal('unavailable', errorMessage(error))
}

export function createStudioPhoneReads(deps: StudioPhoneReadsDeps = {}): StudioPhoneReads {
  const now = deps.now ?? Date.now
  const reader = deps.pullRequests ?? ghPullRequestReader
  let shares: { read: Promise<StudioShare[]>; at: number } | null = null
  return {
    shares() {
      const at = now()
      if (shares && at - shares.at < SHARES_MAX_AGE_MS) return shares.read
      const read = (deps.readShares?.() ?? Promise.resolve([])).catch(() => [] as StudioShare[])
      shares = { read, at }
      return read
    },
    async pullRequest(url) {
      try {
        return { ok: true, value: await readMobilePullRequest(url, reader) }
      } catch (error) {
        return refusalOf(error)
      }
    },
    async pullRequestDiff(url, path, offset) {
      try {
        return { ok: true, value: await readMobilePullRequestDiff(url, path, offset, reader) }
      } catch (error) {
        return refusalOf(error)
      }
    },
  }
}
