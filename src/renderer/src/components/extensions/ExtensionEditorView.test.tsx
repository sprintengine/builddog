// @vitest-environment jsdom

import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, test, vi } from 'vitest'

import { copy } from '../../../../shared/copy'
import type { MatchedExtensionEditor } from '../../modules/extension-editors'
import { extensionsDouble, resetExtensionsDouble } from '../../studio/extensions.double'
import { ConfirmDialogProvider } from '../ui'
import { ExtensionEditorView } from './ExtensionEditorView'

vi.mock('../../studio/extensions', () => import('../../studio/extensions.double'))
vi.mock('../../utils/fileDiskWatch', () => ({ watchFileOnDisk: () => () => undefined }))
// The frame is the extension's; what this view says about the file is the point here.
vi.mock('./ExtensionSurfaceMount', () => ({ ExtensionSurfaceMount: () => null }))

afterEach(resetExtensionsDouble)

const editor = {
  key: 'acme.notes',
  extension: { name: 'Notes', permissions: ['workspace-files:write'] },
  contribution: { id: 'note', title: 'Note', entry: 'dist/note.js' },
} as unknown as MatchedExtensionEditor

/** Opens the file in the editor, as a person opens it, and answers what its bar says. */
async function opened(): Promise<string> {
  const container = document.createElement('div')
  const root = createRoot(container)
  await act(async () => {
    root.render(
      <ConfirmDialogProvider>
        <ExtensionEditorView
          workspaceId="ws-1"
          filePath="/repo/a.note"
          relativePath="a.note"
          fileName="a.note"
          editor={editor}
          picker={null}
          onOpenInTextEditor={() => undefined}
        />
      </ConfirmDialogProvider>,
    )
  })
  const text = container.textContent ?? ''
  await act(async () => root.unmount())
  return text
}

test('a file opened again once the server answers can be edited', async () => {
  const { readOnly } = copy.extensions.extensionEditorView
  extensionsDouble.canWriteFiles = async () => {
    throw new Error('no connection')
  }
  assert.ok((await opened()).includes(readOnly), 'nothing says that this window may write, so the file is read only')
  extensionsDouble.canWriteFiles = async () => true
  assert.ok(!(await opened()).includes(readOnly))
})
