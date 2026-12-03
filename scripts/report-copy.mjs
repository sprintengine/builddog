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
// (`title`, `label`, `message`, `reason`, `error`, …), JSX text, a string
// inside a JSX expression, and a string handed to a function that shows text
// (a toast, a dialog, a setter for a shown error or message). Not counted:
// what goes only to a log (`console.*`, `log(…)`, diagnostics), ids and class
// lists, test files, and the published packages under `packages/`, which
// cannot import the catalog. `src/main/automation` is left out whole: it is
// the agents' MCP tools, whose descriptions and answers an agent reads, not a
// person.
//
// The gate is a ratchet. `scripts/report-copy-baseline.json` holds how many
// inline strings each file had when the gate came in; a file may only go down.
// A new file, or a file with more than its count, fails the check.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'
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
// Read by agents, not people (see the header).
const EXCLUDED_PATHS = ['src/main/automation/']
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
])
const COPY_SUFFIX = /(Label|Title|Description|Hint|Tooltip|Placeholder|Message|Caption|Text)$/

// Functions whose string arguments a person reads.
const SHOWS_TEXT =
  /^(alert|confirm|prompt|showToast|showErrorBox|setError|setMessage|setNotice|setStatus|setRefusal|setProblem|setWarning|setHint|setResult|notify)$/

// Calls whose arguments only reach a log, however they are worded.
const LOG_ONLY =
  /^(log|warn|debug|info|trace|error|logLine|logEvent|writeDiagnosticLog|publishDiagnostic|publishDiagnosticSync|recordDiagnostic|diagnostic)$/

function calleeName(callee) {
  if (!callee) return null
  if (callee.type === 'Identifier') return callee.name
  if (callee.type === 'MemberExpression' || callee.type === 'StaticMemberExpression')
    return callee.property?.name ?? null
  return null
}

function isLogCall(node) {
  if (node.type !== 'CallExpression') return false
  const callee = node.callee
  const object = callee?.object
  // console.*, logger.*, this.log.*, deps.log(…)
  if (object?.type === 'Identifier' && /^(console|logger|log|diagnostics)$/.test(object.name)) return true
  const name = calleeName(callee)
  return name !== null && LOG_ONLY.test(name) && !(object?.type === 'Identifier' && object.name === 'window')
}

function argValue(name) {
  const i = process.argv.indexOf(name)
  return i < 0 ? null : process.argv[i + 1]
}

function isCopyKey(name) {
  return COPY_KEYS.has(name) || COPY_SUFFIX.test(name)
}

function walkFiles(path) {
  const abs = join(repoRoot, path)
  let entries
  try {
    entries = readdirSync(abs, { withFileTypes: true })
  } catch {
    return [path]
  }
  const out = []
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const dir = join(path, entry.name)
      if (!EXCLUDED_DIRS.has(entry.name) && !EXCLUDED_PATHS.some((excluded) => `${dir}/`.startsWith(excluded)))
        out.push(...walkFiles(dir))
    } else if (
      ['.ts', '.tsx'].includes(extname(entry.name)) &&
      !/\.(test|spec|stories|double)\.tsx?$/.test(entry.name) &&
      !entry.name.endsWith('.d.ts') &&
      !EXCLUDED_FILES.has(join(path, entry.name))
    ) {
      out.push(join(path, entry.name))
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
// either side of `??` / `||`, and the value itself.
function literals(node, source) {
  if (!node) return []
  switch (node.type) {
    case 'Literal':
      return typeof node.value === 'string' ? [{ text: node.value, start: node.start }] : []
    case 'TemplateLiteral':
      // Formatting alone (`${a} · ${b}`) is not words; its branches may be.
      if (!/[A-Za-z]{2}/.test(node.quasis.map((q) => q.value.cooked ?? q.value.raw).join(' ')))
        return node.expressions.flatMap((expr) => literals(expr, source))
      return [{ text: templateText(node, source), start: node.start }]
    case 'JSXExpressionContainer':
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
      return literals(node.expression, source)
    case 'ConditionalExpression':
      return [...literals(node.consequent, source), ...literals(node.alternate, source)]
    case 'LogicalExpression':
      return [...literals(node.left, source), ...literals(node.right, source)]
    default:
      return []
  }
}

// Words, not identifiers, class lists, paths or keys.
function looksLikeCopy(text) {
  const t = text.trim()
  if (!/[A-Za-z]{2}/.test(t)) return false
  if (/^[a-z][\w.:/-]*$/.test(t) && !t.includes(' ')) return false
  if (/^[\w-]+(\s+[\w:[\]/.-]+)+$/.test(t) && /\b(flex|px-|py-|text-|bg-|rounded|w-|h-)/.test(t)) return false
  return true
}

// Depth first; `fn` returning false skips the node's subtree (a log call).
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

function inlineCopy(file) {
  const source = readFileSync(join(repoRoot, file), 'utf8')
  const { program } = parseSync(file, source)
  const found = []
  const add = (kind, hit) => {
    const text = hit.text.replace(/\s+/g, ' ').trim()
    if (looksLikeCopy(text)) found.push({ file, line: lineOf(source, hit.start), kind, text })
  }
  visit(program, (node, parent) => {
    if (isLogCall(node)) return false
    if (node.type === 'JSXExpressionContainer' && (parent?.type === 'JSXElement' || parent?.type === 'JSXFragment')) {
      for (const hit of literals(node.expression, source)) add('jsx', hit)
    } else if (node.type === 'CallExpression' && SHOWS_TEXT.test(calleeName(node.callee) ?? '')) {
      for (const argument of node.arguments) for (const hit of literals(argument, source)) add('shown', hit)
    }
    if (node.type === 'JSXAttribute' && node.name?.type === 'JSXIdentifier' && isCopyKey(node.name.name)) {
      for (const hit of literals(node.value, source)) add(node.name.name, hit)
    } else if (node.type === 'JSXText') {
      // An entity's name is not a word: `&rdquo;.` is two marks.
      add('text', { text: node.value.replace(/&[a-zA-Z]+;/g, '\u2026'), start: node.start })
    } else if (node.type === 'Property' && !node.computed) {
      const key = node.key?.type === 'Identifier' ? node.key.name : node.key?.value
      if (typeof key === 'string' && isCopyKey(key)) {
        for (const hit of literals(node.value, source)) add(key, hit)
      }
    }
  })
  return found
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
  const inline = ROOTS.flatMap(walkFiles)
    .flatMap(inlineCopy)
    .sort((a, b) => b.text.length - a.text.length)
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
    const over = Object.entries(counts).filter(([file, count]) => count > (baseline[file] ?? 0))
    const under = Object.entries(baseline).filter(([file, allowed]) => (counts[file] ?? 0) < allowed)
    if (over.length === 0) {
      const left = Object.values(baseline).reduce((sum, n) => sum + n, 0)
      console.log(`report-copy: no new inline words (${inline.length} left to move, of ${left} at the baseline).`)
      if (under.length > 0)
        console.log(
          `report-copy: ${under.length} file(s) are under their baseline; run --write-baseline to lock that in.`,
        )
      return
    }
    for (const [file] of over) {
      for (const e of inline.filter((entry) => entry.file === file).sort((a, b) => a.line - b.line))
        console.error(`${e.file}:${e.line}  ${e.kind}  ${e.text}`)
      console.error(`  ${file}: ${counts[file]} inline, baseline ${baseline[file] ?? 0}\n`)
    }
    console.error(
      `report-copy: user-facing words written inline in ${over.length} file(s). Put them in ${CATALOG} ` +
        '(AGENTS.md, "Words live in one file").',
    )
    process.exitCode = 1
    return
  }

  if (process.argv.includes('--json')) {
    const json = JSON.stringify({ catalog: catalog.filter(keep), inline: inline.filter(keep) }, null, 2)
    emit(json + '\n')
    return
  }

  const long = (entry) => (entry.text.length > LONG ? ' ⚠' : '')
  const lines = [
    '# The app’s words',
    '',
    `${catalog.length} in the catalog (${CATALOG}), ${inline.length} still inline. ` +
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

main()
