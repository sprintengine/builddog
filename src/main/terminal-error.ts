import { copy } from '../shared/copy'

export function getTerminalErrorMessage(error: unknown): string {
  if (error instanceof Error && /enoent/i.test(error.message)) {
    return process.platform === 'win32'
      ? copy.main.terminalError.wSLCouldNotBeStarted
      : copy.main.terminalError.agentCLIShellCouldNot
  }

  return error instanceof Error ? error.message : String(error)
}
