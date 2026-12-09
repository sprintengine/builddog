import type {
  VersionControlForgeId,
  VersionControlRepository,
  VersionControlRepositoryPage,
} from '../../packages/studio-protocol/src/public'
import { isRecord } from '../shared/records'
import { copy } from '../shared/copy'
import type { GhRunner } from './github/gh'

// The repositories that a forge tool's own sign-in reaches, a page at a time,
// for first-run setup's clone step. Each forge is asked through its own tool
// (`gh api`, `glab api`, `tea repos list`), so the tool's credential store is
// the only place a token lives: nothing here reads or passes one.

/** How many repositories one page asks for. A full page means there may be more. */
export const FORGE_PAGE_SIZE = 100

const LIST_TIMEOUT_MS = 30_000

// not-copy-block: The forges' product names, which are not sentences.
const FORGE_NAMES: Record<VersionControlForgeId, string> = { gh: 'GitHub', glab: 'GitLab', tea: 'tea' }

/** The tool's arguments for one page, from 1. */
export function forgeListArgs(forge: VersionControlForgeId, page: number): string[] {
  switch (forge) {
    // Every repository the account owns, collaborates on or reaches through
    // an organisation it belongs to, most recently changed first.
    case 'gh':
      return [
        'api',
        '--method',
        'GET',
        'user/repos',
        '-f',
        `per_page=${FORGE_PAGE_SIZE}`,
        '-f',
        `page=${page}`,
        '-f',
        'sort=updated',
        '-f',
        'affiliation=owner,collaborator,organization_member',
      ]
    case 'glab':
      return [
        'api',
        `projects?membership=true&simple=true&order_by=last_activity_at&sort=desc&per_page=${FORGE_PAGE_SIZE}&page=${page}`,
      ]
    case 'tea':
      return [
        'repos',
        'list',
        '--output',
        'json',
        '--fields',
        'owner,name,description,updated,url',
        '--limit',
        String(FORGE_PAGE_SIZE),
        '--page',
        String(page),
      ]
  }
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)

/** A key read whatever its case, as tea's JSON keys follow its field names. */
function field(record: Record<string, unknown>, name: string): unknown {
  if (name in record) return record[name]
  const key = Object.keys(record).find((each) => each.toLowerCase() === name)
  return key === undefined ? undefined : record[key]
}

function fromGitHub(record: Record<string, unknown>): VersionControlRepository | null {
  const fullName = text(record.full_name)
  const name = text(record.name)
  const cloneUrl = text(record.clone_url)
  if (!fullName || !name || !cloneUrl) return null
  return {
    fullName,
    name,
    description: text(record.description),
    updatedAt: text(record.pushed_at) ?? text(record.updated_at),
    cloneUrl,
  }
}

function fromGitLab(record: Record<string, unknown>): VersionControlRepository | null {
  const fullName = text(record.path_with_namespace)
  const name = text(record.path)
  const cloneUrl = text(record.http_url_to_repo)
  if (!fullName || !name || !cloneUrl) return null
  return { fullName, name, description: text(record.description), updatedAt: text(record.last_activity_at), cloneUrl }
}

function fromTea(record: Record<string, unknown>): VersionControlRepository | null {
  const owner = text(field(record, 'owner'))
  const name = text(field(record, 'name'))
  const url = text(field(record, 'url'))
  if (!owner || !name || !url || !url.startsWith('https://')) return null
  return {
    fullName: `${owner}/${name}`,
    name,
    description: text(field(record, 'description')),
    updatedAt: text(field(record, 'updated')),
    // A Gitea page's address clones as it is; the suffix is what git expects.
    cloneUrl: url.endsWith('.git') ? url : `${url.replace(/\/+$/u, '')}.git`,
  }
}

/** The repositories in one page of the tool's answer, or null when it is not a list. */
export function parseForgeRepositories(
  forge: VersionControlForgeId,
  stdout: string,
): { repositories: VersionControlRepository[]; listed: number } | null {
  let rows: unknown
  try {
    rows = JSON.parse(stdout || '[]')
  } catch {
    return null
  }
  if (!Array.isArray(rows)) return null
  const read = forge === 'gh' ? fromGitHub : forge === 'glab' ? fromGitLab : fromTea
  const repositories = rows.filter(isRecord).flatMap((row) => read(row) ?? [])
  if (forge === 'tea') repositories.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
  return { repositories, listed: rows.length }
}

/** The last few lines that a tool wrote, for a failure said in words. */
function tail(output: string): string {
  return output.trim().split('\n').slice(-2).join(' ').trim()
}

/** One page of the repositories that `forge`'s sign-in reaches, and where setup clones them. */
export async function listForgeRepositories(
  forge: VersionControlForgeId,
  page: number,
  deps: { runner: GhRunner; cloneFolder: string },
): Promise<VersionControlRepositoryPage> {
  const provider = FORGE_NAMES[forge]
  const result = await deps.runner.run(forgeListArgs(forge, page), {
    timeoutMs: LIST_TIMEOUT_MS,
    // The tools ask nothing of a person who cannot answer.
    setEnv: { GH_PROMPT_DISABLED: '1', NO_PROMPT: '1' },
  })
  if (!result.found) return { ok: false, message: copy.setup.clone.service.notInstalled(forge) }
  if (result.code !== 0 || result.timedOut) {
    return {
      ok: false,
      message: copy.setup.clone.service.couldNotList(provider, tail(result.stderr) || tail(result.stdout)),
    }
  }
  const parsed = parseForgeRepositories(forge, result.stdout)
  if (!parsed) return { ok: false, message: copy.setup.clone.service.unreadableList(provider) }
  return {
    ok: true,
    repositories: parsed.repositories,
    more: parsed.listed >= FORGE_PAGE_SIZE,
    cloneFolder: deps.cloneFolder,
  }
}
