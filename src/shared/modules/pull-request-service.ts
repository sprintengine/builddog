// Pull requests as modules read them (permission `pull-requests:read`, served
// by main/module-host/module-pull-requests.ts from the server's pull request
// record). The SDK mirrors these shapes by hand (packages/extension-sdk/src/pull-requests.ts)
// and the drift guard pins the two together. Type-only.

export type ModulePullRequestState = 'open' | 'merged' | 'closed'

export type ModulePullRequestChecks = { passed: number; failed: number; pending: number }

export type ModulePullRequest = {
  url: string
  number: number
  title: string
  state: ModulePullRequestState
  isDraft: boolean
  checks: ModulePullRequestChecks | null
  mergedAt: number | null
  readAt: number
}

export type ModulePullRequestErrorCode =
  'not_permitted' | 'approval_required' | 'invalid_input' | 'not_github' | 'unavailable' | 'limit_reached'

export type ModulePullRequestResult =
  { ok: true; pullRequest: ModulePullRequest } | { ok: false; code: ModulePullRequestErrorCode; message: string }

export type ModulePullRequestService = {
  get(input: { url: string }): Promise<ModulePullRequestResult>
  watch(input: { url: string }, listener: (pullRequest: ModulePullRequest) => void): () => void
}

export type ModulePullRequestRegistry = {
  [K in keyof ModulePullRequestService]: (
    moduleId: string,
    ...args: Parameters<ModulePullRequestService[K]>
  ) => ReturnType<ModulePullRequestService[K]>
}
