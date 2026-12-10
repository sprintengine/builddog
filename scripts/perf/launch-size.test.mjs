import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { processLaunch, rendererBootScripts, rendererLaunch, staticImports } from './launch-size.mjs'

function scratch(files) {
  const dir = mkdtempSync(join(tmpdir(), 'launch-size-'))
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return dir
}

const INDEX_HTML = `<!doctype html>
<html>
  <head>
    <script type="module" crossorigin src="./assets/index-AAAA.js"></script>
    <link rel="modulepreload" crossorigin href="./assets/vendor-BBBB.js">
    <link rel="stylesheet" href="./assets/index-CCCC.css">
    <script src="./legacy.js"></script>
  </head>
</html>`

test('index.html yields its module entry and its modulepreload chunks, and nothing else', () => {
  assert.deepEqual(rendererBootScripts(INDEX_HTML), [
    { ref: './assets/index-AAAA.js', entry: true },
    { ref: './assets/vendor-BBBB.js', entry: false },
  ])
  assert.deepEqual(rendererBootScripts('<html></html>'), [])
})

test('the renderer launch adds up every script that index.html loads', () => {
  const dir = scratch({
    'index.html': INDEX_HTML,
    'assets/index-AAAA.js': 'x'.repeat(100),
    'assets/vendor-BBBB.js': 'y'.repeat(40),
  })
  const launch = rendererLaunch(dir)
  assert.equal(launch.entry.file, 'index-AAAA.js')
  assert.equal(launch.entry.size, 100)
  assert.equal(launch.eagerBytes, 140)
  assert.equal(launch.chunks, 2)
})

test('a script that index.html names but the build lacks is an error that names it', () => {
  const dir = scratch({ 'index.html': INDEX_HTML, 'assets/index-AAAA.js': 'x' })
  assert.throws(() => rendererLaunch(dir), /vendor-BBBB\.js is loaded by index\.html/)
})

test('only the top-level relative imports count as static', () => {
  const source = [
    'Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });',
    'const require_copy = require("./copy-AAAA.js");',
    'require("./side-effect-BBBB.js");',
    'let electron = require("electron");',
    'let node_fs = require("node:fs");',
    'import { a } from "./esm-CCCC.js";',
    'import "../shared-DDDD.js";',
    'function later() {',
    '  const lazy = require("./inside-a-function.js");',
    '  return Promise.resolve().then(() => require("./app-main-EEEE.js"));',
    '}',
  ].join('\n')
  assert.deepEqual(staticImports(source), [
    './copy-AAAA.js',
    './side-effect-BBBB.js',
    './esm-CCCC.js',
    '../shared-DDDD.js',
  ])
})

test('a minified chunk yields every top-level relative require on its one line, and no lazy one', () => {
  const source =
    'Object.defineProperty(exports,Symbol.toStringTag,{value:`Module`});const e=require("./runtime-AAAA.js");' +
    'let t=require("electron"),n=require("node:crypto");const r=require("./stamp-BBBB.js"),i=require("./copy-CCCC.js");' +
    'function f(){return 1}require("./side-effect-DDDD.js");' +
    'Promise.resolve().then(()=>require("./app-main-EEEE.js"));var l=load(()=>require("./lazy-FFFF.js"));'
  assert.deepEqual(staticImports(source), [
    './runtime-AAAA.js',
    './stamp-BBBB.js',
    './copy-CCCC.js',
    './side-effect-DDDD.js',
  ])
})

test('a process launch follows static imports through the graph and counts each chunk once', () => {
  const files = {
    'index.js':
      'const require_a = require("./a.js");\nconst require_b = require("./b.js");\n' +
      'Promise.resolve().then(() => require("./lazy.js"));\n',
    'a.js': 'const require_shared = require("./shared.js");\n',
    'b.js': 'const require_shared = require("./shared.js");\nconst require_a = require("./a.js");\n',
    'shared.js': 'const require_b = require("./b.js");\n',
    'lazy.js': 'z'.repeat(1000),
  }
  const dir = scratch(files)
  const launch = processLaunch(dir, 'index.js')
  const eager = ['index.js', 'a.js', 'b.js', 'shared.js']
  assert.deepEqual(launch.files, eager)
  assert.equal(
    launch.eagerBytes,
    eager.reduce((sum, file) => sum + Buffer.byteLength(files[file]), 0),
  )
})

test('a static import of a chunk that the build lacks is an error that names it', () => {
  const dir = scratch({ 'index.js': 'const require_gone = require("./gone.js");\n' })
  assert.throws(() => processLaunch(dir, 'index.js'), /gone\.js is imported at start/)
  assert.throws(() => processLaunch(dir, 'missing-entry.js'), /run `npx electron-vite build` first/)
})

test('an entry that loads the rest at once counts what its dynamic import reaches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'launch-size-entry-'))
  writeFileSync(join(dir, 'entry.js'), 'on();Promise.resolve().then(()=>require("./server.js")).catch(fail);')
  writeFileSync(join(dir, 'server.js'), 'const a=require("./a.js");run(a);')
  writeFileSync(join(dir, 'a.js'), 'exports.a=1;')
  assert.deepEqual(processLaunch(dir, 'entry.js').files, ['entry.js'])
  assert.deepEqual(processLaunch(dir, 'entry.js', { entryLoadsAtOnce: true }).files.sort(), [
    'a.js',
    'entry.js',
    'server.js',
  ])
})
