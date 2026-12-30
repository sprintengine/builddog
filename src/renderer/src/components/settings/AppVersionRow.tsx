import React from 'react'

import type { AppUpdateState } from '../../../../shared/electron-api'
import { formatRelativeMsAgo } from '../../utils/relativeTime'
import { useEnvironments } from '../../hooks/useEnvironments'
import { plainError } from '../../utils/plainError'
import BuildDogMark from '../brand/BuildDogMark'
import { GhostButton, OutlineButton, PrimaryButton, SettingRow, Skeleton } from '../ui'
import type { WindowManagedPolicy } from '../../studio/managedPolicy'
import { ManagedByLine } from './ManagedByLine'
import { copy } from '../../../../shared/copy'

// Settings ▸ General's version row: which BuildDog this is, and —
// when there is a newer one — that version, what it takes to get it, and how
// far along getting it is (owner ruling 2026-09-25):
//
//   up to date     BuildDog 0.6.0 · Stable · up to date        Check for updates
//   available      … · Stable · 0.7.0 available                    Download
//   downloading    … · Stable · downloading 0.7.0 · 42%  [progress bar]
//   downloaded     … · Stable · 0.7.0 ready to install      Restart to update
//   waiting        … · Stable · 2 agents are working. The update waits…   Update now
//   installing     … · Stable · installing 0.7.0…              Restarting… (busy)
//
// and the two ways it can go wrong: a download that failed says why and offers
// Download again, and a restart main refused goes back to "ready" with the
// reason on the line.
//
// It reads update-service's own state (`update:state-changed`), not a flow of
// its own, so it draws whichever way an update arrives: offered and downloaded
// when asked (the default), or downloaded on its own when "Download updates
// automatically" is on. The actions are the update IPC's own — `updateDownload`
// is the consent to download, `updateQuitAndInstall` the restart that hands
// over to the installer, `updateCheck` — handed in by the panel, so this row
// and the update toast press the same buttons.
//
// One action at a time, the one the current step needs: the update is a line
// (check → download → restart), so only the next step renders.

export type AppVersionRowAction = 'check' | 'download' | 'restart' | 'updateNow' | 'installing' | 'none'

/** The one action the row offers for this state. */
export function appVersionRowAction(state: AppUpdateState | null): AppVersionRowAction {
  if (state && !state.packaged) return 'none'
  // Restart was pressed while agents work: the install waits for them, and
  // the button is Update now.
  if (state?.status === 'waiting') return 'updateNow'
  // Restart was pressed: the button stays, busy, until the app hands over.
  if (state?.status === 'installing') return 'installing'
  if (state?.downloaded) return 'restart'
  if (state?.status === 'available') return 'download'
  // A download that failed still has an update to take: offer it again.
  if (state?.status === 'error' && state.updateVersion) return 'download'
  // A download in flight has nothing to press: the bar is the answer.
  if (state?.status === 'downloading') return 'none'
  return 'check'
}

/** The download's progress as a whole percent, or null when none is running. */
function appUpdateDownloadPercent(state: AppUpdateState | null): number | null {
  if (!state || state.downloaded || state.status !== 'downloading') return null
  return Math.max(0, Math.min(100, Math.round(state.progress?.percent ?? 0)))
}

function formatUpdateChannel(channel: AppUpdateState['channel'] | undefined): string {
  switch (channel) {
    case 'stable':
      return copy.settings.appVersionRow.stable
    case 'nightly':
      return copy.settings.appVersionRow.nightly
    case 'dev':
      return copy.settings.appVersionRow.development
    default:
      return copy.settings.appVersionRow.unknown
  }
}

// One clause after the channel on the version row: a state, never a sentence.
// Where an update exists the clause names its version, so the row says which
// release Download fetches and Restart installs.
export function formatUpdateStatus(state: AppUpdateState | null, now: number = Date.now()): string {
  const words = copy.settings.appVersionRow
  if (!state) return ''
  if (!state.packaged) return words.unpackagedBuild
  const next = state.updateVersion
  if (state.status === 'installing') return words.installingUpdate(next)
  if (state.status === 'waiting') return copy.appUpdate.waiting(state.agentWait?.agents ?? 1)
  // A refused restart comes back as `downloaded` with the reason.
  if (state.downloaded) return state.errorMessage ? plainError(state.errorMessage).text : words.readyToInstall(next)
  switch (state.status) {
    case 'checking':
      return words.statusChecking
    case 'available':
      return words.updateAvailable(next)
    case 'downloading': {
      const percent = appUpdateDownloadPercent(state) ?? 0
      return words.downloadingUpdate(next, percent)
    }
    case 'not_available':
      return words.statusUpToDate
    case 'error':
      return state.errorMessage ? plainError(state.errorMessage).text : words.checkFailed
    default:
      return state.lastCheckedAt
        ? words.checkedAgo(formatRelativeMsAgo(Date.parse(state.lastCheckedAt), now))
        : words.notCheckedYet
  }
}

export function AppVersionRow({
  state,
  pending,
  heldBy = null,
  onCheck,
  onDownload,
  onRestart,
  onOpenReleaseNotes,
}: {
  state: AppUpdateState | null
  /** An update request the row started has not answered yet. */
  pending: boolean
  /** The policy that turned updates off: the row then says so, and has nothing to press for an update. */
  heldBy?: WindowManagedPolicy | null
  onCheck: () => void
  onDownload: () => void
  onRestart: () => void
  onOpenReleaseNotes: () => void
}): React.JSX.Element {
  const words = copy.settings.appVersionRow
  const action = heldBy ? 'none' : appVersionRowAction(state)
  const percent = appUpdateDownloadPercent(state)
  const next = state?.updateVersion ?? null
  const failed = state?.status === 'error' || Boolean(state?.downloaded && state.errorMessage)
  const checking = state?.status === 'checking' || (pending && action === 'check')
  const restarting = pending || action === 'installing'
  return (
    // The first row of the page's card, so the app's version reads as one of its settings and not as a header of it.
    <div>
      <SettingRow
        label={
          <span className="flex items-center gap-2">
            <BuildDogMark className="icon-md shrink-0" />
            <span className="tabular-nums">
              {words.buildDog}
              {state?.version ?? ''}
            </span>
          </span>
        }
        help={
          heldBy ? (
            <ManagedByLine managed={heldBy}>
              {copy.main.updateService.updatesOffByPolicy(heldBy.organization)}
            </ManagedByLine>
          ) : state ? (
            <span
              role="status"
              className={`tabular-nums ${failed ? 'text-[color:var(--tone-error)]' : ''}`}
              title={state.errorMessage ?? undefined}
            >
              {formatUpdateChannel(state.channel)} · {checking ? words.statusChecking : formatUpdateStatus(state)}
            </span>
          ) : (
            <Skeleton className="mt-1 h-3 w-40 rounded-xs bg-[color:var(--bg-active)]" />
          )
        }
      >
        <GhostButton onClick={onOpenReleaseNotes}>{words.releaseNotes}</GhostButton>
        {action === 'updateNow' ? (
          // The first press is still pending while the install waits: this
          // one ends the wait.
          <PrimaryButton onClick={onRestart}>{copy.appUpdate.updateNow}</PrimaryButton>
        ) : action === 'restart' || action === 'installing' ? (
          <PrimaryButton onClick={onRestart} busy={restarting} disabled={restarting}>
            {restarting ? words.restarting : words.restartToUpdate}
          </PrimaryButton>
        ) : action === 'download' ? (
          <PrimaryButton
            onClick={onDownload}
            busy={pending}
            aria-label={next ? words.downloadBuildDog(next) : words.downloadTheUpdate}
          >
            {words.download}
          </PrimaryButton>
        ) : action === 'check' && state ? (
          <OutlineButton onClick={onCheck} busy={checking} disabled={checking}>
            {checking ? words.checking : failed ? copy.actions.tryAgain : words.checkForUpdates}
          </OutlineButton>
        ) : null}
      </SettingRow>
      {percent !== null ? (
        <div className="px-3 pb-3">
          <div
            role="progressbar"
            aria-label={next ? words.downloadingBuildDog(next) : words.downloadingTheUpdate}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1 overflow-hidden rounded-full bg-[color:var(--bg-active)]"
          >
            <div className="h-full rounded-full bg-[color:var(--accent-primary)]" style={{ width: `${percent}%` }} />
          </div>
        </div>
      ) : null}
    </div>
  )
}

/**
 * The same row in a browser tab, which has no app of its own to update: the
 * version of the server that it is open on, once that server has said it.
 */
export function ServerVersionRow(): React.JSX.Element | null {
  const own = useEnvironments().find(
    (entry) => entry.routes.some((route) => route.kind === 'local'), // chat-locality-allow: the version of the tab's own server
  )
  const version = own?.descriptor?.serverVersion
  if (!version) return null
  return <SettingRow label={copy.settings.appVersionRow.serverVersion}>{version}</SettingRow>
}
