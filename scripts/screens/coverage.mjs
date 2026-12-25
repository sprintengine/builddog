// The parts of the app that a screen in screens.mjs has to show, read from the
// source: Settings sections, first-run setup steps, pane kinds, the pages and
// windows that the app loads on demand, and components that draw a dialog or a
// drawer. One that is added later is here at once, so `npm run lint`
// (scripts/check-screens.mjs) fails until a screen covers it.
//
// A confirmation is not a part of its own, because every one of them is the
// same dialog with other words.

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join, relative } from 'node:path'

const RENDERER = 'src/renderer/src'

function read(root, path) {
  return readFileSync(join(root, path), 'utf8')
}

function between(source, start, end) {
  const from = source.indexOf(start)
  return from < 0 ? '' : source.slice(from, source.indexOf(end, from))
}

function settingsSections(root) {
  const source = read(root, `${RENDERER}/components/settings/SettingsPanel.tsx`)
  return [...between(source, 'const settingsTabs', '\n]').matchAll(/\{ id: '([a-z-]+)'/g)].map((match) => match[1])
}

export function setupSteps(root) {
  const source = read(root, `${RENDERER}/components/setup/steps/index.ts`)
  return [...between(source, 'export const SETUP_ORDER', '\n]').matchAll(/'([A-Za-z-]+)'/g)].map((match) => match[1])
}

function paneKinds(root) {
  const source = read(root, `${RENDERER}/components/workspace/pane/paneKinds.tsx`)
  return [...source.matchAll(/\{ kind: '([a-z]+)', label:/g)].map((match) => match[1])
}

// The files that decide what a whole window shows. What they load on demand is
// a page, a window or something that opens over one.
const WINDOW_ROOTS = ['main.tsx', 'components/workspace/WorkspaceManager.tsx', 'components/auxWindows/AuxWindowApp.tsx']

function pagesAndWindows(root) {
  return WINDOW_ROOTS.flatMap((path) =>
    [...read(root, `${RENDERER}/${path}`).matchAll(/[lL]azy\(\s*\(\) =>\s*import\('([^']+)'\)/g)].map((match) =>
      basename(match[1]),
    ),
  )
}

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, files)
    else if (name.endsWith('.tsx') && !name.endsWith('.test.tsx')) files.push(path)
  }
  return files
}

// The shared primitives that every dialog is built from are left out.
const PRIMITIVES = new Set(['Modal', 'Drawer', 'ConfirmDialog', 'componentsOverlays'])

function dialogs(root) {
  return walk(join(root, RENDERER))
    .filter(
      (file) => !PRIMITIVES.has(basename(file, '.tsx')) && /<(Modal|Drawer)[\s>]/.test(readFileSync(file, 'utf8')),
    )
    .map((file) => ({ name: basename(file, '.tsx'), path: relative(root, file) }))
}

/** Every part, by the tag that a screen's `covers` names it by, with where it is. */
export function parts(root) {
  const found = new Map()
  const add = (tag, where) => {
    if (!found.has(tag)) found.set(tag, where)
  }
  for (const id of settingsSections(root)) add(`settings:${id}`, 'a Settings section')
  for (const id of setupSteps(root)) add(`setup:${id}`, 'a first-run setup step')
  for (const kind of paneKinds(root)) add(`pane:${kind}`, 'a pane kind')
  for (const name of pagesAndWindows(root)) add(`component:${name}`, 'a page or a window')
  for (const { name, path } of dialogs(root)) add(`component:${name}`, path)
  return found
}

/** The tags of the parts that no captured screen covers. */
export function uncovered(root, covered) {
  return [...parts(root).keys()].filter((tag) => !covered.has(tag))
}
