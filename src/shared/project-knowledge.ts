/**
 * Project Knowledge root resolution, shared by the renderer and the main
 * process.
 *
 * Relocated verbatim from `src/renderer/src/utils/projectKnowledge.ts` when the
 * main process began composing launches of its own. The renderer file remains
 * as a re-export shim, so every existing import site and test keeps working
 * unchanged.
 */
import type { KnowledgeRootStatus } from './electron-api'
import {
  findProjectKnowledge,
  knowledgeBaseOf,
  knowledgeRelativeFolder,
  normalizeProjectRootKey,
  relativePathBetween,
  type KnowledgeBaseSetting,
  type ProjectKnowledgeValue,
} from './knowledge-base'
import { basename } from './paths'
import { workspaceProjectRootOf } from './worktree-paths'

/**
 * What a launch needs from the resolved knowledge folder: where it is, and the
 * sentence that tells the AGENT it exists.
 *
 * That sentence is no longer appended to the user's prompt. It is the knowledge
 * section of the host-context document (`src/shared/host-context/document.ts`),
 * which main builds once per launch and the CLI manifest delivers out of band —
 * the wording here is still the single source of it.
 */
export type KnowledgeLaunchContext = {
  rootPath?: string
  relativeRoot?: string
  promptSuffix: string | null
}

/**
 * Turn a resolved root into launch inputs. Shared because both launch paths
 * compose it: `TerminalView` for an interactively-spawned agent, and the
 * main-process AgentLaunchService for one launched with no window —
 * which must not silently drop the pointer just because nobody is watching.
 *
 * An UNRESOLVABLE configured root still yields a line. Saying nothing would
 * leave the agent to guess another knowledge folder, which is exactly the
 * invention the line forbids.
 */
export function knowledgeLaunchContext(status: KnowledgeRootStatus): KnowledgeLaunchContext {
  if (status.ok) {
    return {
      rootPath: status.rootPath,
      relativeRoot: status.relativeRoot,
      // not-copy: the suffix is part of the prompt that a launched agent is given
      promptSuffix: `This project keeps its notes as Markdown in \`${status.relativeRoot}\`. Read the index notes there first.`,
    }
  }
  return {
    rootPath: undefined,
    ...(status.relativeRoot ? { relativeRoot: status.relativeRoot } : {}),
    // not-copy: the suffix is part of the prompt that a launched agent is given
    promptSuffix: status.relativeRoot
      ? `This project keeps its notes as Markdown in \`${status.relativeRoot}\`, but that folder is missing or inaccessible. Do not guess another knowledge folder.`
      : null,
  }
}

export type ProjectKnowledgeConfig = {
  projectRoot: string
  /** The knowledge folder relative to the project, for a terminal launch's host-context document. */
  relativeRoot: string
  inherited: boolean
}

/** One open project (deduped across its workspaces) for the Knowledge settings list. */
export type ProjectKnowledgeEntry = {
  /** Lowercased project-root path; stable React key + dedupe key. */
  key: string
  /** Project-root path with original casing, for display. */
  projectRoot: string
  /** Final path segment of `projectRoot` (e.g. `sprintengine`). */
  name: string
  /** Its knowledge base, or null when it has none. */
  knowledgeBase: KnowledgeBaseSetting | null
  /** Number of open workspaces that resolve to this project. */
  workspaceCount: number
}

export { normalizeProjectRootKey, relativePathBetween }

/**
 * The knowledge folder a terminal launch in `workspaceRoot` names, relative to
 * its project: a folder kind's or a repository's local copy as well as a value
 * kept before the kinds. An MCP server, or a folder no relative path reaches
 * (another drive), names none.
 */
export function resolveProjectKnowledgeConfig(
  workspaceRoot: string | null | undefined,
  projectKnowledgeRoots: Record<string, ProjectKnowledgeValue | null> | null | undefined,
): ProjectKnowledgeConfig | null {
  // A worktree's folder is not inside its repository, whose root the setting
  // is kept under: looked up by the folder, then by the project it belongs to.
  const found =
    findProjectKnowledge(workspaceRoot, projectKnowledgeRoots) ??
    findProjectKnowledge(workspaceProjectRootOf({ folderPath: workspaceRoot ?? null }), projectKnowledgeRoots)
  const workspaceKey = normalizeProjectRootKey(workspaceRoot)
  if (!found || !workspaceKey) return null
  const relativeRoot = knowledgeRelativeFolder(found.projectRoot, found.value)
  if (!relativeRoot || relativeRoot === '.') return null
  return {
    projectRoot: found.projectRoot,
    relativeRoot,
    inherited: found.projectRoot.toLowerCase() !== workspaceKey.toLowerCase(),
  }
}

/**
 * Distinct projects across the given open workspaces, deduped by resolved
 * project root. A workspace that inherits a configured ancestor collapses onto
 * that ancestor; an unconfigured workspace stands as its own project. Sorted by
 * display name.
 */
export function listOpenProjectKnowledge(
  workspaces: ReadonlyArray<{ folderPath: string | null; worktree?: { repoRoot?: string } | null }>,
  projectKnowledgeRoots: Record<string, ProjectKnowledgeValue | null> | null | undefined,
): ProjectKnowledgeEntry[] {
  const byKey = new Map<string, ProjectKnowledgeEntry>()

  for (const workspace of workspaces) {
    // A worktree files under the repository it was cut from, as the setting does.
    const folder = workspaceProjectRootOf(workspace) ?? workspace.folderPath
    const found = findProjectKnowledge(folder, projectKnowledgeRoots)
    const projectRoot = found?.projectRoot ?? normalizeProjectRootKey(folder)
    if (!projectRoot) continue
    const knowledgeBase = found ? knowledgeBaseOf(found.projectRoot, found.value) : null

    const key = projectRoot.toLowerCase()
    const existing = byKey.get(key)
    if (existing) {
      existing.workspaceCount += 1
      if (!existing.knowledgeBase && knowledgeBase) existing.knowledgeBase = knowledgeBase
      continue
    }

    byKey.set(key, {
      key,
      projectRoot,
      name: basename(projectRoot),
      knowledgeBase,
      workspaceCount: 1,
    })
  }

  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name))
}
