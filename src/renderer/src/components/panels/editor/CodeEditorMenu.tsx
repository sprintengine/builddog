import { chordLabel } from '../../../commands/chordLabel'
import type { OnMount } from '@monaco-editor/react'
import React from 'react'

import { copy as appCopy } from '../../../../../shared/copy'
import { plainPathOf } from '../../../../../shared/machine-paths'
import { copyToClipboardWithToast } from '../../../utils/copyToClipboardWithToast'
import { ContextMenu, MenuDivider, MenuItem } from '../../ui'

type CodeEditor = Parameters<OnMount>[0]

/** Where the menu opened, and whether there was anything to cut or copy then. */
export type CodeEditorMenuAt = { x: number; y: number; hasSelection: boolean }

export function codeEditorMenuAt(event: { clientX: number; clientY: number }, editor: CodeEditor): CodeEditorMenuAt {
  const selection = editor.getSelection()
  return { x: event.clientX, y: event.clientY, hasSelection: Boolean(selection && !selection.isEmpty()) }
}

// The chord Monaco already binds for its clipboard and select-all actions.
// Read per render, never once at module load: preload publishes `window.api`
// after this module is first evaluated.
function editorModifier(): string {
  return typeof window !== 'undefined' && window.api?.platform === 'darwin' ? '⌘' : appCopy.panels.editorPanel.ctrl
}

/**
 * The right-click menu of a code editor, in the pane and in the file editor's own
 * window: the app's menu, in place of the one Monaco draws for itself.
 * `children` are the rows only one of the two has.
 */
export function CodeEditorMenu({
  at,
  editor,
  name,
  path,
  relativePath,
  onClose,
  children,
}: {
  at: CodeEditorMenuAt
  editor: () => CodeEditor | null
  name: string
  path: string
  relativePath?: string | null
  onClose: () => void
  children?: React.ReactNode
}) {
  // The clipboard actions run through Monaco's hidden textarea, so the editor
  // has to hold focus when they fire. Closing the menu hands focus back on
  // unmount, which happens after this handler returns — hence the deferral:
  // focus and trigger land once React has finished putting focus back.
  const runEditorAction = (action: string) => {
    onClose()
    window.setTimeout(() => {
      const target = editor()
      if (!target) return
      target.focus()
      target.trigger('context-menu', action, null)
    }, 0)
  }

  // Paste cannot go through Monaco's `clipboardPasteAction` like cut and copy
  // do. Those two run `document.execCommand` over a selection the renderer
  // already owns; paste asks for content the page has no permission to read, so
  // Chromium refuses a programmatic one and the action silently no-ops. (It did
  // under the native menu too — the row has never worked, verified by cutting
  // the buffer and pasting it back.) ⌘V still works because a real key press
  // hands Monaco a
  // genuine paste event the OS filled in.
  //
  // So this reads the clipboard through the app's own IPC — the same route
  // `clipboardPasteBridge` uses for plain inputs, which skips Monaco precisely
  // because Monaco owns the keyboard path — and applies it as an edit. Empty
  // clipboard is a no-op, never an edit that clears the selection.
  //
  // Deferred like `runEditorAction` and for the same reason: the menu hands
  // focus back on unmount, after this handler returns. Not left to the IPC
  // round trip to provide that ordering — the focus is what makes the edit land
  // in the editor, and it should not depend on how slow a clipboard read is.
  const pasteFromClipboard = () => {
    onClose()
    window.setTimeout(() => {
      void (async () => {
        const text = await window.api.clipboardReadText()
        const target = editor()
        if (!target || !text) return
        const selection = target.getSelection()
        if (!selection) return
        target.focus()
        target.pushUndoStop()
        target.executeEdits('context-menu', [{ range: selection, text, forceMoveMarkers: true }])
        target.pushUndoStop()
      })()
    }, 0)
  }

  return (
    <ContextMenu
      x={at.x}
      y={at.y}
      ariaLabel={appCopy.panels.editorPanel.editorActionsFor(name)}
      onClose={onClose}
      surfaceClassName="min-w-[196px]"
    >
      <MenuItem
        disabled={!at.hasSelection}
        shortcut={chordLabel('Primary+X')}
        onClick={() => runEditorAction('editor.action.clipboardCutAction')}
      >
        {appCopy.panels.editorPanel.cut}
      </MenuItem>
      <MenuItem
        disabled={!at.hasSelection}
        shortcut={chordLabel('Primary+C')}
        onClick={() => runEditorAction('editor.action.clipboardCopyAction')}
      >
        {appCopy.panels.editorPanel.copy}
      </MenuItem>
      <MenuItem shortcut={chordLabel('Primary+V')} onClick={pasteFromClipboard}>
        {appCopy.panels.editorPanel.paste}
      </MenuItem>
      <MenuDivider />
      <MenuItem shortcut={chordLabel('Primary+A')} onClick={() => runEditorAction('editor.action.selectAll')}>
        {appCopy.panels.editorPanel.selectAll}
      </MenuItem>
      <MenuDivider />
      {/* The file's own address, for a terminal, a commit message or another app. */}
      <MenuItem
        onClick={() => {
          onClose()
          void copyToClipboardWithToast(() => plainPathOf(path))
        }}
      >
        {appCopy.panels.editorPanel.copyPath}
      </MenuItem>
      {relativePath ? (
        <MenuItem
          onClick={() => {
            onClose()
            void copyToClipboardWithToast(() => relativePath)
          }}
        >
          {appCopy.panels.editorPanel.copyRelativePath}
        </MenuItem>
      ) : null}
      {children}
    </ContextMenu>
  )
}
