#!/usr/bin/env node
// Every word the app shows, in one list, longest first, so it can be read and
// cut in one sitting (owner ruling 2026-11-15). Two parts:
//
//   1. The catalog, src/shared/copy/en.ts: where the words are meant to live.
//   2. What is still written inline: tooltips, accessible names, titles,
//      placeholders, descriptions and JSX text in the clients' source. Each
//      one moved into the catalog leaves this list.
//
// A tooltip past about 50 characters is an article (design-system tooltip
// spec), so anything longer is marked.
//
// Usage:
//   npm run report:copy                      # markdown to stdout
//   npm run report:copy -- --out copy.md     # to a file
//   npm run report:copy -- --min 50          # only the long ones
//   npm run report:copy -- --json
//   npm run report:copy -- --check          # exit 1 when a file holds more inline words than its baseline (CI, via npm run lint)
//   npm run report:copy -- --write-baseline # record today's counts, after moving words into the catalog
//
// What counts as inline words: an attribute or property a person reads
// (`title`, `label`, `text`, `message`, `reason`, `error`, …), JSX text, a
// string inside a JSX expression, a string or object handed to a function
// that shows text (a toast, a dialog, a setter for a shown error), an error's
// message (`new …Error(…, '…')`, the `errorMessage(e, '…')` fallback), and
// the argument of a helper that refuses or fails (`refuse(…)`, `notFound(…)`).
// Where a string's place does not say that it is shown (a returned value, a
// constant, a default value, a class field, a list's item, a map's value, any
// other JSX attribute, any other call's argument), it
// counts when it reads as a sentence or a capitalised word rather than code.
// A string joined with `+` counts as one piece of text. Not
// counted: what goes only to a log (`console.*`, `logger.*`, `deps.log(…)`,
// diagnostics), ids and class lists, test files, the published packages under
// `packages/` (which cannot import the catalog), and the definitions of the
// agents' tools (a tool's `description` in a `*-tools.ts` or `mcp-dispatch`
// file, and any `inputSchema`): an agent reads those, not a person.
//
// Text that a person never reads but that sits where words usually do, such
// as an error that only a broken caller can raise, or a value that a protocol
// compares, is marked with a comment that gives the reason:
//
//   // not-copy: only a caller that skips the schema can send this
//   throw new Error(`Unknown frame kind ${kind}.`)
//
// The marker covers the statement, property, argument or element that starts
// right after it, and nothing else. A marker without a reason covers nothing.
// One that would reach a function, a class or more than MAX_MARKED_LINES lines
// is refused, and `--check` fails, so that a sentence added inside it later
// cannot hide there. A block that is not copy as a whole (a table of names, a
// script, a prompt built in one place) takes the explicit form
// `// not-copy-block: <reason>`, which covers the whole node and is listed
// separately with its line count. What the markers cover is listed in the
// report, not counted by the gate.
//
// The gate is a strict ratchet. `scripts/report-copy-baseline.json` holds how
// many inline strings each file has, exactly: `--check` fails when a file has
// more, or fewer (run `--write-baseline` to lock a move in), or when the
// baseline rises against the base branch's (`GITHUB_BASE_REF` in CI, or
// `COPY_BASELINE_BASE`, else `origin/main`). A renamed file carries its count
// under its new name, as long as the total does not rise. The gate catches the
// usual shapes; a string kept in a local variable first is left to review.

import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, extname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseSync } from 'oxc-parser'

const repoRoot = resolve(import.meta.dirname, '..')
const CATALOG = 'src/shared/copy/en.ts'
const ROOTS = [
  'src/renderer/src',
  'mobile/src',
  'mobile/App.tsx',
  'src/main',
  'src/server',
  'src/shared',
  'src/preload',
]
// The catalog itself, and what only builds it.
const EXCLUDED_FILES = new Set([CATALOG, 'src/shared/copy/index.ts'])
const EXCLUDED_DIRS = new Set(['node_modules', 'dist', 'out', '__fixtures__', '__mocks__', '__verify__'])
const BASELINE = 'scripts/report-copy-baseline.json'
const LONG = 50

// Attribute and property names whose value is shown to a person.
const COPY_KEYS = new Set([
  'title',
  'aria-label',
  'aria-description',
  'tooltip',
  'label',
  'placeholder',
  'description',
  'content',
  'hint',
  'message',
  'body',
  'detail',
  'caption',
  'subtitle',
  'heading',
  'alt',
  'reason',
  'error',
  'summary',
  'text',
])
const COPY_SUFFIX = /(Label|Title|Description|Hint|Tooltip|Placeholder|Message|Caption|Text)$/
// Where a single lowercase word is still a word a person reads, not an id.
const PLAIN_WORDS = new Set(['text', 'aria-label', 'aria-description', 'title', 'alt', 'placeholder'])

// Functions whose arguments a person reads.
const SHOWS_TEXT =
  /^(alert|confirm|prompt|showToast|showErrorBox|showMessageBox|setError|setMessage|setNotice|setStatus|setRefusal|setProblem|setWarning|setHint|setResult|notify|errorMessage)$/
// A toast's or notice's own methods: `toast.show(…)`, `toast.error(…)`.
const SHOWING_RECEIVER = /toast|notice|notif/i

// Calls whose arguments only reach a log.
const LOG_FUNCTIONS =
  /^(log|logLine|logEvent|writeDiagnosticLog|publishDiagnostic|publishDiagnosticSync|recordDiagnostic)$/
const LOG_RECEIVERS = /^(console|logger|log|diagnostics)$/

// Helpers that refuse or fail with a sentence: their arguments are words
// whatever their shape.
const REFUSES =
  /^(refuse|refused|refusal|notFound|fail|failure|failed|toolError|canvasFail|invalid|invalidGrant|conflict|unreadable|hold|holdIdle|step|say|badRequest|reject)$/
// Calls that compare or take text apart, not show it.
const READS_TEXT =
  /^(includes|startsWith|endsWith|indexOf|lastIndexOf|match|matchAll|test|replace|replaceAll|split|search|localeCompare|querySelector|querySelectorAll|getElementById|addEventListener|removeEventListener|setAttribute|getAttribute|removeAttribute|getItem|setItem|removeItem|createElement|require|get|has|delete|getPropertyValue|setProperty)$/
// JSX attributes that never hold words, whatever their value looks like.
const NOT_WORDS_ATTRIBUTES =
  /^(className|class|style|id|key|ref|href|src|srcSet|type|name|role|rel|target|method|action|accept|autoComplete|inputMode|pattern|htmlFor|lang|dir|form|d|viewBox|fill|stroke|transform|xmlns|sandbox|allow|referrerPolicy|loading|decoding|testId|data-.*)$/
// Names of values that hold code, a query, a pattern or a prompt rather than words.
const NOT_SENTENCE_NAMES =
  /(prompt|command|cmd|sql|query|script|pattern|selector|url|href|path|cwd|args|style|css|className|font|mime|contentType|accept|regex|html|markdown|instructions)$/i

// An agent tool's definition: its description is read by an agent.
const TOOL_DEFINITION_FILE = /(-tools|mcp-dispatch)\.tsx?$/
const TOOL_SCHEMA_KEYS = new Set(['inputSchema', 'input_schema', 'outputSchema'])
// A shown call's options that are never words.
const NOT_WORDS = new Set([
  'id',
  'key',
  'tone',
  'kind',
  'type',
  'variant',
  'icon',
  'glyph',
  'cli',
  'className',
  'level',
  'source',
  'code',
])

/** A path as the baseline keys it, on every platform. */
export function toPosix(path) {
  return path.replace(/\\/g, '/')
}

function propertyName(node) {
  if (!node) return null
  if (node.type === 'Identifier') return node.name
  if (node.type === 'Literal') return String(node.value)
  return null
}

function calleeName(callee) {
  if (!callee) return null
  if (callee.type === 'Identifier') return callee.name
  if (callee.type === 'MemberExpression' || callee.type === 'StaticMemberExpression')
    return propertyName(callee.property)
  return null
}

// The name a member call is made on: `toast` in `toast.error`, `current` in `toastRef.current.show`.
function receiverName(callee) {
  if (callee?.type !== 'MemberExpression' && callee?.type !== 'StaticMemberExpression') return null
  const object = callee.object
  if (object?.type === 'Identifier') return object.name
  if (object?.type === 'ThisExpression') return 'this'
  return calleeName(object)
}

function isLogCall(node) {
  if (node.type !== 'CallExpression') return false
  const callee = node.callee
  if (callee?.type === 'Identifier') return LOG_FUNCTIONS.test(callee.name)
  const name = calleeName(callee)
  const receiver = receiverName(callee)
  // deps.log(…), this.log(…)
  if (name === 'log' || name === 'logger') return true
  // console.warn(…), logger.error(…), this.logger.info(…), deps.log.warn(…)
  return receiver !== null && LOG_RECEIVERS.test(receiver)
}

// Every name along a member call's receiver: `toastRef`, `current` in `toastRef.current.show`.
function receiverChain(callee) {
  const names = []
  let object = callee?.type === 'MemberExpression' || callee?.type === 'StaticMemberExpression' ? callee.object : null
  while (object) {
    if (object.type === 'Identifier') {
      names.push(object.name)
      break
    }
    if (object.type !== 'MemberExpression' && object.type !== 'StaticMemberExpression') break
    const name = propertyName(object.property)
    if (name) names.push(name)
    object = object.object
  }
  return names
}

function isShowCall(node) {
  if (node.type !== 'CallExpression') return false
  const name = calleeName(node.callee)
  if (name !== null && SHOWS_TEXT.test(name)) return true
  return receiverChain(node.callee).some((receiver) => SHOWING_RECEIVER.test(receiver))
}

function argValue(name) {
  const i = process.argv.indexOf(name)
  return i < 0 ? null : process.argv[i + 1]
}

function isCopyKey(name) {
  return COPY_KEYS.has(name) || COPY_SUFFIX.test(name)
}

/** Whether a repository path is left out of the scan. */
export function isExcludedFile(path) {
  const file = toPosix(path)
  const name = basename(file)
  if (!['.ts', '.tsx'].includes(extname(name))) return true
  if (/\.(test|spec|stories|double|test-helper)\.tsx?$/.test(name) || name.endsWith('.d.ts')) return true
  if (EXCLUDED_FILES.has(file)) return true
  return file.split('/').some((part) => EXCLUDED_DIRS.has(part))
}

function walkFiles(path) {
  const abs = join(repoRoot, path)
  let entries
  try {
    entries = readdirSync(abs, { withFileTypes: true })
  } catch {
    return isExcludedFile(path) ? [] : [toPosix(path)]
  }
  const out = []
  for (const entry of entries) {
    const child = toPosix(join(path, entry.name))
    if (entry.isDirectory()) {
      if (!EXCLUDED_DIRS.has(entry.name)) out.push(...walkFiles(child))
    } else if (!isExcludedFile(child)) {
      out.push(child)
    }
  }
  return out
}

function lineOf(source, offset) {
  let line = 1
  for (let i = 0; i < offset; i++) if (source.charCodeAt(i) === 10) line++
  return line
}

// A template literal as it reads, with each `${…}` kept as written.
function templateText(node, source) {
  return source.slice(node.start + 1, node.end - 1)
}

// The literal strings a value can evaluate to: both arms of a conditional,
// either side of `??` / `||`, and the value itself. A string built with `+` is
// one piece of text, as it reads.
function literals(node, source) {
  if (!node) return []
  const inner = (child) => literals(child, source)
  switch (node.type) {
    case 'Literal':
      return typeof node.value === 'string' ? [{ text: node.value, start: node.start }] : []
    case 'TemplateLiteral':
      // Formatting alone (`${a} · ${b}`) is not words; its branches may be.
      if (!/[A-Za-z]{2}/.test(node.quasis.map((q) => q.value.cooked ?? q.value.raw).join(' ')))
        return node.expressions.flatMap(inner)
      return [{ text: templateText(node, source), start: node.start, words: wordsOf(node) }]
    case 'JSXExpressionContainer':
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
      return inner(node.expression)
    case 'ConditionalExpression':
      return [...inner(node.consequent), ...inner(node.alternate)]
    case 'LogicalExpression':
      return [...inner(node.left), ...inner(node.right)]
    case 'BinaryExpression':
      if (node.operator === '+' && (hasString(node.left) || hasString(node.right)))
        return [{ text: source.slice(node.start, node.end), start: node.start, words: wordsOf(node) }]
      return []
    default:
      return []
  }
}

// The text that a template or a string joined with `+` reads as, with each
// value replaced by a placeholder: what `sentenceLike` judges, so that the
// code inside a value (`${a || b}`, a closing `}`) does not make it code.
function wordsOf(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral')
    return node.quasis.map((q) => q.value.cooked ?? q.value.raw).join(VALUE_PLACEHOLDER)
  if (node?.type === 'BinaryExpression' && node.operator === '+') return wordsOf(node.left) + wordsOf(node.right)
  return VALUE_PLACEHOLDER
}
const VALUE_PLACEHOLDER = '0'

function hasString(node) {
  if (node?.type === 'Literal') return typeof node.value === 'string'
  if (node?.type === 'TemplateLiteral') return true
  if (node?.type === 'BinaryExpression' && node.operator === '+') return hasString(node.left) || hasString(node.right)
  return false
}

// A sentence or a capitalised word, as opposed to code, a command, a query, a
// list of classes or flags, or an identifier. Used where a string is not
// shown by its position alone: a returned value, a constant, a map's value, a
// list's item or a function's argument.
export function sentenceLike(text) {
  const t = text.trim()
  if (/^(SELECT|INSERT|UPDATE|DELETE|CREATE|PRAGMA|WITH|ALTER|DROP|BEGIN|COMMIT|ROLLBACK)\b/.test(t)) return false
  // Code, markup, a flag, or a shell line.
  if (/=>|[{};]\s*$|\$\(|^--?[a-z]|^</.test(t)) return false
  if (/(\|\||&&|2>&1|>\/dev\/null|\$\{?[A-Z_]{2,}\}?|\becho\b|^#!|^(unset|export|if|then|fi|set|cd) )/.test(t))
    return false
  // A media query, a font stack, an identifier in CamelCase or a dotted name.
  if (/^\(.*:.*\)$/.test(t) || /\b(monospace|sans-serif)\b/.test(t)) return false
  if (/^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+$/.test(t) || /^[\w$]+(\.[\w$]+)+$/.test(t)) return false
  // A keyboard accelerator such as `CmdOrCtrl+Shift+G`, or a header such as `Content-Type`.
  if (/^(CmdOrCtrl|CommandOrControl|Cmd|Ctrl|Primary|Alt|Option|Shift|Meta|Super|Mod)\+\S/.test(t)) return false
  if (/^[A-Z][a-z]*(-[A-Z][A-Za-z]*)+$/.test(t)) return false
  if (
    /^(git|gh|npm|npx|pnpm|node|docker|podman|ssh|scp|sh|bash|zsh|wsl|tar|curl|wget|brew|winget|osascript|open|xdg-open|claude|codex)\s/.test(
      t,
    )
  )
    return false
  if (/(^|\s)(for|while|case|done|esac)\s.*(;\s*do|\bin)\b|;\s*(do|then)$/.test(t)) return false
  // Mostly tokens such as `px-2`, `hover:bg-x`, `--flag` or `w-[3px]`: classes or flags.
  const tokens = t.split(/\s+/)
  if (tokens.length > 1 && !/[A-Z]/.test(t)) {
    const coded = tokens.filter((w) => /[-:[\]/0-9]/.test(w) && !/[.,;!?]$/.test(w)).length
    if (coded * 2 >= tokens.length) return false
  }
  return /[A-Za-z]{2,}[,.;:!?’']?\s+[A-Za-z]/.test(t) || /^[A-Z][a-z]/.test(t)
}

function isClassList(t) {
  return /^[\w-]+(\s+[\w:[\]/.-]+)+$/.test(t) && /\b(flex|px-|py-|text-|bg-|rounded|w-|h-)/.test(t)
}

// Words, not identifiers, class lists, paths or keys. Where a person reads
// the value whatever it is (JSX text, an accessible name), one lowercase word
// is a word too.
function looksLikeCopy(text, plain = false) {
  const t = text.trim()
  if (!/[A-Za-z]{2}/.test(t)) return false
  if (isClassList(t)) return false
  // A CSS value.
  if (/^(var|url|rgba?|hsla?|calc)\(/.test(t)) return false
  if (plain) return !/^[\w-]+\.[\w.-]+$/.test(t) && !/^[\w./-]+\/[\w./-]*$/.test(t)
  // An identifier, a path, or an id built from parts (`chat-waiting:${key}`).
  if (/^[a-z][\w.:/-]*$/.test(t.replace(/\$\{[^}]*\}/g, 'x')) && !t.includes(' ')) return false
  return true
}

// Depth first; `fn` returning false skips the node's subtree (a log call, a tool schema).
function visit(node, fn, parent = null) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) visit(child, fn, parent)
    return
  }
  if (typeof node.type === 'string' && fn(node, parent) === false) return
  for (const key in node) {
    if (key === 'parent') continue
    const value = node[key]
    if (value && typeof value === 'object') visit(value, fn, typeof node.type === 'string' ? node : parent)
  }
}

const NOT_COPY = /^\s*not-copy(-block)?:\s*(\S.*?)\s*$/s
// How far a plain `not-copy:` marker may reach. Past this, or on a function or
// a class, a sentence added later would hide under it, so the gate refuses it.
const MAX_MARKED_LINES = 12
const FUNCTION_LIKE = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'ClassDeclaration',
  'ClassExpression',
  'MethodDefinition',
])

// Whether a node is, or declares, a function or a class.
function declaresCode(node) {
  if (FUNCTION_LIKE.has(node.type)) return true
  if (node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration')
    return node.declaration ? declaresCode(node.declaration) : false
  if (node.type === 'VariableDeclaration')
    return node.declarations.some((d) => d.init && FUNCTION_LIKE.has(unwrap(d.init).type))
  return false
}

function unwrap(node) {
  let inner = node
  while (['TSAsExpression', 'TSSatisfiesExpression', 'ParenthesizedExpression'].includes(inner.type))
    inner = inner.expression
  return inner
}

// What each marker covers: the outermost node that starts first after it.
// A plain marker that reaches a function, a class or more than
// MAX_MARKED_LINES lines covers nothing and is refused; `not-copy-block:` is
// the explicit form for a block that is not copy as a whole.
function notCopyRanges(program, comments, source) {
  const markers = comments
    .map((comment) => {
      const match = NOT_COPY.exec(comment.value)
      return match
        ? { end: comment.end, line: lineOf(source, comment.start), block: Boolean(match[1]), reason: match[2] }
        : null
    })
    .filter(Boolean)
  if (markers.length === 0) return { ranges: [], refused: [] }
  const ranges = markers.map((marker) => ({ ...marker, start: Infinity, stop: -1, node: null }))
  visit(program, (node) => {
    if (typeof node.start !== 'number' || node.type === 'Program') return
    // The blank text between JSX elements is not what a marker is about.
    if (node.type === 'JSXText' && !node.value.trim()) return
    for (const range of ranges) {
      if (node.start < range.end) continue
      // The first node after the comment, or a wider one that starts there too.
      if (node.start < range.start || (node.start === range.start && node.end > range.stop)) {
        range.start = node.start
        range.stop = node.end
        range.node = node
      }
    }
  })
  const kept = []
  const refused = []
  for (const range of ranges) {
    if (range.stop < 0) continue
    const lines = lineOf(source, range.stop) - lineOf(source, range.start) + 1
    const wide = declaresCode(range.node) ? 'a function or a class' : lines > MAX_MARKED_LINES ? `${lines} lines` : null
    if (!range.block && wide) refused.push({ line: range.line, reason: range.reason, wide })
    else
      kept.push({
        start: range.start,
        stop: range.stop,
        line: range.line,
        lines,
        block: range.block,
        reason: range.reason,
      })
  }
  return { ranges: kept, refused }
}

// The inline words in one file's source, and those that a `not-copy:` marker covers.
// The shapes that hold words without saying so by where they sit: a refusal's
// argument, a returned value, a constant, a default value, a class field, a
// list's item, a map's value, any JSX attribute and a function's argument. Except for refusals, only text that reads as a
// sentence or a capitalised word counts.
function sentenceShapes(node, lit, add) {
  const name = node.type === 'CallExpression' || node.type === 'NewExpression' ? (calleeName(node.callee) ?? '') : ''
  if (node.type === 'CallExpression' && REFUSES.test(name)) {
    for (const argument of node.arguments) for (const hit of lit(argument)) add('refusal', hit)
  } else if (node.type === 'NewExpression' && name.endsWith('Refusal')) {
    for (const argument of node.arguments) for (const hit of lit(argument)) add('refusal', hit)
  }
  if (node.type === 'ReturnStatement' && node.argument) {
    for (const hit of lit(node.argument)) add('returned', hit, false, true)
  } else if (node.type === 'ArrowFunctionExpression' && node.expression) {
    for (const hit of lit(node.body)) add('returned', hit, false, true)
  } else if (node.type === 'VariableDeclarator' && node.init) {
    if (!NOT_SENTENCE_NAMES.test(node.id?.name ?? ''))
      for (const hit of lit(node.init)) add('assigned', hit, false, true)
  } else if (node.type === 'AssignmentExpression') {
    const target = node.left?.type === 'Identifier' ? node.left.name : (calleeName(node.left) ?? '')
    if (!NOT_SENTENCE_NAMES.test(target)) for (const hit of lit(node.right)) add('assigned', hit, false, true)
  } else if (node.type === 'AssignmentPattern') {
    for (const hit of lit(node.right)) add('default', hit, false, true)
  } else if (node.type === 'PropertyDefinition' && node.value) {
    for (const hit of lit(node.value)) add('field', hit, false, true)
  } else if (node.type === 'JSXAttribute' && node.name?.type === 'JSXIdentifier') {
    const attribute = node.name.name
    if (!isCopyKey(attribute) && !NOT_WORDS_ATTRIBUTES.test(attribute))
      for (const hit of lit(node.value)) add('attribute', hit, false, true)
  } else if (node.type === 'ArrayExpression') {
    for (const element of node.elements) for (const hit of lit(element)) add('listed', hit, false, true)
  } else if (node.type === 'Property' && !node.computed) {
    const key = propertyName(node.key)
    if (typeof key === 'string' && !isCopyKey(key) && !NOT_WORDS.has(key) && !NOT_SENTENCE_NAMES.test(key))
      for (const hit of lit(node.value)) add('value', hit, false, true)
  }
  if ((node.type === 'CallExpression' || node.type === 'NewExpression') && !READS_TEXT.test(name)) {
    for (const argument of node.arguments) for (const hit of lit(argument)) add('argument', hit, false, true)
  }
}

export function scanSourceMarked(path, source) {
  const file = toPosix(path)
  const { program, comments } = parseSync(file, source)
  const toolDefinitions = TOOL_DEFINITION_FILE.test(file)
  const { ranges: covered, refused } = notCopyRanges(program, comments ?? [], source)
  const found = []
  const marked = []
  const seen = new Set()
  const add = (kind, hit, plain = false, sentence = false) => {
    const text = hit.text.replace(/\s+/g, ' ').trim()
    if (seen.has(hit.start) || !looksLikeCopy(text, plain)) return
    if (sentence && !sentenceLike(hit.words ?? text)) return
    seen.add(hit.start)
    const entry = { file, line: lineOf(source, hit.start), kind, text }
    const range = covered.find((r) => hit.start >= r.start && hit.start < r.stop)
    if (range) marked.push({ ...entry, reason: range.reason, ...(range.block ? { block: range.line } : {}) })
    else found.push(entry)
  }
  const lit = (node) => literals(node, source)
  visit(program, (node, parent) => {
    if (isLogCall(node)) return false
    if (node.type === 'Property' && !node.computed && TOOL_SCHEMA_KEYS.has(propertyName(node.key))) return false
    if (node.type === 'JSXExpressionContainer' && (parent?.type === 'JSXElement' || parent?.type === 'JSXFragment')) {
      for (const hit of lit(node.expression)) add('jsx', hit, true)
    } else if (isShowCall(node)) {
      for (const argument of node.arguments) {
        if (argument.type === 'ObjectExpression') {
          // Copy keys inside are counted as properties below; the rest here.
          for (const prop of argument.properties) {
            const key = prop.type === 'Property' && !prop.computed ? propertyName(prop.key) : null
            if (prop.type === 'Property' && !(key !== null && (isCopyKey(key) || NOT_WORDS.has(key))))
              for (const hit of lit(prop.value)) add('shown', hit)
          }
        } else {
          for (const hit of lit(argument)) add('shown', hit)
        }
      }
    } else if (node.type === 'NewExpression' && (calleeName(node.callee) ?? '').endsWith('Error')) {
      for (const argument of node.arguments) for (const hit of lit(argument)) add('error', hit)
    }
    sentenceShapes(node, lit, add)
    if (node.type === 'JSXAttribute' && node.name?.type === 'JSXIdentifier' && isCopyKey(node.name.name)) {
      for (const hit of lit(node.value)) add(node.name.name, hit, PLAIN_WORDS.has(node.name.name))
    } else if (node.type === 'JSXText') {
      // An entity's name is not a word: `&rdquo;.` is two marks.
      add('text', { text: node.value.replace(/&[a-zA-Z]+;/g, '…'), start: node.start }, true)
    } else if (node.type === 'Property' && !node.computed) {
      const key = propertyName(node.key)
      if (typeof key === 'string' && isCopyKey(key) && !(toolDefinitions && key === 'description')) {
        for (const hit of lit(node.value)) add(key, hit, key === 'text')
      }
    }
  })
  const blocks = covered
    .filter((range) => range.block)
    .map((range) => ({ file, line: range.line, lines: range.lines, reason: range.reason }))
  return { found, marked, blocks, refused: refused.map((r) => ({ file, ...r })) }
}

/** The inline words in one file's source. */
export function scanSource(path, source) {
  return scanSourceMarked(path, source).found
}

function scanFile(file) {
  return scanSourceMarked(file, readFileSync(join(repoRoot, file), 'utf8'))
}

const total = (counts) => Object.values(counts).reduce((sum, n) => sum + n, 0)

/**
 * What is wrong with the counts against the baseline, and the baseline
 * against `origin/main`'s (null when that ref is not there). Empty when the
 * check passes.
 */
export function compareBaseline(counts, baseline, mainBaseline = null) {
  const problems = []
  for (const [file, count] of Object.entries(counts))
    if (count > (baseline[file] ?? 0)) problems.push({ kind: 'over', file, count, allowed: baseline[file] ?? 0 })
  for (const [file, allowed] of Object.entries(baseline))
    if ((counts[file] ?? 0) < allowed) problems.push({ kind: 'under', file, count: counts[file] ?? 0, allowed })
  if (mainBaseline) {
    for (const [file, allowed] of Object.entries(baseline))
      if (file in mainBaseline && allowed > mainBaseline[file])
        problems.push({ kind: 'risen', file, count: allowed, allowed: mainBaseline[file] })
    // A renamed file carries its count under its new name; nothing else is added.
    const added = Object.keys(baseline).filter((file) => !(file in mainBaseline))
    const removed = Object.keys(mainBaseline).filter((file) => !(file in baseline))
    const addedCount = added.reduce((sum, file) => sum + baseline[file], 0)
    const removedCount = removed.reduce((sum, file) => sum + mainBaseline[file], 0)
    if (addedCount > removedCount || total(baseline) > total(mainBaseline))
      for (const file of added) problems.push({ kind: 'added', file, count: baseline[file], allowed: 0 })
  }
  return problems
}

// The branch a change lands on: the pull request's base in CI, else main.
function baseRef() {
  if (process.env.COPY_BASELINE_BASE) return process.env.COPY_BASELINE_BASE
  return process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : 'origin/main'
}

function git(args) {
  try {
    const out = execFileSync('git', args, { cwd: repoRoot, stdio: ['ignore', 'pipe', 'ignore'] })
    return { ok: true, out: out.toString() }
  } catch {
    return { ok: false, out: '' }
  }
}

/**
 * The base branch's baseline. A base that has none yet is null: nothing to
 * compare. A base that was named (`GITHUB_BASE_REF` in CI, or
 * `COPY_BASELINE_BASE`) but is not fetched is an error, so the comparison
 * cannot quietly switch itself off; locally, with neither set, a missing
 * `origin/main` is skipped.
 */
export function baseBaseline(ref, required, run = git) {
  if (!run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).ok)
    return required
      ? { error: `${ref} is not fetched, so the baseline cannot be compared with it. Fetch the base branch first.` }
      : { baseline: null }
  const shown = run(['show', `${ref}:${BASELINE}`])
  if (!shown.ok) return { baseline: null }
  return { baseline: JSON.parse(shown.out) }
}

function catalogCopy() {
  const source = readFileSync(join(repoRoot, CATALOG), 'utf8')
  const { program } = parseSync(CATALOG, source)
  const out = []
  const walk = (object, path) => {
    for (const prop of object.properties) {
      if (prop.type !== 'Property') continue
      const key = prop.key.type === 'Identifier' ? prop.key.name : String(prop.key.value)
      const here = [...path, key]
      const value = prop.value
      if (value.type === 'ObjectExpression') {
        walk(value, here)
      } else if (value.type === 'ArrowFunctionExpression') {
        for (const hit of literals(value.body, source))
          out.push({ key: here.join('.'), line: lineOf(source, hit.start), text: hit.text })
      } else {
        for (const hit of literals(value, source))
          out.push({ key: here.join('.'), line: lineOf(source, hit.start), text: hit.text })
      }
    }
  }
  visit(program, (node) => {
    if (node.type === 'VariableDeclarator' && node.id?.name === 'en' && node.init?.type === 'ObjectExpression') {
      walk(node.init, [])
    }
  })
  return out
}

function cell(text) {
  return text.replace(/\|/g, '\\|')
}

function main() {
  const min = Number.parseInt(argValue('--min') ?? '0', 10) || 0
  const catalog = catalogCopy().sort((a, b) => b.text.length - a.text.length)
  const scanned = ROOTS.flatMap(walkFiles).map(scanFile)
  const inline = scanned.flatMap((s) => s.found).sort((a, b) => b.text.length - a.text.length)
  const byPlace = (a, b) => a.file.localeCompare(b.file) || a.line - b.line
  const allMarked = scanned.flatMap((s) => s.marked).sort(byPlace)
  const marked = allMarked.filter((entry) => entry.block === undefined)
  const blocks = scanned
    .flatMap((s) => s.blocks)
    .sort(byPlace)
    .map((block) => ({
      ...block,
      strings: allMarked.filter((entry) => entry.file === block.file && entry.block === block.line).length,
    }))
  const refused = scanned.flatMap((s) => s.refused).sort(byPlace)
  const keep = (entry) => entry.text.length >= min

  const counts = {}
  for (const e of inline) counts[e.file] = (counts[e.file] ?? 0) + 1

  if (process.argv.includes('--write-baseline')) {
    const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)))
    writeFileSync(join(repoRoot, BASELINE), JSON.stringify(sorted, null, 2) + '\n')
    console.log(`wrote ${BASELINE}: ${inline.length} inline strings in ${Object.keys(sorted).length} files`)
    return
  }

  if (process.argv.includes('--check')) {
    let baseline = {}
    try {
      baseline = JSON.parse(readFileSync(join(repoRoot, BASELINE), 'utf8'))
    } catch {
      baseline = {}
    }
    const base = baseBaseline(baseRef(), Boolean(process.env.GITHUB_BASE_REF || process.env.COPY_BASELINE_BASE))
    if (base.error) {
      console.error(`report-copy: ${base.error}`)
      process.exitCode = 1
      return
    }
    const problems = compareBaseline(counts, baseline, base.baseline)
    for (const marker of refused)
      console.error(
        `${marker.file}:${marker.line}  a not-copy marker reaches ${marker.wide}, so it covers nothing. ` +
          'Put it above the one statement, property, argument or element that holds the text, ' +
          'or use `not-copy-block:` for a block that is not copy as a whole.',
      )
    if (refused.length > 0) process.exitCode = 1
    if (problems.length === 0) {
      if (refused.length > 0) {
        console.error('\nreport-copy: see AGENTS.md, "Words live in one file".')
        return
      }
      console.log(`report-copy: no new inline words (${inline.length} left to move into ${CATALOG}).`)
      return
    }
    for (const problem of problems) {
      if (problem.kind === 'over') {
        for (const e of inline.filter((entry) => entry.file === problem.file).sort((x, y) => x.line - y.line))
          console.error(`${e.file}:${e.line}  ${e.kind}  ${e.text}`)
        console.error(
          `  ${problem.file}: ${problem.count} inline, baseline ${problem.allowed}. Put the new words in ${CATALOG}.\n`,
        )
      } else if (problem.kind === 'under') {
        const gone = existsSync(join(repoRoot, problem.file)) ? '' : ' (the file is gone)'
        console.error(
          `  ${problem.file}: ${problem.count} inline, baseline ${problem.allowed}${gone}. Run --write-baseline to lock the move in.`,
        )
      } else if (problem.kind === 'risen') {
        console.error(
          `  ${problem.file}: the baseline says ${problem.count}, ${baseRef()} says ${problem.allowed}. The baseline only goes down.`,
        )
      } else {
        console.error(
          `  ${problem.file}: added to the baseline (${problem.count}). Only a renamed file carries its count.`,
        )
      }
    }
    console.error('\nreport-copy: see AGENTS.md, "Words live in one file".')
    process.exitCode = 1
    return
  }

  if (process.argv.includes('--json')) {
    const json = JSON.stringify(
      {
        catalog: catalog.filter(keep),
        inline: inline.filter(keep),
        notCopy: marked.filter(keep),
        notCopyBlocks: blocks,
        refusedMarkers: refused,
      },
      null,
      2,
    )
    emit(json + '\n')
    return
  }

  const long = (entry) => (entry.text.length > LONG ? ' ⚠' : '')
  const lines = [
    '# The app’s words',
    '',
    `${catalog.length} in the catalog (${CATALOG}), ${inline.length} still inline, ` +
      `${marked.length} marked as not copy, ${blocks.length} blocks marked as not copy. ` +
      `⚠ marks anything over ${LONG} characters.`,
    '',
    '## Catalog',
    '',
    '| Chars | Key | Text |',
    '| ---: | --- | --- |',
    ...catalog.filter(keep).map((e) => `| ${e.text.length}${long(e)} | \`${e.key}\` | ${cell(e.text)} |`),
    '',
    '## Still inline',
    '',
    '| Chars | Where | Kind | Text |',
    '| ---: | --- | --- | --- |',
    ...inline
      .filter(keep)
      .map((e) => `| ${e.text.length}${long(e)} | ${e.file}:${e.line} | ${e.kind} | ${cell(e.text)} |`),
    '',
    '## Marked as not copy',
    '',
    '| Where | Text | Why |',
    '| --- | --- | --- |',
    ...marked.filter(keep).map((e) => `| ${e.file}:${e.line} | ${cell(e.text)} | ${cell(e.reason)} |`),
    '',
    '## Blocks marked as not copy',
    '',
    '| Where | Lines | Strings | Why |',
    '| --- | ---: | ---: | --- |',
    ...blocks.map((b) => `| ${b.file}:${b.line} | ${b.lines} | ${b.strings} | ${cell(b.reason)} |`),
    '',
  ]
  emit(lines.join('\n'))
}

function emit(text) {
  const out = argValue('--out')
  if (out) {
    writeFileSync(resolve(out), text)
    console.log(`wrote ${relative(process.cwd(), resolve(out)) || out}`)
  } else {
    process.stdout.write(text)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
