// A small lexer for the design-system gates: it says which offsets of a
// TypeScript source are code, and which are a comment, a string or a regex body.

export const KIND_CODE = 0
export const KIND_COMMENT = 1
export const KIND_STRING = 2
export const KIND_REGEX = 3

// Words after which a `/` opens a regex literal rather than dividing.
const REGEX_AFTER_KEYWORD = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'case',
  'do',
  'else',
  'yield',
  'await',
  'throw',
])

const IDENT_CHAR = /[\w$]/

// End offset (exclusive, flags included) of a regex literal opening at
// `start`, or -1 when it does not close on the same line. A regex literal
// cannot span a newline, so bailing there bounds the damage of a `/` the
// heuristic below reads wrong to a single line.
function regexLiteralEnd(source, start) {
  let i = start + 1
  let inClass = false
  while (i < source.length) {
    const ch = source[i]
    if (ch === '\n') return -1
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '[') inClass = true
    else if (ch === ']') inClass = false
    else if (ch === '/' && !inClass) {
      i += 1
      while (i < source.length && /[dgimsuvy]/.test(source[i])) i += 1
      return i
    }
    i += 1
  }
  return -1
}

// Classify every offset as code, comment, string body, or regex body. Template
// interpolations (`${…}`) are code, so a class context built from a template
// literal still sees the identifiers spliced into it.
//
// Regex literals are their own kind because their bodies read as markup: the
// pattern `/<button[^>]*type="button"[^>]*>Logic<\/button>/` is a string
// describing a button, not a button, and reading it as an opening tag invented
// a `focus-ring-missing` finding on it (audit 2026-09-02). A production file
// carrying such a pattern would ship a red lint for markup it does not render.
// Regex bodies are tracked only at the top level of the file; a regex written
// inside a `${…}` interpolation is rare enough to leave to the template walker.
//
// `opaqueTemplates` reads a template literal as one string, `${…}` included:
// for a scan of JSX tags, where an interpolation's braces balance each other
// and no opening tag is ever written inside one.
export function classifySource(source, { opaqueTemplates = false } = {}) {
  const kinds = new Uint8Array(source.length)
  let i = 0
  // Last significant (non-whitespace) code character, the one before it, and
  // the identifier that ended at it — enough to tell a regex literal from a
  // division without a real parser.
  let prev = ''
  let prevPrev = ''
  let prevWord = ''
  const settle = (ch, word = '') => {
    prevPrev = prev
    prev = ch
    prevWord = word
  }
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (ch === '/' && next === '/') {
      const end = source.indexOf('\n', i)
      const stop = end === -1 ? source.length : end
      kinds.fill(KIND_COMMENT, i, stop)
      i = stop
      continue
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      const stop = end === -1 ? source.length : end + 2
      kinds.fill(KIND_COMMENT, i, stop)
      i = stop
      continue
    }
    if (ch === "'" || ch === '"') {
      const start = i
      i += 1
      while (i < source.length) {
        if (source[i] === '\\') {
          i += 2
          continue
        }
        if (source[i] === ch || source[i] === '\n') break
        i += 1
      }
      const stop = Math.min(source.length, i + 1)
      kinds.fill(KIND_STRING, start + 1, Math.max(start + 1, stop - 1))
      i = stop
      settle(ch)
      continue
    }
    if (ch === '`') {
      i = scanTemplate(source, i, kinds, opaqueTemplates)
      settle('`')
      continue
    }
    if (ch === '/') {
      let opensRegex
      if (prev === '') opensRegex = true
      else if (IDENT_CHAR.test(prev)) opensRegex = REGEX_AFTER_KEYWORD.has(prevWord)
      else if (prev === ')' || prev === ']' || prev === '}') opensRegex = false
      else if (prev === '"' || prev === "'" || prev === '`' || prev === '/') opensRegex = false
      // `=>` opens one; a bare `>` closes a JSX tag, after which a `/` is text.
      else if (prev === '>') opensRegex = prevPrev === '='
      // `</` is a JSX closing tag, never a regex.
      else if (prev === '<') opensRegex = false
      else opensRegex = true
      const end = opensRegex ? regexLiteralEnd(source, i) : -1
      if (end > 0) {
        kinds.fill(KIND_REGEX, i, end)
        i = end
        settle('/')
        continue
      }
      settle('/')
      i += 1
      continue
    }
    if (IDENT_CHAR.test(ch)) {
      const start = i
      while (i < source.length && IDENT_CHAR.test(source[i])) i += 1
      const word = source.slice(start, i)
      settle(word[word.length - 1], word)
      continue
    }
    if (!/\s/.test(ch)) settle(ch)
    i += 1
  }
  return kinds
}

// Walk a template literal from its opening backtick, marking the literal
// segments as string and leaving `${…}` interpolations as code.
function scanTemplate(source, openIndex, kinds, opaque = false) {
  let i = openIndex + 1
  let segmentStart = i
  while (i < source.length) {
    const ch = source[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '`') {
      kinds.fill(KIND_STRING, segmentStart, i)
      return i + 1
    }
    if (!opaque && ch === '$' && source[i + 1] === '{') {
      kinds.fill(KIND_STRING, segmentStart, i)
      i += 2
      let depth = 1
      while (i < source.length && depth > 0) {
        const inner = source[i]
        if (inner === '{') depth += 1
        else if (inner === '}') depth -= 1
        else if (inner === '`') {
          i = scanTemplate(source, i, kinds)
          continue
        } else if (inner === "'" || inner === '"') {
          const quote = inner
          const start = i
          i += 1
          while (i < source.length) {
            if (source[i] === '\\') {
              i += 2
              continue
            }
            if (source[i] === quote || source[i] === '\n') break
            i += 1
          }
          kinds.fill(KIND_STRING, start + 1, Math.min(source.length, i))
          i = Math.min(source.length, i + 1)
          continue
        }
        i += 1
      }
      segmentStart = i
      continue
    }
    i += 1
  }
  kinds.fill(KIND_STRING, segmentStart, source.length)
  return source.length
}
