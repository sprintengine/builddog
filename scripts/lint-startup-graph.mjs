#!/usr/bin/env node
// Startup graph gate: the window's first paint loads no code for drawing a chat
// or an extension's surface.
//
// Both arrive in chunks of their own, which the window fetches once it has
// painted (src/renderer/src/components/panels/agentPanelChunks.ts and
// src/renderer/src/components/extensions/surfaces/surfacePaneChunks.tsx). One
// static import from code that a launch does load, a badge or a constant that
// lives in a transcript file, pulls all of it back into the launch, and nothing
// that a person sees says so. This walks the static imports from main.tsx, as
// the bundler does, and fails when they reach a file below. It prints the chain
// of imports that got there. To fix one, move what the launch needs into a
// small file of its own.
//
// Only the app's own source is read, so it needs no build and takes about a
// second. The nightly launch-size count (scripts/perf/check-launch-size.mjs) is
// what measures the bytes. Exit 1 with findings, 0 otherwise.

import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { build } from 'esbuild'

import { finish, scanRoot, toPosix } from './lib/source-files.mjs'

const root = scanRoot()
const ENTRY = 'src/renderer/src/main.tsx'

// The files that stand for each part, and what the part is.
const KEPT_OUT = {
  'src/renderer/src/components/panels/AgentChatView.tsx': 'the chat view',
  'src/renderer/src/components/panels/agentChat/LaneChatView.tsx': "the chat view's subagent page",
  'src/renderer/src/components/panels/agentChat/timelineRows.tsx': "the chat view's transcript",
  'src/renderer/src/components/panels/agentChat/ComposerField.tsx': "the chat view's text box",
  'src/renderer/src/components/panels/agentChat/conversationLinks.tsx': "the chat view's Markdown and links",
  'src/renderer/src/components/panels/agentChat/planCard.tsx': "the chat view's plan card",
  'src/renderer/src/components/panels/agentChat/subagentResult.tsx': "the chat view's subagent report",
  'src/renderer/src/components/panels/ComposerAttachmentStrip.tsx': 'the strip of attached pictures',
  'src/renderer/src/utils/markdownClipboardHtml.tsx': "the clipboard's own copy of React's HTML renderer",
  'src/renderer/src/components/ui/mcpBrandIcons.ts': 'the brand marks of MCP servers',
  'packages/surface-reader/src/reader.ts': "the reader that draws an extension's surface",
}

// Styles, pictures, sounds and the bundler's own modules hold no imports to follow.
const NOT_CODE = /\?|^virtual:|\.(css|md|png|svg|jpe?g|webp|avif|gif|woff2?|ttf|mp3|wav|mp4|webm|wasm)$/
const notCode = {
  name: 'not-code',
  setup: (bundler) => bundler.onResolve({ filter: NOT_CODE }, ({ path }) => ({ path, external: true })),
}

const { metafile } = await build({
  absWorkingDir: root,
  entryPoints: [ENTRY],
  bundle: true,
  splitting: true,
  format: 'esm',
  outdir: 'out/startup-graph',
  write: false,
  metafile: true,
  jsx: 'automatic',
  packages: 'external',
  define: { 'import.meta.env': '{}' },
  logLevel: 'error',
  plugins: [notCode],
})

// The chunks that the entry imports statically, and the files that kept any code in them.
const outputs = metafile.outputs
const queue = Object.keys(outputs).filter((name) => toPosix(outputs[name].entryPoint ?? '') === ENTRY)
const chunks = new Set(queue)
for (const name of queue)
  for (const { path, kind } of outputs[name].imports)
    if (kind === 'import-statement' && outputs[path] && !chunks.has(path)) {
      chunks.add(path)
      queue.push(path)
    }
const loaded = new Set()
for (const name of chunks)
  for (const [file, { bytesInOutput }] of Object.entries(outputs[name].inputs)) if (bytesInOutput > 0) loaded.add(file)

// The shortest chain of static imports from the entry to each file.
const importedBy = new Map([[ENTRY, null]])
for (const file of importedBy.keys())
  for (const { path, kind } of metafile.inputs[file]?.imports ?? [])
    if (kind === 'import-statement' && !importedBy.has(path)) importedBy.set(path, file)
const chainTo = (file) => {
  const chain = []
  for (let at = file; at; at = importedBy.get(at)) chain.unshift(at)
  return chain.join('\n      -> ')
}

const violations = []
for (const [file, part] of Object.entries(KEPT_OUT)) {
  if (!existsSync(join(root, file))) violations.push(`${file}: it is gone, so name the file that now holds ${part}`)
  else if (loaded.has(file)) violations.push(`${file}: a launch loads ${part}, through\n      ${chainTo(file)}`)
}

finish(violations, {
  failed: 'Startup graph gate failed',
  hint: 'Move what the launch needs into a small file of its own, or import the part with a dynamic import.',
  passed: `lint-startup-graph: ok (${loaded.size} files load with the window; 0 violations)`,
})
