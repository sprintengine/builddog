import React, { useEffect, useState } from 'react'

import type { AgentSyncItemState, AgentSyncState } from '../../../../../packages/studio-protocol/src/public'
import {
  agentSyncHoldsWords,
  agentSyncRowLine,
  agentSyncRuntimeName,
  agentSyncWaitingPeer,
} from '../../../../shared/agent-sync-words'
import { copy } from '../../../../shared/copy'
import { clientSupports } from '../../clientCapabilities'
import { useMachineNamer } from '../../hooks/useMachineIdentity'
import { WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../studio/environmentStudio'
import { holdAgentSync, type AgentSyncHold } from '../../studio/agentSync'
import { openSetupCompareWindow } from '../auxWindows/openSetupCompareWindow'
import { WarningIcon } from '../AppIcons'
import CliIcon from '../CliIcon'
import { GhostButton, ProviderRow } from '../ui'
import { SettingCard, SettingToggle } from './SettingsAtoms'

// Settings ▸ Agents: the switch that keeps the agents' setup the same on the
// person's paired machines, off until it is turned on here, and one row for
// each agent whose setup is synced, with how its sync stands. Opening a row
// shows what the setup holds and where its folder is. Updates are always
// taken. A setup that waits on the person, because two machines first met
// with different setups or both changed it apart, says so with a word and a
// mark, and its row holds the same answers as the toast: keep this machine's,
// take the other's, or compare the two in the app's diff window (owner ruling
// 2026-12-19). A machine whose BuildDog takes no answer shows the words alone.
//
// The same section shows a paired machine's sync under that machine's row in
// Settings ▸ Machines, read and changed over this window's connection to it.
// A machine whose agents use the person's own folders does not sync, and the
// section draws nothing for it.

const words = copy.settings.agentSyncSection

/** This window's own machine, as the section asks it. */
export const THIS_MACHINE: EnvironmentTarget = { route: WINDOW_STUDIO_ROUTE, name: '' }

/** Sync on one machine: read once, then followed. Null while unread, or where it is not served to this window. */
function useAgentSync(
  target: EnvironmentTarget,
): [AgentSyncState | null, AgentSyncHold | null, (s: AgentSyncState) => void] {
  const [state, setState] = useState<AgentSyncState | null>(null)
  const [hold, setHold] = useState<AgentSyncHold | null>(null)
  useEffect(() => {
    let alive = true
    const held = holdAgentSync(target)
    setHold(held)
    void held.read().then(
      (read) => {
        if (alive && read) setState(read)
      },
      () => undefined,
    )
    const stop = held.follow((next) => {
      if (alive) setState(next)
    })
    return () => {
      alive = false
      stop()
      held.release()
    }
  }, [target.route, target.name]) // eslint-disable-line react-hooks/exhaustive-deps
  return [state, hold, setState]
}

export function AgentSyncSection({ target = THIS_MACHINE }: { target?: EnvironmentTarget }): React.JSX.Element | null {
  const [state, hold, setState] = useAgentSync(target)
  const [open, setOpen] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [canSettle, setCanSettle] = useState(false)
  const nameOf = useMachineNamer()
  useEffect(() => {
    let alive = true
    void hold?.canSettle().then(
      (can) => {
        if (alive) setCanSettle(can)
      },
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [hold])

  if (!state || !state.available || !hold) return null

  const settle = async (item: string, machineName: string, keep: 'mine' | 'theirs'): Promise<void> => {
    setProblem(null)
    try {
      setState(await hold.settle({ item, machineName, keep }))
    } catch (error) {
      setProblem(words.couldNotSettle(error instanceof Error ? error.message : String(error)))
    }
  }

  const setEnabled = async (enabled: boolean): Promise<void> => {
    setProblem(null)
    try {
      setState(await hold.setEnabled(enabled))
    } catch (error) {
      setProblem(words.couldNotChange(error instanceof Error ? error.message : String(error)))
    }
  }

  return (
    <>
      <SettingCard>
        <SettingToggle label={words.syncSetup} enabled={state.enabled} onChange={(next) => void setEnabled(next)} />
      </SettingCard>
      {problem ? (
        <p role="status" className="text-meta text-[color:var(--tone-error)]">
          {problem}
        </p>
      ) : null}
      {state.items.length > 0 ? (
        <SettingCard as="ul" ariaLabel={words.agents}>
          {state.items.map((item) => (
            <AgentSyncRow
              key={item.item}
              item={item}
              syncing={state.enabled}
              there={target.name || undefined}
              nameOf={(machineName) => nameOf({ kind: 'paired', name: machineName }, machineName)}
              expanded={open === item.item}
              onExpandedChange={(next) => setOpen(next ? item.item : null)}
              answers={
                canSettle
                  ? {
                      settle: (machineName, keep) => void settle(item.item, machineName, keep),
                      // The diff window is a desktop window of its own, which a browser tab cannot open.
                      compare: clientSupports('aux-windows')
                        ? (machineName) => void openSetupCompareWindow({ target, item: item.item, machineName })
                        : null,
                    }
                  : null
              }
            />
          ))}
        </SettingCard>
      ) : null}
    </>
  )
}

function AgentSyncRow({
  item,
  syncing,
  there,
  nameOf,
  expanded,
  onExpandedChange,
  answers,
}: {
  item: AgentSyncItemState
  syncing: boolean
  /** The machine whose sync it is, when it is not this one. */
  there: string | undefined
  /** What a paired machine is called here: the name that the owner gave it, else its own. */
  nameOf: (machineName: string) => string
  expanded: boolean
  onExpandedChange: (next: boolean) => void
  /** How the person answers a setup that waits on them; null where that machine takes no answer. */
  answers: {
    settle: (machineName: string, keep: 'mine' | 'theirs') => void
    /** Null where this window cannot open the diff window (a browser tab). */
    compare: ((machineName: string) => void) | null
  } | null
}): React.JSX.Element {
  const holds = agentSyncHoldsWords(item.holds)
  const empty = !holds
  // The row names each machine as the toast and the rest of the window do. The answers still go by its own name.
  const named = { ...item, peers: item.peers.map((peer) => ({ ...peer, machineName: nameOf(peer.machineName) })) }
  const line = agentSyncRowLine(named, syncing, there)
  // A problem does not hide the answers while a machine still waits: an answer that failed leaves one, and the
  // person must be able to try again.
  const waiting = syncing && !item.tooLarge ? agentSyncWaitingPeer(item) : null
  return (
    <ProviderRow
      as="li"
      surface="card"
      icon={<CliIcon cli={item.runtime} className="size-icon-lg text-[color:var(--text-default)]" />}
      // A runtime with nothing set up, and nothing on its way, recedes.
      recessed={empty && !item.peers.some((peer) => peer.newer)}
      name={agentSyncRuntimeName(item.runtime)}
      version={null}
      stateLine={
        waiting ? (
          <span className="inline-flex items-center gap-1 text-[color:var(--tone-warn)]">
            <WarningIcon className="size-icon-sm shrink-0" />
            {line}
          </span>
        ) : item.problem || (syncing && item.tooLarge) ? (
          <span className="text-[color:var(--tone-warn)]">{line}</span>
        ) : (
          line
        )
      }
      expanded={expanded}
      onExpandedChange={onExpandedChange}
    >
      <div className="space-y-1">
        {waiting && answers ? (
          // The same answers as the toast, in the same order. The first label lines up with the text under it.
          <div className="-ml-2 flex flex-wrap gap-1 pb-1">
            {answers.compare ? (
              <GhostButton onClick={() => answers.compare?.(waiting.machineName)}>{words.compare}</GhostButton>
            ) : null}
            <GhostButton onClick={() => answers.settle(waiting.machineName, 'mine')}>
              {there ? words.keepMachines(there) : words.keepThisMachines}
            </GhostButton>
            <GhostButton onClick={() => answers.settle(waiting.machineName, 'theirs')}>
              {words.takeMachines(nameOf(waiting.machineName))}
            </GhostButton>
          </div>
        ) : null}
        {syncing && holds ? <p className="text-body text-[color:var(--text-default)]">{holds}</p> : null}
        <p className="font-mono text-meta text-[color:var(--text-muted)]" title={item.folder}>
          {item.folder}
        </p>
      </div>
    </ProviderRow>
  )
}
