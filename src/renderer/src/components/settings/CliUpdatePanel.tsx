import type { CliInstallResult, CliUpdateCommand } from '../../../../shared/electron-api'
import { copy } from '../../../../shared/copy'
import { useAnsiPlainText } from '../../hooks/useAnsiPlainText'
import { InlineNotice, OutlineButton, Spinner } from '../ui'
import { presentAgentFailure } from '../../../../../packages/conversation-timeline/src/agentFailure'
import { cliUpdateFailureSentence } from '../../../../shared/cli-update-failure'
import { LogDetails, RunYourself, useLatestOutputLine } from './cliRunParts'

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
        <div className="pl-6">
          <LogDetails label={words.updateOutput(displayName)} text={plainLog} />
        </div>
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
  if (plainLog.trim() && result?.exitCode !== undefined) return words.commandStopped
  return result?.error ?? words.didNotFinish
}
