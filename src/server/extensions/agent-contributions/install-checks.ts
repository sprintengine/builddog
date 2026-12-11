import { agentContextFileIssues, skillFolderIssues } from '../../../../packages/extension-sdk/src/skill-folders'
import type { ExtensionManifest } from '../../../shared/modules/third-party-manifest'

type Issue = { path: string; message: string }

/**
 * What an extension hands agents, checked at install the way the projection
 * will use it, so an author hears about a skill folder with no SKILL.md before
 * anything is copied, and about an agent context file that is missing or too
 * large. The checks are the SDK's (skill-folders.ts), which
 * `builddog-extension validate` runs too.
 */
export async function agentContributionIssues(
  extension: Pick<ExtensionManifest, 'contributes'>,
  folder: string,
): Promise<Issue[]> {
  return [...skillFolderIssues(extension, folder), ...agentContextFileIssues(extension, folder)]
}
