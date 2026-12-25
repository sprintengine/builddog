#!/usr/bin/env node
// Size container gate: the window's renderer has no CSS size containers.
//
// Since Electron 45.8.1, Chromium stops the window's renderer on a check in
// `Document::UpdateStyleAndLayoutTree` (`SkippedContainerRecalc`), and only an
// element with `container-type: size` or `inline-size` can trip it. So the
// renderer and the design system use none. This fails on:
//   - `container-type: size` or `inline-size`, in CSS, an inline style or a
//     Tailwind arbitrary property, and the `container` shorthand with either;
//   - Tailwind's container class (`@container`) and its variants, such as
//     `@lg:`, `@max-xl:` and `@[480px]:`;
//   - container query units (`cqw`, `cqh`, `cqi`, `cqb`, `cqmin`, `cqmax`).
//
// A breakpoint on an element's own size is `useSizeAttributes`
// (src/renderer/src/hooks/useSizeAttributes.ts). Comment lines and tests are
// not scanned, and neither are the design system's generated files. There is
// no marker that allows one. Exit 1 with `file:line: rule` findings, 0
// otherwise.
//
// `--root <dir>` scans that tree instead of this checkout.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { finish, scanRoot, walkFiles } from './lib/source-files.mjs'

const root = scanRoot()

const DIRS = ['src/renderer', 'design-system']
const SKIP_DIRS = new Set(['node_modules', 'dist', 'out', 'catalog'])

const RULES = [
  ['container-type', /container-type\s*:\s*(?:inline-)?size\b|containerType\s*:\s*['"`](?:inline-)?size\b/],
  ['container-type', /(?:^|[\s;{'"`[])container\s*:[^;'"`\]]*\/\s*(?:inline-)?size\b/],
  ['container-class', /(?:^|[\s'"`:])@container(?:\/[\w-]+)?(?=[\s'"`]|$)/],
  ['container-variant', /(?:^|[\s'"`:])@(?:min-|max-)?(?:\[[^\]\s]+\]|\d?xs|sm|md|lg|\d?xl)(?:\/[\w-]+)?:/],
  ['container-unit', /(?<![\w.-])(?:\d+\.?\d*|\.\d+)cq(?:w|h|i|b|min|max)\b/],
]

const COMMENT = /^\s*(\/\/|\*|\/\*|\{\/\*)/

const isSource = (name) => /\.(tsx?|css|html|mjs|js)$/.test(name) && !/\.test\.|\.d\.ts$/.test(name)

const violations = []
let scanned = 0
for (const dir of DIRS) {
  for (const path of walkFiles(root, dir, isSource, SKIP_DIRS)) {
    scanned += 1
    readFileSync(join(root, path), 'utf8')
      .split('\n')
      .forEach((line, index) => {
        if (COMMENT.test(line)) return
        const hit = RULES.find(([, pattern]) => pattern.test(line))
        if (hit) violations.push(`${path}:${index + 1}: [${hit[0]}] ${line.trim().slice(0, 120)}`)
      })
  }
}

finish(violations, {
  failed: 'Size container gate failed',
  hint:
    '  Since Electron 45.8.1 a CSS size container can crash the window, on a Chromium check in\n' +
    '  Document::UpdateStyleAndLayoutTree. Mark the size with useSizeAttributes\n' +
    '  (src/renderer/src/hooks/useSizeAttributes.ts) instead.',
  passed: `lint-size-containers: ok (${scanned} files; 0 violations)`,
})
