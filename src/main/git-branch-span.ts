import { readFile, stat } from 'fs/promises'
import { resolve } from 'path'

import { pathExists, runGitCommand } from './git-utils'
import { readHeadBranch } from './git-head-branch'
import type { ChangedFileCounts } from '../shared/electron-api'

/**
 * What a checkout's current branch has produced — the reading the sidebar row
 * and the changed-files surface both stand on
 * (the-diff-an-agent-made / branch-scoped-row-diff).
 *
 * The span is `merge-base(HEAD, <trunk>) → working tree`: every commit this
 * branch carries that the trunk does not, plus whatever is still uncommitted.
 * Measuring from the merge-base is the whole point — a pull, a merge from the
 * trunk, or a commit landing under the agent moves HEAD *and* the base together,
 * so ordinary repo movement cannot inflate the number. That is the failure that
 * retired the checkpoint model (epic Direction change), and this shape cannot
 * have it.
 *
 * Everything here is quiet: git runs through `runGitCommand`, which returns
 * failures as values, and every entry point degrades to a null or empty result
 * rather than throwing into main.
 */

type BranchFileStat = {
  path: string
  additions: number
  deletions: number
}

export type BranchSpanStat = {
  additions: number
  deletions: number
  changedFiles: number
  files: BranchFileStat[]
  /**
   * The same files split by what happened to them — the number the row draws.
   * `--numstat` carries no status, so this is filled from the `--raw` half of
   * the same diff, and is null for a caller that asked for the numbers alone: a
   * breakdown we did not take is absent, never a confident zero, for the same
   * reason `readable` exists.
   */
  counts: ChangedFileCounts | null
}

/** The trunk this branch's work is measured against. */
export type TrunkRef = {
  /** The ref the merge-base is taken with, e.g. `origin/develop` or `main`. */
  ref: string
  /** Its branch name, e.g. `develop` — what "am I ON the trunk?" compares to. */
  name: string
}

export type BranchSpan = Omit<BranchFacts, 'diffFrom'> & {
  /**
   * False when the diff itself could not be read — a bare repo, a locked index,
   * a corrupt object.
   *
   * Load-bearing, and the reason it exists: without it an unreadable span is a
   * confident zero, and a row that draws nothing for zero would silently claim
   * "this agent changed nothing" for work it simply failed to measure. That rule
   * came from the reading this file replaced and was lost in the move; it is
   * back, and callers must fall back rather than report a zero when this is
   * false.
   */
  readable: boolean
  stat: BranchSpanStat
}

/**
 * A fresh empty result each time. Never a shared constant: it is handed to
 * callers, and one that sorted `files` in place would corrupt every later
 * failure result for the life of the process.
 */
function emptyBranchSpanStat(): BranchSpanStat {
  return { additions: 0, deletions: 0, changedFiles: 0, files: [], counts: null }
}

/**
 * git's empty tree, the only thing an unborn HEAD can be diffed against. SHA-1
 * repos only; a SHA-256 repo has a different one, so its resolution is verified
 * rather than assumed and an unborn HEAD there simply reports nothing.
 */
const EMPTY_TREE_SHA1 = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

async function resolveObject(cwd: string, rev: string): Promise<string | null> {
  const result = await runGitCommand(cwd, ['rev-parse', '--verify', '--quiet', rev])
  return (result.ok && result.stdout.trim()) || null
}

const ORIGIN_HEAD = 'refs/remotes/origin/HEAD'

/** The branch part of a remote-tracking short name: `origin/feat` -> `feat`. */
function branchNameOf(shortRef: string): string {
  const slash = shortRef.indexOf('/')
  return slash === -1 ? shortRef : shortRef.slice(slash + 1)
}

/**
 * Which ref this branch's work should be measured against.
 *
 * Order matters, and each step exists because of a way the previous one is
 * wrong:
 *
 * 1. **`origin/HEAD`** is the only candidate that actually KNOWS the remote's
 *    default branch. Present after a clone; absent after `git init` + `remote
 *    add`, which is why the rest exist.
 * 2. **`@{upstream}`**, but never when it is this branch's OWN remote-tracking
 *    ref. After the ordinary `git push -u origin feat`, `@{upstream}` is
 *    `origin/feat`, whose merge-base with HEAD is HEAD — which would report a
 *    branch full of work as having produced nothing at all. Caught by review,
 *    reproduced, and guarded here rather than left to the ordering.
 * 3. **The conventional names**, remote before local.
 *
 * Among everything that resolves, the winner is the one whose merge-base is
 * CLOSEST to HEAD — fewest commits in `base..HEAD`. That is what keeps a repo
 * carrying both `origin/main` and `origin/master`, or a stale local trunk beside
 * a current remote one, from measuring against the ancient one. Candidates on
 * one commit are asked about once: most repos have several names for one trunk.
 *
 * **Known limit, accepted:** a repo whose trunk is neither `main` nor `master`
 * AND which has no `origin/HEAD` cannot be detected — `develop` is not a name we
 * can guess. The reading then measures against whichever conventional name
 * exists, which over-reports. `git remote set-head origin -a` fixes it in the
 * user's repo; there is nothing correct we can do from here without guessing.
 */
export async function resolveTrunk(cwd: string, currentBranch: string | null): Promise<TrunkRef | null> {
  return (await resolveTrunkBase(cwd, currentBranch))?.trunk ?? null
}

/** The trunk, and the merge-base that HEAD has with it. */
async function resolveTrunkBase(
  cwd: string,
  currentBranch: string | null,
): Promise<{ trunk: TrunkRef; base: string } | null> {
  const conventional = ['main', 'master'].flatMap((name) => [`refs/remotes/origin/${name}`, `refs/heads/${name}`])
  const listed = await runGitCommand(cwd, [
    'for-each-ref',
    '--format=%(refname)%09%(objectname)%09%(symref)%09%(upstream)',
    ORIGIN_HEAD,
    ...conventional,
    ...(currentBranch === null ? [] : [`refs/heads/${currentBranch}`]),
  ])
  if (!listed.ok) return null
  const refs = new Map(
    listed.stdout.split(/\r?\n/u).map((line) => {
      const [ref = '', oid = '', symref = '', upstream = ''] = line.split('\t')
      return [ref, { oid, symref, upstream }]
    }),
  )

  const candidates = new Map<string, TrunkRef>()
  const push = (fullRef: string | undefined, oid = fullRef): void => {
    if (!fullRef || !oid || candidates.has(oid)) return
    const ref = fullRef.replace(/^refs\/(?:heads|remotes)\//u, '')
    candidates.set(oid, { ref, name: branchNameOf(ref) })
  }
  const originHead = refs.get(ORIGIN_HEAD)
  push(originHead?.symref, originHead?.oid)
  const upstream = currentBranch === null ? undefined : refs.get(`refs/heads/${currentBranch}`)?.upstream
  // The self-tracking case. `origin/feat` for branch `feat` is not a trunk;
  // it is where this branch was last pushed.
  if (upstream && branchNameOf(upstream.replace(/^refs\/(?:heads|remotes)\//u, '')) !== currentBranch) {
    push(upstream, refs.get(upstream)?.oid)
  }
  for (const ref of conventional) push(ref, refs.get(ref)?.oid ?? '')

  const measured = await Promise.all(
    [...candidates.values()].map(async (trunk) => {
      const merged = await runGitCommand(cwd, ['merge-base', 'HEAD', trunk.ref])
      const base = merged.ok ? merged.stdout.trim() : ''
      if (!base) return null
      if (candidates.size === 1) return { trunk, base, distance: 0 }
      const counted = await runGitCommand(cwd, ['rev-list', '--count', `${base}..HEAD`])
      const distance = counted.ok ? Number.parseInt(counted.stdout.trim(), 10) : Number.NaN
      return { trunk, base, distance: Number.isFinite(distance) ? distance : Number.MAX_SAFE_INTEGER }
    }),
  )
  let best: (typeof measured)[number] = null
  // Strictly less: ties keep the earlier, better-informed candidate.
  for (const each of measured) if (each && (best === null || each.distance < best.distance)) best = each
  return best
}

/**
 * The merge-base between HEAD and the resolved trunk, or null when there is
 * none to take — including the case that matters most: **this checkout IS the
 * trunk**.
 *
 * A workspace sitting on `main` whose local `main` leads `origin/main` has a
 * merge-base that is not HEAD, and comparing OIDs alone would call the person's
 * own unpushed commits the chat's branch work — every row in the repo reading
 * the same inflated number, which is the exact failure this epic exists to
 * remove. Being on the trunk is decided by NAME, not by distance.
 *
 * Deliberately not called on a detached HEAD: a detached checkout has no branch
 * whose work could be attributed, and merge-basing it against `origin/main`
 * would report the whole of history since the detach point as the agent's.
 */
export async function resolveBranchBase(cwd: string, currentBranch: string | null): Promise<string | null> {
  const found = await resolveTrunkBase(cwd, currentBranch)
  return found && found.trunk.name !== currentBranch ? found.base : null
}

/**
 * Whether `cwd` is a LINKED worktree rather than a repo's main working tree,
 * or null when it is in no repository.
 *
 * `--git-dir` points at `<common>/worktrees/<name>` for a linked worktree and at
 * `<common>` for the main one, so the two answers differing IS the test. Both
 * are resolved to absolute paths first: git answers `--git-dir` relatively
 * (`.git`) from a repo root, and comparing `.git` against an absolute common dir
 * would call every main checkout a worktree.
 *
 * `--path-format=absolute` is git 2.31+ (March 2021) and this app documents no
 * minimum, so its failure falls back to resolving the relative answer against
 * cwd rather than silently reporting every worktree as a shared checkout — which
 * would have the tooltip tell someone their exclusive checkout might carry
 * another chat's work.
 */
export async function isLinkedWorktree(cwd: string): Promise<boolean | null> {
  let dirs = await runGitCommand(cwd, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'])
  if (!dirs.ok) dirs = await runGitCommand(cwd, ['rev-parse', '--absolute-git-dir', '--git-common-dir'])
  if (!dirs.ok) return null
  const [own, common] = dirs.stdout.trim().split(/\r?\n/u)
  return Boolean(own && common) && resolve(cwd, own) !== resolve(cwd, common)
}

/**
 * The branch name, or null on a detached HEAD / unreadable repo.
 *
 * It names the branch even on an unborn HEAD and none on a detached checkout,
 * which is exactly the distinction the row needs.
 */
export async function readBranchName(cwd: string): Promise<string | null> {
  return (await readHeadBranch(cwd)).branch
}

/**
 * Everything about a checkout's position EXCEPT the diff — branch, base,
 * worktree-ness, and the revision a working-tree diff must start from.
 *
 * Split out because the step strip needs all of this and none of the numstat:
 * calling `readBranchSpan` for it ran a full `git diff` whose result was thrown
 * away, and then the step's own diff ran a second one. Measured at ~137ms of
 * pure waste per pane refresh on this repo.
 */
export type BranchFacts = {
  /** Branch name, or null on a detached HEAD or an unreadable repo. */
  branch: string | null
  /**
   * The commit the span measures from. `null` means there is nothing to measure
   * from — a detached HEAD, an unborn repo, no trunk to compare against, or
   * this checkout IS the trunk — and the span is then `HEAD → working tree`.
   */
  baseOid: string | null
  /** True when this cwd is a LINKED worktree, so nothing else writes into it. */
  isLinkedWorktree: boolean
  /** True when HEAD carries commits the trunk does not. */
  aheadOfBase: boolean
  /**
   * Whether HEAD resolves at all. False on a fresh `git init`, where every
   * `git diff HEAD` fails and callers must reach for the empty tree instead.
   */
  hasHead: boolean
  /**
   * What a working-tree diff measures FROM: the base when there is one, HEAD
   * otherwise, and git's empty tree on an unborn HEAD — where `git diff HEAD`
   * fails outright and staged work would otherwise be invisible.
   */
  diffFrom: string | null
}

export async function readBranchFacts(cwd: string): Promise<BranchFacts | null> {
  if (!(await pathExists(cwd))) return null
  const linked = await isLinkedWorktree(cwd)
  if (linked === null) return null

  const [branch, headOid] = await Promise.all([readBranchName(cwd), resolveObject(cwd, 'HEAD^{commit}')])
  const baseOid = branch === null || headOid === null ? null : await resolveBranchBase(cwd, branch)
  return {
    branch,
    baseOid,
    isLinkedWorktree: linked,
    // Equality is still checked: a branch can be level with a trunk it is not
    // itself (a feature branch with nothing on it yet).
    aheadOfBase: baseOid !== null && baseOid !== headOid,
    hasHead: headOid !== null,
    // An unborn HEAD (fresh `git init`) has a branch name but no commit. Staged
    // content is still real work and is visible against git's empty tree, so it is
    // shown rather than dropped; a SHA-256 repo, whose empty tree is a different
    // object, reports nothing rather than a wrong number.
    diffFrom: baseOid ?? headOid ?? (await resolveObject(cwd, EMPTY_TREE_SHA1)),
  }
}

/**
 * Read the whole span for a checkout, or null when the path is gone or is not a
 * git repository. Null is "no facts", which a caller renders as nothing; it is
 * never an error.
 */
export async function readBranchSpan(cwd: string): Promise<BranchSpan | null> {
  const facts = await readBranchFacts(cwd)
  if (!facts) return null
  const { diffFrom, ...position } = facts
  const stat = diffFrom === null ? null : await diffWorkingTreeFrom(cwd, diffFrom)
  return { ...position, readable: stat !== null, stat: stat ?? emptyBranchSpanStat() }
}

/**
 * How much a reading of this checkout may claim — the ONE definition, used by
 * both surfaces that render it (the row's `WorkspaceChangeSummary` and the step
 * strip's snapshot): a person looking at a row and the panel it opens must not
 * be told two different things about who made the changes.
 *
 * A linked worktree is exclusive to its workspace whatever its branch is doing,
 * so it claims `worktree` even when level with the trunk: the uncommitted work
 * in it is still nobody else's.
 */
export function scopeOfFacts(
  facts: Pick<BranchFacts, 'isLinkedWorktree' | 'aheadOfBase'> | null,
): 'worktree' | 'branch' | 'folder' {
  if (!facts) return 'folder'
  if (facts.isLinkedWorktree) return 'worktree'
  return facts.aheadOfBase ? 'branch' : 'folder'
}

/**
 * `git diff-index --raw --numstat <from>`, one process for the line counts and
 * for what happened to each file — staged and unstaged, against the working tree.
 * Null when the diff could not be run at all, which the caller must not report
 * as a zero.
 *
 * `--no-relative` because a workspace can be opened on a SUBDIRECTORY of its
 * repo: with the user's `diff.relative=true` set, git would both under-count
 * (only that subtree) and hand back cwd-relative paths that no other surface
 * here agrees with.
 *
 * Untracked files are invisible to `diff`, exactly as they are to the row's
 * previous reading and to the chrome's git badge: a file git has never tracked
 * has no line counts to report. The changed-files surface lists them
 * separately; a row that summarises edits does not.
 */
export async function diffWorkingTreeFrom(cwd: string, fromRev: string): Promise<BranchSpanStat | null> {
  const diff = await runGitCommand(cwd, [...diffFlags(), fromRev, '--'])
  if (!diff.ok) return null
  const { nameStatus, numstat } = splitRawAndNumstatZ(diff.stdout)
  const stat = parseNumstatZ(numstat)
  stat.counts = countFileStatuses(stat.files, parseNameStatusZ(nameStatus))
  return stat
}

/**
 * Splits `--raw --numstat -z` output into what `--name-status -z` and
 * `--numstat -z` would each have printed for the same diff.
 *
 * Git prints every raw record first, then every numstat one. A raw record is a
 * field that starts with `:` (modes, object ids, then the status) followed by
 * one path, or two for a rename or a copy; a numstat record starts with a digit
 * or `-`. The paths are stepped over whole, so one that itself starts with `:`
 * is never taken for a record.
 */
export function splitRawAndNumstatZ(stdout: string): { nameStatus: string; numstat: string } {
  let nameStatus = ''
  let at = 0
  while (stdout[at] === ':') {
    const metaEnd = stdout.indexOf('\0', at)
    if (metaEnd === -1) return { nameStatus, numstat: '' }
    const status = stdout.slice(stdout.lastIndexOf(' ', metaEnd) + 1, metaEnd)
    let end = metaEnd
    for (let paths = /^[RC]/u.test(status) ? 2 : 1; paths > 0; paths -= 1) {
      end = stdout.indexOf('\0', end + 1)
      if (end === -1) return { nameStatus, numstat: '' }
    }
    nameStatus += `${status}${stdout.slice(metaEnd, end + 1)}`
    at = end + 1
  }
  return { nameStatus, numstat: stdout.slice(at) }
}

/**
 * The flags of the working-tree reading.
 *
 * `diff-index` rather than `diff`: both compare a commit with the working tree,
 * but `git diff` first refreshes the index's stat cache and writes it back
 * (taking `index.lock`) whenever a file's stat data moved without its content,
 * GIT_OPTIONAL_LOCKS=0 or not. These readings run on every poll, so that write
 * could fail an agent's own `git commit` and woke the gitdir watcher that asked
 * for the reading. `diff-index` reads the index and never writes it. Its counts
 * are the same; its raw half also names a file whose stat data alone moved,
 * as `M`, which the counts below never ask about, being driven by the numstat
 * list.
 *
 * `-M` explicitly: `diff-index` finds no renames unless asked, and asking takes
 * the user's `diff.renames` out of the answer too, so a moved file is one
 * updated (decision 1) rather than a delete plus an add.
 *
 * Kept as a function, not a constant array, because the argument
 * lists are handed straight to `runGitCommand` and a shared array would be one
 * splice away from a cross-call bug.
 */
function diffFlags(): string[] {
  return [
    'diff-index',
    '--raw',
    '--numstat',
    '-z',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '--no-relative',
    '-M',
  ]
}

/**
 * Parses `git diff --numstat -z` output.
 *
 * Exported for its own test: in `-z`, a rename or copy emits THREE
 * NUL-terminated fields — stats, old path, new path — while an ordinary change
 * emits stats and path together in one. Mis-framing that silently drops or
 * misattributes every file after the first rename.
 *
 * A binary file's counts are `-` in both columns; it is reported as a changed
 * file contributing zero lines, which is what it is.
 */
export function parseNumstatZ(stdout: string): BranchSpanStat {
  const fields = stdout.split('\0')
  const files: BranchFileStat[] = []
  let additions = 0
  let deletions = 0

  let index = 0
  while (index < fields.length) {
    const record = fields[index]
    if (!record) {
      index += 1
      continue
    }
    const parts = record.split('\t')
    if (parts.length < 2) {
      index += 1
      continue
    }
    const addsField = parts[0]
    const delsField = parts[1]
    // A plain change carries its path inline as the third tab-separated part.
    // A rename ends the record after the trailing tab and follows it with the
    // old and new paths as two more NUL-terminated fields.
    let path = parts.slice(2).join('\t')
    if (path === '') {
      const newPath = fields[index + 2]
      path = newPath ?? ''
      index += 3
    } else {
      index += 1
    }
    if (!path) continue
    const adds = addsField === '-' ? 0 : Number.parseInt(addsField, 10)
    const dels = delsField === '-' ? 0 : Number.parseInt(delsField, 10)
    const safeAdds = Number.isFinite(adds) ? adds : 0
    const safeDels = Number.isFinite(dels) ? dels : 0
    additions += safeAdds
    deletions += safeDels
    files.push({ path, additions: safeAdds, deletions: safeDels })
  }

  // `counts` is not knowable from `--numstat`, which carries no status. The
  // caller that also asked for `--raw` fills it; everyone else gets the honest
  // null.
  return { additions, deletions, changedFiles: files.length, files, counts: null }
}

/**
 * The three buckets the row draws, and the map from git's status letters onto
 * them. There are only three because there are only three things a person needs
 * to see at a glance; every finer distinction git makes is folded here, once, so
 * that no surface invents its own folding.
 *
 * - `A` added, `C` a copy's new file — a file that was not there before.
 * - `D` removed.
 * - `M` modified, `R` renamed (ONE file that moved — never a removed plus an
 *   added, which is the whole reason rename detection is asked for), `T` a type
 *   change (a file became a symlink), `U` unmerged: a conflicted file mid-merge
 *   is work in progress on a file that exists on both sides.
 * - Anything else — `X` (git's own "should not happen"), `B` a broken pairing, a
 *   letter a future git adds — is `updated`, the claim that says least.
 */
export type ChangedFileKind = 'added' | 'updated' | 'removed'

export function changedFileKindOf(statusField: string): ChangedFileKind {
  // `R088` / `C075` carry a similarity score after the letter.
  const letter = statusField.trim().charAt(0).toUpperCase()
  if (letter === 'A' || letter === 'C') return 'added'
  if (letter === 'D') return 'removed'
  return 'updated'
}

/**
 * Parses `git diff --name-status -z` into path → what happened to it.
 *
 * The `-z` framing differs from `--numstat`'s and is its own trap: the status is
 * its own NUL-terminated field (no tab), an ordinary change follows it with one
 * path, and a rename or copy follows it with TWO — old then new. The entry is
 * keyed at the NEW path, which is where `--numstat` reports the same file, so
 * the two readings join.
 *
 * A path can repeat: the worktree-vs-index diff of a conflicted file emits it
 * twice (`U` then `M`). The first wins — `U` is the more specific fact — and
 * either way both fold to `updated`.
 */
export function parseNameStatusZ(stdout: string): Map<string, ChangedFileKind> {
  const fields = stdout.split('\0')
  const statuses = new Map<string, ChangedFileKind>()

  let index = 0
  while (index < fields.length) {
    const status = fields[index]
    if (!status) {
      index += 1
      continue
    }
    const letter = status.trim().charAt(0).toUpperCase()
    const paired = letter === 'R' || letter === 'C'
    // A rename/copy spends three fields (status, old, new); everything else two.
    const path = paired ? fields[index + 2] : fields[index + 1]
    index += paired ? 3 : 2
    if (!path) continue
    if (!statuses.has(path)) statuses.set(path, changedFileKindOf(status))
  }

  return statuses
}

/**
 * Splits a diff's files into the three buckets, driven by the FILE LIST rather
 * than by the status output.
 *
 * That direction is the point: the result then sums to `files.length` by
 * construction, so `added + updated + removed === changedFiles` cannot drift
 * even if the two halves of the diff disagree about a path (a status letter we
 * do not know). A file the raw half did not place counts as
 * `updated`, the claim that says least.
 */
export function countFileStatuses(
  files: readonly { path: string }[],
  statuses: ReadonlyMap<string, ChangedFileKind>,
): ChangedFileCounts {
  const counts: ChangedFileCounts = { added: 0, updated: 0, removed: 0 }
  for (const file of files) counts[statuses.get(file.path) ?? 'updated'] += 1
  return counts
}

/** An untracked file bigger than this is counted as a file with no lines. */
const UNTRACKED_COUNT_LIMIT_BYTES = 1_000_000

/**
 * An untracked file's lines, which git does not count. Capped, and zero for
 * anything binary or unreadable: a binary blob is one changed file carrying no
 * lines, which is what `git diff` itself says about one. Line endings are
 * irrelevant, since splitting on `\n` counts a CRLF file the same way git does.
 */
export async function countLines(absolutePath: string): Promise<number> {
  try {
    // Asked before the read: an untracked video or archive may be gigabytes.
    if ((await stat(absolutePath)).size > UNTRACKED_COUNT_LIMIT_BYTES) return 0
    const buffer = await readFile(absolutePath)
    // A NUL byte near the start is git's own binary heuristic.
    if (buffer.subarray(0, 8000).includes(0)) return 0
    const text = buffer.toString('utf8')
    if (text.length === 0) return 0
    const lines = text.split('\n').length
    return text.endsWith('\n') ? lines - 1 : lines
  } catch {
    // A symlink to nowhere, a file deleted between the listing and the read, a
    // permission we do not have: no lines, still a file.
    return 0
  }
}
