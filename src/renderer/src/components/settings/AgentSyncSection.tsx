import React, { useEffect, useState } from 'react'

import type { AgentSyncItemState, AgentSyncState } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { followAgentSync, readAgentSync, setAgentSyncSettings } from '../../studio/agentSync'
import { isImeKey } from '../../utils/imeKey'
import CliIcon from '../CliIcon'
import { openAgentSyncDiffWindow } from '../auxWindows/openAgentSyncDiffWindow'
import { Badge, Input, OutlineButton, ProviderRow } from '../ui'
import { SettingCard, SettingToggle } from './SettingsAtoms'

// Settings ▸ Agents: each agent runtime's global instructions file, kept the
// same on the person's paired machines (owner's design, step one). Off until
// it is turned on here; each machine turns it on for itself.
//
// A runtime's row reads as a CLI's row does: its mark and name, and on the
// line under it the file. An update another machine has takes that line, as
// "CLAUDE.md from mac-mini", with a count and a Sync beside it, as a CLI's
// update does; Sync opens the diff window on the two files, and syncing is
// done there. Opening the row shows the file it reads, which the person may
// point elsewhere.

const words = copy.settings.agentSyncSection

function runtimeName(runtime: string): string {
  return words.runtimeNames[runtime] ?? runtime
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/** Sync on this machine: read once, then followed. Null while unread, or where this BuildDog does not serve it. */
function useAgentSync(): [AgentSyncState | null, (state: AgentSyncState) => void] {
  const [state, setState] = useState<AgentSyncState | null>(null)
  useEffect(() => {
    let alive = true
    void readAgentSync()
      .then((read) => {
        if (alive && read) setState(read)
      })
      .catch(() => undefined)
    const stop = followAgentSync((next) => {
      if (alive) setState(next)
    })
    return () => {
      alive = false
      stop()
    }
  }, [])
  return [state, setState]
}

export function AgentSyncSection(): React.JSX.Element | null {
  const [state, setState] = useAgentSync()
  const [open, setOpen] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  if (!state) return null

  const change = async (patch: Parameters<typeof setAgentSyncSettings>[0]): Promise<boolean> => {
    setProblem(null)
    try {
      setState(await setAgentSyncSettings(patch))
      return true
    } catch (error) {
      setProblem(words.couldNotChange(error instanceof Error ? error.message : String(error)))
      return false
    }
  }

  return (
    <>
      <SettingCard>
        <SettingToggle
          label={words.syncInstructions}
          enabled={state.enabled}
          onChange={(enabled) => void change({ enabled })}
        />
        {state.enabled ? (
          <SettingToggle
            label={words.applyWithoutAsking}
            enabled={state.autoApply}
            onChange={(autoApply) => void change({ autoApply })}
          />
        ) : null}
      </SettingCard>
      {problem ? (
        <p role="status" className="text-meta text-[color:var(--tone-error)]">
          {problem}
        </p>
      ) : null}
      {state.enabled ? (
        <SettingCard as="ul" ariaLabel={words.files}>
          {state.items.map((item) => (
            <AgentSyncRow
              key={item.item}
              item={item}
              expanded={open === item.item}
              onExpandedChange={(next) => setOpen(next ? item.item : null)}
              onPath={(path) => change({ paths: { [item.runtime]: path } })}
              onProblem={setProblem}
            />
          ))}
        </SettingCard>
      ) : null}
    </>
  )
}

function AgentSyncRow({
  item,
  expanded,
  onExpandedChange,
  onPath,
  onProblem,
}: {
  item: AgentSyncItemState
  expanded: boolean
  onExpandedChange: (next: boolean) => void
  onPath: (path: string | null) => Promise<boolean>
  onProblem: (problem: string | null) => void
}): React.JSX.Element {
  const name = runtimeName(item.runtime)
  const offer = item.incoming[0] ?? null
  const file = fileName(item.path)
  const [draft, setDraft] = useState(item.customPath ?? '')
  useEffect(() => setDraft(item.customPath ?? ''), [item.customPath])

  const save = (): void => {
    const next = draft.trim() || null
    if (next === (item.customPath ?? null)) return
    void onPath(next)
  }

  const stateLine = offer ? (
    (offer.conflict ? words.conflict : words.update)(file, offer.machineName)
  ) : item.tooLarge ? (
    words.tooLarge(item.path)
  ) : item.notText ? (
    words.notText(item.path)
  ) : (
    <span className="font-mono" title={item.path}>
      {item.path}
    </span>
  )

  return (
    <ProviderRow
      as="li"
      surface="card"
      icon={<CliIcon cli={item.runtime} className="size-icon-lg text-[color:var(--text-default)]" />}
      // A runtime whose file is not on this machine, and that nothing is offered for, recedes.
      recessed={!item.exists && !offer}
      name={name}
      version={null}
      stateLine={stateLine}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
      actions={
        offer ? (
          <span className="inline-flex items-center gap-1.5">
            <Badge tone="accent" count={1} ariaLabel={words.updateWaiting(file, offer.machineName)} />
            <OutlineButton
              size="xs"
              onClick={() => {
                onProblem(null)
                void openAgentSyncDiffWindow({
                  item: item.item,
                  connectionId: offer.connectionId,
                  checksum: offer.version.checksum,
                }).catch((error: unknown) =>
                  onProblem(words.couldNotOpen(error instanceof Error ? error.message : String(error))),
                )
              }}
            >
              {words.sync}
            </OutlineButton>
          </span>
        ) : null
      }
    >
      <Input
        aria-label={words.fileFor(name)}
        value={draft}
        placeholder={item.defaultPath}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (isImeKey(event)) return
          if (event.key === 'Enter') {
            event.preventDefault()
            save()
          }
        }}
        size="md"
        variant="well"
        className="font-mono"
      />
    </ProviderRow>
  )
}
