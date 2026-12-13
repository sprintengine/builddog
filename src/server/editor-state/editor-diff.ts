import type { ConversationCheckpointDiff } from '../../../packages/conversation-protocol/src/public'
import type { StudioEditorDiff } from '../../../packages/studio-protocol/src/public'
import { diffBranchSelection } from '../../main/branch-steps'
import { readBranchFacts } from '../../main/git-branch-span'
import { gitUntrackedPatchArgs, PATCH_PINS } from '../../main/git-patch'
import { runGitCommand, toPathspec } from '../../main/git-utils'

// The diff that a chat's editor shows, read from git on the chat's machine
// for a client that does not hold the checkout (the phone): the files it
// holds, with their line counts, and one file's patch at a time. Read at the
// moment it is asked, so it is the checkout as it stands now.

/** The longest patch one answer carries; past it, the file is listed and its patch left out. */
const MAX_PATCH_CHARS = 1_000_000

export type EditorDiffRead = { diff: ConversationCheckpointDiff; patch?: string }

/** The diff's files, and the patch of `path` when it is one of them; null when `path` is not. */
export async function readEditorDiff(shown: StudioEditorDiff, path?: string): Promise<EditorDiffRead | null> {
  const step = shown.step ?? { kind: 'uncommitted' as const }
  const read = await diffBranchSelection(shown.repoRoot, step)
  const kept = new Set(shown.paths ?? shown.files)
  const files = read.files
    .filter((file) => kept.has(file.path))
    .map((file) => ({
      path: file.path,
      status:
        file.status === 'new'
          ? ('added' as const)
          : file.status === 'deleted'
            ? ('deleted' as const)
            : ('modified' as const),
      addedLines: file.additions,
      removedLines: file.deletions,
      binary: false,
    }))
  const diff: ConversationCheckpointDiff = { files, submodulesExcluded: true }
  if (path === undefined) return { diff }
  const file = files.find((candidate) => candidate.path === path)
  if (!file) return null
  const patch = await filePatch(shown.repoRoot, step, path, file.status === 'added')
  return patch.length > MAX_PATCH_CHARS ? { diff } : { diff, patch }
}

async function filePatch(
  repoRoot: string,
  step: NonNullable<StudioEditorDiff['step']>,
  path: string,
  added: boolean,
): Promise<string> {
  if (step.kind === 'commit') {
    const shown = await runGitCommand(repoRoot, [
      'show',
      '--format=',
      ...PATCH_PINS,
      '-m',
      '--first-parent',
      step.hash,
      '--',
      toPathspec(path),
    ])
    return shown.ok ? shown.stdout : ''
  }
  // The working tree against HEAD, or against the branch's base for the whole branch.
  const facts = await readBranchFacts(repoRoot)
  const from = step.kind === 'span' || facts?.hasHead === false ? (facts?.diffFrom ?? 'HEAD') : 'HEAD'
  const tracked = await runGitCommand(repoRoot, ['diff', ...PATCH_PINS, from, '--', toPathspec(path)])
  if (tracked.ok && tracked.stdout.trim()) return tracked.stdout
  // A file git does not track yet: a creation diff against nothing, which exits 1 by design.
  if (added) return (await runGitCommand(repoRoot, gitUntrackedPatchArgs(path))).stdout
  return ''
}
