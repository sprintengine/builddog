import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { AgentSyncSettle, AgentSyncState } from '../../../../../packages/studio-protocol/src/public'
import { agentSyncRuntimeName } from '../../../../shared/agent-sync-words'
import { copy } from '../../../../shared/copy'
import { usePairedMachineName } from '../../hooks/useMachineIdentity'
import { holdAgentSync, type AgentSyncHold } from '../../studio/agentSync'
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
// (`agentSync.settle`).

/** The files that differ, whether the machine takes an answer, and the checksum of the other machine's setup that was read. */
type Loaded = { files: StaticDiffFile[]; canSettle: boolean; compared?: string } | { failure: string }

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
      ...(compare.theirs ? { compared: compare.theirs } : {}),
    }
  } finally {
    sync.release()
    held.release()
  }
}

/**
 * What sync on that machine says of the pair: whether the setup still waits on
 * the person with the other machine, and a key that moves whenever either
 * machine's setup may have changed.
 */
function pairOf(state: AgentSyncState, request: SetupCompareRequest): { waits: boolean; key: string } {
  const item = state.items.find((each) => each.item === request.item)
  const peer = item?.peers.find((each) => each.machineName === request.machineName)
  return {
    waits: Boolean(state.enabled && item && !item.tooLarge && peer?.waiting),
    // An answer alone changes neither setup, so `waiting` is left out of it.
    key: JSON.stringify([state.enabled, item?.version ?? null, item?.tooLarge ?? false, peer?.same, peer?.newer]),
  }
}

/**
 * The diff source of a setup compare, from the window's request. `nonce` moves
 * each time Compare is pressed again while the window is open, and both sides
 * are then read again.
 *
 * Sync on that machine is followed while the window is open. The answers are
 * offered only while the setup still waits on the person, so an answer takes
 * them away at once. Both sides are read again whenever sync says that the
 * pair moved: when this machine takes the other's setup, and when the other
 * machine takes this one's, which it does the next time that it asks.
 */
export function useSetupCompareSource(request: string, nonce: number): DiffSource {
  const input = useMemo(() => parseSetupCompareRequest(request), [request])
  // The name that the owner gave the other machine in Settings, else its own.
  const machine = usePairedMachineName(input?.machineName ?? null, input?.machineName ?? '')
  const [moved, setMoved] = useState(0)
  const [waits, setWaits] = useState(false)
  const [read, setRead] = useState<{ loaded: Loaded | null; revision: number }>({ loaded: null, revision: 0 })
  const syncRef = useRef<AgentSyncHold | null>(null)
  const lastKeyRef = useRef<string | null>(null)

  const take = useCallback(
    (state: AgentSyncState) => {
      if (!input) return
      const pair = pairOf(state, input)
      setWaits(pair.waits)
      if (lastKeyRef.current !== null && lastKeyRef.current !== pair.key) setMoved((count) => count + 1)
      lastKeyRef.current = pair.key
    },
    [input],
  )

  useEffect(() => {
    lastKeyRef.current = null
    setWaits(false)
    if (!input) return
    const sync = holdAgentSync(input.target)
    syncRef.current = sync
    let ended = false
    const deliver = (state: AgentSyncState) => {
      if (!ended) take(state)
    }
    void sync.read().then(
      (state) => (state ? deliver(state) : undefined),
      () => undefined,
    )
    const stop = sync.follow(deliver)
    return () => {
      ended = true
      stop()
      sync.release()
      if (syncRef.current === sync) syncRef.current = null
    }
  }, [input, take])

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
  }, [input, nonce, moved])

  // An answer names the other machine's setup as it was compared, and that machine refuses to have a
  // setup taken that has changed since. Both sides are then read again, so that what is shown is what
  // an answer would take.
  const compared = read.loaded && 'files' in read.loaded ? read.loaded.compared : undefined
  const answer = useCallback(
    async (keep: AgentSyncSettle['keep']) => {
      const sync = syncRef.current
      if (!input || !sync) return
      try {
        take(
          await sync.settle({
            item: input.item,
            machineName: input.machineName,
            keep,
            ...(compared ? { compared } : {}),
          }),
        )
      } catch (error) {
        setMoved((count) => count + 1)
        throw error
      }
    },
    [input, take, compared],
  )
  // Offered while the setup waits on the person and the two setups differ, where the machine takes an answer.
  const canSettle = Boolean(
    waits && read.loaded && 'files' in read.loaded && read.loaded.canSettle && read.loaded.files.length > 0,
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
  const runtime = input ? agentSyncRuntimeName(input.item.slice(input.item.indexOf(':') + 1)) : ''

  return useStaticDiffSource({
    root: `agent-sync:${input?.target.route ?? ''}/${input?.item ?? ''}`,
    files: read.loaded && 'files' in read.loaded ? read.loaded.files : null,
    failure: read.loaded && 'failure' in read.loaded ? read.loaded.failure : null,
    revision: read.revision,
    // The machine whose sync it is, which is this one unless Settings named another.
    sides: { base: input?.target.name || copy.auxWindows.setupCompareSource.thisMachine, current: machine },
    ...(runtime ? { title: copy.auxWindows.setupCompareSource.title(runtime) } : {}),
    accept,
  })
}
