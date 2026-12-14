/**
 * Pure helpers for the Import from Git step: resolving what was typed or
 * picked into a clone source, filtering the GitHub repository list, saying a
 * clone's progress in words, and where a browsed-to folder puts the clone.
 * Kept beside folderCreation.ts and unit-tested the same way.
 */
import type { CloneProgress } from '../../../../../shared/electron-api'
import { providerLabel, validateCloneUrl, type GitHostProvider } from '../../../../../shared/git-clone-url'
import { basename, parentPath } from '../../../utils/paths'
import { copy } from '../../../../../shared/copy'

export type CloneSource = {
  url: string
  repoName: string
  provider: GitHostProvider
  /** The provider as a word: `GitLab`, or the host itself for a plain Git server. */
  providerName: string
  /** Where it lives, as a person reads it: `gitlab.acme.dev/platform/api`. */
  location: string
  /** The branch the pasted page or command named, or null. */
  branch: string | null
  insecure: boolean
}

export type CloneSourceResolution = { source: CloneSource; error: null } | { source: null; error: string | null }

/**
 * The clone source a draft names. A picked GitHub repository fills the draft
 * with its clone URL, so there is one source of truth either way. A blank
 * draft is "nothing chosen yet" (error: null); a non-blank draft that does not
 * parse carries the validation error for inline display.
 */
export function resolveCloneSource(urlDraft: string): CloneSourceResolution {
  if (!urlDraft.trim()) return { source: null, error: null }
  const validated = validateCloneUrl(urlDraft)
  if (!validated.ok) return { source: null, error: validated.error }
  return {
    source: {
      url: validated.url,
      repoName: validated.repoName,
      provider: validated.provider,
      providerName: providerLabel(validated.provider),
      location: `${validated.host}/${validated.path}`,
      branch: validated.branch,
      insecure: validated.insecure,
    },
    error: null,
  }
}

const STAGE_WORDS: Record<CloneProgress['stage'], string> = {
  connecting: copy.workspace.newWorkspace.githubClone.connecting,
  counting: copy.workspace.newWorkspace.githubClone.countingObjects,
  receiving: copy.workspace.newWorkspace.githubClone.receivingObjects,
  resolving: copy.workspace.newWorkspace.githubClone.resolvingDeltas,
  checkout: copy.workspace.newWorkspace.githubClone.checkingOutFiles,
}

/**
 * A clone's stage and speed as one line: `Receiving objects · 12.30 MiB | 5.00 MiB/s`.
 * It sits beside a bar that shows how far the whole clone is
 * (`cloneProgressShare`), so git's own percent for the stage is left out:
 * next to the bar it would read as a second, different answer.
 */
export function describeCloneProgress(progress: Pick<CloneProgress, 'stage' | 'detail'> | null): string {
  if (!progress) return copy.workspace.newWorkspace.githubClone.starting
  return [STAGE_WORDS[progress.stage], progress.detail].filter(Boolean).join(' · ')
}

/**
 * Where each stage sits on the whole clone's bar, as [start, end] in percent.
 * Git counts each stage from 0 to 100 again, so a bar that showed git's own
 * percent would fill and empty three times. Receiving objects is nearly all
 * of the wait on any real repository, so it gets most of the bar.
 */
const STAGE_SPAN: Record<CloneProgress['stage'], [number, number]> = {
  connecting: [0, 0],
  counting: [0, 3],
  receiving: [3, 88],
  resolving: [88, 97],
  checkout: [97, 100],
}

/** How far the whole clone is, 0 to 100, or null while there is nothing to measure yet. */
export function cloneProgressShare(progress: Pick<CloneProgress, 'stage' | 'percent'> | null): number | null {
  if (!progress || progress.stage === 'connecting') return null
  const [start, end] = STAGE_SPAN[progress.stage]
  return Math.round(start + ((end - start) * (progress.percent ?? 0)) / 100)
}

/**
 * Where a folder picked with Change… puts the clone. Picking a folder that
 * already carries the clone's name means "clone into this one", not "clone
 * into a folder of that name inside it" — the `repo/repo` nobody wants.
 */
export function cloneParentFor(picked: string, folderName: string): string {
  return basename(picked) === folderName ? parentPath(picked) : picked
}
