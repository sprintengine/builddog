import type { DiagnosticLogInput } from '../../shared/electron-api'
import { writeDiagnosticLog } from '../../main/diagnostics-service'

/** One part's lines in the diagnostics log, under its title, each with the error behind it where there was one. */
export const log =
  (
    title: string,
    { level = 'info', source = 'workspace' }: Partial<Pick<DiagnosticLogInput, 'level' | 'source'>> = {},
  ) =>
  (message: string, error?: unknown): void => {
    const details = error instanceof Error ? (error.stack ?? error.message) : String(error)
    void writeDiagnosticLog({ level, source, title, message, ...(error === undefined ? {} : { details }) })
  }
