// What the app has that no screen in screens.mjs shows: Settings sections,
// first-run setup steps, pane kinds, and components that draw a dialog or a
// drawer. They are read from the source, so a section or dialog that is added
// later shows up here until a screen covers it.

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join, relative } from 'node:path'

function read(root, path) {
  return readFileSync(join(root, path), 'utf8')
}

function settingsSections(root) {
  const source = read(root, 'src/renderer/src/components/settings/SettingsPanel.tsx')
  const start = source.indexOf('const settingsTabs')
  const block = source.slice(start, source.indexOf('\n]', start))
  return [...block.matchAll(/\{ id: '([a-z-]+)'/g)].map((match) => match[1])
}

function setupSteps(root) {
  const source = read(root, 'src/renderer/src/components/setup/steps/index.ts')
  const start = source.indexOf('export const SETUP_ORDER')
  const block = source.slice(start, source.indexOf(']', start))
  return [...block.matchAll(/'([A-Za-z-]+)'/g)].map((match) => match[1])
}

function paneKinds(root) {
  const source = read(root, 'src/renderer/src/components/workspace/pane/paneKinds.tsx')
  return [...source.matchAll(/\{ kind: '([a-z]+)', label:/g)].map((match) => match[1])
}

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, files)
    else if (name.endsWith('.tsx') && !name.endsWith('.test.tsx')) files.push(path)
  }
  return files
}

// A component that opens a dialog or a drawer of its own. The shared
// primitives that every dialog is built from are left out.
function dialogComponents(root) {
  const base = join(root, 'src/renderer/src')
  const primitives = new Set(['Modal', 'Drawer', 'ConfirmDialog', 'componentsOverlays'])
  const found = []
  for (const file of walk(base)) {
    const name = basename(file, '.tsx')
    if (primitives.has(name)) continue
    if (/<(Modal|Drawer)[\s>]/.test(readFileSync(file, 'utf8'))) found.push({ name, path: relative(root, file) })
  }
  return found.sort((a, b) => a.name.localeCompare(b.name))
}

/** The parts of the app that no captured screen covers, by kind. */
export function uncovered(root, covered) {
  const has = (tag) => covered.has(tag)
  return {
    settings: settingsSections(root).filter((id) => !has(`settings:${id}`)),
    setup: setupSteps(root).filter((id) => !has(`setup:${id}`)),
    panes: paneKinds(root).filter((kind) => !has(`pane:${kind}`)),
    dialogs: dialogComponents(root).filter((entry) => !has(`component:${entry.name}`)),
  }
}

export { setupSteps }
