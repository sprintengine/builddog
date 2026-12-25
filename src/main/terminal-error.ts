import { copy } from '../shared/copy'
import { errorMessage } from '../shared/errors'

export function getTerminalErrorMessage(error: unknown): string {
  if (error instanceof Error && /enoent/i.test(error.message)) {
    return process.platform === 'win32'
      ? copy.main.terminalError.wSLCouldNotBeStarted
      : copy.main.terminalError.agentCLIShellCouldNot
  }

  return errorMessage(error)
}
