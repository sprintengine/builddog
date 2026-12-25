import React, { useEffect, useState } from 'react'

import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import { sourceUpdateCadenceLine, type SkillRepoTransport } from '../../../../shared/skills'
import { agentSkillsApi } from '../../studio/agentSkills'
import { gitApi } from '../../studio/git'
import { GhostButton, Input, OutlineButton, PrimaryButton } from '../ui'
import { SettingsRow } from './SettingsAtoms'

const words = copy.settings.settingsPanel

type TokenStatus = Awaited<ReturnType<typeof gitApi.getGitHubTokenStatus>>

/** BuildDog's own GitHub access token, behind the GitHub row of Settings ▸ Git and issues. */
export function GitHubTokenRow() {
  const [status, setStatus] = useState<TokenStatus | null>(null)
  // Which transport the skills service reads repositories over, because the
  // cadence line below is a different sentence on each (git-transport ruling,
  // owner 2026-09-08). Null until the answer lands: guessing 'api' told a
  // machine with git that it checks once a day, which was simply false
  // (review, 2026-09-09) — the line waits for the fact instead.
  const [skillRepoTransport, setSkillRepoTransport] = useState<SkillRepoTransport | null>(null)
  const [draft, setDraft] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  // True while the user is replacing an already-saved token; the write-only
  // input only renders when there is nothing saved or a replace is underway.
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    let cancelled = false
    void gitApi
      .getGitHubTokenStatus()
      .then((next) => {
        if (!cancelled) setStatus(next)
      })
      .catch(() => undefined)
    void agentSkillsApi
      .skillsListSources()
      .then((result) => {
        if (!cancelled && result.ok) setSkillRepoTransport(result.transport ?? 'api')
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const write = async (
    step: () => Promise<TokenStatus>,
    done: (next: TokenStatus) => string,
    failed: string,
  ): Promise<void> => {
    setPending(true)
    setMessage('')
    try {
      const next = await step()
      setStatus(next)
      setDraft('')
      setEditing(false)
      setMessage(done(next))
    } catch (error) {
      setMessage(errorMessage(error, failed))
    } finally {
      setPending(false)
    }
  }
  const save = () =>
    void write(
      () => gitApi.setGitHubToken(draft.trim()),
      () => words.savedBuildDogCanNowRead,
      words.couldNotSaveTheGitHub,
    )
  const clear = () =>
    void write(
      () => gitApi.clearGitHubToken(),
      (next) =>
        next.configured && next.source === 'environment'
          ? words.savedTokenClearedGitHubImports
          : words.gitHubTokenCleared,
      words.couldNotClearTheGitHub,
    )

  // Write-only token entry: render the input only when nothing is saved or the
  // user is replacing; a saved token reads as meta text plus Replace/Clear.
  const inputVisible = status !== null && (editing || !status.configured)
  const cadenceLine = skillRepoTransport
    ? sourceUpdateCadenceLine(status?.configured === true, skillRepoTransport)
    : null

  return (
    <div className="space-y-2">
      <SettingsRow
        label={words.accessToken}
        // No caption: the row above already names the provider and its
        // state, and what a GitHub token is needs no explaining. The
        // one line that survives is a consequence the screen cannot
        // show — that without secure storage the token does not
        // outlive the session — and it appears only when true.
        help={status && !status.encryptionAvailable ? words.secureStorageIsUnavailableSo : undefined}
        htmlFor={inputVisible ? 'github-token-input' : undefined}
      >
        {inputVisible ? (
          <>
            <Input
              id="github-token-input"
              type="password"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={words.fineGrainedGitHubToken}
              autoComplete="off"
              size="md"
              fullWidth={false}
              className="w-60 max-w-full font-mono"
            />
            {/* Cancel before Save, the order that every other dialog and editor in
                the app uses, so the confirming button stays put. */}
            {status?.configured ? (
              <GhostButton
                size="md"
                onClick={() => {
                  setEditing(false)
                  setDraft('')
                }}
              >
                {words.cancel}
              </GhostButton>
            ) : null}
            <PrimaryButton size="md" onClick={save} disabled={pending || !draft.trim()}>
              {words.save}
            </PrimaryButton>
          </>
        ) : (
          <>
            <span className="text-body font-medium text-[color:var(--text-default)]">
              {formatGitHubTokenStatus(status)}
            </span>
            <OutlineButton size="md" onClick={() => setEditing(true)} disabled={status === null}>
              {words.replace}
            </OutlineButton>
            <OutlineButton size="md" onClick={clear} disabled={pending || status?.source !== 'settings'}>
              {words.clear}
            </OutlineButton>
          </>
        )}
      </SettingsRow>

      {message ? (
        <p role="status" className="text-body leading-5 text-[color:var(--text-muted)]">
          {message}
        </p>
      ) : null}

      {/* The cadence, said where the token that decides it lives, and only when
          it is slower than hourly: on the API fallback, without a token, plugin
          sources are checked once a day. Over git the check is hourly whatever
          this field says (owner ruling, 2026-09-08) — a person who finds
          updates slow to appear should read why here, not guess. */}
      {cadenceLine ? <p className="text-meta leading-4 text-[color:var(--text-subtle)]">{cadenceLine}</p> : null}
    </div>
  )
}

function formatGitHubTokenStatus(status: TokenStatus | null): string {
  if (!status) return words.checking2
  if (status.source === 'settings') return words.saved
  if (status.source === 'environment') return words.environment
  return words.notSet
}
