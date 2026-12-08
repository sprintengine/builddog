// The one line that says why an install or update stopped, out of everything
// it printed: what a failed update's sentence quotes, so "it stopped" comes
// with the reason, and the whole output stays under Show details.
import { ansiPlainText } from './conversation/ansi'
import { copy } from './copy'

export const CLI_UPDATE_FAILURE_LINE_MAX_CHARS = 200

// What a line has to mention to be the reason rather than progress.
const TELLING = /\berror\b|\bfail(?:ed|ure|s)?\b|\bnot found\b/i

// A program's own label for an error line: the line is the reason whatever
// words follow, once the label is gone.
const ERROR_LABEL = /^(?:npm (?:ERR!|error)\s*|(?:fatal\s+)?error:\s*|==>\s*error:?\s*)/i

// What an error label also prefixes that is not the reason: npm's code and
// errno lines and where it kept its log.
const BOILERPLATE = /^(?:code|errno|syscall|path|dest)\b|complete log of this run|^A complete log/i

// Who printed it, by the program the banner (`$ brew upgrade …`) names.
// not-copy: these are product names in a lookup table; the one phrase in it comes from the catalogue.
const RUNNERS: Readonly<Record<string, string>> = {
  brew: 'Homebrew',
  npm: 'npm',
  pnpm: 'pnpm',
  bun: 'Bun',
  yarn: 'Yarn',
  volta: 'Volta',
  mise: 'mise',
  curl: copy.shared.cliUpdateFailure.theInstaller,
  sh: copy.shared.cliUpdateFailure.theInstaller,
  bash: copy.shared.cliUpdateFailure.theInstaller,
}

function runnerOf(log: string, displayName: string): string {
  const banner = /^\$ (\S+)/m.exec(log)
  if (!banner) return displayName
  const program = banner[1]!.split('/').pop() ?? ''
  return RUNNERS[program] ?? displayName
}

/**
 * The last line of the output that mentions an error, a failure or something
 * not found, without colour or its own "Error:" label, cut to a sentence's
 * length; null when no line does.
 */
export function tellingFailureLine(log: string): string | null {
  const lines = ansiPlainText(log)
    .split(/\r?\n|\r/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line && !line.startsWith('$ '))
  for (const line of [...lines].reverse()) {
    const labelled = ERROR_LABEL.test(line)
    const said = line.replace(ERROR_LABEL, '').trim()
    if (!said || BOILERPLATE.test(said)) continue
    if (!labelled && !TELLING.test(said)) continue
    return said.length > CLI_UPDATE_FAILURE_LINE_MAX_CHARS
      ? `${said.slice(0, CLI_UPDATE_FAILURE_LINE_MAX_CHARS - 1).trimEnd()}…`
      : said
  }
  return null
}

/**
 * One sentence for a failed install or update that says what went wrong:
 * "Homebrew stopped: there is already a Binary at '/opt/homebrew/bin/codex'."
 * Null when nothing in the output says, for the caller's own sentence.
 */
export function cliUpdateFailureSentence(log: string, displayName: string): string | null {
  const line = tellingFailureLine(log)
  if (!line) return null
  const sentence = `${runnerOf(log, displayName)} stopped: ${line}`
  return /[.!?…]$/.test(sentence) ? sentence : `${sentence}.`
}
