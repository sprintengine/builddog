import { useCallback, useEffect, useMemo, useState } from 'react'

import type { AgentSyncSettle } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { usePairedMachineName } from '../../hooks/useMachineIdentity'
import { holdAgentSync } from '../../studio/agentSync'
import { holdEnvironmentStudio } from '../../studio/environmentStudio'
import type { DiffSource } from './diffSource'
import { parseSetupCompareRequest, type SetupCompareRequest } from './openSetupCompareWindow'
import { useStaticDiffSource, type StaticDiffFile } from './staticDiffSource'

// A synced agent setup on one machine beside the same setup on a paired
// machine, while sync waits for the person to keep one of them. The machine
// whose sync it is reads both sides now and gives only the files that differ
// (`agentSync.compare`). Its own files are the left side and the other
// machine's are the right side. Where that machine takes the person's answer,
// Accept Left keeps its own setup and Accept Right takes the other machine's,
// which are the two answers that the toast and Settings give
// (`agentSync.settle`). After an answer both sides are read again.

type Loaded = { files: StaticDiffFile[]; canSettle: boolean } | { failure: string }

async function readCompare(request: SetupCompareRequest): Promise<Loaded> {
  const held = holdEnvironmentStudio(request.target)
  const sync = holdAgentSync(request.target)
  try {
    const client = await held.client
    const [compare, canSettle] = await Promise.all([
      client.request('agentSync.compare', { item: request.item, machineName: request.machineName }),
      sync.canSettle().catch(() => false),
    ])
    return {
      files: compare.files.map((file) => ({
        path: file.path,
        original: file.mine,
        modified: file.theirs,
        ...(file.notText ? { binary: true } : {}),
      })),
      canSettle,
    }
  } finally {
    sync.release()
    held.release()
  }
}

async function settle(request: SetupCompareRequest, keep: AgentSyncSettle['keep']): Promise<void> {
  const sync = holdAgentSync(request.target)
  try {
    await sync.settle({ item: request.item, machineName: request.machineName, keep })
  } finally {
    sync.release()
  }
}

/**
 * The diff source of a setup compare, from the window's request. `nonce` moves
 * each time Compare is pressed again while the window is open, and both sides
 * are then read again.
 */
export function useSetupCompareSource(request: string, nonce: number): DiffSource {
  const input = useMemo(() => parseSetupCompareRequest(request), [request])
  // The name that the owner gave the other machine in Settings, else its own.
  const machine = usePairedMachineName(input?.machineName ?? null, input?.machineName ?? '')
  const [answered, setAnswered] = useState(0)
  const [read, setRead] = useState<{ loaded: Loaded | null; revision: number }>({ loaded: null, revision: 0 })

  useEffect(() => {
    let cancelled = false
    setRead((last) => ({ loaded: null, revision: last.revision }))
    if (!input) {
      setRead((last) => ({
        loaded: { failure: copy.auxWindows.auxWindowApp.unknownAuxiliaryWindow },
        revision: last.revision + 1,
      }))
      return
    }
    void readCompare(input)
      .catch((error: unknown) => ({ failure: error instanceof Error ? error.message : String(error) }))
      .then((loaded) => {
        if (!cancelled) setRead((last) => ({ loaded, revision: last.revision + 1 }))
      })
    return () => {
      cancelled = true
    }
  }, [input, nonce, answered])

  const answer = useCallback(
    async (keep: AgentSyncSettle['keep']) => {
      if (!input) return
      await settle(input, keep)
      setAnswered((count) => count + 1)
    },
    [input],
  )
  // Offered while the two setups differ, and where the machine takes an answer.
  const canSettle = Boolean(
    read.loaded && 'files' in read.loaded && read.loaded.canSettle && read.loaded.files.length > 0,
  )
  const accept = useMemo(
    () =>
      canSettle
        ? {
            left: { label: copy.auxWindows.diffViewer.acceptLeft, run: () => answer('mine') },
            right: { label: copy.auxWindows.diffViewer.acceptRight, run: () => answer('theirs') },
          }
        : undefined,
    [canSettle, answer],
  )

  return useStaticDiffSource({
    root: `agent-sync:${input?.target.route ?? ''}/${input?.item ?? ''}`,
    files: read.loaded && 'files' in read.loaded ? read.loaded.files : null,
    failure: read.loaded && 'failure' in read.loaded ? read.loaded.failure : null,
    revision: read.revision,
    // The machine whose sync it is, which is this one unless Settings named another.
    sides: { base: input?.target.name || copy.auxWindows.setupCompareSource.thisMachine, current: machine },
    accept,
  })
}
