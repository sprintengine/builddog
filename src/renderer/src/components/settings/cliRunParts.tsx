import { useMemo, useRef } from 'react'

import { copy } from '../../../../shared/copy'
import { CopyGlyphButton } from '../ui'
import { FOCUS_RING_CLASS } from '../ui/tokens'
import { createCliOutputLatestLineReader, type CliOutputLatestLineReader } from '../workspace/manager/cliUpdateProgress'

// What a CLI's running install (CliInstall.tsx) and its update
// (CliUpdatePanel.tsx) both draw: the newest line that the command printed, all
// of it behind a disclosure, and the command to run by hand.

/** The row holds more than a toast: one line, up to this long. */
const STATUS_LINE_MAX_CHARS = 200

/**
 * The newest line a growing log has printed, read only from where it was last
 * read: a log that grows by a chunk is not parsed again from its start.
 */
export function useLatestOutputLine(log: string): string {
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

/** A command that a person can run themselves, with its copy button. */
export function RunYourself({ command, label }: { command: string; label: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <code className="min-w-0 flex-1 truncate rounded-xs bg-[color:var(--bg-app)] px-2 py-1 font-mono text-meta text-[color:var(--text-default)]">
        {command}
      </code>
      <CopyGlyphButton text={command} label={label} size="xs" />
    </div>
  )
}

/** Everything that a command printed, folded until it is asked for. */
export function LogDetails({
  label,
  text,
  summary = copy.ui.inlineNotice.showDetails,
}: {
  label: string
  text: string
  summary?: string
}) {
  if (!text.trim()) return null
  return (
    <details>
      <summary
        className={`cursor-pointer select-none text-meta text-[color:var(--text-muted)] hover:text-[color:var(--text-default)] ${FOCUS_RING_CLASS}`}
      >
        {summary}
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
