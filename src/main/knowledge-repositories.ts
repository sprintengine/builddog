import { dirname } from 'node:path'

import type { KnowledgeBaseRepository } from '../../packages/studio-protocol/src/public'
import { runGh, parseJsonDocument } from './github/branch-pull-request'
import { runGitCommand } from './git-run'
import type { GitOutcome } from '../server/agent-setup/knowledge-bases'

// The git and `gh` calls behind a knowledge base kept as a GitHub repository
// (server/agent-setup/knowledge-bases.ts): its local copy made with this
// machine's own GitHub credentials, pulled before a chat, and the list of the
// repositories that account reaches. None of them ever asks for a password:
// a private repository this machine cannot reach fails in words.

const CLONE_TIMEOUT_MS = 120_000
const PULL_TIMEOUT_MS = 20_000
const LIST_TIMEOUT_MS = 20_000
/** Never a prompt for a username or password: the person is not at this terminal. */
const NO_PROMPT = { GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' }

function lastLine(text: string | undefined): string {
  return (
    (text ?? '')
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean)
      .at(-1) ?? ''
  )
}

export async function ghCloneRepository(repository: string, into: string): Promise<GitOutcome> {
  const outcome = await runGh(
    ['repo', 'clone', repository, into, '--', '--quiet'],
    { cwd: dirname(into) },
    { timeoutMs: CLONE_TIMEOUT_MS },
  )
  if (outcome.ok) return { ok: true }
  if (outcome.reason === 'gh-missing') return { ok: false, message: '', missing: true }
  return { ok: false, message: outcome.reason === 'timeout' ? '' : lastLine(outcome.stderr) }
}

export async function gitCloneRepository(repository: string, into: string): Promise<GitOutcome> {
  const cloned = await runGitCommand(
    dirname(into),
    ['clone', '--quiet', `https://github.com/${repository}.git`, into],
    NO_PROMPT,
    { timeoutMs: CLONE_TIMEOUT_MS },
  )
  return cloned.ok ? { ok: true } : { ok: false, message: lastLine(cloned.message ?? '') }
}

export async function gitPullRepository(folder: string): Promise<GitOutcome> {
  const pulled = await runGitCommand(folder, ['pull', '--ff-only', '--quiet'], NO_PROMPT, {
    timeoutMs: PULL_TIMEOUT_MS,
  })
  return pulled.ok ? { ok: true } : { ok: false, message: lastLine(pulled.message ?? '') }
}

/** `gh repo list` as owner/name and when each was last pushed to. */
export async function ghListRepositories(): Promise<
  { ok: true; repositories: KnowledgeBaseRepository[] } | { ok: false; reason: 'missing' | 'signed-out' | 'failed' }
> {
  const outcome = await runGh(
    ['repo', 'list', '--limit', '200', '--json', 'nameWithOwner,pushedAt'],
    {},
    { timeoutMs: LIST_TIMEOUT_MS },
  )
  if (!outcome.ok) {
    if (outcome.reason === 'gh-missing') return { ok: false, reason: 'missing' }
    return { ok: false, reason: /auth login|not logged in/iu.test(outcome.stderr ?? '') ? 'signed-out' : 'failed' }
  }
  return { ok: true, repositories: parseRepositoryList(parseJsonDocument(outcome.stdout)) }
}

/** `gh repo list --json nameWithOwner,pushedAt` → the repositories; anything malformed is left out. */
export function parseRepositoryList(json: unknown): KnowledgeBaseRepository[] {
  if (!Array.isArray(json)) return []
  const repositories: KnowledgeBaseRepository[] = []
  for (const entry of json) {
    if (!entry || typeof entry !== 'object') continue
    const { nameWithOwner, pushedAt } = entry as { nameWithOwner?: unknown; pushedAt?: unknown }
    if (typeof nameWithOwner !== 'string' || !/^[^/\s]+\/[^/\s]+$/u.test(nameWithOwner)) continue
    const at = typeof pushedAt === 'string' ? Date.parse(pushedAt) : Number.NaN
    repositories.push({ repository: nameWithOwner, ...(Number.isFinite(at) ? { updatedAt: at } : {}) })
  }
  return repositories
}
