/**
 * The line a terminal ends on when its process has gone. Red is for a process
 * that failed; one that ended as asked (code 0) is said quietly.
 */
export function terminalExitLine(code: unknown, words: string): string {
  return `\r\n\x1b[${code === 0 ? '2' : '31'}m${words}\x1b[0m\r\n`
}
