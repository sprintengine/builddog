import {
  STUDIO_GIT_CAPABILITY,
  STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY,
  type StudioCapability,
  type StudioMethod,
  type StudioMethodParams,
  type StudioMethodResult,
  type StudioSignInDone,
  type StudioSignInStarted,
  type VersionControlForgeId,
  type VersionControlInstallResult,
  type VersionControlRepositoryPage,
} from '../../../../packages/studio-protocol/src/public'
import { windowStudioClient } from './windowStudioClient'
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

function commandId(): string {
  const crypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  return crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

async function call<M extends StudioMethod>(
  method: M,
  params: StudioMethodParams<M>,
  capability: StudioCapability,
): Promise<StudioMethodResult<M>> {
  const client = await windowStudioClient()
  if (!client.supports(capability)) throw new Error(copy.studio.git.thisCopyOfBuildDogDoes)
  return client.request(method, params)
}

export function installForgeTool(providerId: VersionControlForgeId): Promise<VersionControlInstallResult> {
  return call('versionControl.install', { commandId: commandId(), providerId }, STUDIO_GIT_CAPABILITY)
}

export function listForgeRepositories(
  providerId: VersionControlForgeId,
  page: number,
): Promise<VersionControlRepositoryPage> {
  return call('versionControl.listRepositories', { providerId, page }, STUDIO_GIT_CAPABILITY)
}

/**
 * Start a forge tool's browser sign-in. `server` is a Gitea or Forgejo
 * server's host, for `tea`; without one it signs in to Codeberg.
 */
export function startForgeSignIn(providerId: VersionControlForgeId, server?: string): Promise<StudioSignInStarted> {
  const name = FORGE_SIGN_IN[providerId]
  return call(
    'providers.signInStart',
    { commandId: commandId(), providerId: server ? `${name}:${server}` : name },
    STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY,
  )
}

/** Start an agent CLI's browser sign-in on this desktop, by the CLI's id (`claude-code`, `codex`). */
export function startAgentSignIn(cli: string): Promise<StudioSignInStarted> {
  return call(
    'providers.signInStart',
    { commandId: commandId(), providerId: cli },
    STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY,
  )
}

/** Send back the code that the browser showed, to a sign-in that asked for one. */
export async function pasteSignInCode(id: string, code: string): Promise<boolean> {
  const answer = await call(
    'providers.signInPaste',
    { commandId: commandId(), id, code },
    STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY,
  )
  return answer.ok
}

/** Answered when the sign-in ends, however long the person takes. */
export function waitForForgeSignIn(id: string): Promise<StudioSignInDone> {
  return call('providers.signInWait', { commandId: commandId(), id }, STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY)
}

export async function cancelForgeSignIn(id: string): Promise<void> {
  await call('providers.signInCancel', { commandId: commandId(), id }, STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY)
}
