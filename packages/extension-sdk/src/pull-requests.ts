// Pull requests as BuildDog reads them (permission `pull-requests:read`): a
// pull request's state, title, checks and merge time, by its GitHub URL, and a
// watch that hears it move. BuildDog already reads every pull request its
// chats open on one schedule (every two minutes while a window is in front,
// less often while none is), through the person's `gh`. An extension reads
// what that schedule read, and a pull request it watches joins the same
// schedule; it never asks GitHub on a schedule of its own.

import type { MainHost, ServiceToken } from './index.js'

export type ModulePullRequestState = 'open' | 'merged' | 'closed'

/**
 * The runs and statuses on the pull request's head commit, by how they stand.
 * Counted run by run, as GitHub lists them: a check run twice (a rerun, or a
 * workflow on two triggers) counts twice. A run that finished with success,
 * neutral or skipped passed; one that failed, timed out, was cancelled, needs
 * action, never started or went stale failed; anything still going is pending.
 */
export type ModulePullRequestChecks = { passed: number; failed: number; pending: number }

/** A pull request, as BuildDog last read it from GitHub. */
export type ModulePullRequest = {
  /** Canonical: `https://<host>/<owner>/<repo>/pull/<n>`. */
  url: string
  number: number
  /** Empty until it has been read. */
  title: string
  state: ModulePullRequestState
  /** A draft is still `open`. */
  isDraft: boolean
  /** Null until a read carried them (a pull request BuildDog read before it counted checks). */
  checks: ModulePullRequestChecks | null
  /** When it merged (epoch ms); null while it has not, or when GitHub did not say. */
  mergedAt: number | null
  /** When BuildDog last read it from GitHub (epoch ms). */
  readAt: number
}

export type ModulePullRequestErrorCode =
  | 'not_permitted'
  | 'approval_required'
  /** The URL is not a pull request's. */
  | 'invalid_input'
  /** A pull request on another forge: BuildDog reads GitHub's only. */
  | 'not_github'
  /**
   * BuildDog could not read it from GitHub on this machine and has never read
   * it: it may not exist, the person's sign-in may not reach it, `gh` may be
   * missing or signed out, or GitHub may be out of reach.
   */
  | 'unavailable'
  /**
   * One of BuildDog's limits for extensions is reached. A `watch` is refused
   * when the extension already holds 50 different pull requests, or 100 watches
   * counting each watch of the same one. A `get` that would ask GitHub is
   * refused after 30 such reads in ten minutes, or with five of them still
   * waiting, unless BuildDog has an older reading to answer with.
   */
  | 'limit_reached'

export type ModulePullRequestResult =
  { ok: true; pullRequest: ModulePullRequest } | { ok: false; code: ModulePullRequestErrorCode; message: string }

/**
 * Pull requests on GitHub, as BuildDog reads them, obtained via
 * `getPullRequestService(host)`. Declare `pull-requests:read`.
 */
export type ModulePullRequestService = {
  /**
   * A pull request by its URL: what BuildDog last read of it, or read now
   * when it never has been (or it is open, on no watch, and was read more
   * than a minute ago).
   */
  get(input: { url: string }): Promise<ModulePullRequestResult>
  /**
   * Hold the pull request on BuildDog's watch and hear it move: `listener` is
   * called with the pull request at its first read and at every read that
   * changes its state, title, draft, merge time or checks. While anything
   * holds it, it is read with BuildDog's own however old it is, until it
   * merges or closes. Returns the function that stops the watch; call it in
   * `onShutdown`.
   *
   * The watch lasts as long as the listener: an on-demand worker that is
   * stopped after its idle minutes stops it. An extension that must hear a
   * merge whenever it happens sets `background: true` and watches its pull
   * requests again each time its worker starts.
   *
   * Throws `invalid_input` for a URL that is not a pull request's,
   * `not_github` for one on another forge, and `limit_reached` when the
   * extension already watches as many as it may, when the first read of a
   * pull request that BuildDog has not read yet would go past its reads of
   * GitHub for the last ten minutes, or when BuildDog keeps as many watched
   * pull requests as it can. A watch that answers has been taken.
   */
  watch(input: { url: string }, listener: (pullRequest: ModulePullRequest) => void): () => void
}

type ModulePullRequestRegistry = {
  [K in keyof ModulePullRequestService]: (
    moduleId: string,
    ...args: Parameters<ModulePullRequestService[K]>
  ) => ReturnType<ModulePullRequestService[K]>
}

const pullRequestModuleServiceToken: ServiceToken<ModulePullRequestRegistry> = { key: 'pull-requests.module-service' }

/**
 * The scoped pull request service for `host`'s module. `host.supports('pull-requests')`
 * says whether this host has it.
 */
export function getPullRequestService(host: MainHost): ModulePullRequestService {
  const registry = host.requireService(pullRequestModuleServiceToken)
  const moduleId = host.moduleId
  return {
    get: (input) => registry.get(moduleId, input),
    watch: (input, listener) => registry.watch(moduleId, input, listener),
  }
}
