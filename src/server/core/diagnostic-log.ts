import type { DiagnosticLogInput } from '../../shared/electron-api'
import { writeDiagnosticLog } from '../../main/diagnostics-service'

type Options = Partial<Pick<DiagnosticLogInput, 'level' | 'source'>>

/** One part's lines in the diagnostics log, under its title. */
export const logUnder =
  (title: string, { level = 'info', source = 'workspace' }: Options = {}) =>
  (message: string): void => {
    void writeDiagnosticLog({ level, source, title, message })
  }

/** One part's warnings in the diagnostics log, each with the error behind it, where there was one. */
export const warnUnder =
  (title: string) =>
  (message: string, error?: unknown): void => {
    const details = error instanceof Error ? (error.stack ?? error.message) : String(error)
    void writeDiagnosticLog({
      level: 'warning',
      source: 'workspace',
      title,
      message,
      ...(error === undefined ? {} : { details }),
    })
  }
