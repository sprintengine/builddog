import {
  STUDIO_GIT_CAPABILITY,
  STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY,
  type StudioSignInDone,
  type StudioSignInStarted,
  type VersionControlForgeId,
  type VersionControlInstallResult,
  type VersionControlRepositoryPage,
} from '../../../../packages/studio-protocol/src/public'
import { windowStudioAsk } from './windowStudioAsk'
import { copy } from '../../../shared/copy'

// First-run setup's way to a forge's own tool on this desktop, over the
// window's own connection: install it (`versionControl.install`), sign in to
// it through the browser (`providers.signIn*`, the same login that a machine
// without a terminal runs), and list what that sign-in reaches
// (`versionControl.listRepositories`). Cloning is the clone dialog's own
// `github.clone` (`studio/git.ts`). The agents step signs an agent's CLI in
// through the same browser sign-in (`startAgentSignIn`).

/** The sign-in that a forge's tool runs, as the server's sign-in table names it. */
export const FORGE_SIGN_IN: Record<VersionControlForgeId, string> = { gh: 'github', glab: 'gitlab', tea: 'gitea' }

const git = windowStudioAsk(STUDIO_GIT_CAPABILITY, copy.studio.git.thisCopyOfBuildDogDoes)
const signIn = windowStudioAsk(STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY, copy.studio.git.thisCopyOfBuildDogDoes)

export function installForgeTool(providerId: VersionControlForgeId): Promise<VersionControlInstallResult> {
  return git.act('versionControl.install', { providerId })
}

export function listForgeRepositories(
  providerId: VersionControlForgeId,
  page: number,
): Promise<VersionControlRepositoryPage> {
  return git.call('versionControl.listRepositories', { providerId, page })
}

/**
 * Start a forge tool's browser sign-in. `server` is a Gitea or Forgejo
 * server's host, for `tea`; without one it signs in to Codeberg.
 */
export function startForgeSignIn(providerId: VersionControlForgeId, server?: string): Promise<StudioSignInStarted> {
  const name = FORGE_SIGN_IN[providerId]
  return signIn.act('providers.signInStart', { providerId: server ? `${name}:${server}` : name })
}

/** Start an agent CLI's browser sign-in on this desktop, by the CLI's id (`claude-code`, `codex`). */
export function startAgentSignIn(cli: string): Promise<StudioSignInStarted> {
  return signIn.act('providers.signInStart', { providerId: cli })
}

/** Send back the code that the browser showed, to a sign-in that asked for one. */
export async function pasteSignInCode(id: string, code: string): Promise<boolean> {
  const answer = await signIn.act('providers.signInPaste', { id, code })
  return answer.ok
}

/** Answered when the sign-in ends, however long the person takes. */
export function waitForForgeSignIn(id: string): Promise<StudioSignInDone> {
  return signIn.act('providers.signInWait', { id })
}

export async function cancelForgeSignIn(id: string): Promise<void> {
  await signIn.act('providers.signInCancel', { id })
}
