// The parts of the app that a screen in screens.mjs has to show, read from the
// source: Settings sections, pane kinds, the pages and
// windows that the app loads on demand, components that draw a dialog or a
// drawer, files that open a menu or a popover, the tabs inside a page, and the
// pills above a chat's message box. One that is added later is here at once, so
// `npm run lint` (scripts/check-screens.mjs) fails until a screen covers it.
//
// A menu is counted by the file that opens it, so a second menu in a file with
// a pictured one is not asked for. A plain choice between values (`Select`,
// `SegmentedControl`) is left out: every one of them is the same control.
//
// A confirmation is not a part of its own, because every one of them is the
// same dialog with other words. Neither is a step of first-run setup: the walk
// goes through setup from its first step to its last (run.mjs), whatever they are.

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

function paneKinds(root) {
  const source = read(root, `${RENDERER}/components/workspace/pane/paneKinds.tsx`)
  return [...source.matchAll(/\{\s*kind: '([a-z]+)',\s*label:/g)].map((match) => match[1])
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

// The kit's menus and popovers. A file of the kit itself, or of the components
// that extensions draw with, opens none for the app.
const OPENS_MENU = /<(ContextMenu|OverflowMenu|FilterMenu|SlidingMenu|Popover|PointerPopover|SplitButton)(?![A-Za-z])/
const KIT = /[\\/]components[\\/](ui|extensions[\\/]components)[\\/]/

function menus(root) {
  return walk(join(root, RENDERER))
    .filter((file) => !KIT.test(file) && OPENS_MENU.test(readFileSync(file, 'utf8')))
    .map((file) => ({ name: basename(file, '.tsx'), path: relative(root, file) }))
}

// The lists that a page's tabs are drawn from: where each starts, and how it
// names a tab. They are told apart by the page's own word before the slash.
const TAB_LISTS = [
  {
    page: 'git',
    file: 'components/panels/GitPanel.tsx',
    start: 'const gitViewTabs',
    id: /^ *(?:\{ )?id: '([a-z]+)'/gm,
  },
  {
    page: 'diagnostics',
    file: 'components/diagnostics/DiagnosticsContent.tsx',
    start: 'const DIAGNOSTIC_TABS',
    id: /\{ id: '([a-z]+)'/g,
  },
  { page: 'usage', file: 'components/usage/UsageDashboard.tsx', start: 'const VIEWS', id: /\{ value: '([a-z]+)'/g },
  {
    page: 'palette',
    file: 'components/commandPaletteSearch.ts',
    start: 'export const PALETTE_SCOPE_ORDER',
    id: /^ *'([a-z]+)',/gm,
  },
]

function pageTabs(root) {
  return TAB_LISTS.flatMap(({ page, file, start, id }) => {
    // The list ends at the first bracket that begins a line, at any depth.
    const list =
      read(root, `${RENDERER}/${file}`)
        .split(start)[1]
        ?.split(/\n *\]/)[0] ?? ''
    const ids = [...list.matchAll(id)].map((match) => match[1])
    if (!ids.length) throw new Error(`scripts/screens/coverage.mjs reads no tabs from ${file}: ${start} is not there`)
    return ids.map((each) => `${page}/${each}`)
  })
}

function chatPills(root) {
  const source = read(root, 'packages/conversation-timeline/src/chatPills.ts')
  return [...between(source, 'const CHAT_STATUS_PILLS', ']').matchAll(/'([a-z]+)'/g)].map((match) => match[1])
}

/** Every part, by the tag that a screen's `covers` names it by, with where it is. */
export function parts(root) {
  const found = new Map()
  const add = (tag, where) => {
    if (!found.has(tag)) found.set(tag, where)
  }
  for (const id of settingsSections(root)) add(`settings:${id}`, 'a Settings section')
  for (const kind of paneKinds(root)) add(`pane:${kind}`, 'a pane kind')
  for (const name of pagesAndWindows(root)) add(`component:${name}`, 'a page or a window')
  for (const { name, path } of dialogs(root)) add(`component:${name}`, path)
  for (const { name, path } of menus(root)) add(`menu:${name}`, path)
  for (const tab of pageTabs(root)) add(`tab:${tab}`, 'a tab of a page')
  for (const pill of chatPills(root)) add(`pill:${pill}`, 'a pill above the message box')
  return found
}

/** The tags of the parts that no captured screen covers. */
export function uncovered(root, covered) {
  return [...parts(root).keys()].filter((tag) => !covered.has(tag))
}
