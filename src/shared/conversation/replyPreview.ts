// Where escaped markdown characters wait out the stripping: the private-use
// block, which no reply's text is written in.
const ESCAPED_BASE = 0xe000

/**
 * A reply's markdown as one line of prose, for the row under an agent's name.
 * The runtime hands over the reply's first characters as written, and in a
 * single truncated line the syntax is all noise: a `#` before the first word,
 * `**` around the second, a link's URL longer than its text. What is left is
 * what the reader would have read. The source is cut mid-reply, so a marker
 * whose partner fell past the cut goes too.
 */
export function replyPreviewText(markdown: string): string {
  // An escaped marker is a character the writer meant literally; it is set
  // aside before the markers are read and put back as itself at the end.
  const escaped = markdown.replace(/\\([\\`*_{}[\]()#+\-.!|~>])/gu, (_, char: string) =>
    String.fromCharCode(ESCAPED_BASE + char.charCodeAt(0)),
  )
  const lines: string[] = []
  for (const raw of escaped.split(/\r?\n/u)) {
    let line = raw.trim()
    // A fence line, a rule or a table's alignment row says nothing on its own.
    if (/^(?:`{3,}|~{3,})/u.test(line) || /^(?:[-*_]\s*){3,}$/u.test(line) || /^\|?[\s:|-]+\|[\s:|-]*$/u.test(line))
      continue
    line = line
      .replace(/^(?:>\s?)+/u, '')
      .replace(/^#{1,6}\s+/u, '')
      .replace(/^(?:[-*+]|\d+[.)])\s+/u, '')
      .replace(/^\[[ xX]\]\s+/u, '')
      .replace(/^\|\s*|\s*\|$/gu, '')
      .replace(/\s+\|\s+/gu, ' · ')
    if (line) lines.push(line)
  }
  return lines
    .join(' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)?/gu, '$1')
    .replace(/\[([^\]]+)\](?:\([^)]*\)?|\[[^\]]*\])/gu, '$1')
    .replace(/<((?:https?|mailto):[^>\s]+)>/gu, '$1')
    .replace(/`+/gu, '')
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/gu, '$2')
    .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?!\w)/gu, '$1$2')
    .replace(/(^|\W)_(?=\S)([^_]*?\S)_(?!\w)/gu, '$1$2')
    .replace(/\*\*|__|~~/gu, '')
    .replace(/[\uE000-\uE07F]/gu, (char) => String.fromCharCode(char.charCodeAt(0) - ESCAPED_BASE))
    .replace(/\s+/gu, ' ')
    .trim()
}
