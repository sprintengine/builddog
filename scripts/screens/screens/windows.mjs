// The windows that open beside the main one.
// What a screen is made of is said in ../screens.mjs.

import { closeOtherWindows, closeTool, openPane } from '../ui.mjs'

/** Opens the Files pane beside a chat, and README.md from it in the editor's own window. */
async function openEditorWindow(ui) {
  await ui.openChat('reply')
  await openPane(ui, 'Files')
  const file = filesTree(ui.page).getByRole('treeitem', { name: 'README.md' })
  const editor = await ui.openWindow(() => file.dblclick())
  await editor.getByRole('heading', { name: 'parser-kit' }).waitFor()
  await filesTree(editor)
    .getByRole('treeitem', { name: /^NOTES\.md A/ })
    .waitFor()
  return editor
}

const filesTree = (page) => page.getByRole('tree', { name: /^Files in/ })

async function closeBoth(ui) {
  await closeOtherWindows(ui)
  await closeTool(ui)
}

/** The count of differences comes once they were worked out, some time after the window opens. */
const diffDrawn = (page) =>
  page
    .getByText(/2 differences/)
    .first()
    .waitFor()

/** The diff window of a changed file, with one of its menus open. */
async function openDiffMenu(ui, button, item) {
  await ui.openChat('reply')
  await openPane(ui, 'Git')
  await ui.page.getByRole('tab', { name: 'Changes' }).first().click()
  const diff = await ui.openWindow(() => ui.page.getByRole('option', { name: /^lexer\.ts/ }).dblclick())
  await diffDrawn(diff)
  await diff.getByRole('button', { name: button }).click()
  await diff.getByRole('menu').getByText(item).first().waitFor()
  return diff
}

const openTabMenu = (ui) => ui.page.getByRole('tab', { name: 'Library' }).first().click({ button: 'right' })

export default [
  {
    name: 'window-editor',
    group: 'Windows',
    covers: ['component:ExternalEditorWindow'],
    run: openEditorWindow,
    after: closeBoth,
  },
  {
    // The diff window that the editor window's own list of files opens.
    name: 'window-diff',
    group: 'Windows',
    covers: ['component:DiffViewer'],
    run: async (ui) => {
      const editor = await openEditorWindow(ui)
      const src = filesTree(editor).getByRole('treeitem', { name: / src/ })
      await src.getByRole('button', { name: 'Expand folder' }).click()
      await filesTree(editor)
        .getByRole('treeitem', { name: /lexer\.ts/ })
        .click({ button: 'right' })
      const diff = await ui.openWindow(() => editor.getByRole('menuitem', { name: 'View Git diff' }).click())
      await diffDrawn(diff)
      return diff
    },
    after: closeBoth,
  },
  {
    // A file's diff from the Git pane: the pane's Diff tab in a window of its own.
    name: 'window-pane',
    group: 'Windows',
    covers: ['component:PanePopOutWindow'],
    run: async (ui) => {
      await ui.openChat('reply')
      await openPane(ui, 'Git')
      await ui.page.getByRole('tab', { name: 'Changes' }).first().click()
      const diff = await ui.openWindow(() => ui.page.getByRole('option', { name: /^lexer\.ts/ }).dblclick())
      await diffDrawn(diff)
      return diff
    },
    after: closeBoth,
  },
  {
    // One edit that the agent made, from its step in the chat.
    name: 'window-edit',
    group: 'Windows',
    covers: ['component:SourceDiffWindows'],
    run: async (ui) => {
      await ui.openChat('edit')
      // What was opened in the chat stays open, so a second visit finds it open.
      for (const name of [/^Edited 1 file and ran/, 'Edited lexer.ts']) {
        const step = ui.page.getByRole('button', { name, exact: true }).first()
        if ((await step.getAttribute('aria-expanded')) !== 'true') await step.click()
      }
      const edit = await ui.openWindow(() => ui.click('Open in diff viewer'))
      await diffDrawn(edit)
      return edit
    },
    after: async (ui) => {
      await closeOtherWindows(ui)
      await ui.button(/^Edited 1 file and ran/).click()
    },
  },
  {
    name: 'window-diagnostics',
    group: 'Windows',
    covers: ['component:DiagnosticsWindowApp'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('diagnostics.open')
      const window = await ui.openWindow(() => ui.click('Open diagnostics in a separate window'))
      await window.getByText('Performance diagnostics').waitFor()
      return window
    },
    after: closeOtherWindows,
  },
  {
    name: 'window-diff-settings',
    group: 'Windows',
    covers: ['menu:DiffViewer'],
    run: (ui) => openDiffMenu(ui, 'Diff settings', 'Word wrap'),
    after: closeBoth,
  },
  {
    name: 'window-diff-scope',
    group: 'Windows',
    covers: ['menu:DiffScopeFilter'],
    run: (ui) => openDiffMenu(ui, 'What to compare', /./),
    after: closeBoth,
  },
  {
    name: 'window-editor-file-menu',
    group: 'Windows',
    covers: ['menu:EditorFileTree'],
    run: async (ui) => {
      const editor = await openEditorWindow(ui)
      await filesTree(editor).getByRole('treeitem', { name: 'README.md' }).click({ button: 'right' })
      await editor.getByRole('menuitem').first().waitFor()
      return editor
    },
    after: closeBoth,
  },
  {
    name: 'window-editor-code-menu',
    group: 'Windows',
    covers: ['menu:CodeEditorMenu'],
    run: async (ui) => {
      const editor = await openEditorWindow(ui)
      await editor.getByRole('button', { name: 'Edit Markdown source' }).click()
      await editor.getByText('A small parser').last().click({ button: 'right' })
      await editor.getByRole('menuitem').first().waitFor()
      return editor
    },
    after: closeBoth,
  },
  {
    name: 'window-pane-tab-menu',
    group: 'Windows',
    covers: ['menu:PanePopOutWindow'],
    run: async (ui) => {
      await ui.openChat('reply')
      await openPane(ui, 'Library')
      await openTabMenu(ui)
      const window = await ui.openWindow(() => ui.page.getByRole('menuitem', { name: 'Pop out' }).click())
      await window.getByRole('tab').first().click({ button: 'right' })
      await window.getByRole('menuitem').first().waitFor()
      return window
    },
    after: closeBoth,
  },
]
