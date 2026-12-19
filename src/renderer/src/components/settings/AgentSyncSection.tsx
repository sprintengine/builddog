import React, { useEffect, useState } from 'react'

import type { AgentSyncItemState, AgentSyncState } from '../../../../../packages/studio-protocol/src/public'
import { agentSyncHoldsWords, agentSyncRowLine, agentSyncRuntimeName } from '../../../../shared/agent-sync-words'
import { copy } from '../../../../shared/copy'
import { WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../studio/environmentStudio'
import { holdAgentSync, type AgentSyncHold } from '../../studio/agentSync'
import CliIcon from '../CliIcon'
import { ProviderRow } from '../ui'
import { SettingCard, SettingToggle } from './SettingsAtoms'

// Settings ▸ Agents: the switch that keeps the agents' setup the same on the
// person's paired machines, off until it is turned on here, and one row for
// each agent whose setup is synced, with how its sync stands. Opening a row
// shows what the setup holds and where its folder is. Updates are always
// taken, so a row has nothing to press (owner ruling 2026-12-13).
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

  if (!state || !state.available || !hold) return null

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
              expanded={open === item.item}
              onExpandedChange={(next) => setOpen(next ? item.item : null)}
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
  expanded,
  onExpandedChange,
}: {
  item: AgentSyncItemState
  syncing: boolean
  /** The machine whose sync it is, when it is not this one. */
  there: string | undefined
  expanded: boolean
  onExpandedChange: (next: boolean) => void
}): React.JSX.Element {
  const holds = agentSyncHoldsWords(item.holds)
  const empty = !holds
  const line = agentSyncRowLine(item, syncing, there)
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
        item.problem || (syncing && item.tooLarge) ? (
          <span className="text-[color:var(--tone-warn)]">{line}</span>
        ) : (
          line
        )
      }
      expanded={expanded}
      onExpandedChange={onExpandedChange}
    >
      <div className="space-y-1">
        {syncing && holds ? <p className="text-body text-[color:var(--text-default)]">{holds}</p> : null}
        <p className="font-mono text-meta text-[color:var(--text-muted)]" title={item.folder}>
          {item.folder}
        </p>
      </div>
    </ProviderRow>
  )
}
