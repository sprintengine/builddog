import { useMemo, useRef } from 'react'

import type { CliInstallResult, CliUpdateCommand } from '../../../../shared/electron-api'
import { copy } from '../../../../shared/copy'
import { useAnsiPlainText } from '../../hooks/useAnsiPlainText'
import { CopyGlyphButton, InlineNotice, OutlineButton, Spinner } from '../ui'
import { FOCUS_RING_CLASS } from '../ui/tokens'
import { presentAgentFailure } from '../../../../../packages/conversation-timeline/src/agentFailure'
import { cliUpdateFailureSentence } from '../../../../shared/cli-update-failure'
import { createCliOutputLatestLineReader, type CliOutputLatestLineReader } from '../workspace/manager/cliUpdateProgress'

/** The row holds more than a toast: one line, up to this long. */
const STATUS_LINE_MAX_CHARS = 200

/**
 * The newest line a growing log has printed, read only from where it was last
 * read: a log that grows by a chunk is not parsed again from its start.
 */
function useLatestOutputLine(log: string): string {
  const reader = useRef<{ read: CliOutputLatestLineReader; length: number } | null>(null)
  return useMemo(() => {
    if (!reader.current || log.length < reader.current.length) {
      reader.current = { read: createCliOutputLatestLineReader(STATUS_LINE_MAX_CHARS), length: 0 }
    }
    const fresh = log.slice(reader.current.length)
    reader.current.length = log.length
    return fresh ? reader.current.read.push(fresh) : reader.current.read.latest()
  }, [log])
}

/** One CLI's Update on one machine, as Settings keeps it. */
export type CliUpdateRun = {
  running: boolean
  /** Everything the command printed: behind "Show details", never the headline. */
  log: string
  /** What main answered once it finished; null while it runs. */
  result: CliInstallResult | null
  /** The call itself failed (the connection, not the command). */
  error: string | null
}

export type CliUpdatePanelProps = {
  displayName: string
  /** The newest published version, when the CLI is behind it. */
  latestVersion: string | null
  /** What an Update runs here, or what to run by hand (`manual`). */
  updateCommand: CliUpdateCommand | null
  run: CliUpdateRun | undefined
  onUpdate: () => void
}

/**
 * A CLI's update, inside its Settings row: what will run (and how to run it
 * yourself), the one line it is printing now, and how it ended. A failure is
 * said once: a title, one sentence, Retry, and the log under "Show details".
 */
export function CliUpdatePanel({ displayName, latestVersion, updateCommand, run, onUpdate }: CliUpdatePanelProps) {
  const words = copy.settings.cliUpdatePanel
  const plainLog = useAnsiPlainText(run?.log ?? '')
  const latestLine = useLatestOutputLine(run?.log ?? '')
  const result = run?.result ?? null
  const manualCommand = result?.outcome === 'manual' ? (result.manualCommand ?? null) : null
  const command = manualCommand ?? updateCommand?.command ?? result?.command ?? null
  const manual = result?.outcome === 'manual' || updateCommand?.manual === true

  if (run?.running) {
    const status = latestLine || null
    return (
      <div className="mb-3 space-y-1" aria-live="polite">
        <div className="flex min-w-0 items-center gap-2 text-body text-[color:var(--text-default)]">
          <Spinner className="icon-sm shrink-0 text-[color:var(--text-muted)]" />
          <span>{words.updating(displayName)}</span>
        </div>
        <div
          className="truncate pl-6 font-mono text-meta text-[color:var(--text-muted)]"
          title={status ?? undefined}
          aria-label={words.progress(displayName)}
        >
          {status ?? words.starting}
        </div>
        <LogDetails label={words.updateOutput(displayName)} text={plainLog} />
      </div>
    )
  }

  const retry = (
    <OutlineButton size="xs" onClick={onUpdate}>
      {words.retry}
    </OutlineButton>
  )
  const runYourself = command ? <RunYourself command={command} label={words.copyCommand(displayName)} /> : null

  if (run?.error || (result && !result.ok)) {
    const outcome = result?.outcome
    if (outcome === 'manual') {
      return (
        <InlineNotice
          tone="warn"
          className="mb-3"
          title={words.runItYourselfTitle(displayName)}
          hint={result?.error ?? undefined}
        >
          {runYourself}
        </InlineNotice>
      )
    }
    const stillBehind = outcome === 'unchanged'
    return (
      <InlineNotice
        tone={stillBehind ? 'warn' : 'error'}
        className="mb-3"
        title={stillBehind ? words.stillOutOfDate(displayName) : words.didNotUpdate(displayName)}
        hint={failureSentence(displayName, run, plainLog)}
        {...(plainLog.trim() ? { detail: plainLog } : {})}
        action={retry}
      >
        {runYourself}
      </InlineNotice>
    )
  }

  if (result?.outcome === 'up_to_date') {
    return (
      <p role="status" className="mb-3 text-meta text-[color:var(--text-muted)]">
        {words.alreadyUpToDate(displayName, result.version)}
      </p>
    )
  }

  if (!latestVersion || !command) return null
  return (
    <div className="mb-3 space-y-1">
      <p className="text-meta text-[color:var(--text-muted)]">
        {manual ? words.cannotRunIt(displayName, latestVersion) : words.orRunItYourself}
      </p>
      {runYourself}
    </div>
  )
}

// One sentence for a failed update. What the command printed that says why
// it stopped comes first ("Homebrew stopped: …"), the whole output staying
// under Show details; then a failure of a kind the shared presenter words (a
// network it could not reach, a CLI that is not there); then a pointer at
// what it printed.
function failureSentence(displayName: string, run: CliUpdateRun | undefined, plainLog: string): string {
  const words = copy.settings.cliUpdatePanel
  if (run?.error) return run.error
  const result = run?.result
  if (result?.outcome !== 'unchanged') {
    const telling = cliUpdateFailureSentence(plainLog || result?.log || '', displayName)
    if (telling) return telling
  }
  const kind = result?.failure?.kind
  if (result?.failure && kind !== 'unknown' && kind !== 'cli_outdated')
    return presentAgentFailure({ failure: result.failure }, { agentName: displayName }).sentence
  if (result?.outcome === 'unchanged') return result.error ?? words.didNotFinish
  if (plainLog.trim() && exitedWithCode(result)) return words.commandStopped
  return result?.error ?? words.didNotFinish
}

/**
 * Whether the update command ran and exited with a code other than 0. A
 * Studio built before `exitCode` sends only the sentence, so for it the lead
 * of that sentence, up to the code, is taken from the catalogue entry that
 * words it.
 */
function exitedWithCode(result: CliInstallResult | null | undefined): boolean {
  if (!result) return false
  if (result.exitCode !== undefined) return true
  const [lead = ''] = copy.main.cliRuntimeInstall.updateCommandExitedWithCode('\u0000', '').split('\u0000')
  return Boolean(lead && result.error?.startsWith(lead))
}

function RunYourself({ command, label }: { command: string; label: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <code className="min-w-0 flex-1 truncate rounded-xs bg-[color:var(--bg-app)] px-2 py-1 font-mono text-meta text-[color:var(--text-default)]">
        {command}
      </code>
      <CopyGlyphButton text={command} label={label} size="xs" />
    </div>
  )
}

function LogDetails({ label, text }: { label: string; text: string }) {
  if (!text.trim()) return null
  return (
    <details className="pl-6">
      <summary
        className={`cursor-pointer select-none text-meta text-[color:var(--text-muted)] hover:text-[color:var(--text-default)] ${FOCUS_RING_CLASS}`}
      >
        {copy.ui.inlineNotice.showDetails}
      </summary>
      <pre
        aria-label={label}
        className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-[var(--radius-sm)] bg-[color:var(--bg-app)] px-2.5 py-1.5 font-mono text-meta leading-[1.5] text-[color:var(--text-muted)]"
      >
        {text}
      </pre>
    </details>
  )
}
