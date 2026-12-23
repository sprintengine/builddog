import React from 'react'

import { DiffSourceViewer } from './DiffViewer'
import { useEditDiffSource } from './editDiffSource'

// The diff window on a source whose files are read once: one edit of an
// agent's tool call. It is the diff viewer, with no workspace, on its own source.

export function EditDiffWindow({ request }: { request: string }) {
  const source = useEditDiffSource(request)
  return <DiffSourceViewer source={source} focusPath={null} focusKind={null} variant="window" />
}
