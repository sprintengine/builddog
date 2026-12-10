// What a launch loads, in bytes, read out of the build in `out/`. The startup
// harness (scripts/measure-startup.mjs) prints the renderer's figure beside its
// timings, and the nightly check (scripts/perf/check-launch-size.mjs) holds all
// of the figures to ceilings, so both read them from here.
//
// The functions that take text are pure and are tested with small fixtures
// (launch-size.test.mjs). The ones that take a directory read the build.

import { readFileSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'

/**
 * The scripts that `index.html` makes the renderer fetch at boot: its entry
 * `<script type="module">` and every `<link rel="modulepreload">` that Rollup
 * emitted beside it, in the order that they appear.
 *
 * This is read out of the HTML rather than guessed from a filename. The startup
 * harness once took "the largest `index-*.js`", which was true while the shell
 * was the only HTML entry. The canvas worker made it a third one, and with it
 * came lazy chunks that are also called `index-*.js` (the Mermaid importer is
 * about 1 MB of one), so the old rule was one growth spurt away from reporting
 * a chunk that the shell never loads.
 */
export function rendererBootScripts(html) {
  const refs = []
  for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) {
    if (!/\btype\s*=\s*["']module["']/i.test(tag)) continue
    const src = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i)
    if (src) refs.push({ ref: src[1], entry: true })
  }
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/\brel\s*=\s*["']modulepreload["']/i.test(tag)) continue
    const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)
    if (href) refs.push({ ref: href[1], entry: false })
  }
  return refs
}

/**
 * The renderer's boot graph in `rendererDir` (normally `out/renderer`): the
 * entry chunk, the total bytes of every script that `index.html` loads, and how
 * many scripts that is. A script that is counted once in the HTML is counted
 * once here.
 */
export function rendererLaunch(rendererDir) {
  let html
  try {
    html = readFileSync(join(rendererDir, 'index.html'), 'utf8')
  } catch {
    throw new Error('out/renderer/index.html not found — run `npx electron-vite build` first.')
  }
  const refs = rendererBootScripts(html)
  if (refs.length === 0) throw new Error('out/renderer/index.html loads no module script.')

  let total = 0
  let entry = null
  for (const { ref, entry: isEntry } of refs) {
    const path = join(rendererDir, ref.replace(/^\.?\//, '').split('?')[0])
    let size
    try {
      size = statSync(path).size
    } catch {
      throw new Error(`${ref} is loaded by index.html but is not in the build output.`)
    }
    total += size
    if (isEntry && !entry) entry = { file: ref.replace(/^.*\//, ''), path, size }
  }
  if (!entry) throw new Error('out/renderer/index.html names no entry script.')
  return { entry, eagerBytes: total, chunks: refs.length }
}

/**
 * The files in the same build that `source` loads before its own first line
 * runs: the relative `require` calls and `import` statements that stand at the
 * top level of the chunk.
 *
 * The main build emits CommonJS, and a static import comes out as a statement
 * such as `const require_copy = require("./copy-CkRMtph1.js");` at the head of
 * the chunk. The build is minified, so the statements share one line, as in
 * `const e=require("./a.js"),t=require("./b.js");let n=require("electron");`.
 * A statement is read where it starts a line or follows a `;` or a `}`, and a
 * declaration is followed through every declarator that is a `require` call.
 * A dynamic `import()` comes out as
 * `Promise.resolve().then(() => require("./app-main-….js"))` inside the code,
 * so its `require` never starts a statement and is not counted. Neither is a
 * package from `node_modules` or a Node built-in, because only `./` and `../`
 * paths are followed. An ES module's `import … from "./x.js"` statements are
 * read too, so that a switch of the output format does not quietly drop the
 * figure to the entry alone.
 */
export function staticImports(source) {
  const found = []
  const statement =
    /(?:^|[;}])(?:(?:const|let|var)\s+[\w$]+\s*=\s*require\(\s*|require\(\s*|import\s*(?:[^'"]*?from\s*)?)(["'])([^"']+)\1/gm
  const nextDeclarator = /\s*\)\s*,\s*[\w$]+\s*=\s*require\(\s*(["'])([^"']+)\1/y
  const relative = (specifier) => /^\.{1,2}\//.test(specifier)
  for (const match of source.matchAll(statement)) {
    if (relative(match[2])) found.push(match[2])
    nextDeclarator.lastIndex = match.index + match[0].length
    for (let next = nextDeclarator.exec(source); next; next = nextDeclarator.exec(source)) {
      if (relative(next[2])) found.push(next[2])
    }
  }
  return found
}

/**
 * The chunks that a file loads through a dynamic `import()`, which the build
 * writes as `.then(() => require("./x.js"))`, or as `import("./x.js")` in an
 * ES module.
 */
export function deferredImports(source) {
  const found = []
  const deferred = /(?:=>\s*require|\bimport)\(\s*(["'])(\.{1,2}\/[^"']+)\1\s*\)/g
  for (const match of source.matchAll(deferred)) found.push(match[2])
  return found
}

/**
 * The chunks that a process loads at start, from its entry file in `mainDir`
 * (normally `out/main`): the entry, and every chunk that it reaches by
 * following static imports, each counted once.
 *
 * What this counts is the build's own JavaScript that runs before the entry
 * does. It does not count what the process loads later through a dynamic
 * import (for main, that is most of the app, which `index.js` loads once it
 * has decided to start), packages left in `node_modules` by the build, native
 * modules, or the other entries in the same folder, such as the usage scan's
 * worker and the extension worker.
 */
export function processLaunch(mainDir, entryFile, { entryLoadsAtOnce = false } = {}) {
  const seen = new Map()
  const queue = [entryFile]
  if (entryLoadsAtOnce) {
    // The server's entry only turns on the compile cache and then loads the
    // server through a dynamic import in the same turn, so what that import
    // reaches is loaded at start as well.
    let entry = ''
    try {
      entry = readFileSync(join(mainDir, entryFile), 'utf8')
    } catch {
      // The loop below reports the missing entry.
    }
    for (const specifier of deferredImports(entry)) queue.push(posix.normalize(specifier))
  }
  while (queue.length > 0) {
    const file = queue.shift()
    if (seen.has(file)) continue
    let source
    try {
      source = readFileSync(join(mainDir, file), 'utf8')
    } catch {
      throw new Error(
        seen.size === 0
          ? `out/main/${file} not found — run \`npx electron-vite build\` first.`
          : `${file} is imported at start but is not in the build output.`,
      )
    }
    seen.set(file, Buffer.byteLength(source))
    for (const specifier of staticImports(source)) {
      queue.push(posix.normalize(posix.join(posix.dirname(file), specifier)))
    }
  }
  const files = [...seen.keys()]
  return { files, eagerBytes: files.reduce((sum, file) => sum + seen.get(file), 0) }
}

/**
 * Every launch figure for the build in `outDir`, by the metric names that the
 * perf reports share.
 */
export function measureLaunch(outDir) {
  const renderer = rendererLaunch(join(outDir, 'renderer'))
  const main = processLaunch(join(outDir, 'main'), 'index.js')
  const server = processLaunch(join(outDir, 'main'), 'studio-server.js', { entryLoadsAtOnce: true })
  return {
    'launch.renderer.eager_bytes': { value: renderer.eagerBytes, unit: 'bytes' },
    'launch.renderer.entry_bytes': { value: renderer.entry.size, unit: 'bytes' },
    'launch.renderer.eager_chunks': { value: renderer.chunks, unit: 'count' },
    'launch.main.eager_bytes': { value: main.eagerBytes, unit: 'bytes' },
    'launch.server.eager_bytes': { value: server.eagerBytes, unit: 'bytes' },
  }
}
