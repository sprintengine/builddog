/**
 * Cuts text that arrives in pieces into lines: feed it each piece, and `onLine`
 * hears each whole line, without its newline. Answers how many characters of an
 * unfinished line it holds, for a caller that bounds one.
 */
export function createLineSplitter(onLine: (line: string) => void): (text: string) => number {
  let held = ''
  return (text) => {
    // Only the new text is searched: a frame of megabytes arrives in many pieces.
    let newline = text.indexOf('\n')
    if (newline === -1) return (held += text).length
    let from = 0
    while (newline !== -1) {
      const line = held + text.slice(from, newline)
      held = ''
      from = newline + 1
      onLine(line)
      newline = text.indexOf('\n', from)
    }
    return (held = text.slice(from)).length
  }
}
