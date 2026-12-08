import { parseArtifactsRepositoryUrl, DEFAULT_CLOUDFLARE_PROJECT } from '../../shared/artifacts'
import { copy } from '../../shared/copy'

// What the person is asked before `artifacts.setup` changes anything: an
// agent wants to say where its pages are published, and that is the person's
// setting (Settings ▸ Artifacts), so nothing is turned on, made or saved until
// they confirm it in Studio. The question is put by the Studio, in its
// windows (artifacts-setup-consent-broker.ts) or natively by the desktop's
// shell when none is showing (artifacts-setup-consent-electron.ts), not by the
// agent: an agent cannot answer it, and a refusal, a dismissal or no answer
// in time all leave the setting as it was.
//
// The token an agent passes is never part of the question.

export type ArtifactsSetupRequest =
  | { provider: 'github-pages'; repositoryUrl: string }
  | {
      provider: 'cloudflare-pages'
      accountName: string | null
      projectName: string
      sourceRepositoryUrl: string | null
    }

export type ArtifactsSetupConsentQuestion = {
  message: string
  detail: string
  confirmLabel: string
  refuseLabel: string
}

/** Asks the person; true only when they confirmed. */
export type ArtifactsSetupConsent = (question: ArtifactsSetupConsentQuestion, signal: AbortSignal) => Promise<boolean>

/** How long the question waits for an answer before it is taken as no. */
export const ARTIFACTS_SETUP_CONSENT_TIMEOUT_MS = 5 * 60_000

export function artifactsSetupQuestion(
  request: ArtifactsSetupRequest,
  agentName: string | null,
): ArtifactsSetupConsentQuestion {
  const text = copy.main.artifacts.artifactsSetupConsent
  const who = agentName?.trim() ? agentName.trim().slice(0, 80) : null
  if (request.provider === 'github-pages') {
    const parsed = parseArtifactsRepositoryUrl(request.repositoryUrl)
    const where = parsed.ok
      ? text.repositoryOnHost(
          `${parsed.repository.owner}/${parsed.repository.name}`,
          parsed.repository.host || undefined,
        )
      : request.repositoryUrl
    return {
      message: text.publishArtifactsWithGitHubPages,
      detail: text.gitHubPagesDetail(who, where),
      confirmLabel: text.setUpGitHubPages,
      refuseLabel: text.dontAllow,
    }
  }
  const project = request.projectName || DEFAULT_CLOUDFLARE_PROJECT
  return {
    message: text.publishArtifactsWithCloudflarePages,
    detail: text.cloudflarePagesDetail(who, request.accountName, project, request.sourceRepositoryUrl),
    confirmLabel: text.setUpCloudflarePages,
    refuseLabel: text.dontAllow,
  }
}
