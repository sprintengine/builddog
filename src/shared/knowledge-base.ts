/**
 * A project's knowledge base: what the launch settings keep for it
 * (`projectKnowledgeRoots`), what a chat is told about it, and how a value
 * kept before the kinds is read. Shared by the server (which tells each chat),
 * the window and the phone (which show and set it). No Node `path`: the paths
 * are another machine's as often as this one's.
 *
 * The setting grew from a folder relative to the project to three kinds
 * (owner ruling 2026-12-03): a folder on the machine that runs the chat, a
 * GitHub repository kept as a local copy there, or an MCP server installed
 * there. A string is still read, as the folder it names, so a value written
 * before the kinds, or by a window from before them, keeps working.
 */
import type { KnowledgeBaseSetting, ProjectKnowledgeValue } from '../../packages/studio-protocol/src/agent-setup'
import { isAbsoluteFilePath, joinFilePath, pathSeparatorFor, trimPath } from './paths'

export type {
  KnowledgeBaseChoice,
  KnowledgeBaseSetting,
  ProjectKnowledgeValue,
} from '../../packages/studio-protocol/src/agent-setup'
export { parseGitHubRepository } from '../../packages/studio-protocol/src/agent-setup'

export type KnowledgeBaseKind = KnowledgeBaseSetting['kind']

const MAX_PATH = 4096

function cleanPath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const path = value.trim()
  if (!path || path.length > MAX_PATH || path.includes('\0')) return null
  return path
}

/** A folder kept relative to its project, as before the kinds: not absolute, not the project itself. */
export function normalizeRelativeKnowledgeFolder(value: unknown): string | null {
  const path = cleanPath(value)
  if (!path) return null
  const normalized = trimPath(path.replace(/\\/g, '/'))
  if (!normalized || normalized === '.' || isAbsoluteFilePath(normalized)) return null
  return normalized
}

/** One value of `projectKnowledgeRoots`, well formed, or null for one that is not. */
export function normalizeProjectKnowledgeValue(value: unknown): ProjectKnowledgeValue | null {
  if (typeof value === 'string') return normalizeRelativeKnowledgeFolder(value)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  if (raw.kind === 'folder') {
    const path = cleanPath(raw.path)
    return path && isAbsoluteFilePath(path) ? { kind: 'folder', path } : null
  }
  if (raw.kind === 'repository') {
    const path = cleanPath(raw.path)
    const repository = typeof raw.repository === 'string' ? raw.repository.trim() : ''
    return path && isAbsoluteFilePath(path) && /^[^/\s]+\/[^/\s]+$/u.test(repository)
      ? { kind: 'repository', repository, path }
      : null
  }
  if (raw.kind === 'mcp') {
    const serverId = typeof raw.serverId === 'string' ? raw.serverId.trim() : ''
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    return serverId && serverId.length <= 200 ? { kind: 'mcp', serverId, name: name.slice(0, 200) || serverId } : null
  }
  return null
}

/** Every well-formed value of a `projectKnowledgeRoots` record, under its key; malformed ones are dropped. */
export function normalizeProjectKnowledgeRoots(roots: unknown): Record<string, ProjectKnowledgeValue> {
  const normalized: Record<string, ProjectKnowledgeValue> = {}
  if (!roots || typeof roots !== 'object' || Array.isArray(roots)) return normalized
  for (const [projectRoot, value] of Object.entries(roots as Record<string, unknown>)) {
    const key = normalizeProjectRootKey(projectRoot)
    const knowledge = normalizeProjectKnowledgeValue(value)
    if (key && knowledge) normalized[key] = knowledge
  }
  return normalized
}

export function normalizeProjectRootKey(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().replace(/\\/g, '/').replace(/\/+$/u, '')
  return normalized || null
}

function pathKey(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+$/u, '').toLowerCase()
}

/** Whether `child` is `parent` or inside it, by the path as written (either separator, any case). */
export function isKnowledgePathInside(parent: string, child: string): boolean {
  const a = pathKey(parent)
  const b = pathKey(child)
  return b === a || b.startsWith(`${a}/`)
}

/**
 * The project a folder belongs to among those with a knowledge base: the
 * deepest key the folder is, or is inside. Null when none is.
 */
export function findProjectKnowledge(
  folder: string | null | undefined,
  roots: Record<string, ProjectKnowledgeValue | null> | null | undefined,
): { projectRoot: string; value: ProjectKnowledgeValue } | null {
  const folderKey = normalizeProjectRootKey(folder)
  if (!folderKey) return null
  let best: { projectRoot: string; value: ProjectKnowledgeValue } | null = null
  for (const [projectRoot, raw] of Object.entries(roots ?? {})) {
    const key = normalizeProjectRootKey(projectRoot)
    const value = normalizeProjectKnowledgeValue(raw)
    if (!key || !value || !isKnowledgePathInside(key, folderKey)) continue
    if (!best || key.length > best.projectRoot.length) best = { projectRoot: key, value }
  }
  return best
}

/**
 * The knowledge base a value names, for the project kept under `projectRoot`:
 * a string (a folder relative to the project, as before the kinds) reads as
 * the folder it names.
 */
export function knowledgeBaseOf(projectRoot: string, value: ProjectKnowledgeValue | null): KnowledgeBaseSetting | null {
  if (value === null) return null
  if (typeof value !== 'string') return value
  const relative = normalizeRelativeKnowledgeFolder(value)
  return relative ? { kind: 'folder', path: resolveRelative(projectRoot, relative) } : null
}

/** `relative` under `base`, its `.` and `..` taken; the separator is `base`'s. */
function resolveRelative(base: string, relative: string): string {
  const joined = joinFilePath(base, relative)
  const separator = pathSeparatorFor(base)
  // A drive (`C:`), or a UNC share's server and share (`\\build-box\share`),
  // which `..` never climbs out of.
  const unc = /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/u.exec(joined)?.[0]
  const drive = unc ?? /^[A-Za-z]:/u.exec(joined)?.[0] ?? ''
  const rest = joined.slice(drive.length)
  const leading = unc || rest.startsWith('/') || rest.startsWith('\\') ? separator : ''
  const parts: string[] = []
  for (const part of rest.split(/[\\/]+/u)) {
    if (!part || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return `${drive}${leading}${parts.join(separator)}`
}

/** The folder an agent reads: a folder's own, or a repository's local copy. Null for an MCP server. */
export function knowledgeFolderOf(knowledge: KnowledgeBaseSetting | null): string | null {
  if (!knowledge || knowledge.kind === 'mcp') return null
  return knowledge.path
}

/** Where it is, as a person reads it: the folder, the repository's `owner/name`, or the server's name. */
export function knowledgeBaseLocation(knowledge: KnowledgeBaseSetting, home?: string | null): string {
  if (knowledge.kind === 'repository') return knowledge.repository
  if (knowledge.kind === 'mcp') return knowledge.name
  return shortenHome(knowledge.path, home)
}

/** A path under `home` written from `~`, as a person reads it. */
export function shortenHome(path: string, home?: string | null): string {
  if (!home) return path
  const root = trimPath(home)
  if (!root || !isKnowledgePathInside(root, path)) return path
  const rest = path.slice(root.length).replace(/^[\\/]+/u, '')
  return rest ? `~/${rest.replace(/\\/g, '/')}` : '~'
}

/**
 * The one line a chat's agent is told (owner ruling 2026-12-03): where the
 * knowledge base is, and nothing about how to use it. The knowledge base says
 * that itself, in its README, or in the MCP server's own tools.
 */
export function knowledgeBaseInstruction(knowledge: KnowledgeBaseSetting): string {
  if (knowledge.kind === 'mcp') return `A knowledge base is available through the ${knowledge.name} MCP server.`
  return `A knowledge base is configured at ${knowledge.path}.`
}

/**
 * The folder a value names, as a path relative to the project: what a
 * terminal launch's host-context document names. A folder on another drive
 * than the project has none, nor does an MCP server.
 */
export function knowledgeRelativeFolder(projectRoot: string, value: ProjectKnowledgeValue): string | null {
  if (typeof value === 'string') return normalizeRelativeKnowledgeFolder(value)
  const folder = knowledgeFolderOf(value)
  return folder ? relativePathBetween(projectRoot, folder) : null
}

function normalizePathParts(value: string): { drive: string | null; parts: string[] } {
  const normalized = value.replace(/\\/g, '/').replace(/\/+$/u, '')
  const driveMatch = normalized.match(/^([A-Za-z]:)\/(.*)$/)
  if (driveMatch) {
    return {
      drive: driveMatch[1].toLowerCase(),
      parts: driveMatch[2].split('/').filter(Boolean),
    }
  }
  return {
    drive: null,
    parts: normalized.split('/').filter(Boolean),
  }
}

/**
 * Path of `toPath` expressed relative to `fromPath` (POSIX separators).
 * Returns null when the two paths live on different Windows drives (no
 * relative path exists) and `.` when they are the same directory.
 */
export function relativePathBetween(fromPath: string, toPath: string): string | null {
  const from = normalizePathParts(fromPath)
  const to = normalizePathParts(toPath)
  if (from.drive !== to.drive) return null

  let common = 0
  while (
    common < from.parts.length &&
    common < to.parts.length &&
    from.parts[common].toLowerCase() === to.parts[common].toLowerCase()
  ) {
    common += 1
  }

  return [...from.parts.slice(common).map(() => '..'), ...to.parts.slice(common)].join('/') || '.'
}
