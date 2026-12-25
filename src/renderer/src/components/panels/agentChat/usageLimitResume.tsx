// The composer tray's row for a chat a usage limit stopped: which limit, when
// it resets, and Resume at reset, which has Studio send the chat a short "carry
// on" once it has. With the resume scheduled the row says when it goes out,
// and Cancel takes it back. A resume the chat refused says why, with Retry.
// A chat that was working when the app last stopped or crashed gets the same
// row for the minute before it is sent on: that the app restarted, when it
// carries on, and Cancel.
// The chat's server keeps the resumes and sends them; the row draws what it
// says of the chat (`usageLimits` frames, `conversation.usageLimits`), and
// each button asks it.

import { memo, type JSX } from 'react'

import { useRelativeNow } from '../../../hooks/useRelativeNow'
import type { UsageLimitResumeNotice } from '../../../../../shared/usage-limit-resume'
import { formatUsageResetIn, usageProviderLabel, type UsageLimitProvider } from '../../../../../shared/usage-limits'
import { GhostButton, LinkButton } from '../../ui'
import { ComposerTrayRow } from './composerTray'
import { formatTimeOfDay } from '../../../utils/clockFormat'
import { copy } from '../../../../../shared/copy'

const words = copy.panels.agentChat.usageLimitResume
const DAY_MS = 24 * 60 * 60 * 1000

/** "23:40" today, "Fri 23:40" within the week, "12 Oct, 23:40" beyond it. */
export function formatResumeClock(at: number, now: number): string {
  const date = new Date(at)
  const time = formatTimeOfDay(date)
  if (date.toDateString() === new Date(now).toDateString()) return time
  if (at - now < 6 * DAY_MS) return `${date.toLocaleDateString([], { weekday: 'short' })} ${time}`
  return `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`
}

/** The notice in words: "Claude's session limit is used up. It resets at 23:40 (in 2h 13m)." */
export function usageLimitResumeWords(
  notice: Pick<UsageLimitResumeNotice, 'limit' | 'resumeAt' | 'resetsAt'> & { provider: UsageLimitProvider },
  now: number,
): string {
  const limit =
    notice.limit === 'session' ? words.sessionLimit : notice.limit === 'weekly' ? words.weeklyLimit : words.usageLimit
  const head = words.limitUsedUp(usageProviderLabel(notice.provider), limit)
  if (notice.resumeAt !== null)
    return words.resumesAt(head, formatResumeClock(notice.resumeAt, now), formatUsageResetIn(notice.resumeAt, now))
  if (notice.resetsAt !== null)
    return words.resetsAt(head, formatResumeClock(notice.resetsAt, now), formatUsageResetIn(notice.resetsAt, now))
  return words.noResetTime(head)
}

/** A refused resume in words: "Couldn't resume: the chat has no folder on this machine." */
function usageLimitResumeFailureWords(failure: string): string {
  const reason = failure.trim().replace(/\.$/u, '')
  return words.couldNotResume(reason ? reason.charAt(0).toLowerCase() + reason.slice(1) : words.chatCouldNotResume)
}

/**
 * The row itself, for a notice kept anywhere: this computer's, or a paired
 * machine's for a chat that runs there, which sends the resume. `onAct`
 * absent draws the words without the buttons (a pairing that may only
 * follow).
 */
export function UsageLimitNoticeRow({
  notice,
  autoResume,
  onAct,
}: {
  notice: Omit<UsageLimitResumeNotice, 'workspaceId' | 'agentId'> | null
  autoResume: boolean
  /** Schedule the resume (`always`: for every chat a limit stops), cancel, dismiss or retry it. */
  onAct?: (action: 'schedule' | 'cancel' | 'dismiss' | 'retry', always?: boolean) => void
}): JSX.Element | null {
  // A minute's resolution: the words count down in minutes.
  const now = useRelativeNow(30_000, notice !== null)
  if (!notice) return null
  const act = onAct
  // The resume went out and the chat refused it: said here, where the person
  // looks, until they send it again or put it away.
  if (notice.failure !== undefined) {
    return (
      <ComposerTrayRow
        tone="warn"
        actions={
          act ? (
            <>
              <GhostButton size="xs" onClick={() => act('retry')}>
                {words.retry}
              </GhostButton>
              <GhostButton size="xs" onClick={() => act('dismiss')}>
                {words.dismiss}
              </GhostButton>
            </>
          ) : null
        }
      >
        {usageLimitResumeFailureWords(notice.failure)}
      </ComposerTrayRow>
    )
  }
  let text: string
  if (notice.reason === 'restart') {
    if (notice.resumeAt === null) return null
    text = words.restartCarriesOnAt(formatResumeClock(notice.resumeAt, now), formatUsageResetIn(notice.resumeAt, now))
  } else {
    if (notice.provider === null) return null
    // Nothing scheduled and the limit has reset: the notice is no longer true.
    if (notice.resumeAt === null && notice.resetsAt !== null && notice.resetsAt <= now) return null
    text = usageLimitResumeWords({ ...notice, provider: notice.provider }, now)
  }

  if (notice.resumeAt !== null) {
    return (
      <ComposerTrayRow
        tone="neutral"
        actions={
          act ? (
            <GhostButton size="xs" onClick={() => act('cancel')}>
              {words.cancel}
            </GhostButton>
          ) : null
        }
      >
        {text}
      </ComposerTrayRow>
    )
  }

  const canSchedule = notice.resetsAt !== null
  return (
    <ComposerTrayRow
      tone="warn"
      summary={text}
      actions={
        act ? (
          <>
            {canSchedule ? (
              <GhostButton size="xs" onClick={() => act('schedule')}>
                {words.resumeAtReset}
              </GhostButton>
            ) : null}
            <GhostButton size="xs" onClick={() => act('dismiss')}>
              {words.dismiss}
            </GhostButton>
          </>
        ) : null
      }
    >
      {text}
      {act && canSchedule && !autoResume ? (
        <>
          {' '}
          <LinkButton onClick={() => act('schedule', true)}>{words.alwaysResumeAtReset}</LinkButton>
        </>
      ) : null}
    </ComposerTrayRow>
  )
}

// Memoised: the chat body commits on every streamed token, and this row
// changes only when the chat's server says so, in a `usageLimits` frame.
export const HostUsageLimitNoticeRow = memo(UsageLimitNoticeRow)
