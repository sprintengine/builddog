// Pull requests for capability modules (SDK `getPullRequestService`,
// permission `pull-requests:read`, checked by the host's gate on every call).
//
// It reads the server's pull request record and nothing else: what the record
// last read of a pull request, read now only when it never has been (or it is
// open, stale and on no watch). A watch is a hold on the record (`follow`),
// so the pull request is read on the record's own schedule with every other,
// and the listener hears each reading that moves. Nothing here asks GitHub on
// a schedule of its own.
//
// The record lives in the Studio server, which reads GitHub through this
// machine's `gh`, so a pull request is read the same way whichever machine
// the chat that opened it runs on: by its URL.

import { copy } from '../../shared/copy'
import type {
  PullRequestLimitRefusal,
  PullRequestReading,
  PullRequestRecord,
  PullRequestTargetRefusal,
} from '../../server/pull-requests/pull-request-record'
import type {
  ModulePullRequest,
  ModulePullRequestErrorCode,
  ModulePullRequestRegistry,
} from '../../shared/modules/pull-request-service'

export type ModulePullRequestDeps = {
  record: Pick<PullRequestRecord, 'read' | 'follow'>
}

/** A record reading as a module reads it: no ids of the chat that opened it. */
export function modulePullRequestOf(reading: PullRequestReading): ModulePullRequest {
  const { entry, checks } = reading
  return {
    url: entry.url,
    number: entry.number,
    title: entry.title,
    state: entry.state,
    isDraft: entry.isDraft,
    checks: checks ? { ...checks } : null,
    mergedAt: entry.state === 'merged' && typeof entry.endedAt === 'number' ? entry.endedAt : null,
    readAt: entry.stateAt,
  }
}

function refusalCode(refusal: PullRequestTargetRefusal | PullRequestLimitRefusal): ModulePullRequestErrorCode {
  if (refusal.code === 'limit_reached') return 'limit_reached'
  return refusal.code === 'not_github' ? 'not_github' : 'invalid_input'
}

/** An error a refused `watch` throws, with the code a module reads. */
class PullRequestWatchError extends Error {
  readonly code: ModulePullRequestErrorCode
  constructor(code: ModulePullRequestErrorCode, message: string) {
    super(message)
    this.name = 'PullRequestWatchError'
    this.code = code
  }
}

export function createModulePullRequestRegistry(deps: ModulePullRequestDeps): ModulePullRequestRegistry {
  const { record } = deps
  return {
    async get(moduleId, input) {
      const url = typeof input?.url === 'string' ? input.url : null
      if (!url) return { ok: false, code: 'invalid_input', message: copy.server.pullRequests.urlRequired }
      const outcome = await record.read(url, moduleId)
      if (outcome.ok) return { ok: true, pullRequest: modulePullRequestOf(outcome.reading) }
      if (outcome.code === 'unreadable') return { ok: false, code: 'unavailable', message: outcome.message }
      return { ok: false, code: refusalCode(outcome), message: outcome.message }
    },
    watch(moduleId, input, listener) {
      const url = typeof input?.url === 'string' ? input.url : null
      if (!url) throw new PullRequestWatchError('invalid_input', copy.server.pullRequests.urlRequired)
      if (typeof listener !== 'function')
        throw new PullRequestWatchError('invalid_input', copy.server.pullRequests.listenerRequired)
      // A reading told twice (the current one as the hold is taken, and the
      // first read landing) is told once.
      let told = ''
      let stopped = false
      const hold = record.follow(url, moduleId, (reading: PullRequestReading) => {
        if (stopped) return
        const pullRequest = modulePullRequestOf(reading)
        const said = JSON.stringify(pullRequest)
        if (said === told) return
        told = said
        listener(pullRequest)
      })
      if (!hold.ok) throw new PullRequestWatchError(refusalCode(hold), hold.message)
      // When the worker ends, the host calls this stop itself, past the gate
      // that refuses the worker's own after a revoke (worker-session.ts), so
      // nothing stays held. It also lets go of every hold of a module that
      // is switched off or no longer approved (`releaseHolder`).
      return () => {
        if (stopped) return
        stopped = true
        hold.release()
      }
    },
  }
}
