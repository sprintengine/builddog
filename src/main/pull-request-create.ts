// The chat's "Create PR" button, in the main process (owner ruling
// 2026-10-04): whether it may show for a checkout, the draft of a title and
// description from the person's own agent CLI, the push, and the creation.
// The app does it itself, in the conversation's own checkout on this
// computer: `gh pr create` on GitHub, `glab mr create` on GitLab and
// `tea pulls create` on Gitea, Forgejo and Codeberg (forge-pull-request.ts).
// Where that CLI is missing, signed out or fails, and on Bitbucket, it opens
// the forge's own "new pull request" page with the confirmed title and
// description filled in, and says why it did.
//
// Every step answers with a reason when it fails, never silently: the strip
// shows it. Nothing here records a pull request; the window does, through the
// Studio server's `pullRequests.link`, the same record the gateway's tool and
// the captured create commands write.

import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { CHECKOUT_APP_DIR } from '../shared/data-folder-names'
import { classifyPullRequestUrl } from '../shared/git/pr-url'
import {
  createPullRequestReadiness,
  forgeOfRemote,
  prefilledPullRequestPage,
  pullRequestListPageUrl,
  pullRequestNoun,
  type CreatePullRequestFacts,
  type CreatePullRequestOutcome,
  type CreatePullRequestReadiness,
  type CreatePullRequestState,
  type ForgeRemote,
  type PullRequestCheckoutPin,
  type PushForPullRequestOutcome,
} from '../shared/git/pull-request-create'
import type { PullRequestTextInput } from '../shared/text-generation/pull-request-text'
import { followsConventionalCommits } from '../shared/text-generation/writing-style'
import { createForgePullRequests, isDriven } from './forge-pull-request'
import { listBranchPullRequests } from './github/branch-pull-request'
import { sharedGhRunner, type GhRunner } from './github/gh'
import { lastLines } from './last-lines'
import { gitPushTarget, originDefaultBranch } from './git-push-target'
import { branchNameFromHeadRef, HEAD_BRANCH_REF_ARGS } from './git-head-branch'
import { runGitCommand } from './git-utils'
import { copy } from '../shared/copy'

export type DraftInputOutcome = { ok: true; input: PullRequestTextInput } | { ok: false; message: string }

export type PullRequestCreateDeps = {
  git?: typeof runGitCommand
  gh?: GhRunner
  /** GitLab's CLI; the shared runner by default. */
  glab?: GhRunner
  /** Gitea's CLI, for Gitea, Forgejo and Codeberg; the shared runner by default. */
  tea?: GhRunner
  listBranch?: typeof listBranchPullRequests
  now?: () => number
  /** The platform whose shell opens the forge's page, which caps its address; this one by default. */
  platform?: NodeJS.Platform
}

/** How long a branch lookup answers the button before the forge's CLI is asked again. */
const LOOKUP_HOLD_MS = 30_000
/** How much of the diff is read for a draft; the prompt cuts it again. */
const MAX_PATCH_READ_CHARS = 60_000
/** How long `gh pr create` may take. */
const GH_CREATE_TIMEOUT_MS = 60_000
/** gh's refusal to open a second pull request for a branch. */
const GH_ALREADY_EXISTS = /\ba pull request for branch\b[^\n]*\balready exists\b/i
/** What a pull request template is called; GitHub takes either extension. */
const PULL_REQUEST_TEMPLATE_NAMES = ['pull_request_template.md', 'pull_request_template.txt']
/**
 * Where a repository keeps its pull request template, in the order a forge
 * looks. A name matches in any case, as the forge matches it: on a
 * case-sensitive disk `Pull_Request_Template.md` is the same template.
 */
const TEMPLATE_LOCATIONS: ReadonlyArray<{ folder: string; names: readonly string[] }> = [
  { folder: '.github', names: PULL_REQUEST_TEMPLATE_NAMES },
  { folder: 'docs', names: PULL_REQUEST_TEMPLATE_NAMES },
  { folder: '', names: PULL_REQUEST_TEMPLATE_NAMES },
  { folder: '.gitlab/merge_request_templates', names: ['default.md'] },
  { folder: '.gitea', names: PULL_REQUEST_TEMPLATE_NAMES },
]

/** The first non-empty template the checkout has, its comments left out; null when it has none. */
async function readPullRequestTemplate(gitRoot: string): Promise<string | null> {
  for (const { folder, names } of TEMPLATE_LOCATIONS) {
    const entries = await readdir(path.join(gitRoot, folder)).catch(() => [] as string[])
    for (const name of names) {
      // The lowercase spelling first when a case-sensitive disk holds two.
      const matches = entries
        .filter((entry) => entry.toLowerCase() === name)
        .sort((a, b) => Number(b === name) - Number(a === name) || a.localeCompare(b))
      for (const match of matches) {
        // A folder named like a template fails to read and is passed over.
        const text = await readFile(path.join(gitRoot, folder, match), 'utf8').catch(() => null)
        if (text && text.trim()) return text.replace(/<!--[\s\S]*?-->/g, '').trim()
      }
    }
  }
  return null
}

type Lookup = { at: number; open: boolean | null; mergedHeads: string[] }

export function createPullRequestCreator(deps: PullRequestCreateDeps = {}) {
  const git = deps.git ?? runGitCommand
  const listBranch = deps.listBranch ?? listBranchPullRequests
  const now = deps.now ?? (() => Date.now())
  const platform = deps.platform ?? process.platform
  const forges = createForgePullRequests({
    ...(deps.glab ? { glab: deps.glab } : {}),
    ...(deps.tea ? { tea: deps.tea } : {}),
    now,
  })
  const lookups = new Map<string, Lookup>()
  // One push or creation at a time per checkout: a second confirm waits for
  // the first to finish, then finds the branch pushed and its pull request
  // there, rather than pushing and creating alongside it.
  const checkoutLocks = new Map<string, Promise<unknown>>()

  function withCheckoutLock<T>(cwd: string, run: () => Promise<T>): Promise<T> {
    const key = path.resolve(cwd)
    const previous = checkoutLocks.get(key) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(run)
    checkoutLocks.set(key, next)
    void next
      .catch(() => undefined)
      .finally(() => {
        if (checkoutLocks.get(key) === next) checkoutLocks.delete(key)
      })
    return next
  }

  const out = async (cwd: string, args: string[]): Promise<string | null> => {
    const result = await git(cwd, args)
    return result.ok ? result.stdout.trim() : null
  }

  /** What git alone says of the checkout at `gitRoot`: its branch and commit, the default branch and origin's forge. */
  async function readHead(gitRoot: string): Promise<{
    branch: string | null
    defaultBranch: string | null
    remote: ForgeRemote | null
    headSha: string | null
  }> {
    const [branch, headSha, originHead, remoteUrl] = await Promise.all([
      out(gitRoot, [...HEAD_BRANCH_REF_ARGS]).then(branchNameFromHeadRef),
      out(gitRoot, ['rev-parse', '--verify', '--quiet', 'HEAD']),
      out(gitRoot, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']),
      out(gitRoot, ['remote', 'get-url', 'origin']),
    ])
    return {
      branch,
      defaultBranch: await originDefaultBranch(out, gitRoot, originHead),
      remote: remoteUrl ? forgeOfRemote(remoteUrl) : null,
      headSha: headSha || null,
    }
  }

  /** The checkout's facts, git's and the branch lookup's. */
  async function readFacts(cwd: string): Promise<{
    facts: CreatePullRequestFacts
    gitRoot: string | null
    headSha: string | null
    uncommittedChanges: number | null
  }> {
    const empty = {
      facts: {
        branch: null,
        defaultBranch: null,
        unmergedCommits: null,
        openPullRequest: null,
        forge: null,
      },
      gitRoot: null,
      headSha: null,
      uncommittedChanges: null,
    }
    const gitRoot = await out(cwd, ['rev-parse', '--show-toplevel'])
    if (!gitRoot) return empty
    const [{ branch, defaultBranch, remote, headSha }, status] = await Promise.all([
      readHead(gitRoot),
      // What the app writes into a checkout is not the person's work, so it is
      // never counted among the changes that the confirm step says stay behind.
      git(gitRoot, [
        'status',
        '--porcelain=v1',
        '--untracked-files=normal',
        '--',
        '.',
        `:(top,exclude)${CHECKOUT_APP_DIR}`,
      ]),
    ])
    // Counted for the confirm step to say, never to refuse: only a commit is pushed.
    const uncommittedChanges = status.ok ? status.stdout.split('\n').filter((line) => line.trim()).length : null
    let openPullRequest: boolean | null = null
    let mergedHeads: string[] = []
    // GitHub's lookup is gh's; GitLab's and Gitea's are their CLI's, and
    // only once that CLI is known to be there and signed in (held, so a
    // checkout without glab or tea starts no process per ask).
    if (branch && remote && (remote.forge === 'github' || isDriven(remote.forge)) && branch !== defaultBranch) {
      const lookup = await lookUp(gitRoot, remote, branch)
      openPullRequest = lookup.open
      mergedHeads = lookup.mergedHeads
    }
    const unmergedCommits = branch && defaultBranch ? await countUnmerged(gitRoot, defaultBranch, mergedHeads) : null
    return {
      facts: { branch, defaultBranch, unmergedCommits, openPullRequest, forge: remote?.forge ?? null },
      gitRoot,
      headSha,
      uncommittedChanges,
    }
  }

  /** Why the checkout is no longer what the person confirmed, or null when it still is (or nothing was pinned). */
  function movedFrom(pin: PullRequestCheckoutPin | undefined, branch: string | null, headSha: string | null) {
    if (!pin || (branch === pin.branch && headSha === pin.headSha)) return null
    return copy.main.pullRequestCreate.theCheckoutMovedAfterThe(branch, headSha?.slice(0, 7))
  }

  /**
   * Whether the branch has an open pull request (whoever opened it), and the
   * heads its merged ones carried. A recent answer is held.
   */
  async function lookUp(gitRoot: string, remote: ForgeRemote, branch: string): Promise<Lookup> {
    const key = `${gitRoot}\0${branch}`
    const held = lookups.get(key)
    if (held && now() - held.at < LOOKUP_HOLD_MS) return held
    const read: { settled: false } | { settled: true; heads: Array<{ state: string; sha: string | null }> } =
      remote.forge === 'github'
        ? await listBranch({ gitRoot, branch }).then((github) =>
            github.settled
              ? {
                  settled: true as const,
                  heads: github.pullRequests.map((pr) => ({ state: pr.state, sha: pr.headRefOid ?? null })),
                }
              : { settled: false as const },
          )
        : await forges.listBranch({ gitRoot, remote, branch }).then((forge) =>
            forge.settled
              ? {
                  settled: true as const,
                  heads: forge.requests.map((request) => ({ state: request.state, sha: request.headSha })),
                }
              : { settled: false as const },
          )
    const lookup: Lookup = read.settled
      ? {
          at: now(),
          open: read.heads.some((head) => head.state === 'open'),
          mergedHeads: read.heads.flatMap((head) => (head.state === 'merged' && head.sha ? [head.sha] : [])),
        }
      : { at: now(), open: null, mergedHeads: held?.mergedHeads ?? [] }
    lookups.set(key, lookup)
    return lookup
  }

  /** What a branch is compared against: `origin/<default>` where this clone has it, else the local branch. */
  async function comparisonBase(gitRoot: string, defaultBranch: string): Promise<string> {
    const remote = `origin/${defaultBranch}`
    return (await out(gitRoot, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}`])) ? remote : defaultBranch
  }

  /** Commits on HEAD that neither `origin/<default>` nor a merged pull request's head carries. */
  async function countUnmerged(gitRoot: string, defaultBranch: string, mergedHeads: string[]): Promise<number | null> {
    const base = await comparisonBase(gitRoot, defaultBranch)
    // Only a head this clone has: one it never fetched cannot be excluded,
    // and the commits it carried were pushed from somewhere else.
    const known: string[] = []
    for (const head of mergedHeads) {
      if (await out(gitRoot, ['rev-parse', '--verify', '--quiet', `${head}^{commit}`])) known.push(head)
    }
    const counted = await out(gitRoot, ['rev-list', '--count', `${base}..HEAD`, ...known.map((head) => `^${head}`)])
    if (counted === null) return null
    const count = Number.parseInt(counted, 10)
    return Number.isFinite(count) ? count : null
  }

  async function state(cwd: string): Promise<CreatePullRequestState> {
    const { facts, gitRoot, headSha, uncommittedChanges } = await readFacts(cwd)
    return {
      readiness: createPullRequestReadiness(facts),
      gitRoot,
      branch: facts.branch,
      headSha,
      uncommittedChanges,
      commits: facts.unmergedCommits,
      base: facts.defaultBranch,
      forge: facts.forge,
    }
  }

  /** What a draft is written from: the branch's commits and diff against the base, its template, its convention. */
  async function draftInput(cwd: string): Promise<DraftInputOutcome> {
    const { facts, gitRoot } = await readFacts(cwd)
    if (!gitRoot || !facts.branch || !facts.defaultBranch) {
      return { ok: false, message: copy.main.pullRequestCreate.thisFolderIsNotA }
    }
    const base = await comparisonBase(gitRoot, facts.defaultBranch)
    const [commits, diffStat, patch, history] = await Promise.all([
      out(gitRoot, ['log', '--no-merges', '--format=%s%n%n%b%n---', `${base}..HEAD`]),
      out(gitRoot, ['diff', '--stat', '--no-ext-diff', '--no-textconv', `${base}...HEAD`]),
      // Git's own patch for the model to read, whatever diff tool or textconv
      // filter the repository has set up for people.
      out(gitRoot, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', `${base}...HEAD`]),
      out(gitRoot, ['log', '-30', '--format=%s', base]),
    ])
    const template = await readPullRequestTemplate(gitRoot)
    return {
      ok: true,
      input: {
        base: facts.defaultBranch,
        head: facts.branch,
        commits: commits ?? '',
        diffStat: diffStat ?? '',
        patch: (patch ?? '').slice(0, MAX_PATCH_READ_CHARS),
        template,
        conventionalCommits: followsConventionalCommits((history ?? '').split('\n')),
      },
    }
  }

  /**
   * Push the branch to its own name on its push remote when that does not have
   * all of it. Always to `refs/heads/<branch>`, never a bare `git push`, which
   * follows the upstream: a branch cut from `origin/main` tracks main. With a
   * pin, only while the checkout is still on it, and the pinned commit is what
   * is pushed.
   */
  function push(cwd: string, pin?: PullRequestCheckoutPin): Promise<PushForPullRequestOutcome> {
    return withCheckoutLock(cwd, () => pushLocked(cwd, pin))
  }

  async function pushLocked(cwd: string, pin?: PullRequestCheckoutPin): Promise<PushForPullRequestOutcome> {
    const { facts, gitRoot, headSha } = await readFacts(cwd)
    const ready = createPullRequestReadiness(facts)
    if (!gitRoot || !facts.branch) return { ok: false, message: copy.main.pullRequestCreate.thisFolderIsNotA }
    const moved = movedFrom(pin, facts.branch, headSha)
    if (moved) return { ok: false, message: moved }
    if (!ready.ready) return { ok: false, message: readinessMessage(ready) }
    const target = await gitPushTarget(out, gitRoot, facts.branch, facts.defaultBranch)
    if (!target.ok) return target
    const { remote } = target
    const commit = pin?.headSha ?? 'HEAD'
    const refspec = `${commit}:refs/heads/${facts.branch}`
    // Only the branch's own namesake on the push remote is "already pushed".
    const pushedRef = `refs/remotes/${remote}/${facts.branch}`
    if (await out(gitRoot, ['rev-parse', '--verify', '--quiet', pushedRef])) {
      const counted = await out(gitRoot, ['rev-list', '--count', `${pushedRef}..${commit}`])
      const ahead = counted === null ? Number.NaN : Number.parseInt(counted, 10)
      // A count git could not give is no proof the remote has it all: push.
      if (Number.isFinite(ahead) && ahead <= 0) return { ok: true, pushed: false }
    }
    // `--` so the remote, read from the repository's config, is never taken
    // for an option, whatever slipped past the push target's check.
    const pushed = await git(gitRoot, ['push', ...(target.setUpstream ? ['-u'] : []), '--', remote, refspec])
    return pushed.ok ? { ok: true, pushed: true } : { ok: false, message: gitFailure('push', pushed) }
  }

  /**
   * The remote gh opens the pull request on, chosen as gh chooses it: the one
   * `gh repo set-default` marked, then `upstream`, `github`, `origin`, then
   * the first there is. A clone of a fork usually has the fork as origin and
   * the parent as upstream, and the pull request goes to the parent.
   */
  async function baseRemoteOf(gitRoot: string): Promise<string | null> {
    const remotes = ((await out(gitRoot, ['remote'])) ?? '').split('\n').filter(Boolean)
    const marked = (await out(gitRoot, ['config', '--get-regexp', '^remote\\..*\\.gh-resolved$'])) ?? ''
    for (const line of marked.split('\n')) {
      const [key, value] = line.split(/\s+/u)
      const name = key?.slice('remote.'.length, -'.gh-resolved'.length)
      if (value === 'base' && name && remotes.includes(name)) return name
    }
    return ['upstream', 'github', 'origin'].find((name) => remotes.includes(name)) ?? remotes[0] ?? null
  }

  /**
   * What `gh pr create` is told: the repository the pull request opens on
   * (`--repo`, so gh and this agree on it), and the head, `owner:branch`
   * whenever the branch is pushed to a repository other than that one (a
   * fork, whichever remote names it), the branch alone when it is the same.
   */
  async function headOf(
    gitRoot: string,
    branch: string,
    defaultBranch: string | null,
  ): Promise<{ head: string; repo: string | null }> {
    const baseRemote = await baseRemoteOf(gitRoot)
    const baseUrl = baseRemote ? await out(gitRoot, ['remote', 'get-url', baseRemote]) : null
    const base = baseUrl ? forgeOfRemote(baseUrl) : null
    const repo = base ? base.webUrl.replace(/^[a-z]+:\/\//u, '') : null
    const target = await gitPushTarget(out, gitRoot, branch, defaultBranch)
    if (!target.ok || !base) return { head: branch, repo }
    // The remote's own address names its owner (a push URL may be a mirror).
    const url = (await out(gitRoot, ['remote', 'get-url', target.remote])) ?? target.remote
    const pushed = forgeOfRemote(url)
    if (!pushed || pushed.webUrl.toLowerCase() === base.webUrl.toLowerCase()) return { head: branch, repo }
    const owner = pushed.webUrl.split('/').at(-2)
    return { head: owner ? `${owner}:${branch}` : branch, repo }
  }

  /**
   * The repository the branch is pushed to, when that is not `base`'s (a
   * fork, whichever remote names it); null when it is the same, or git could
   * not say where the push goes.
   *
   * Read from the remote's push URL, where the branch actually went: a clone
   * that fetches from the parent and pushes to the person's fork
   * (`remote.origin.pushurl`) has the parent as its fetch URL, and glab and
   * tea told that as the head would look for the branch where it is not. A
   * remote with several push URLs pushes to each; the first names it.
   */
  async function pushedRepositoryOf(
    gitRoot: string,
    branch: string,
    defaultBranch: string | null,
    base: ForgeRemote,
  ): Promise<ForgeRemote | null> {
    const target = await gitPushTarget(out, gitRoot, branch, defaultBranch)
    if (!target.ok) return null
    const pushUrls = await out(gitRoot, ['remote', 'get-url', '--push', target.remote])
    const url = pushUrls?.split('\n')[0]?.trim() || target.remote
    const pushed = forgeOfRemote(url)
    return pushed && pushed.webUrl.toLowerCase() !== base.webUrl.toLowerCase() ? pushed : null
  }

  /**
   * Open the pull request: `gh pr create` on GitHub, `glab` on GitLab and
   * `tea` on Gitea, the forge's own page where none of those can. With a pin,
   * only while the checkout is still on it.
   */
  function create(
    cwd: string,
    text: { title: string; body: string },
    pin?: PullRequestCheckoutPin,
  ): Promise<CreatePullRequestOutcome> {
    return withCheckoutLock(cwd, () => createLocked(cwd, text, pin))
  }

  async function createLocked(
    cwd: string,
    text: { title: string; body: string },
    pin?: PullRequestCheckoutPin,
  ): Promise<CreatePullRequestOutcome> {
    const title = text.title.trim()
    // Git's own facts only. Whether the branch already has a request is not
    // asked first: each forge refuses a second one, and that refusal is read
    // below and in forge-pull-request.ts.
    const gitRoot = await out(cwd, ['rev-parse', '--show-toplevel'])
    const { branch, defaultBranch, remote, headSha } = gitRoot
      ? await readHead(gitRoot)
      : { branch: null, defaultBranch: null, remote: null, headSha: null }
    const noun = pullRequestNoun(remote?.forge ?? null)
    if (!title) return { ok: false, message: copy.main.pullRequestCreate.aNeedsATitle(noun) }
    if (!gitRoot || !branch || !defaultBranch || !remote) {
      return { ok: false, message: copy.main.pullRequestCreate.thisCheckoutHasNoBranch(noun) }
    }
    const moved = movedFrom(pin, branch, headSha)
    if (moved) return { ok: false, message: moved }
    if (remote.forge !== 'github') {
      const place = forgePlace(remote)
      let reason: string | undefined
      if (isDriven(remote.forge)) {
        const pushedTo = await pushedRepositoryOf(gitRoot, branch, defaultBranch, remote)
        const made = await forges.create(
          { gitRoot, remote, branch, base: defaultBranch, pushedTo },
          { title, body: text.body },
        )
        lookups.delete(`${gitRoot}\0${branch}`)
        if (made.kind === 'address-unknown') {
          const list = pullRequestListPageUrl(remote)
          return list
            ? { ok: true, kind: 'list', url: list, place, reason: made.reason }
            : { ok: false, message: made.reason }
        }
        if (made.kind !== 'unavailable') return { ok: true, kind: made.kind, url: made.url }
        reason = made.reason
      }
      const page = prefilledPullRequestPage(remote, defaultBranch, branch, { title, body: text.body }, platform)
      if (!page) {
        return { ok: false, message: reason ?? copy.main.pullRequestCreate.sOnThisForgeCannot(capitalized(noun)) }
      }
      return {
        ok: true,
        kind: 'page',
        url: page.url,
        place,
        ...(reason ? { reason } : {}),
        ...(page.descriptionFilled ? {} : { descriptionLeftOut: true as const }),
      }
    }
    const scratch = await mkdtemp(path.join(tmpdir(), 'builddog-pr-'))
    try {
      const bodyFile = path.join(scratch, 'body.md')
      await writeFile(bodyFile, text.body, 'utf8')
      const gh = deps.gh ?? sharedGhRunner()
      const { head, repo } = await headOf(gitRoot, branch, defaultBranch)
      const result = await gh.run(
        [
          'pr',
          'create',
          '--base',
          defaultBranch,
          '--head',
          head,
          '--title',
          title,
          '--body-file',
          bodyFile,
          ...(repo ? ['--repo', repo] : []),
        ],
        { cwd: gitRoot, timeoutMs: GH_CREATE_TIMEOUT_MS },
      )
      lookups.delete(`${gitRoot}\0${branch}`)
      if (!result.found) {
        return { ok: false, message: copy.main.pullRequestCreate.theGitHubCLIGhIs }
      }
      if (result.timedOut) return { ok: false, message: copy.main.pullRequestCreate.ghDidNotAnswerIn }
      const output = `${result.stdout}\n${result.stderr}`
      const url = firstPullRequestUrl(output)
      if (result.code === 0 && url) return { ok: true, kind: 'created', url }
      // The branch already has one, whoever opened it: shown, not claimed.
      // Only gh's own refusal says so, not the words in a title it echoed.
      if (url && result.code !== 0 && GH_ALREADY_EXISTS.test(output)) return { ok: true, kind: 'existing', url }
      return {
        ok: false,
        message: lastLines(result.stderr || result.stdout) || copy.main.pullRequestCreate.ghExited(result.code),
      }
    } finally {
      await rm(scratch, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  return { state, draftInput, push, create }
}

function readinessMessage(readiness: Extract<CreatePullRequestReadiness, { ready: false }>): string {
  switch (readiness.reason) {
    case 'detached':
      return copy.main.pullRequestCreate.checkOutABranchFirst
    case 'default-branch':
      return copy.main.pullRequestCreate.thisIsTheRepositorysDefault
    case 'nothing-to-propose':
      return copy.main.pullRequestCreate.theBranchHasNoCommits
    case 'open-pull-request':
      return copy.main.pullRequestCreate.thisBranchAlreadyHasAn
    case 'no-remote':
      return copy.main.pullRequestCreate.thisCheckoutHasNoRemote
    case 'unsupported-forge':
      return copy.main.pullRequestCreate.pullRequestsOnThisForge
  }
}

/** How the strip names the forge whose page or list opens: GitLab by name, a Gitea or Forgejo by its host, which is what the person knows it as. */
function forgePlace(remote: ForgeRemote): string {
  if (remote.forge === 'gitlab') return 'GitLab'
  try {
    return new URL(remote.webUrl).host
  } catch {
    return copy.main.pullRequestCreate.theForge
  }
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function gitFailure(step: string, result: { stderr: string; message: string | null }): string {
  const detail = lastLines(result.stderr) || result.message || ''
  return detail ? `git ${step} failed: ${detail}` : `git ${step} failed.`
}

function firstPullRequestUrl(text: string): string | null {
  for (const match of text.matchAll(/https?:\/\/[^\s"'<>]+/g)) {
    const classified = classifyPullRequestUrl(match[0].replace(/[.,;:!?)]+$/, ''))
    if (classified?.forge === 'github') return classified.url
  }
  return null
}

/** The last few lines of a tool's error output: where it says why. */
