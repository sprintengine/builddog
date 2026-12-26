import React, { useEffect, useState } from 'react'

import { copy } from '../../../../shared/copy'
import { sourceUpdateCadenceLine, type SkillRepoTransport } from '../../../../shared/skills'
import { agentSkillsApi } from '../../studio/agentSkills'
import { gitApi } from '../../studio/git'
import { isImeKey } from '../../utils/imeKey'
import { logFailure, plainError, type PlainError } from '../../utils/plainError'
import { reportDone } from '../../utils/reportFailure'
import { confirmAction } from '../actions/confirmAction'
import { UnreadableRow } from '../actions/StateRows'
import { useAction } from '../actions/useAction'
import { useRead } from '../actions/useRead'
import { openLink } from '../setup/setupStep'
import { GhostButton, Input, LinkButton, OutlineButton, PrimaryButton } from '../ui'
import { SettingsRow } from './SettingsAtoms'

const words = copy.settings.settingsPanel

type TokenStatus = Awaited<ReturnType<typeof gitApi.getGitHubTokenStatus>>

const readTokenStatus = () => gitApi.getGitHubTokenStatus()

/** GitHub's own page for a new token, with the name and what BuildDog reads already filled in. */
const NEW_TOKEN_PAGE = 'https://github.com/settings/personal-access-tokens/new?name=BuildDog&contents=read'

/** BuildDog's own GitHub access token, behind the GitHub row of Settings ▸ Git and issues. */
export function GitHubTokenRow() {
  const read = useRead(readTokenStatus)
  const status = read.value ?? null
  const action = useAction()
  // Which transport the skills service reads repositories over, because the
  // cadence line below is a different sentence on each (git-transport ruling,
  // owner 2026-09-08). Null until the answer lands: guessing 'api' told a
  // machine with git that it checks once a day, which was simply false
  // (review, 2026-09-09) — the line waits for the fact instead.
  const [skillRepoTransport, setSkillRepoTransport] = useState<SkillRepoTransport | null>(null)
  const [draft, setDraft] = useState('')
  const [failure, setFailure] = useState<PlainError | null>(null)
  // True while the user is replacing an already-saved token; the write-only
  // input only renders when there is nothing saved or a replace is underway.
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    let cancelled = false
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

  const saving = action.busy('save')
  const save = () => {
    if (!draft.trim()) return
    setFailure(null)
    void action.run({
      key: 'save',
      failed: words.couldNotSaveTheGitHub,
      act: () => gitApi.setGitHubToken(draft.trim()),
      done: (next) => {
        read.set(next)
        setDraft('')
        setEditing(false)
        reportDone(next.login ? words.signedInToGitHubAs(next.login) : words.gitHubTokenSaved, words.buildDogCanNowRead)
      },
      // Beside the field that it is about, which keeps what was typed.
      onFailure: (error) => {
        const plain = plainError(error)
        logFailure(words.couldNotSaveTheGitHub, plain)
        setFailure(plain)
      },
    })
  }
  const clear = () =>
    void confirmAction({
      title: words.clearTheToken,
      body: words.clearTheTokenBody,
      confirmLabel: words.clear,
      pendingLabel: words.clearing,
      failed: words.couldNotClearTheGitHub,
      act: async () => {
        const next = await gitApi.clearGitHubToken()
        read.set(next)
        reportDone(
          words.gitHubTokenCleared,
          next.source === 'environment' ? words.savedTokenClearedGitHubImports : undefined,
        )
      },
    })

  // Write-only token entry: render the input only when nothing is saved or the
  // user is replacing; a saved token reads as meta text plus Replace/Clear.
  const inputVisible = status !== null && (editing || !status.configured)
  const cadenceLine = skillRepoTransport
    ? sourceUpdateCadenceLine(status?.configured === true, skillRepoTransport)
    : null

  if (read.error && !status)
    return <UnreadableRow label={words.accessToken} error={read.error} reading={read.reading} onRetry={read.retry} />

  return (
    <div className="space-y-2">
      <SettingsRow
        label={words.accessToken}
        // What the token is for, while there is none to say it; the sign-in on
        // the row above does not give BuildDog one. And, only when it is true,
        // that without secure storage the token does not outlive the session.
        help={
          <>
            {inputVisible ? words.tokenLetsBuildDog : null}
            {status && !status.encryptionAvailable ? ` ${words.secureStorageIsUnavailableSo}` : null}
          </>
        }
        htmlFor={inputVisible ? 'github-token-input' : undefined}
      >
        {inputVisible ? (
          <>
            <Input
              id="github-token-input"
              type="password"
              value={draft}
              aria-invalid={failure ? true : undefined}
              aria-describedby={failure ? 'github-token-failure' : undefined}
              onChange={(event) => {
                setDraft(event.target.value)
                setFailure(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !isImeKey(event)) save()
              }}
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
                  setFailure(null)
                }}
              >
                {words.cancel}
              </GhostButton>
            ) : null}
            <PrimaryButton size="md" onClick={save} busy={saving} disabled={saving || !draft.trim()}>
              {saving ? words.checkingTheToken : words.save}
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
            <OutlineButton size="md" onClick={clear} disabled={status?.source !== 'settings'}>
              {words.clear}
            </OutlineButton>
          </>
        )}
      </SettingsRow>

      {failure ? (
        <p
          id="github-token-failure"
          role="alert"
          title={failure.detail}
          className="text-body leading-5 text-[color:var(--tone-error)]"
        >
          {failure.text}
        </p>
      ) : null}
      {inputVisible ? (
        <div className="px-3">
          <LinkButton onClick={() => openLink(NEW_TOKEN_PAGE)}>{words.createAToken}</LinkButton>
        </div>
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
  if (status.source === 'settings') return status.login ? words.savedAs(status.login) : words.saved
  if (status.source === 'environment') return words.environment
  return words.notSet
}
