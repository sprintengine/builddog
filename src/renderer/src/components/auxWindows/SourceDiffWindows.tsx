import React from 'react'

import { DiffSourceViewer } from './DiffViewer'
import { useEditDiffSource } from './editDiffSource'
import { useSetupCompareSource } from './setupCompareSource'

// The diff window on a source whose files are read once: a synced setup
// beside the same setup on a paired machine, and one edit of an agent's tool
// call. Each is the diff viewer, with no workspace, on its own source.

export function SetupCompareDiffWindow({ request, nonce }: { request: string; nonce: number }) {
  const source = useSetupCompareSource(request, nonce)
  return <DiffSourceViewer source={source} focusPath={null} focusKind={null} variant="window" />
}

export function EditDiffWindow({ request }: { request: string }) {
  const source = useEditDiffSource(request)
  return <DiffSourceViewer source={source} focusPath={null} focusKind={null} variant="window" />
}
